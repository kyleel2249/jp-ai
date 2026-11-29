const test = require("node:test");
const assert = require("node:assert/strict");
const {PaperEngine,DEFAULT_CONFIG,validateConfig,makeInstrument,parseCandle,newState,processCandles,sessionOpen,analyzeIndicators}=require("../.test-dist/engine.js");
const T0=1767607200;
const free=(symbol="BTCUSDT",asset="perpetual",extra={})=>makeInstrument(symbol,asset,{fee_bps:0,spread_bps:0,slippage_bps:0,funding_bps_8h:0,...extra});
const bar=(i,o=100,h=o,low=o,c=o,vol=10)=>[T0+i*60,o,h,low,c,vol];
function opened(side=1,config={}) {
 const cfg=validateConfig({...DEFAULT_CONFIG,partial_r:0,break_even_r:0,trail_atr:0,target_r:2,...config});
 const e=new PaperEngine(free(),cfg,60);
 e.step(bar(0),false);e.state.pending={side,atr:1,strategies:["test"],ts:T0};
 e.step(bar(1,100,100.2,99.8,100),false);
 assert.ok(e.state.position);return e;
}
test("rejects malformed candles and unsafe configurations",()=>{
 assert.throws(()=>makeInstrument("BTCUSDT","unknown"),/Unknown asset class/);
 for(const c of [[0,1,1,1,1,1],[1,1,.5,1,1,1],[1,NaN,2,1,1,1],[1,1,1,1,1,-1],[1,1,1]])assert.throws(()=>parseCandle(c));
 assert.throws(()=>validateConfig({risk_per_trade_pct:50}));
 assert.throws(()=>validateConfig({leverage:500}));
 assert.throws(()=>validateConfig({strategies:["martingale"]}));
 assert.throws(()=>validateConfig({min_votes:3,strategies:["range_breakout"]}));
 assert.throws(()=>makeInstrument("BTCEUR","crypto"));
});
test("fills signals at next candle open and applies deterministic risk sizing",()=>{
 const e=opened(1,{leverage:20});
 assert.equal(e.state.position.entry,100);
 e.step(bar(2,100,100,98,98.2),false);
 assert.equal(e.closed[0].reason,"stop");
 assert.ok(Math.abs(e.closed[0].net_pnl+50)<1);
 assert.ok(Math.abs(e.closed[0].r_multiple+1)<.02);
});
test("stop wins if stop and target are touched in same candle",()=>{
 const e=opened();e.step(bar(2,100,104,98,101),false);
 assert.equal(e.closed[0].reason,"stop");
});
test("gap through stop executes at worse open",()=>{
 const e=opened();e.step(bar(2,96,96.5,95.5,96),false);
 assert.equal(e.closed[0].reason,"stop_gap");assert.ok(e.closed[0].r_multiple < -2);
});
test("long and short targets close correctly",()=>{
 for(const side of [1,-1]){const e=opened(side);e.step(side>0?bar(2,100,103.5,99.9,103.2):bar(2,100,100.1,96.5,96.8),false);assert.equal(e.closed[0].reason,"target");assert.ok(Math.abs(e.closed[0].r_multiple-2)<.001);}
});
test("partial close moves stop to entry and trailing stop never loosens",()=>{
 const e=opened(1,{partial_r:1,target_r:3,leverage:20});
 e.step(bar(2,100,101.7,99.9,101.5),false);
 assert.ok(e.state.position.qty<e.state.position.initial_qty);
 assert.equal(e.state.position.stop,e.state.position.entry);
 const f=opened(1,{partial_r:0,target_r:6,leverage:20}),stops=[];
 for(const [j,c] of [101.5,103,102.5,104].entries()){f.step(bar(j+2,c-.2,c+.1,c-.3,c),false);if(f.state.position)stops.push(f.state.position.stop);}
 assert.ok(stops.every((x,j)=>j===0||x>=stops[j-1]));
});
test("daily loss halts and drawdown halt requires deliberate reset",()=>{
 const d=opened(1,{max_daily_loss_pct:.4,risk_per_trade_pct:1,leverage:20});
 d.step(bar(2,100,100,99,99.1),false);assert.equal(d.state.halt,"daily_loss");
 d.step([T0+86400,99,99,99,99,1],false);assert.equal(d.state.halt,null);
 const x=opened(1,{max_drawdown_pct:1,risk_per_trade_pct:2,leverage:20,max_daily_loss_pct:10});
 x.step(bar(2,100,100,99,99),false);assert.equal(x.state.halt,"max_drawdown");
 x.step([T0+86400,99,99,99,99,1],false);assert.equal(x.state.halt,"max_drawdown");
 x.resetHalt();assert.equal(x.state.halt,null);
});
test("duplicate/out-of-order candles do not mutate state; stale signals are rejected",()=>{
 const e=opened(),before=JSON.stringify(e.state);
 assert.equal(e.step(bar(1),true),false);assert.equal(JSON.stringify(e.state),before);
 const s=new PaperEngine(free(),validateConfig(),60);s.step(bar(0),false);
 s.state.pending={side:1,atr:1,strategies:[],ts:T0};s.step(bar(30),false);
 assert.equal(s.state.position,null);assert.equal(s.state.rejections.stale_signal,1);
});
test("spot crypto cannot short and perpetual funding is charged at 8h boundary",()=>{
 const spot=free("BTCUSDT","crypto"),e=new PaperEngine(spot,validateConfig({leverage:1}),60);
 e.step(bar(0),false);e.state.pending={side:-1,atr:1,strategies:[],ts:T0};e.step(bar(1),false);
 assert.equal(e.state.position,null);assert.equal(e.state.rejections.short_not_allowed,1);
 const p=opened(1,{leverage:20,max_hold_bars:500}),funded=makeInstrument("BTCUSDT","perpetual",{fee_bps:0,spread_bps:0,slippage_bps:0,funding_bps_8h:10}),f=new PaperEngine(funded,validateConfig({leverage:20,max_hold_bars:500}),60);
 f.step(bar(0),false);f.state.pending={side:1,atr:1,strategies:[],ts:T0};f.step(bar(1),false);
 const balance=f.state.balance,boundary=(Math.floor(T0/28800)+1)*28800;
 f.step([boundary,100,100,100,100,1],false);assert.ok(f.state.balance<balance);
});
test("JSON persisted state resumes identically to uninterrupted execution",()=>{
 const candles=[];let price=100;let seed=7;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 for(let i=0;i<700;i++){const o=price,c=Math.max(1,price+Math.sin(i/90)*.08+(rnd()-.5)*.3),h=Math.max(o,c)+rnd()*.08,l=Math.min(o,c)-rnd()*.08;candles.push(bar(i,o,h,l,c,5+rnd()*25));price=c;}
 const cfg=validateConfig({leverage:5}),inst=free(),whole=new PaperEngine(inst,cfg,60);for(const c of candles)whole.step(c);
 let state=null,trades=[];
 for(let n=0;n<candles.length;n+=37){const part=new PaperEngine(inst,cfg,60,state);for(const c of candles.slice(n,n+37))part.step(c);state=JSON.parse(JSON.stringify(part.state));trades.push(...part.closed);}
 assert.deepEqual(state,JSON.parse(JSON.stringify(whole.state)));assert.deepEqual(trades,whole.closed);
});
test("candle batch processor returns deterministic updated state and closed trades",()=>{
 const cfg=validateConfig(),s=newState(cfg),rows=[bar(0),bar(1),bar(2)];
 const a=processCandles(free(),cfg,60,s,rows,false);assert.equal(a.processed,3);assert.equal(a.state.candles.length,3);
 const b=processCandles(free(),cfg,60,a.state,[rows[2]],false);assert.equal(b.processed,0);
});

test("time exit and consecutive-loss cooldown match risk policy",()=>{
 const timed=opened(1,{max_hold_bars:3});
 for(let i=2;i<=4;i++)timed.step(bar(i,100,100.2,99.8,100),false);
 assert.equal(timed.closed[0].reason,"time");
 const losing=opened(1,{max_consecutive_losses:1,cooldown_bars:9,leverage:20});
 losing.step(bar(2,100,100,98,98),false);
 assert.equal(losing.state.cooldown,9);
});
test("US equity positions flatten at the New York close",()=>{
 const lastMinute=T0+11*3600-60,inst=free("AAPL","stock"),e=new PaperEngine(inst,validateConfig(),60);
 e.step([lastMinute-120,100,100,100,100,1],false);
 e.state.pending={side:1,atr:1,strategies:[],ts:lastMinute-120};
 e.step([lastMinute,100,100.1,99.9,100,1],false);
 assert.equal(e.closed[0].reason,"session_close");
 assert.equal(e.state.pending,null);
});
test("market sessions and restored state validation fail closed",()=>{
 const saturday=T0+5*86400;
 assert.equal(sessionOpen(makeInstrument("BTCUSDT","crypto"),saturday),true);
 assert.equal(sessionOpen(makeInstrument("EURUSD","forex"),saturday),false);
 assert.equal(sessionOpen(makeInstrument("AAPL","stock"),T0),false);
 const cfg=validateConfig(),state=newState(cfg);state.balance=NaN;
 assert.throws(()=>new PaperEngine(free(),cfg,60,state),/Invalid persisted engine state/);
 const corrupt=newState(cfg);corrupt.candles=[[T0,100,99,100,100,1]];
 assert.throws(()=>new PaperEngine(free(),cfg,60,corrupt),/OHLCV/);
 const invalidPosition=newState(cfg);invalidPosition.candles=[bar(0)];invalidPosition.position={side:1,qty:1,initial_qty:1,entry:100,stop:101,distance:1,target:102,risk_usd:1,realised:0,exit_value:0,opened_at:T0,bars:1,partial_done:false,strategies:["momentum_pullback"]};
 assert.throws(()=>new PaperEngine(free(),cfg,60,invalidPosition),/Invalid persisted engine state/);
 const invalidPending=newState(cfg);invalidPending.candles=[bar(0)];invalidPending.pending={side:1,atr:1,strategies:["unknown"],ts:T0};
 assert.throws(()=>new PaperEngine(free(),cfg,60,invalidPending),/Invalid persisted engine state/);
});
test("equity and trade ledger reconcile after a forced flatten",()=>{
 const e=opened(1,{leverage:5});
 e.flatten("kill_switch");
 assert.equal(e.state.position,null);
 assert.equal(e.closed[0].reason,"kill_switch");
 const total=e.closed.reduce((sum,t)=>sum+t.net_pnl,0);
 assert.ok(Math.abs(e.state.balance-DEFAULT_CONFIG.starting_balance-total)<1e-8);
});

test("unobserved candle gaps flatten open positions at the first available open",()=>{
 const e=opened(1);e.step(bar(8,95,96,94,95),false);
 assert.equal(e.closed[0].reason,"data_gap");assert.equal(e.state.position,null);assert.equal(e.state.halt,"data_gap");
});

test("Pro Trader and Pro Scalper analysis uses closed candles and rejects weak data",()=>{
 let price=100;const candles=[];
 for(let i=0;i<120;i++){const o=price,c=o+.08+Math.sin(i/4)*.12,h=Math.max(o,c)+.15,l=Math.min(o,c)-.15;candles.push([T0+i*60,o,h,l,c,20+(i%7)]);price=c;}
 const report=analyzeIndicators(candles,.5);
 assert.equal(report.as_of,candles.at(-1)[0]);assert.ok(report.moving_averages.ema_50>0);
 assert.ok(["buy","sell","wait"].includes(report.pro_trader.signal));
 assert.ok(["buy","sell","wait"].includes(report.pro_scalper.signal));
 assert.equal(report.risk.risk_per_trade_pct,.5);
 assert.throws(()=>analyzeIndicators(candles.slice(0,59)),/60 closed candles/);
 assert.throws(()=>analyzeIndicators(Array.from({length:60},(_,i)=>[T0+i*60,100,100,100,100,1])),/ATR is zero/);
});
