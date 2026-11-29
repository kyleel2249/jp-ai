const test=require("node:test");
const assert=require("node:assert/strict");
const {handlePaperApi}=require("../.test-dist/paper-api.js");
const {PaperEngine,makeInstrument,validateConfig}=require("../.test-dist/engine.js");
class Statement {
 constructor(db,sql){this.db=db;this.sql=sql;this.args=[];}
 bind(...args){this.args=args;return this;}
 async first(){return this.db.first(this.sql,this.args);}
 async all(){return this.db.all(this.sql,this.args);}
 async run(){return this.db.run(this.sql,this.args);}
}
class FakeD1 {
 constructor(){this.bots=[];this.trades=[];this.batches=[];this.keys=[];this.beforeNextUpdate=null;}
 prepare(sql){return new Statement(this,sql);}
 async batch(statements){const results=[];for(const s of statements)results.push(await this.run(s.sql,s.args));return results;}
 async first(sql,a){
  if(sql.startsWith("INSERT INTO rate_limits"))return {hits:1};
  if(sql.includes("COUNT(*) AS count FROM paper_bots"))return {count:this.bots.filter(x=>x.user_id===a[0]).length};
  if(sql.includes("FROM paper_bots WHERE id=? AND user_id=?"))return this.bots.find(x=>x.id===a[0]&&x.user_id===a[1])??null;
  if(sql.includes("FROM paper_idempotency"))return this.keys.find(x=>x.user_id===a[0]&&x.idempotency_key===a[1])??null;
  if(sql.includes("FROM paper_batches"))return this.batches.find(x=>x.bot_id===a[0]&&x.batch_id===a[1])??null;
  throw Error("Unhandled first SQL: "+sql);
 }
 async all(sql,a){
  if(sql.includes("FROM paper_bots WHERE user_id=?"))return {results:this.bots.filter(x=>x.user_id===a[0]&&(!sql.includes("json_extract")||x.status==="running"||JSON.parse(x.state_json).position!==null)).sort((x,y)=>y.created_at-x.created_at).slice(0,100)};
  if(sql.includes("FROM paper_trades"))return {results:this.trades.filter(x=>x.bot_id===a[0]&&x.user_id===a[1]).sort((x,y)=>y.closed_at-x.closed_at).slice(0,a[2])};
  throw Error("Unhandled all SQL: "+sql);
 }
 async run(sql,a){
  if(sql.startsWith("INSERT INTO paper_bots")){
   this.bots.push({id:a[0],user_id:a[1],name:a[2],symbol:a[3],asset_class:a[4],interval:a[5],status:a[6],config_json:a[7],costs_json:a[8],state_json:a[9],revision:a[10],last_error:a[11],last_checked_at:a[12],created_at:a[13]});return {meta:{changes:1}};
  }
  if(sql.startsWith("INSERT INTO paper_idempotency")){
   this.keys.push({user_id:a[0],idempotency_key:a[1],request_hash:a[2],response_json:a[3],created_at:a[4]});return {meta:{changes:1}};
  }
  if(sql.startsWith("UPDATE paper_bots")){
   if(this.beforeNextUpdate){const fn=this.beforeNextUpdate;this.beforeNextUpdate=null;fn(this);}
   const row=this.bots.find(x=>x.id===a[3]&&x.user_id===a[4]&&x.revision===a[5]);if(!row)return {meta:{changes:0}};
   if(sql.includes("status='running'"))row.status="running";
   if(sql.includes("status='stopped'"))row.status="stopped";
   row.state_json=a[0];row.revision++;row.last_checked_at=a[1];row.mutation_id=a[2];row.last_error=null;return {meta:{changes:1}};
  }
  if(sql.startsWith("INSERT INTO paper_trades")){
   const row=this.bots.find(x=>x.id===a[5]&&x.revision===a[6]&&x.mutation_id===a[7]);if(!row)return {meta:{changes:0}};
   this.trades.push({id:a[0],bot_id:a[1],user_id:a[2],closed_at:a[3],data_json:a[4]});return {meta:{changes:1}};
  }
  if(sql.startsWith("INSERT INTO paper_batches")){
   const row=this.bots.find(x=>x.id===a[5]&&x.revision===a[6]&&x.mutation_id===a[7]);if(!row)return {meta:{changes:0}};
   this.batches.push({bot_id:a[0],batch_id:a[1],request_hash:a[2],response_json:a[3],created_at:a[4]});return {meta:{changes:1}};
  }
  if(sql.startsWith("DELETE FROM paper_bots")){
   const index=this.bots.findIndex(x=>x.id===a[0]&&x.user_id===a[1]&&x.revision===a[2]);if(index<0)return {meta:{changes:0}};
   this.bots.splice(index,1);return {meta:{changes:1}};
  }
  throw Error("Unhandled run SQL: "+sql);
 }
}
const T0=1767607200;
function req(path,method="GET",body,headers={}){return new Request("https://unit.test/api/v1/trading"+path,{method,headers:{"content-type":"application/json",...headers},body:body===undefined?undefined:JSON.stringify(body)});}
async function call(db,user,path,method,body,headers){return handlePaperApi(req(path,method,body,headers),{DB:db,PAPER_TRADING_ENABLED:"true"},{sub:user},new Headers());}
test("authenticated owner-scoped paper bot lifecycle persists state and trade ledger idempotently",async()=>{
 const db=new FakeD1(),owner="owner-1",other="owner-2";
 const body={name:"Safety test",symbol:"BTCUSDT",asset_class:"perpetual",interval:"1m",feed:"push",config:{leverage:5,partial_r:0,break_even_r:0,trail_atr:0},cost_overrides:{fee_bps:0,spread_bps:0,slippage_bps:0,funding_bps_8h:0}};
 const key={"Idempotency-Key":"create-safety-0001"};
 let r=await call(db,owner,"/bots","POST",body,key);assert.equal(r.status,201);const created=await r.json();assert.equal(created.status,"stopped");assert.equal(created.mode,"paper");
 r=await call(db,owner,"/bots","POST",body,key);assert.equal(r.status,200);assert.equal((await r.json()).id,created.id);assert.equal(db.bots.length,1);
 r=await call(db,other,"/bots/"+created.id);assert.equal(r.status,404);
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",{batch_id:"before-start-01",candles:[[T0,100,100,100,100,1]]});assert.equal(r.status,409);
 r=await call(db,owner,"/bots/"+created.id+"/start","POST");assert.equal(r.status,200);assert.equal((await r.json()).status,"running");
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",{batch_id:"not-warm-0001",candles:[[T0,100,100,100,100,1]]});assert.equal(r.status,409);
 const warmup=Array.from({length:60},(_,i)=>[T0+i*60,100,100,100,100,1]);
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",{batch_id:"warmup-batch-01",warmup:true,candles:warmup});assert.equal(r.status,200);assert.equal((await r.json()).processed,0);
 const row=db.bots[0],state=JSON.parse(row.state_json);state.position={side:1,qty:1,initial_qty:1,entry:100,stop:99,distance:1,target:102,risk_usd:1,realised:0,exit_value:0,opened_at:T0+59*60,bars:0,partial_done:false,strategies:["momentum_pullback"]};row.state_json=JSON.stringify(state);assert.doesNotThrow(()=>new PaperEngine(makeInstrument("BTCUSDT","perpetual",body.cost_overrides),validateConfig(body.config),60,state));
 const second={batch_id:"stop-batch-0001",candles:[[T0+60*60,100,100.2,98,98,1]]};
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",second);assert.equal(r.status,200);const result=await r.json();assert.equal(result.processed,1);assert.equal(result.bot.position,null);assert.equal(result.bot.trade_count,1);assert.equal(db.trades.length,1);
 const revision=db.bots[0].revision;
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",second);assert.equal(r.status,200);assert.deepEqual(await r.json(),result);assert.equal(db.bots[0].revision,revision);assert.equal(db.trades.length,1);
 r=await call(db,owner,"/bots/"+created.id+"/candles","POST",{...second,candles:[[T0+60*60,100,101,99,100,1]]});assert.equal(r.status,409);
 r=await call(db,other,"/bots/"+created.id+"/stop","POST");assert.equal(r.status,404);
 r=await call(db,owner,"/bots/"+created.id+"/stop","POST");assert.equal(r.status,200);assert.equal((await r.json()).status,"stopped");
 r=await call(db,owner,"/bots/"+created.id,"DELETE");assert.equal(r.status,204);assert.equal(db.bots.length,0);
});
test("configuration and malformed candle requests fail closed",async()=>{
 const invalidInterval=await call(new FakeD1(),"u","/bots","POST",{name:"bad",symbol:"BTCUSDT",asset_class:"perpetual",interval:"constructor"});
 assert.equal(invalidInterval.status,422);
 const db=new FakeD1();
 let r=await call(db,"u","/bots","POST",{name:"bad",symbol:"BTCUSDT",asset_class:"perpetual",config:{risk_per_trade_pct:50}});
 assert.equal(r.status,422);
 const good={name:"valid",symbol:"BTCUSDT",asset_class:"perpetual"};
 r=await call(db,"u","/bots","POST",good);const bot=await r.json();
 await call(db,"u","/bots/"+bot.id+"/start","POST");
 r=await call(db,"u","/bots/"+bot.id+"/candles","POST",{batch_id:"invalid-candle-01",candles:[[1,1,0,1,1,1]]});
 assert.equal(r.status,422);
});

test("paper execution stays disabled unless the explicit safety gate is enabled",async()=>{
 const db=new FakeD1(),body={name:"Locked",symbol:"BTCUSDT",asset_class:"perpetual"};
 let r=await handlePaperApi(req("/bots","POST",body),{DB:db,PAPER_TRADING_ENABLED:"false"},{sub:"u"},new Headers());
 assert.equal(r.status,201);const bot=await r.json();
 r=await handlePaperApi(req("/bots/"+bot.id+"/start","POST"),{DB:db,PAPER_TRADING_ENABLED:"false"},{sub:"u"},new Headers());
 assert.equal(r.status,503);assert.equal(db.bots[0].status,"stopped");
});

test("concurrent state mutation cannot insert orphan or duplicate trades",async()=>{
 const db=new FakeD1(),body={name:"Race",symbol:"BTCUSDT",asset_class:"perpetual",config:{partial_r:0,break_even_r:0,trail_atr:0},cost_overrides:{fee_bps:0,spread_bps:0,slippage_bps:0,funding_bps_8h:0}};
 let r=await call(db,"u","/bots","POST",body);const bot=await r.json();
 await call(db,"u","/bots/"+bot.id+"/start","POST");
 const warmup=Array.from({length:60},(_,i)=>[T0+i*60,100,100,100,100,1]);
 await call(db,"u","/bots/"+bot.id+"/candles","POST",{batch_id:"race-warmup-01",warmup:true,candles:warmup});
 const row=db.bots[0],state=JSON.parse(row.state_json);state.pending={side:1,atr:1,strategies:["test"],ts:T0+59*60};row.state_json=JSON.stringify(state);
 db.beforeNextUpdate=(store)=>{store.bots[0].revision++;store.bots[0].mutation_id="other-request";};
 globalThis.__PAPER_API_TEST_DEBUG__=true;
 r=await call(db,"u","/bots/"+bot.id+"/candles","POST",{batch_id:"race-candle-01",candles:[[T0+3600,100,100.2,98,98,1]]});
 globalThis.__PAPER_API_TEST_DEBUG__=false;
 assert.equal(r.status,409);assert.equal(db.trades.length,0);assert.equal(db.batches.length,1);
});
test("global kill switch stops active paper bots",async()=>{
 const db=new FakeD1(),body={name:"Kill",symbol:"BTCUSDT",asset_class:"perpetual"};
 const r=await call(db,"u","/bots","POST",body),bot=await r.json();
 await call(db,"u","/bots/"+bot.id+"/start","POST");
 const stopped=await call(db,"u","/kill","POST");
 assert.equal(stopped.status,200);assert.equal((await stopped.json()).stopped,1);
 assert.equal(db.bots[0].status,"stopped");
});

test("backtest, walk-forward and multi-timeframe indicator APIs return bounded reports",async()=>{
 const db=new FakeD1(),oldFetch=global.fetch,now=Math.floor(Date.now()/60000)*60000;
 const marketRows=(limit,interval)=>{const step=Number(interval.replace("m",""))*60000;let price=100;const rows=[];
  for(let i=0;i<limit;i++){const openTime=now-(limit-i+2)*step,o=price,c=o+Math.sin(i/4)*.15+.02,h=Math.max(o,c)+.2,l=Math.min(o,c)-.2;rows.push([openTime,String(o),String(h),String(l),String(c),"20",openTime+step-1]);price=c;}return rows;};
 global.fetch=async url=>{const u=new URL(String(url)),limit=Number(u.searchParams.get("limit")||500),interval=u.searchParams.get("interval")||"1m";return new Response(JSON.stringify(marketRows(limit,interval)));};
 const body={symbol:"BTCUSDT",asset_class:"perpetual",interval:"1m",config:{leverage:5}};
 try{
  let invalid=await call(db,"u","/backtest","POST",{...body,interval:"1h",candles:Array.from({length:120},(_,i)=>[T0+i*60,100,101,99,100,10])});assert.equal(invalid.status,422);
  let r=await call(db,"u","/backtest","POST",{...body,limit:500});assert.equal(r.status,200);const bt=await r.json();assert.equal(bt.data.candles,500);assert.ok(bt.summary);assert.ok("fees_paid" in bt);
  r=await call(db,"u","/backtest","POST",{...body,limit:500,walk_forward:true});assert.equal(r.status,200);const wf=await r.json();assert.equal(wf.folds.length,3);assert.ok("average_out_of_sample_return_pct" in wf);
  r=await call(db,"u","/indicators/analyze","POST",{...body,risk_pct:.5});assert.equal(r.status,200);const report=await r.json();assert.equal(report.market.source,"binance");assert.equal(report.multi_timeframe.available_timeframes,3);assert.ok(report.pro_trader);assert.ok(report.pro_scalper);
 }finally{global.fetch=oldFetch;}
});

test("a data-gap halt requires an explicit reviewed reset before restarting",async()=>{
 const db=new FakeD1(),body={name:"Gap",symbol:"BTCUSDT",asset_class:"perpetual"};
 const r=await call(db,"u","/bots","POST",body),bot=await r.json(),row=db.bots[0],state=JSON.parse(row.state_json);
 state.halt="data_gap";row.state_json=JSON.stringify(state);row.status="running";
 let blocked=await call(db,"u","/bots/"+bot.id+"/start","POST",{});assert.equal(blocked.status,409);
 const reset=await call(db,"u","/bots/"+bot.id+"/start?reset_halt=true","POST",{});
 assert.equal(reset.status,200);assert.equal((await reset.json()).halt,null);
});
