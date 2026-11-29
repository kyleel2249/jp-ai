type Env={DB:D1Database};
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
export async function handleFxApi(req:Request,env:Env,user:{sub:string},h:Headers):Promise<Response>{
 const u=new URL(req.url),base=currency(u.searchParams.get("base")||"USD"),quote=currency(u.searchParams.get("quote")||"EUR");
 if(req.method!=="GET"||u.pathname!=="/api/v1/markets/fx")return json({detail:"Not found"},404,h);
 if(!valid(base)||!valid(quote)||base===quote)return json({detail:"base and quote must be different three-letter ISO currency codes"},422,h);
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
