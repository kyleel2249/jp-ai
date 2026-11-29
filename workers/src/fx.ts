type Env={DB:D1Database;FX_OANDA_API_TOKEN?:string;FX_OANDA_ACCOUNT_ID?:string;FX_OANDA_ENV?:string;FX_TWELVEDATA_API_KEY?:string};
type Quote={provider:string,base:string,quote:string,rate:number,as_of:string,age_seconds:number};
const json=(v:unknown,s:number,h:Headers)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...Object.fromEntries(h)}});
const currency=(v:unknown)=>String(v||"").trim().toUpperCase();
const valid=(v:string)=>/^[A-Z]{3}$/.test(v)&&v!=="XXX";
async function timedFetch(url:string,provider:string,base:string,quote:string):Promise<Quote>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
 try{const r=await fetch(url,{signal:controller.signal,headers:{"accept":"application/json","user-agent":"JopearlAI-FX-Reference/1.0"}});if(!r.ok)throw new Error(provider+"_http_"+r.status);const d:any=await r.json();let rate=0,asOf="";
 if(provider==="frankfurter"){rate=Number(d.rates?.[quote]);asOf=String(d.date||"");}else{rate=Number(d.rates?.[quote]);asOf=Number(d.time_last_update_unix)?new Date(Number(d.time_last_update_unix)*1000).toISOString():"";}
 if(!Number.isFinite(rate)||rate<=0||!asOf||Number.isNaN(Date.parse(asOf)))throw new Error(provider+"_invalid_quote");
 return {provider,base,quote,rate,as_of:asOf,age_seconds:Math.max(0,Math.floor((Date.now()-Date.parse(asOf))/1000))};
 }finally{clearTimeout(timer)}
}
type VenueQuote={provider:string,base:string,quote:string,bid:number,ask:number,mid:number,as_of:string,age_seconds:number};
async function venueFetch(url:string,headers:Record<string,string>={}):Promise<any>{const r=await fetch(url,{headers:{accept:"application/json",...headers},redirect:"manual",signal:AbortSignal.timeout(5000)});if([301,302,303,307,308].includes(r.status))throw Error("fx_redirect_blocked");if(!r.ok)throw Error("fx_provider_http_"+r.status);const raw=await r.text();if(raw.length>20000)throw Error("fx_provider_response_too_large");return JSON.parse(raw)}
async function oandaQuote(env:Env,base:string,quote:string):Promise<VenueQuote>{
 const account=String(env.FX_OANDA_ACCOUNT_ID||"");if(!/^[A-Za-z0-9-]{8,80}$/.test(account)||!env.FX_OANDA_API_TOKEN)throw Error("oanda_not_configured");
 const host=env.FX_OANDA_ENV==="live"?"https://api-fxtrade.oanda.com":"https://api-fxpractice.oanda.com",instrument=base+"_"+quote;
 const d=await venueFetch(host+"/v3/accounts/"+encodeURIComponent(account)+"/pricing?instruments="+instrument,{authorization:"Bearer "+env.FX_OANDA_API_TOKEN});
 const p=d.prices?.[0];const bid=Number(p?.bids?.[0]?.price),ask=Number(p?.asks?.[0]?.price),asOf=String(p?.time||"");
 if(!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<bid||!Number.isFinite(Date.parse(asOf)))throw Error("oanda_quote_invalid");
 return {provider:"oanda",base,quote,bid,ask,mid:(bid+ask)/2,as_of:asOf,age_seconds:Math.max(0,Math.floor((Date.now()-Date.parse(asOf))/1000))};
}
async function twelveDataQuote(env:Env,base:string,quote:string):Promise<VenueQuote>{
 if(!env.FX_TWELVEDATA_API_KEY)throw Error("twelvedata_not_configured");
 const url="https://api.twelvedata.com/quote?symbol="+encodeURIComponent(base+"/"+quote)+"&apikey="+encodeURIComponent(env.FX_TWELVEDATA_API_KEY),d=await venueFetch(url);
 const bid=Number(d.bid),ask=Number(d.ask),close=Number(d.close),mid=Number.isFinite(bid)&&Number.isFinite(ask)&&bid>0&&ask>=bid?(bid+ask)/2:close,asOf=String(d.datetime||"");
 if(!Number.isFinite(mid)||mid<=0||!asOf||!Number.isFinite(Date.parse(asOf)))throw Error("twelvedata_quote_invalid");
 return {provider:"twelvedata",base,quote,bid:Number.isFinite(bid)&&bid>0?bid:mid,ask:Number.isFinite(ask)&&ask>0?ask:mid,mid,as_of:new Date(Date.parse(asOf)).toISOString(),age_seconds:Math.max(0,Math.floor((Date.now()-Date.parse(asOf))/1000))};
}
async function handleVenueFx(req:Request,env:Env,user:{sub:string},h:Headers,base:string,quote:string){
 const configured=[!!(env.FX_OANDA_API_TOKEN&&env.FX_OANDA_ACCOUNT_ID),!!env.FX_TWELVEDATA_API_KEY];if(!configured.some(Boolean))return json({status:"not_configured",required_secrets:["FX_OANDA_API_TOKEN","FX_OANDA_ACCOUNT_ID","FX_TWELVEDATA_API_KEY"],trading_eligible:false},503,h);
 const tasks:Promise<VenueQuote>[]=[];if(configured[0])tasks.push(oandaQuote(env,base,quote));if(configured[1])tasks.push(twelveDataQuote(env,base,quote));
 const settled=await Promise.allSettled(tasks),quotes=settled.flatMap((x:any)=>x.status==="fulfilled"?[x.value]:[]),errors=settled.flatMap((x:any)=>x.status==="rejected"?[{error:String(x.reason?.message||"provider_error").slice(0,100)}]:[]);
 if(!quotes.length)return json({status:"unavailable",base,quote,quotes:[],provider_errors:errors,trading_eligible:false},503,h);
 const mids=quotes.map(x=>x.mid),spread=quotes.length>1?Math.abs(mids[0]-mids[1])/((mids[0]+mids[1])/2):null,age=Math.max(...quotes.map(x=>x.age_seconds)),status=quotes.length<2?"single_venue":age>30?"stale":spread!==null&&spread>0.005?"venue_disagreement":"cross_checked";
 const record={base,quote,indicative_mid:quotes.sort((a,b)=>Date.parse(b.as_of)-Date.parse(a.as_of))[0].mid,venue_count:quotes.length,venue_spread_bps:spread===null?null:Number((spread*10000).toFixed(2)),max_quote_age_seconds:age,status,quotes,provider_errors:errors,trading_eligible:false,limitations:["Venue quotes are indicative and may be delayed or account-ineligible.","This endpoint does not provide a broker execution guarantee or order-routing capability.","Do not enable automated live trading from this reference endpoint."]};
 await env.DB.prepare("INSERT INTO audit_log(id,user_id,event_type,detail_json,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),user.sub,"fx_multi_venue_quote",JSON.stringify({base,quote,status,venue_count:quotes.length}),new Date().toISOString()).run().catch(()=>{});
 return json(record,200,h);
}
export async function handleFxApi(req:Request,env:Env,user:{sub:string},h:Headers):Promise<Response>{
 const u=new URL(req.url),base=currency(u.searchParams.get("base")||"USD"),quote=currency(u.searchParams.get("quote")||"EUR");
 if(req.method!=="GET"||!["/api/v1/markets/fx","/api/v1/markets/fx/venues"].includes(u.pathname))return json({detail:"Not found"},404,h);
 if(!valid(base)||!valid(quote)||base===quote)return json({detail:"base and quote must be different three-letter ISO currency codes"},422,h);\n if(u.pathname.endsWith("/venues"))return handleVenueFx(req,env,user,h,base,quote);
 const urls=["https://api.frankfurter.app/latest?from="+base+"&to="+quote,"https://open.er-api.com/v6/latest/"+base];
 const results=await Promise.allSettled([timedFetch(urls[0],"frankfurter",base,quote),timedFetch(urls[1],"open_er_api",base,quote)]);
 const quotes=results.flatMap((x:any)=>x.status==="fulfilled"?[x.value]:[]);
 if(!quotes.length)return json({status:"unavailable",base,quote,providers:results.map((x:any)=>x.status==="rejected"?{error:String(x.reason?.message||"provider_error").slice(0,100)}:x.value),trading_eligible:false},503,h);
 const freshest=[...quotes].sort((a,b)=>Date.parse(b.as_of)-Date.parse(a.as_of))[0],spread=quotes.length>1?Math.abs(quotes[0].rate-quotes[1].rate)/((quotes[0].rate+quotes[1].rate)/2):null;
 const fresh=quotes.every(x=>x.age_seconds<=172800),agreement=spread===null||spread<=0.02;
 const status=quotes.length<2?"single_source":!fresh?"stale":!agreement?"provider_disagreement":"cross_checked";
 const record={base,quote,indicative_rate:freshest.rate,as_of:freshest.as_of,provider_count:quotes.length,provider_spread_bps:spread===null?null:Number((spread*10000).toFixed(2)),status,quotes,trading_eligible:false,limitations:["Daily/reference FX data, not executable bid/ask quotes.","Free public endpoints have no uptime or latency guarantee.","Not suitable for order placement, leverage, or automated live trading."]};
 await env.DB.prepare("INSERT INTO audit_log(id,user_id,event_type,detail_json,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),user.sub,"fx_reference_quote",JSON.stringify({base,quote,status,provider_count:quotes.length}),new Date().toISOString()).run().catch(()=>{});
 return json(record,200,h);
}
