import {DEFAULT_CONFIG,makeInstrument,newState,PaperEngine,parseCandle,validateConfig,type AssetClass,type BotConfig} from "./engine";

type Env={DB:D1Database;PAPER_TRADING_ENABLED?:string};
class InputError extends Error {}
type User={sub:string;email?:string};
const INTERVALS:Record<string,number>={"1m":60,"3m":180,"5m":300,"15m":900};
const ASSETS=["forex","crypto","stock","index","perpetual"];
const STRATEGIES=["momentum_pullback","vwap_reversion","range_breakout","pro_trader_confluence","pro_scalper_confluence"];
const json=(data:unknown,status=200,headers:Headers)=>new Response(JSON.stringify(data),{status,headers});
const parse=(s:string)=>{try{return JSON.parse(s);}catch{throw new Error("Stored trading data is corrupt");}};
async function digest(value:unknown){const bytes=new TextEncoder().encode(JSON.stringify(value));const hash=await crypto.subtle.digest("SHA-256",bytes);return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function object(value:any){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function response(status:number,data:unknown,headers:Headers){return json(data,status,headers);}
async function batch(db:D1Database,statements:any[]){return db.batch(statements.map(s=>db.prepare(s.sql).bind(...s.args)));}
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
  if(path==="/bots"&&method==="GET"){
   const rows=await db.prepare("SELECT * FROM paper_bots WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(uid).all<any>();
   return response(200,{items:(rows.results??[]).map(r=>view(r,parse(r.state_json),parse(r.config_json)))},headers);
  }
  if(path==="/bots"&&method==="POST"){
   const body=await bodyJson(request);
   if(!object(body)||typeof body.name!=="string"||!body.name.trim()||body.name.length>80||typeof body.symbol!=="string"||!ASSETS.includes(body.asset_class)||!INTERVALS[body.interval??"1m"]||body.feed&&body.feed!=="push")return response(422,{detail:"Invalid bot configuration; only on-demand push candles are supported"},headers);
   let cfg:BotConfig,inst;try{cfg=validateConfig(body.config??{});inst=makeInstrument(body.symbol,body.asset_class as AssetClass,body.cost_overrides??{});}catch(e){throw new InputError(e instanceof Error?e.message:"Invalid bot configuration");}const id=crypto.randomUUID(),key=request.headers.get("Idempotency-Key");
   if(key&&(!/^[A-Za-z0-9._:-]{8,128}$/.test(key)))return response(422,{detail:"Invalid Idempotency-Key"},headers);
   const requestHash=await digest(body);
   if(key){
    const old=await db.prepare("SELECT request_hash,response_json FROM paper_idempotency WHERE user_id=? AND idempotency_key=?").bind(uid,key).first<any>();
    if(old){if(old.request_hash!==requestHash)return response(409,{detail:"Idempotency key was already used for a different request"},headers);return response(200,parse(old.response_json),headers);}
   }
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
   if(engine.state.halt==="max_drawdown"&&body.reset_halt!==true)return response(409,{detail:"Maximum drawdown reached. Review results and explicitly reset the halt."},headers);
   if(body.reset_halt===true||url.searchParams.get("reset_halt")==="true")engine.resetHalt();engine.state.pending=null;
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
    for(const candle of candles)if(engine.step(candle))processed++;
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
  return response(500,{detail:"Internal server error"},headers);
 }
}
async function bodyJson(request:Request):Promise<any>{
 const text=await request.text();if(new TextEncoder().encode(text).length>256*1024)throw new Error("body_too_large");
 return text.trim()?JSON.parse(text):{};
}
