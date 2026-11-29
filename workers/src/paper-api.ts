import {DEFAULT_CONFIG,makeInstrument,newState,PaperEngine,parseCandle,validateConfig,analyzeIndicators,type AssetClass,type BotConfig,type Candle} from "./engine";
import {fetchOrderFlow} from "./orderbook";

type Env={DB:D1Database;PAPER_TRADING_ENABLED?:string;ORDERBOOK_ENABLED?:string};
class InputError extends Error {}
type User={sub:string;email?:string};
const INTERVALS:Record<string,number>={"1m":60,"3m":180,"5m":300,"15m":900};
const isInterval=(value:unknown):value is keyof typeof INTERVALS=>typeof value==="string"&&Object.prototype.hasOwnProperty.call(INTERVALS,value);
const ASSETS=["forex","crypto","stock","index","perpetual"];
const STRATEGIES=["momentum_pullback","vwap_reversion","range_breakout","pro_trader_confluence","pro_scalper_confluence"];
const json=(data:unknown,status=200,headers:Headers)=>new Response(JSON.stringify(data),{status,headers});
const parse=(s:string)=>{try{return JSON.parse(s);}catch{throw new Error("Stored trading data is corrupt");}};
async function digest(value:unknown){const bytes=new TextEncoder().encode(JSON.stringify(value));const hash=await crypto.subtle.digest("SHA-256",bytes);return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function object(value:any){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function response(status:number,data:unknown,headers:Headers){return json(data,status,headers);}
async function batch(db:D1Database,statements:any[]){return db.batch(statements.map(s=>db.prepare(s.sql).bind(...s.args)));}
async function limited(env:Env,key:string,maximum:number){
 const now=Math.floor(Date.now()/1000),bucket=Math.floor(now/60)*60;
 const result=await env.DB.prepare(`INSERT INTO rate_limits (rate_key,window_start,hits) VALUES (?, ?, 1)
  ON CONFLICT(rate_key) DO UPDATE SET hits=CASE WHEN window_start=? THEN hits+1 ELSE 1 END,
  window_start=? RETURNING hits`).bind(key,bucket,bucket,bucket).first<{hits:number}>();
 return (result?.hits??maximum+1)>maximum;
}
function view(row:any,state:any,config:any){
 const last=state.candles.at(-1)??null;
 return {id:row.id,name:row.name,symbol:row.symbol,asset_class:row.asset_class,interval:row.interval,
  status:row.status,mode:"paper",feed:"push",config,balance:state.balance,equity:state.equity,
  return_pct:(state.equity/config.starting_balance-1)*100,trade_count:state.trade_count,
  trades_today:state.trades_today,fees_paid:state.fees_paid,halt:state.halt,rejections:state.rejections,
  position:state.position,pending:state.pending,candles_loaded:state.candles.length,warmup_required:60,
  last_price:last?.[4]??null,last_candle_at:last?.[0]??null,last_checked_at:row.last_checked_at??null,
  revision:row.revision,last_error:row.last_error??null};
}
async function owned(db:D1Database,id:string,userId:string){
 const row=await db.prepare("SELECT * FROM paper_bots WHERE id=? AND user_id=?").bind(id,userId).first<any>();
 return row??null;
}
function parseBatch(raw:any){
 if(!object(raw)||!Array.isArray(raw.candles)||raw.candles.length<1||raw.candles.length>1000)throw new InputError("candles must contain 1 to 1000 closed candles");
 let candles:any[];try{candles=raw.candles.map(parseCandle);}catch(e){throw new InputError(e instanceof Error?e.message:"Invalid candle");}
 for(let i=1;i<candles.length;i++)if(candles[i][0]<=candles[i-1][0])throw new InputError("Candles must be in strictly increasing time order");
 if(candles.at(-1)![0]>Math.floor(Date.now()/1000)+60)throw new InputError("Candle time is in the future");
 return candles;
}
function engineFor(row:any){const cfg=validateConfig(parse(row.config_json));const inst=makeInstrument(row.symbol,row.asset_class as AssetClass,parse(row.costs_json));const state=parse(row.state_json);return {cfg,inst,engine:new PaperEngine(inst,cfg,INTERVALS[row.interval],state)};}
async function insertTradeStatements(userId:string,botId:string,trades:any[],revision:number,mutationId:string){
 return trades.map(t=>({sql:"INSERT INTO paper_trades (id,bot_id,user_id,closed_at,data_json) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM paper_bots WHERE id=? AND revision=? AND mutation_id=?)",
  args:[crypto.randomUUID(),botId,userId,t.closed_at,JSON.stringify(t),botId,revision,mutationId]}));
}
export async function handlePaperApi(request:Request,env:Env,user:User,headers:Headers):Promise<Response>{
 const db=env.DB,url=new URL(request.url),path=url.pathname.replace(/^\/api\/v1\/trading/,"").replace(/\/$/,"")||"/",method=request.method,uid=user.sub;
 try{
  if(path==="/options"&&method==="GET")return response(200,{mode:"paper",live_trading_available:false,execution:env.PAPER_TRADING_ENABLED==="true"?"enabled-on-demand":"disabled-by-safety-gate",paper_trading_enabled:env.PAPER_TRADING_ENABLED==="true",automatic_data_enabled:false,mobile_market_feed_enabled:true,asset_classes:ASSETS,intervals:Object.keys(INTERVALS),strategies:STRATEGIES,defaults:DEFAULT_CONFIG},headers);
  if(path==="/backtest"&&method==="POST"){
   if(await limited(env,"backtest:"+uid,6))return response(429,{detail:"Too many backtests; try again shortly"},headers);
   const body=await bodyJson(request);let cfg:BotConfig,inst:any;
   const intervalName=body.interval??"1m";
   if(!Object.prototype.hasOwnProperty.call(INTERVALS,intervalName))throw new InputError("Unsupported backtest interval");
   try{cfg=validateConfig(body.config??{});inst=makeInstrument(body.symbol,body.asset_class as AssetClass,body.cost_overrides??{});}catch(e){throw new InputError(e instanceof Error?e.message:"Invalid market settings");}
   const limit=body.limit??500;if(!Number.isInteger(limit)||limit<200||limit>600)throw new InputError("Backtest limit must be between 200 and 600 candles");
   let candles:Candle[],source:string;
   if(body.candles!==undefined){candles=parseBatch({candles:body.candles});if(candles.length>600)throw new InputError("Backtest is limited to 600 candles");source="supplied";}
   else{candles=await fetchMarketCandles(inst,body.interval??"1m",limit);source="binance";}
   if(candles.length<120)throw new InputError("At least 120 closed candles are required for a backtest");
   const result=body.walk_forward===true?runWalkForward(inst,cfg,INTERVALS[intervalName],candles):runBacktest(inst,cfg,INTERVALS[intervalName],candles);
   return response(200,{...result,data:{source,candles:candles.length,from:candles[0][0],to:candles.at(-1)![0]},costs:inst},headers);
  }
  if(path==="/indicators/analyze"&&method==="POST"){
   const body=await bodyJson(request);let inst:any;
   try{inst=makeInstrument(body.symbol,body.asset_class as AssetClass,body.cost_overrides??{});}catch(e){throw new InputError(e instanceof Error?e.message:"Invalid market settings");}
   const interval=body.interval??"1m",risk=body.risk_pct??.5;if(!isInterval(interval)||typeof risk!=="number"||risk<=0||risk>2)throw new InputError("Invalid interval or risk percentage");
   let candles:Candle[],source:string;const timeframeData:Record<string,Candle[]>={};
   if(body.candles!==undefined){candles=parseBatch({candles:body.candles});if(candles.length<60)throw new InputError("At least 60 closed candles are required");source="supplied";}
   else{const timeframes=[...new Set([interval,"5m","15m"])];const results=await Promise.all(timeframes.map(tf=>fetchMarketCandles(inst,tf,300)));timeframes.forEach((tf,i)=>timeframeData[tf]=results[i]);candles=timeframeData[interval];source="binance";}
   if(body.timeframes&&object(body.timeframes))for(const [tf,raw] of Object.entries(body.timeframes)){if(!isInterval(tf))throw new InputError("Unsupported timeframe: "+tf);timeframeData[tf]=parseBatch({candles:raw}).slice(-300);}
   if(!timeframeData[interval])timeframeData[interval]=candles;
   const result=analyzeIndicators(candles,risk),confirmations:any={};
   for(const [tf,data] of Object.entries(timeframeData)){if(data.length<60)continue;const report=analyzeIndicators(data,risk);confirmations[tf]={trend:report.trend,pro_trader_signal:report.pro_trader.signal,pro_scalper_signal:report.pro_scalper.signal,pro_trader_score:report.pro_trader.score,pro_scalper_score:report.pro_scalper.score};}
   const aligned=Object.entries(confirmations).filter(([tf,r]:any)=>tf!==interval&&r.trend===result.trend&&result.trend!=="mixed").length;
   result.multi_timeframe={confirmations,aligned_timeframes:aligned,available_timeframes:Object.keys(confirmations).length,status:aligned>=1?"aligned":"mixed_or_insufficient"};
   return response(200,{...result,market:{symbol:inst.symbol,asset_class:inst.asset_class,interval,source,candles:candles.length}},headers);
  }
  if(path==="/bots"&&method==="GET"){
   const rows=await db.prepare("SELECT * FROM paper_bots WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(uid).all<any>();
   return response(200,{items:(rows.results??[]).map(r=>view(r,parse(r.state_json),parse(r.config_json)))},headers);
  }
  if(path==="/bots"&&method==="POST"){
   const body=await bodyJson(request);
   if(!object(body)||typeof body.name!=="string"||!body.name.trim()||body.name.length>80||typeof body.symbol!=="string"||!ASSETS.includes(body.asset_class)||!isInterval(body.interval??"1m")||body.feed&&body.feed!=="push")return response(422,{detail:"Invalid bot configuration; only on-demand push candles are supported"},headers);
   let cfg:BotConfig,inst;try{cfg=validateConfig(body.config??{});inst=makeInstrument(body.symbol,body.asset_class as AssetClass,body.cost_overrides??{});}catch(e){throw new InputError(e instanceof Error?e.message:"Invalid bot configuration");}const id=crypto.randomUUID(),key=request.headers.get("Idempotency-Key");
   if(key&&(!/^[A-Za-z0-9._:-]{8,128}$/.test(key)))return response(422,{detail:"Invalid Idempotency-Key"},headers);
   const requestHash=await digest(body);
   if(key){
    const old=await db.prepare("SELECT request_hash,response_json FROM paper_idempotency WHERE user_id=? AND idempotency_key=?").bind(uid,key).first<any>();
    if(old){if(old.request_hash!==requestHash)return response(409,{detail:"Idempotency key was already used for a different request"},headers);return response(200,parse(old.response_json),headers);}
   }
   const count=await db.prepare("SELECT COUNT(*) AS count FROM paper_bots WHERE user_id=?").bind(uid).first<any>();
   if((count?.count??0)>=20)return response(409,{detail:"Maximum of 20 paper bots per user reached"},headers);
   const state=newState(cfg),now=Math.floor(Date.now()/1000),row={id,user_id:uid,name:body.name.trim(),symbol:inst.symbol,asset_class:inst.asset_class,interval:body.interval??"1m",status:"stopped",config_json:JSON.stringify(cfg),costs_json:JSON.stringify(body.cost_overrides??{}),state_json:JSON.stringify(state),revision:0,last_error:null,last_checked_at:null,created_at:now};
   const result=view(row,state,cfg);
   const stmts:any[]=[{sql:"INSERT INTO paper_bots (id,user_id,name,symbol,asset_class,interval,status,config_json,costs_json,state_json,revision,last_error,last_checked_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    args:[id,uid,row.name,row.symbol,row.asset_class,row.interval,row.status,row.config_json,row.costs_json,row.state_json,0,null,null,now]}];
   if(key)stmts.push({sql:"INSERT INTO paper_idempotency (user_id,idempotency_key,request_hash,response_json,created_at) VALUES (?,?,?,?,?)",args:[uid,key,requestHash,JSON.stringify(result),now]});
   try{await batch(db,stmts);}catch(e){if(key){const old=await db.prepare("SELECT request_hash,response_json FROM paper_idempotency WHERE user_id=? AND idempotency_key=?").bind(uid,key).first<any>();if(old){if(old.request_hash!==requestHash)return response(409,{detail:"Idempotency key conflict"},headers);return response(200,parse(old.response_json),headers);}}throw e;}
   return response(201,result,headers);
  }
  if(path==="/kill"&&method==="POST"){
   const rows=await db.prepare("SELECT * FROM paper_bots WHERE user_id=? AND (status='running' OR json_extract(state_json,'$.position') IS NOT NULL) ORDER BY id LIMIT 100").bind(uid).all<any>();
   const stmts:any[]=[];const updateIndexes:number[]=[];
   for(const row of rows.results??[]){const {engine}=engineFor(row);engine.flatten("kill_switch");const next=Number(row.revision)+1,now=Math.floor(Date.now()/1000),mutationId=crypto.randomUUID();
    updateIndexes.push(stmts.length);
    stmts.push({sql:"UPDATE paper_bots SET status='stopped',state_json=?,revision=revision+1,last_checked_at=?,mutation_id=? WHERE id=? AND user_id=? AND revision=?",
     args:[JSON.stringify(engine.state),now,mutationId,row.id,uid,row.revision]});
    stmts.push(...await insertTradeStatements(uid,row.id,engine.closed,next,mutationId));
   }
   let count=0;if(stmts.length){const results=await batch(db,stmts);count=updateIndexes.filter(index=>results[index]?.meta.changes===1).length;}
   return response(200,{stopped:count},headers);
  }
  const match=path.match(/^\/bots\/([0-9a-f-]{36})(?:\/(start|stop|candles|trades))?$/i);
  if(!match)return response(404,{detail:"Not found"},headers);
  const [,id,action]=match,row=await owned(db,id,uid);
  if(!row)return response(404,{detail:"Bot not found"},headers);
  if(!action&&method==="GET")return response(200,view(row,parse(row.state_json),parse(row.config_json)),headers);
  if(action==="trades"&&method==="GET"){
   const limit=Math.max(1,Math.min(500,Number(url.searchParams.get("limit")??50)||50));
   const trades=await db.prepare("SELECT id,data_json FROM paper_trades WHERE bot_id=? AND user_id=? ORDER BY closed_at DESC LIMIT ?").bind(id,uid,limit).all<any>();
   return response(200,{items:(trades.results??[]).map(t=>({id:t.id,...parse(t.data_json)}))},headers);
  }
  if(action==="start"&&method==="POST"){
   if(env.PAPER_TRADING_ENABLED!=="true")return response(503,{detail:"Paper execution is disabled by the safety gate"},headers);
   const {cfg,engine}=engineFor(row),body=await bodyJson(request);
   const resetRequested=body.reset_halt===true||url.searchParams.get("reset_halt")==="true";
   if((engine.state.halt==="max_drawdown"||engine.state.halt==="data_gap")&&!resetRequested)return response(409,{detail:"Safety halt active. Review results and explicitly reset the halt."},headers);
   if(resetRequested)engine.resetHalt();engine.state.pending=null;
   const next=Number(row.revision)+1,now=Math.floor(Date.now()/1000),mutationId=crypto.randomUUID();
   const res=await db.prepare("UPDATE paper_bots SET status='running',state_json=?,revision=revision+1,last_error=NULL,last_checked_at=?,mutation_id=? WHERE id=? AND user_id=? AND revision=?")
    .bind(JSON.stringify(engine.state),now,mutationId,id,uid,row.revision).run();
   if(res.meta.changes!==1)return response(409,{detail:"Bot changed concurrently; reload and retry"},headers);
   const fresh=await owned(db,id,uid);return response(200,view(fresh,engine.state,cfg),headers);
  }
  if(action==="stop"&&method==="POST"){
   const {cfg,engine}=engineFor(row);engine.flatten("stopped_by_user");const next=Number(row.revision)+1,now=Math.floor(Date.now()/1000),mutationId=crypto.randomUUID();
   const stmts:any[]=[{sql:"UPDATE paper_bots SET status='stopped',state_json=?,revision=revision+1,last_checked_at=?,mutation_id=? WHERE id=? AND user_id=? AND revision=?",args:[JSON.stringify(engine.state),now,mutationId,id,uid,row.revision]},...await insertTradeStatements(uid,id,engine.closed,next,mutationId)];
   const result=await batch(db,stmts);if(result[0].meta.changes!==1)return response(409,{detail:"Bot changed concurrently; reload and retry"},headers);
   const fresh=await owned(db,id,uid);return response(200,view(fresh,engine.state,cfg),headers);
  }
  if(!action&&method==="DELETE") {
   if(row.status==="running")return response(409,{detail:"Stop the bot before deleting it"},headers);
   const deleted=await db.prepare("DELETE FROM paper_bots WHERE id=? AND user_id=? AND revision=?").bind(id,uid,row.revision).run();
   if(deleted.meta.changes!==1)return response(409,{detail:"Bot changed concurrently; reload and retry"},headers);
   return new Response(null,{status:204,headers});
  }
  if(action==="candles"&&method==="POST"){
   if(env.PAPER_TRADING_ENABLED!=="true")return response(503,{detail:"Paper execution is disabled by the safety gate"},headers);
   if(row.status!=="running")return response(409,{detail:"Start the paper bot before submitting candles"},headers);
   const body=await bodyJson(request),candles=parseBatch(body),batchId=body.batch_id??request.headers.get("Idempotency-Key");
   if(body.warmup!==true&&candles.length>100)return response(422,{detail:"Execution batches are limited to 100 candles"},headers);
   if(typeof batchId!=="string"||!/^[A-Za-z0-9._:-]{8,128}$/.test(batchId))return response(422,{detail:"A stable batch_id (8-128 characters) is required for safe retries"},headers);
   const hash=await digest({candles});
   const old=await db.prepare("SELECT request_hash,response_json FROM paper_batches WHERE bot_id=? AND batch_id=?").bind(id,batchId).first<any>();
   if(old){if(old.request_hash!==hash)return response(409,{detail:"Batch id was already used with different candles"},headers);return response(200,parse(old.response_json),headers);}
   const {cfg,engine}=engineFor(row);let processed=0;
   if(body.warmup===true){
    if(engine.state.candles.length>=60||engine.state.position||engine.state.pending)return response(409,{detail:"Warm-up is allowed only before paper execution and until 60 candles are loaded"},headers);
    if(candles.length>150)return response(422,{detail:"Warm-up batches are limited to 150 candles"},headers);
    engine.warmUp(candles);
   }else{
    if(engine.state.candles.length<60)return response(409,{detail:"Load at least 60 closed candles using warmup:true before execution"},headers);
    const orderMarket=row.asset_class==="perpetual"?"perpetual":row.asset_class==="crypto"?"crypto":null;
    const orderFlow=env.ORDERBOOK_ENABLED==="true"&&orderMarket?await fetchOrderFlow(row.symbol,orderMarket):undefined;
    for(let index=0;index<candles.length;index++){
     const gate=orderFlow?(index===candles.length-1?orderFlow:null):undefined;
     if(engine.step(candles[index],true,gate))processed++;
    }
   }
   const next=Number(row.revision)+1,now=Math.floor(Date.now()/1000),mutationId=crypto.randomUUID(),botView=view({...row,revision:next,last_checked_at:now},engine.state,cfg),resultBody={processed,bot:botView};
   const stmts:any[]=[
    {sql:"UPDATE paper_bots SET state_json=?,revision=revision+1,last_checked_at=?,last_error=NULL,mutation_id=? WHERE id=? AND user_id=? AND revision=?",args:[JSON.stringify(engine.state),now,mutationId,id,uid,row.revision]},
    ...await insertTradeStatements(uid,id,engine.closed,next,mutationId),
    {sql:"INSERT INTO paper_batches (bot_id,batch_id,request_hash,response_json,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM paper_bots WHERE id=? AND revision=? AND mutation_id=?)",args:[id,batchId,hash,JSON.stringify(resultBody),now,id,next,mutationId]}
   ];
   const result=await batch(db,stmts);
   if(result[0].meta.changes!==1){const prior=await db.prepare("SELECT request_hash,response_json FROM paper_batches WHERE bot_id=? AND batch_id=?").bind(id,batchId).first<any>();if(prior&&prior.request_hash===hash)return response(200,parse(prior.response_json),headers);return response(409,{detail:"Bot changed concurrently; retry with the same batch_id"},headers);}
   return response(200,resultBody,headers);
  }
  return response(405,{detail:"Method not allowed"},headers);
 }catch(e){
  const message=e instanceof Error?e.message:"";
  if(message==="body_too_large")return response(413,{detail:"Request body too large"},headers);
  if(e instanceof SyntaxError)return response(400,{detail:"Invalid JSON"},headers);
  if(e instanceof InputError)return response(422,{detail:e.message},headers);
  if(message==="market_unavailable"||message==="identity_unavailable")return response(503,{detail:"Market data is temporarily unavailable"},headers);
  return response(500,{detail:"Internal server error"},headers);
 }
}

async function fetchMarketCandles(inst:ReturnType<typeof makeInstrument>,interval:string,limit:number):Promise<Candle[]>{
 if(inst.asset_class!=="crypto"&&inst.asset_class!=="perpetual")throw new InputError("Free on-demand market data currently supports crypto spot and perpetual futures only");
 const host=inst.asset_class==="perpetual"?"https://fapi.binance.com/fapi/v1/klines":"https://api.binance.com/api/v3/klines";
 const query=new URLSearchParams({symbol:inst.symbol,interval,limit:String(limit)});
 let response:Response;
 try{response=await fetch(host+"?"+query.toString());}catch{throw new Error("market_unavailable");}
 if(!response.ok&&inst.asset_class==="crypto"){
  try{response=await fetch("https://data-api.binance.vision/api/v3/klines?"+query.toString());}catch{throw new Error("market_unavailable");}
 }
 if(!response.ok)throw new Error("market_unavailable");
 const rows=await response.json() as any;
 if(!Array.isArray(rows))throw new Error("market_unavailable");
 const now=Date.now(),candles:Candle[]=[];
 for(const row of rows){if(!Array.isArray(row)||row.length<7)continue;const open=Number(row[0]),closeTime=Number(row[6]);if(!Number.isFinite(closeTime)||closeTime>=now)continue;
  const candle=parseCandle([Math.floor(open/1000),row[1],row[2],row[3],row[4],row[5]]);
  if(candles.length&&candle[0]<=candles[candles.length-1][0])continue;candles.push(candle);
 }
 return candles;
}
function summariseTrades(trades:any[],equity:number[],starting:number){
 const wins=trades.filter(t=>t.net_pnl>0).map(t=>t.net_pnl),losses=trades.filter(t=>t.net_pnl<=0).map(t=>-t.net_pnl),returns=trades.map(t=>t.r_multiple);
 let peak=starting,drawdown=0;for(const value of equity){peak=Math.max(peak,value);drawdown=Math.max(drawdown,(1-value/peak)*100);}
 const count=returns.length,mean=count?returns.reduce((a,b)=>a+b,0)/count:0;
 const spread=count>1?Math.sqrt(returns.reduce((a,v)=>a+(v-mean)**2,0)/(count-1)):0;
 const final=equity.at(-1)??starting;
 return {trades:count,win_rate_pct:count?100*wins.length/count:0,net_pnl:final-starting,return_pct:(final/starting-1)*100,
  profit_factor:losses.reduce((a,b)=>a+b,0)>0?wins.reduce((a,b)=>a+b,0)/losses.reduce((a,b)=>a+b,0):null,
  expectancy_r:mean,trade_sharpe:spread?mean/spread:null,max_drawdown_pct:drawdown,enough_trades:count>=30};
}
function runBacktest(inst:any,cfg:BotConfig,interval:number,candles:Candle[],history:Candle[]=[],simulate=true){
 const engine=new PaperEngine(inst,cfg,interval);engine.warmUp(history);const equity:number[]=[];
 for(const candle of candles)if(engine.step(candle))equity.push(engine.state.equity);
 engine.flatten("end_of_test");if(equity.length)equity[equity.length-1]=engine.state.equity;
 const stride=Math.max(1,Math.floor(equity.length/200));
 const result:any={summary:summariseTrades(engine.closed,equity,cfg.starting_balance),fees_paid:engine.state.fees_paid,
  halt:engine.state.halt,rejections:engine.state.rejections,trades:engine.closed.slice(-100),equity_curve:equity.filter((_,i)=>i%stride===0),
  warning:"Simulated results. Past performance does not predict future results."};
 if(simulate&&engine.closed.length>=5){
  let seed=7;const random=()=>{seed=(seed*16807)%2147483647;return(seed-1)/2147483646;};
  const pnl=engine.closed.map(t=>t.net_pnl),finals:number[]=[],drawdowns:number[]=[];
  for(let run=0;run<200;run++){let value=cfg.starting_balance,peak=value,worst=0;for(let j=0;j<pnl.length;j++){value+=pnl[Math.floor(random()*pnl.length)];peak=Math.max(peak,value);worst=Math.max(worst,(1-value/peak)*100);}finals.push(value-cfg.starting_balance);drawdowns.push(worst);}
  finals.sort((a,b)=>a-b);drawdowns.sort((a,b)=>a-b);
  result.monte_carlo={runs:200,loss_probability_pct:100*finals.filter(x=>x<0).length/200,net_pnl_p5:finals[10],net_pnl_median:finals[100],max_drawdown_pct_p95:drawdowns[190]};
 }else result.monte_carlo=null;
 return result;
}
function runWalkForward(inst:any,cfg:BotConfig,interval:number,candles:Candle[]){
 const folds=3,block=Math.floor(candles.length/(folds+1));
 if(block<120)throw new InputError("Walk-forward needs at least 480 candles");
 const grid=[[1,1.2],[1.5,1.6],[2.2,2.4]],results:any[]=[];
 for(let index=0;index<folds;index++){
  const train=candles.slice(0,(index+1)*block),test=candles.slice((index+1)*block,(index+2)*block);
  let best=[cfg.stop_atr,cfg.target_r],bestScore=-Infinity;
  for(const [stop,target] of grid){const trial=validateConfig({...cfg,stop_atr:stop,target_r:target}),score=runBacktest(inst,trial,interval,train,[],false).summary;
   const value=score.trades<5?-Infinity:score.return_pct-.5*score.max_drawdown_pct;
   if(value>bestScore){bestScore=value;best=[stop,target];}}
  const chosen=validateConfig({...cfg,stop_atr:best[0],target_r:best[1]});
  const outcome=runBacktest(inst,chosen,interval,test,train,false);
  results.push({fold:index+1,stop_atr:best[0],target_r:best[1],out_of_sample:outcome.summary});
 }
 const returns=results.map(r=>r.out_of_sample.return_pct);
 return {folds:results,average_out_of_sample_return_pct:returns.reduce((a,b)=>a+b,0)/returns.length,
  profitable_folds:returns.filter(r=>r>0).length,warning:"Simulated results. Past performance does not predict future results. Free-tier walk-forward uses a compact three-setting parameter grid."};
}

async function bodyJson(request:Request):Promise<any>{
 const text=await request.text();if(new TextEncoder().encode(text).length>256*1024)throw new Error("body_too_large");
 return text.trim()?JSON.parse(text):{};
}
