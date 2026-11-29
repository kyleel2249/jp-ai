const test=require("node:test");
const assert=require("node:assert/strict");
const {fetchClosedCandles}=require("../.test-build/marketData.js");
const now=Date.now(),old=global.fetch;
const row=(open,o=100,h=101,l=99,c=100,v=5,close=open+59999)=>[open,o,h,l,c,v,close,"0","0","0","0","0"];
test("fetches closed Binance spot candles and converts timestamps to seconds",async()=>{
 let url="";global.fetch=async u=>{url=String(u);return new Response(JSON.stringify([row(now-180000),row(now-120000),row(now+60000)]));};
 try{const data=await fetchClosedCandles("crypto","BTCUSDT","1m",150);assert.equal(data.length,2);assert.equal(data[0][0],Math.floor((now-180000)/1000));assert.match(url,/api\.binance\.com\/api\/v3\/klines/);}
 finally{global.fetch=old;}
});
test("uses futures klines and passes the last processed candle start time",async()=>{
 let url="";global.fetch=async u=>{url=String(u);return new Response(JSON.stringify([row(now-60000)]));};
 try{await fetchClosedCandles("perpetual","BTCUSDT","1m",100,now-60000);assert.match(url,/fapi\.binance\.com\/fapi\/v1\/klines/);assert.match(url,/startTime=/);}
 finally{global.fetch=old;}
});
test("rejects unsupported assets, malformed symbols and unsafe limits",async()=>{
 await assert.rejects(()=>fetchClosedCandles("forex","EURUSD","1m"),/supports crypto/);
 await assert.rejects(()=>fetchClosedCandles("crypto","BTC/USDT","1m"),/Invalid market/);
 await assert.rejects(()=>fetchClosedCandles("crypto","BTCUSDT","1m",1001),/limit/);
});
