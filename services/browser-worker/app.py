import os,re,secrets,asyncio,ipaddress,socket
from urllib.parse import urlparse
from fastapi import FastAPI,Header,HTTPException
from pydantic import BaseModel,Field
from playwright.async_api import async_playwright

app=FastAPI(title="Jopearl isolated interactive browser",version="1.0.0")
TOKEN=os.environ.get("BROWSER_BEARER_TOKEN","")
ALLOWED=set(x.strip().lower() for x in os.environ.get("BROWSER_ALLOWED_HOSTS","").split(",") if x.strip())
TTL=int(os.environ.get("BROWSER_SESSION_TTL_SECONDS","900"))
sessions={}
lock=asyncio.Lock()
HIGH_RISK=re.compile(r"submit|buy|purchase|pay|transfer|send|delete|remove|confirm|checkout|place order|sign out|authorize",re.I)
SENSITIVE_FIELD=re.compile(r"password|passwd|secret|token|otp|one.?time|credit.?card|card.?number|cvv|cvc|ssn",re.I)

def auth(value:str):
    if not TOKEN or not secrets.compare_digest(value.removeprefix("Bearer "),TOKEN): raise HTTPException(401,"unauthorized")

def safe_url(raw:str):
    u=urlparse(raw);host=(u.hostname or "").lower()
    if u.scheme!="https" or not host or u.username or u.password or u.port not in (None,443): raise HTTPException(422,"https_url_required")
    try:
        ip=ipaddress.ip_address(host)
        if not ip.is_global: raise HTTPException(422,"private_network_blocked")
    except ValueError: pass
    if host in {"localhost"} or host.endswith((".local",".internal",".localhost")): raise HTTPException(422,"private_network_blocked")
    if "*" not in ALLOWED and not any(host==x or host.endswith("."+x) for x in ALLOWED): raise HTTPException(422,"host_not_allowlisted")
    try:
        addresses={item[4][0] for item in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)}
        if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses): raise HTTPException(422,"private_network_blocked")
    except socket.gaierror: raise HTTPException(422,"host_dns_resolution_failed")
    return u.geturl()

async def dispose(session:dict):
    """Release every browser resource of a session, even if one step fails."""
    for key,method in (("context","close"),("browser","close"),("playwright","stop")):
        try: await getattr(session[key],method)()
        except Exception: pass  # noqa: BLE001,S110 - best-effort cleanup; keep releasing the rest

async def safe_url_async(raw:str):
    """DNS resolution is blocking, so keep it off the event loop."""
    return await asyncio.to_thread(safe_url,raw)

async def owned(session_id:str,owner:str):
    s=sessions.get(session_id)
    if not s or s["owner"]!=owner: raise HTTPException(404,"session_not_found")
    if s["expires"]<asyncio.get_running_loop().time():
        sessions.pop(session_id,None);await dispose(s);raise HTTPException(410,"session_expired")
    return s

async def screenshot(page):
    data=await page.screenshot(type="jpeg",quality=65,full_page=False)
    import base64
    return base64.b64encode(data).decode("ascii")

class Create(BaseModel):
    owner_id:str=Field(min_length=1,max_length=128)
    url:str=Field(min_length=12,max_length=2048)
class Action(BaseModel):
    owner_id:str=Field(min_length=1,max_length=128)
    action:str
    selector:str|None=None
    text:str|None=None
    url:str|None=None
    approval_id:str|None=None

@app.get("/health")
async def health(): return {"status":"ok","service":"jopearl-browser-worker","session_ttl_seconds":TTL}

@app.post("/v1/sessions")
async def create(body:Create,authorization:str=Header(default="")):
    auth(authorization);target=await safe_url_async(body.url)
    async with lock:
        tick=asyncio.get_running_loop().time()
        for expired_id,expired in list(sessions.items()):
            if expired["expires"]<=tick:
                sessions.pop(expired_id,None);await dispose(expired)
        active=sum(1 for x in sessions.values() if x["owner"]==body.owner_id)
        if len(sessions)>=8: raise HTTPException(429,"global_browser_session_limit")
        if active>=2: raise HTTPException(429,"per_user_browser_session_limit")
        p=await async_playwright().start()
        browser=await p.chromium.launch(headless=True,args=["--disable-dev-shm-usage"])
        context=await browser.new_context(viewport={"width":1280,"height":800},accept_downloads=False,service_workers="block")
        async def guard(route):
            try: await safe_url_async(route.request.url);await route.continue_()
            except Exception: await route.abort("blockedbyclient")
        await context.route("**/*",guard)
        page=await context.new_page();page.set_default_timeout(8000);page.set_default_navigation_timeout(20000)
        try:
            response=await page.goto(target,wait_until="domcontentloaded",timeout=20000)
            if response and response.status>=400: raise HTTPException(502,"navigation_http_error")
        except Exception:
            await context.close();await browser.close();await p.stop();raise
        sid=secrets.token_urlsafe(32);sessions[sid]={"owner":body.owner_id,"playwright":p,"browser":browser,"context":context,"page":page,"expires":asyncio.get_running_loop().time()+TTL,"handoff":False,"approval_id":None}
        return {"session_id":sid,"status":"active","url":page.url,"title":await page.title(),"screenshot_base64":await screenshot(page),"expires_in_seconds":TTL}

@app.get("/v1/sessions/{sid}")
async def inspect(sid:str,owner_id:str,authorization:str=Header(default="")):
    auth(authorization);s=await owned(sid,owner_id);p=s["page"]
    return {"session_id":sid,"status":"waiting_for_human" if s["handoff"] else "active","url":p.url,"title":await p.title(),"screenshot_base64":await screenshot(p),"expires_in_seconds":max(0,int(s["expires"]-asyncio.get_running_loop().time()))}

@app.post("/v1/sessions/{sid}/actions")
async def act(sid:str,body:Action,authorization:str=Header(default="")):
    auth(authorization);s=await owned(sid,body.owner_id);p=s["page"]
    if s["handoff"]: raise HTTPException(409,"session_waiting_for_human")
    if body.action=="navigate":
        target=await safe_url_async(body.url or "");await p.goto(target,wait_until="domcontentloaded",timeout=20000)
    elif body.action=="click":
        if not body.selector: raise HTTPException(422,"selector_required")
        locator=p.locator(body.selector).first
        try:
            tag=await locator.evaluate("(e)=>e.tagName.toLowerCase()")
            label=(await locator.inner_text(timeout=2000))[:120]
            typ=await locator.get_attribute("type") or ""
            if tag=="button" or typ.lower() in ("submit","image") or HIGH_RISK.search(label):
                s["handoff"]=True;s["approval_id"]=secrets.token_urlsafe(18)
                raise HTTPException(409,detail={"code":"human_approval_required","approval_id":s["approval_id"],"label":label})
        except HTTPException: raise
        except Exception: pass
        await locator.click()
    elif body.action=="type":
        if not body.selector or body.text is None or len(body.text)>4000: raise HTTPException(422,"selector_and_bounded_text_required")
        field=p.locator(body.selector).first
        attrs=await field.evaluate("(e)=>[e.getAttribute('type')||'',e.getAttribute('name')||'',e.getAttribute('autocomplete')||'',e.getAttribute('id')||''].join(' ')")
        if SENSITIVE_FIELD.search(str(attrs)): raise HTTPException(403,"sensitive_credential_fields_blocked")
        await field.fill(body.text)
    elif body.action=="scroll":
        try: distance=int(body.text or "500")
        except ValueError: raise HTTPException(422,"scroll_distance_must_be_integer") from None
        await p.evaluate("y => window.scrollBy(0, Math.max(-1000, Math.min(1000, Number(y)||0)))",distance)
    elif body.action=="screenshot":
        pass
    else: raise HTTPException(422,"unsupported_browser_action")
    s["expires"]=asyncio.get_running_loop().time()+TTL
    return {"status":"waiting_for_human" if s["handoff"] else "active","url":p.url,"title":await p.title(),"screenshot_base64":await screenshot(p),"expires_in_seconds":TTL}

@app.post("/v1/sessions/{sid}/handoff")
async def handoff(sid:str,body:Action,authorization:str=Header(default="")):
    auth(authorization);s=await owned(sid,body.owner_id);s["handoff"]=True;s["approval_id"]=secrets.token_urlsafe(18)
    return {"status":"waiting_for_human","approval_id":s["approval_id"],"url":s["page"].url,"title":await s["page"].title(),"screenshot_base64":await screenshot(s["page"]),"message":"Review the browser state and explicitly approve or deny the next action."}

@app.post("/v1/sessions/{sid}/approve")
async def approve(sid:str,body:Action,authorization:str=Header(default="")):
    auth(authorization);s=await owned(sid,body.owner_id)
    if not s["handoff"] or not body.approval_id or not secrets.compare_digest(body.approval_id,s["approval_id"] or ""): raise HTTPException(409,"valid_human_handoff_approval_required")
    if body.action not in ("click","type","navigate","screenshot"): raise HTTPException(422,"unsupported_approved_action")
    s["handoff"]=False;s["approval_id"]=None
    p=s["page"]
    if body.action=="navigate": await p.goto(await safe_url_async(body.url or ""),wait_until="domcontentloaded",timeout=20000)
    elif body.action=="type":
        if not body.selector or body.text is None or len(body.text)>4000: raise HTTPException(422,"invalid_approved_type")
        field=p.locator(body.selector).first
        attrs=await field.evaluate("(e)=>[e.getAttribute('type')||'',e.getAttribute('name')||'',e.getAttribute('autocomplete')||'',e.getAttribute('id')||''].join(' ')")
        if SENSITIVE_FIELD.search(str(attrs)): raise HTTPException(403,"sensitive_credential_fields_blocked")
        await field.fill(body.text)
    elif body.action=="click":
        if not body.selector: raise HTTPException(422,"selector_required")
        await p.locator(body.selector).click()
    s["expires"]=asyncio.get_running_loop().time()+TTL
    return {"status":"active","url":p.url,"title":await p.title(),"screenshot_base64":await screenshot(p),"expires_in_seconds":TTL}

@app.delete("/v1/sessions/{sid}")
async def close(sid:str,owner_id:str,authorization:str=Header(default="")):
    auth(authorization);s=await owned(sid,owner_id);sessions.pop(sid,None);await dispose(s)
    return {"status":"closed"}
