type Env={DB:D1Database;AI_CREDENTIAL_ENCRYPTION_KEY?:string};
type User={sub:string};
const json=(v:unknown,s:number,h:Headers)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...Object.fromEntries(h)}});
const now=()=>new Date().toISOString(),uid=()=>crypto.randomUUID();
const str=(v:unknown,n=2000)=>typeof v==="string"?v.trim().slice(0,n):"";
function safeHttps(raw:string){const u=new URL(raw),host=u.hostname.toLowerCase();if(u.protocol!=="https:"||u.username||u.password||u.port&&u.port!=="443"||host.includes(":")||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)||host==="localhost"||host.endsWith(".local")||host.endsWith(".internal"))throw Error("oauth_endpoint_unsafe");return u}
async function jsonFetch(raw:string){const u=safeHttps(raw),r=await fetch(u,{headers:{accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(8000)});if([301,302,303,307,308].includes(r.status))throw Error("oauth_redirect_blocked");if(!r.ok)throw Error("oauth_discovery_http_"+r.status);const txt=await r.text();if(txt.length>30000)throw Error("oauth_metadata_too_large");const d=JSON.parse(txt);if(!d||typeof d!=="object"||Array.isArray(d))throw Error("oauth_metadata_invalid");return d}
async function encrypt(env:Env,value:any){if(!env.AI_CREDENTIAL_ENCRYPTION_KEY)throw Error("mcp_vault_unconfigured");const raw=Uint8Array.from(atob(env.AI_CREDENTIAL_ENCRYPTION_KEY.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-env.AI_CREDENTIAL_ENCRYPTION_KEY.length%4)%4)),x=>x.charCodeAt(0));if(raw.length!==32)throw Error("mcp_vault_unconfigured");const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt"]),iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode("jopearl-mcp-config:v1")},key,new TextEncoder().encode(JSON.stringify(value))),out=new Uint8Array(12+cipher.byteLength);out.set(iv);out.set(new Uint8Array(cipher),12);return btoa(String.fromCharCode(...out)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
async function decrypt(env:Env,value:string){if(!env.AI_CREDENTIAL_ENCRYPTION_KEY)throw Error("mcp_vault_unconfigured");const raw=Uint8Array.from(atob(env.AI_CREDENTIAL_ENCRYPTION_KEY.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-env.AI_CREDENTIAL_ENCRYPTION_KEY.length%4)%4)),x=>x.charCodeAt(0)),data=Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-value.length%4)%4)),x=>x.charCodeAt(0));if(raw.length!==32||data.length<29)throw Error("mcp_vault_unconfigured");const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"]),plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:new TextEncoder().encode("jopearl-mcp-config:v1")},key,data.slice(12));return JSON.parse(new TextDecoder().decode(plain))}
async function hash(s:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function body(req:Request){try{const v=await req.json();return v&&typeof v==="object"&&!Array.isArray(v)?v as any:null}catch{return null}}
async function owned(env:Env,user:string,id:string){return env.DB.prepare("SELECT * FROM mcp_connections WHERE id=? AND user_id=? AND enabled=1").bind(id,user).first<any>()}
async function discover(server:string){
 const resource=await jsonFetch(new URL("/.well-known/oauth-protected-resource",new URL(server)).toString()).catch(()=>null);
 const issuer=Array.isArray(resource?.authorization_servers)?str(resource.authorization_servers[0],2000):new URL(server).origin;
 const meta=await jsonFetch(new URL("/.well-known/oauth-authorization-server",safeHttps(issuer)).toString());
 if(meta.issuer&&new URL(safeHttps(meta.issuer)).origin!==new URL(issuer).origin)throw Error("oauth_issuer_mismatch");
 for(const key of ["authorization_endpoint","token_endpoint"])if(typeof meta[key]!=="string")throw Error("oauth_metadata_missing_endpoint");
 const authorization=safeHttps(meta.authorization_endpoint).toString(),token=safeHttps(meta.token_endpoint).toString(),revoke=typeof meta.revocation_endpoint==="string"?safeHttps(meta.revocation_endpoint).toString():null;
 return {issuer:str(meta.issuer,2000)||issuer,authorization_endpoint:authorization,token_endpoint:token,revocation_endpoint:revoke,scopes_supported:Array.isArray(meta.scopes_supported)?meta.scopes_supported.filter((x:any)=>typeof x==="string").slice(0,100):[],resource:resource?.resource?str(resource.resource,2000):null};
}
export async function handleMcpOAuthApi(req:Request,env:Env,user:User,h:Headers):Promise<Response|null>{
 const path=new URL(req.url).pathname.replace(/^\/api\/v1\/runtime\/?/,""),m=path.match(/^mcp\/([0-9a-f-]{36})\/(trust\/discover|trust|oauth\/start|oauth\/callback|oauth\/revoke)$/i);if(!m)return null;
 const id=m[1],action=m[2],conn=await owned(env,user.sub,id);if(!conn)return json({detail:"MCP connection not found"},404,h);
 try{
  if(action==="trust/discover"&&req.method==="POST"){
   const meta=await discover(conn.server_url);await env.DB.prepare("UPDATE mcp_connections SET server_info_json=?,oauth_issuer=?,updated_at=? WHERE id=? AND user_id=?").bind(JSON.stringify(meta),meta.issuer,now(),id,user.sub).run();
   return json({status:"discovered_not_trusted",issuer:meta.issuer,authorization_endpoint:meta.authorization_endpoint,scopes_supported:meta.scopes_supported,revocation_supported:!!meta.revocation_endpoint,warning:"Review the issuer and requested permissions before approving trust."},200,h);
  }
  if(action==="trust"&&req.method==="POST"){
   const p=await body(req);if(p?.approved!==true||!conn.server_info_json)return json({detail:"Discovery and explicit approved:true are required"},422,h);
   const meta=JSON.parse(conn.server_info_json),requested=Array.isArray(p.scopes)?p.scopes.filter((x:any)=>typeof x==="string").slice(0,50):[];
   if(requested.some((x:string)=>!meta.scopes_supported.includes(x)))return json({detail:"Requested scopes include values not advertised by the authorization server"},422,h);
   await env.DB.prepare("UPDATE mcp_connections SET trusted_at=?,oauth_scopes_json=?,updated_at=? WHERE id=? AND user_id=?").bind(now(),JSON.stringify([...new Set(requested)]),now(),id,user.sub).run();
   return json({status:"trusted",issuer:meta.issuer,approved_scopes:[...new Set(requested)]},200,h);
  }
  if(action==="oauth/start"&&req.method==="POST"){
   const p=await body(req);if(!p||!conn.trusted_at||!conn.server_info_json)return json({detail:"Verify and explicitly trust the authorization server first"},409,h);
   const meta=JSON.parse(conn.server_info_json),approved=JSON.parse(conn.oauth_scopes_json||"[]"),scopes=Array.isArray(p.scopes)?p.scopes.filter((x:any)=>typeof x==="string").slice(0,50):approved;
   if(scopes.some((x:string)=>!approved.includes(x)))return json({detail:"Scope not approved by the user"},403,h);
   const clientId=str(p.client_id,500),redirect=str(p.redirect_uri,1000),clientSecret=str(p.client_secret,2000);if(!clientId||!redirect) return json({detail:"Registered OAuth client_id and redirect_uri are required"},422,h);
   const ru=new URL(redirect);if(!["https:","jopearlai:"].includes(ru.protocol)||ru.username||ru.password) return json({detail:"redirect_uri must be registered HTTPS or Jopearl AI app deep link"},422,h);
   await env.DB.prepare("DELETE FROM mcp_oauth_transactions WHERE expires_at<=?").bind(now()).run();const state=crypto.randomUUID()+"."+crypto.randomUUID(),verifier=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,"0")).join(""),challengeBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier)),challenge=btoa(String.fromCharCode(...new Uint8Array(challengeBytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
   const encrypted=await encrypt(env,{verifier,client_id:clientId,client_secret:clientSecret,redirect_uri:redirect,token_endpoint:meta.token_endpoint,revocation_endpoint:meta.revocation_endpoint,issuer:meta.issuer,scopes});
   const tx=uid(),expires=new Date(Date.now()+10*60*1000).toISOString();await env.DB.prepare("INSERT INTO mcp_oauth_transactions(id,user_id,connection_id,state_hash,encrypted_payload,expires_at,created_at) VALUES(?,?,?,?,?,?,?)").bind(tx,user.sub,id,await hash(state),encrypted,expires,now()).run();
   const auth=new URL(meta.authorization_endpoint);auth.searchParams.set("response_type","code");auth.searchParams.set("client_id",clientId);auth.searchParams.set("redirect_uri",redirect);auth.searchParams.set("state",state);auth.searchParams.set("code_challenge",challenge);auth.searchParams.set("code_challenge_method","S256");if(scopes.length)auth.searchParams.set("scope",scopes.join(" "));if(meta.resource)auth.searchParams.set("resource",meta.resource);
   return json({status:"authorization_required",authorization_url:auth.toString(),expires_at:expires,pkce:"S256"},200,h);
  }
  if(action==="oauth/callback"&&req.method==="POST"){
   const p=await body(req),state=str(p?.state,200),code=str(p?.code,4000);if(!state||!code)return json({detail:"OAuth state and authorization code are required"},422,h);
   const tx=await env.DB.prepare("SELECT * FROM mcp_oauth_transactions WHERE state_hash=? AND user_id=? AND connection_id=?").bind(await hash(state),user.sub,id).first<any>();if(!tx)return json({detail:"OAuth state is invalid or already used"},400,h);if(Date.parse(tx.expires_at)<=Date.now()){await env.DB.prepare("DELETE FROM mcp_oauth_transactions WHERE id=?").bind(tx.id).run();return json({detail:"OAuth transaction expired"},410,h)}
   const cfg=await decrypt(env,tx.encrypted_payload),form=new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:cfg.redirect_uri,client_id:cfg.client_id,code_verifier:cfg.verifier});if(cfg.client_secret)form.set("client_secret",cfg.client_secret);
   const response=await fetch(safeHttps(cfg.token_endpoint),{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","accept":"application/json"},body:form.toString(),redirect:"manual",signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error("oauth_token_exchange_failed");const tokenText=await response.text();if(tokenText.length>20000)throw Error("oauth_token_response_too_large");const token:any=JSON.parse(tokenText);if(typeof token.access_token!=="string"||token.access_token.length>12000)throw Error("oauth_access_token_missing");if(token.token_type&&String(token.token_type).toLowerCase()!=="bearer")throw Error("oauth_token_type_unsupported");
   const granted=typeof token.scope==="string"?token.scope.split(/\\s+/).filter(Boolean):cfg.scopes;if(granted.some((scope:string)=>!cfg.scopes.includes(scope)))throw Error("oauth_granted_unapproved_scope");const encrypted=await encrypt(env,{token:token.access_token,refresh_token:typeof token.refresh_token==="string"?token.refresh_token:null,token_endpoint:cfg.token_endpoint,revocation_endpoint:cfg.revocation_endpoint,client_id:cfg.client_id,client_secret:cfg.client_secret,redirect_uri:cfg.redirect_uri,scopes:granted,expires_at:Date.now()+Math.max(60,Number(token.expires_in)||3600)*1000,issuer:cfg.issuer});
   await env.DB.prepare("UPDATE mcp_connections SET encrypted_config=?,session_id=NULL,updated_at=? WHERE id=? AND user_id=?").bind(encrypted,now(),id,user.sub).run();await env.DB.prepare("DELETE FROM mcp_oauth_transactions WHERE id=?").bind(tx.id).run();
   return json({status:"connected",issuer:cfg.issuer,token_type:"Bearer",expires_at:new Date(Date.now()+Math.max(60,Number(token.expires_in)||3600)*1000).toISOString(),refresh_token_available:!!token.refresh_token,scopes:cfg.scopes},200,h);
  }
  if(action==="oauth/revoke"&&req.method==="POST"){
   const cfg=conn.encrypted_config?await decrypt(env,conn.encrypted_config):{},token=cfg.token;let remote=false;
   if(token&&cfg.revocation_endpoint){for(const item of [{value:token,hint:"access_token"},...(cfg.refresh_token?[{value:cfg.refresh_token,hint:"refresh_token"}]:[])]){const form=new URLSearchParams({token:item.value,token_type_hint:item.hint,client_id:cfg.client_id||""});if(cfg.client_secret)form.set("client_secret",cfg.client_secret);const response=await fetch(safeHttps(cfg.revocation_endpoint),{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:form.toString(),redirect:"manual",signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error("oauth_remote_revocation_failed");remote=true;}}
   await env.DB.prepare("UPDATE mcp_connections SET encrypted_config=NULL,session_id=NULL,enabled=0,updated_at=? WHERE id=? AND user_id=?").bind(now(),id,user.sub).run();
   await env.DB.prepare("DELETE FROM mcp_oauth_transactions WHERE connection_id=? AND user_id=?").bind(id,user.sub).run();
   return json({status:"revoked_locally",remote_revocation:remote,notice:remote?"Provider accepted token revocation.":"Credentials removed locally; provider has no advertised revocation endpoint."},200,h);
  }
  return json({detail:"Method not allowed"},405,h);
 }catch(e){return json({detail:e instanceof Error?e.message:"MCP OAuth operation failed"},502,h)}
}
