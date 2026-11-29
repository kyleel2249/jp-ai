const test=require("node:test");
const assert=require("node:assert/strict");
const {analyzeOrderFlow,validateTradeFreshness,classifyMarketRegime}=require("../.test-dist/orderbook.js");
const rows=(direction)=>Array.from({length:60},(_,i)=>{const c=100+(direction*i*.02);return [i*60000,String(c),String(c+.1),String(c-.1),String(c),String(10),i*60000+59999];});
test("computes order-book imbalance, wall detection, aggressor delta and aligned trend",()=>{
 const depth={bids:[["100","20"],["99.9","2"],["99.8","2"]],asks:[["100.1","1"],["100.2","1"],["100.3","1"]]};
 const trades=Array.from({length:100},(_,i)=>({p:String(100+i*.01),q:"2",m:false}));
 const result=analyzeOrderFlow("BTCUSDT",depth,trades,{"1m":rows(1),"5m":rows(1),"15m":rows(1)});
 assert.ok(result.imbalance.score>0);assert.ok(result.liquidity_walls.some(w=>w.side==="bid"));
 assert.ok(result.volume_delta.delta>0);assert.equal(result.trend.aligned,"bullish");
 assert.equal(result.risk.execution,"disabled");assert.equal(result.risk.engine_required,true);
});
test("does not qualify a signal when timeframes conflict",()=>{
 const depth={bids:[["100","20"]],asks:[["100.1","1"]]};
 const trades=Array.from({length:30},()=>({p:"100",q:"1",m:false}));
 const result=analyzeOrderFlow("BTCUSDT",depth,trades,{"1m":rows(1),"5m":rows(-1),"15m":rows(1)});
 assert.equal(result.signal.qualified,false);assert.equal(result.signal.side,"none");
});
test("rejects malformed symbol and insufficient market data",()=>{
 assert.throws(()=>analyzeOrderFlow("BTCUSDT",{},[],{}));
});

test("rejects stale or missing aggressor trade timestamps",()=>{
 assert.equal(validateTradeFreshness([{T:999000}],1000000),1000);
 assert.throws(()=>validateTradeFreshness([{T:900000}],1000000),/stale_market_data/);
 assert.throws(()=>validateTradeFreshness([{p:"1",q:"1"}],1000000),/market_timestamp_missing/);
});
test("wide spreads prevent signal qualification and crossed books are rejected",()=>{
 const wide={bids:[["100","20"]],asks:[["100.5","1"]]};
 const trades=Array.from({length:40},(_,i)=>({p:String(100+i*.01),q:"2",m:false}));
 const result=analyzeOrderFlow("BTCUSDT",wide,trades,{"1m":rows(1),"5m":rows(1),"15m":rows(1)});
 assert.ok(result.spread_bps>30);
 assert.equal(result.signal.qualified,false);
 assert.ok(result.signal.reasons.some(x=>x.includes("spread")));
 assert.throws(()=>analyzeOrderFlow("BTCUSDT",{bids:[["101","1"]],asks:[["100","1"]]},trades,{}),/Crossed or locked/);
});

test("market regime classifier distinguishes trend, compression and insufficient history",()=>{
 const rising=rows(1);
 const trend=classifyMarketRegime(rising);
 assert.equal(trend.state,"trending_bullish");
 const short=classifyMarketRegime(rising.slice(0,20));
 assert.equal(short.state,"insufficient_data");
 const compressed=Array.from({length:60},(_,i)=>{const close=100+i*.001;const width=i>=50?.001:.1;return [i,String(close),String(close+width),String(close-width),String(close),String(1),i+1];});
 assert.equal(classifyMarketRegime(compressed).state,"compression");
});

test("estimates visible-depth market impact and flags insufficient depth",()=>{
 const bids=Array.from({length:20},(_,i)=>[String(100-i*.01),"100"]);
 const asks=Array.from({length:20},(_,i)=>[String(100.1+i*.01),"100"]);
 const trades=Array.from({length:30},()=>({p:"100.05",q:"1",m:false}));
 const result=analyzeOrderFlow("BTCUSDT",{bids,asks},trades,{"1m":rows(1),"5m":rows(1),"15m":rows(1)});
 assert.equal(result.market_impact.sample_notional_usdt,10000);assert.deepEqual(result.market_impact.scenarios.map(x=>x.notional_usdt),[1000,10000,50000]);
 assert.equal(result.market_impact.buy.fully_filled,true);
 assert.equal(result.market_impact.sell.fully_filled,true);
 assert.ok(result.market_impact.estimated_round_trip_cost_bps>=result.spread_bps);
 const thin=analyzeOrderFlow("BTCUSDT",{bids:[["100","0.01"]],asks:[["100.1","0.01"]]},trades,{"1m":rows(1),"5m":rows(1),"15m":rows(1)});
 assert.equal(thin.market_impact.buy.fully_filled,false);
 assert.equal(thin.market_impact.estimated_round_trip_cost_bps,null);
});
