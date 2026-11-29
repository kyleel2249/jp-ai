export type DepthLevel = [string, string];
export type AggTrade = { p: string; q: string; m: boolean; T?: number };
export type CandleRow = [number,string,string,string,string,string,number];
export type MarketImpactSide = { requested_notional_usdt:number; filled_notional_usdt:number; vwap:number|null; impact_bps:number|null; fully_filled:boolean };
export type OrderFlowSnapshot = {
  symbol: string; observed_at: number; source: string; spread_bps:number; market_impact?:{sample_notional_usdt:number;buy:MarketImpactSide;sell:MarketImpactSide;estimated_round_trip_cost_bps:number|null;scenarios:Array<{notional_usdt:number;buy:MarketImpactSide;sell:MarketImpactSide;estimated_round_trip_cost_bps:number|null}>;method:"visible_top20_levels";warning:string}; data_quality?:{latest_trade_age_ms:number;stale_after_ms:number;status:"fresh"};
  imbalance: { bid_notional: number; ask_notional: number; ratio: number; score: number };
  liquidity_walls: { side: "bid"|"ask"; price: number; notional: number; multiple_of_median: number }[];
  volume_delta: { buy_initiated: number; sell_initiated: number; delta: number; delta_pct: number };
  absorption: { side: "buy"|"sell"|null; strength: number; explanation: string };
  rejection: { side: "bullish"|"bearish"|null; detected: boolean; explanation: string };
  trend: { intervals: Record<string,"bullish"|"bearish"|"neutral">; aligned: "bullish"|"bearish"|"mixed"|"neutral" };
  regime: { state: "trending_bullish"|"trending_bearish"|"range"|"high_volatility"|"compression"|"transition"|"insufficient_data"; efficiency_ratio: number; volatility_ratio: number; atr_pct: number; explanation: string };
  signal: { side: "long"|"short"|"none"; confidence: number; qualified: boolean; reasons: string[] };
  risk: { engine_required: true; risk_per_trade_pct: number; max_daily_loss_pct: number; max_drawdown_pct: number; execution: "disabled"; note: string };
};
const num = (v: unknown) => { const n=Number(v); if(!Number.isFinite(n)||n<0) throw new Error("Invalid exchange market data"); return n; };
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
async function getJson(url:string):Promise<any>{
  let r:Response; try { r=await fetch(url,{headers:{"accept":"application/json"},cf:{cacheTtl:0}} as RequestInit); }
  catch { throw new Error("market_unavailable"); }
  if(!r.ok) throw new Error("market_unavailable");
  return r.json();
}
export function classifyMarketRegime(rows:CandleRow[]) {
  const valid=rows.filter(r=>Array.isArray(r)&&r.length>=6).slice(-60);
  if(valid.length<40)return {state:"insufficient_data" as const,efficiency_ratio:0,volatility_ratio:0,atr_pct:0,explanation:"At least 40 closed candles are required for regime classification."};
  const closes=valid.map(r=>num(r[4])),ranges=valid.map(r=>num(r[2])-num(r[3]));
  const changes=closes.slice(1).map((x,i)=>Math.abs(x-closes[i]));
  const efficiency=changes.reduce((a,b)=>a+b,0)>0?Math.abs(closes.at(-1)!-closes[0])/changes.reduce((a,b)=>a+b,0):0;
  const recent=ranges.slice(-10),baseline=ranges.slice(-40,-10).sort((a,b)=>a-b);
  const recentAtr=recent.reduce((a,b)=>a+b,0)/recent.length;
  const baselineAtr=baseline[Math.floor(baseline.length/2)]||recentAtr;
  const volatilityRatio=baselineAtr>0?recentAtr/baselineAtr:1;
  const atrPct=closes.at(-1)!>0?recentAtr/closes.at(-1)!*100:0;
  const direction=closes.at(-1)!>closes[0]?"bullish":closes.at(-1)!<closes[0]?"bearish":"flat";
  const state=volatilityRatio>=1.8?"high_volatility" as const:volatilityRatio<=.55?"compression" as const:efficiency>=.55&&direction==="bullish"?"trending_bullish" as const:efficiency>=.55&&direction==="bearish"?"trending_bearish" as const:efficiency<=.25?"range" as const:"transition" as const;
  const explanation=state==="high_volatility"?"Recent average candle range is at least 1.8 times its baseline.":state==="compression"?"Recent average candle range is below 55% of its baseline.":state==="trending_bullish"?"Directional efficiency and net price movement indicate an upward trend.":state==="trending_bearish"?"Directional efficiency and net price movement indicate a downward trend.":state==="range"?"Price movement is comparatively mean-reverting with low directional efficiency.":"Market structure is transitional; no strong regime dominates.";
  return {state,efficiency_ratio:Number(efficiency.toFixed(4)),volatility_ratio:Number(volatilityRatio.toFixed(4)),atr_pct:Number(atrPct.toFixed(4)),explanation};
}
function trend(rows:CandleRow[]):"bullish"|"bearish"|"neutral"{
  const c=rows.map(r=>num(r[4])); if(c.length<30)return "neutral";
  const ema=(n:number)=>{let v=c[0],a=2/(n+1);for(const x of c.slice(1))v+=a*(x-v);return v;};
  const fast=ema(9),slow=ema(21),last=c.at(-1)!;
  return fast>slow&&last>slow?"bullish":fast<slow&&last<slow?"bearish":"neutral";
}
function estimateMarketImpact(levels:{price:number;qty:number}[],side:"buy"|"sell",mid:number,notional:number):MarketImpactSide{
 const targetQty=notional/mid;let remaining=targetQty,filledQty=0,filledNotional=0;
 for(const level of levels){if(remaining<=0)break;const qty=Math.min(remaining,level.qty);filledQty+=qty;filledNotional+=qty*level.price;remaining-=qty;}
 const vwap=filledQty>0?filledNotional/filledQty:null,fullyFilled=remaining<=Math.max(1e-12,targetQty*1e-9);
 const impact=vwap===null?null:(side==="buy"?(vwap-mid)/mid:(mid-vwap)/mid)*10000;
 return {requested_notional_usdt:notional,filled_notional_usdt:Number(filledNotional.toFixed(4)),vwap:vwap===null?null:Number(vwap.toFixed(8)),impact_bps:impact===null?null:Number(Math.max(0,impact).toFixed(3)),fully_filled:fullyFilled};
}
export function analyzeOrderFlow(symbol:string, depth:any, trades:any[], candles:Record<string,CandleRow[]>):OrderFlowSnapshot {
  const bids=(depth.bids as DepthLevel[]).slice(0,20).map(([p,q])=>({price:num(p),qty:num(q)}));
  const asks=(depth.asks as DepthLevel[]).slice(0,20).map(([p,q])=>({price:num(p),qty:num(q)}));
  if(!bids.length||!asks.length||!trades.length)throw new Error("Insufficient order-book or trade data");
  const bidN=bids.reduce((s,x)=>s+x.price*x.qty,0),askN=asks.reduce((s,x)=>s+x.price*x.qty,0);
  const ratio=askN>0?bidN/askN:0,score=(bidN+askN)>0?(bidN-askN)/(bidN+askN):0;
  const walls:{side:"bid"|"ask";price:number;notional:number;multiple_of_median:number}[]=[];
  for(const [side,levels] of [["bid",bids],["ask",asks]] as const){
    const values=levels.map(x=>x.price*x.qty).sort((a,b)=>a-b),median=values[Math.floor(values.length/2)]||0;
    for(const x of levels){const n=x.price*x.qty,m=median>0?n/median:0;if(m>=4)walls.push({side,price:x.price,notional:n,multiple_of_median:Number(m.toFixed(2))});}
  }
  let buy=0,sell=0,upMove=0,downMove=0,upQty=0,downQty=0;
  const parsed=trades.map(t=>({p:num(t.p),q:num(t.q),buyerMaker:t.m===true}));
  if(asks[0].price<=bids[0].price)throw new Error("Crossed or locked order book");
  const mid=(bids[0].price+asks[0].price)/2,spreadBps=(asks[0].price-bids[0].price)/mid*10000;
  for(const t of parsed){if(t.buyerMaker){sell+=t.q;downQty+=t.q;downMove+=Math.abs(t.p-mid)*t.q;}else{buy+=t.q;upQty+=t.q;upMove+=Math.abs(t.p-mid)*t.q;}}
  const total=buy+sell,delta=buy-sell,deltaPct=total?delta/total*100:0;
  const buyAbsorb=sell>buy*1.35&&downQty>0&&downMove/downQty<mid*.0008;
  const sellAbsorb=buy>sell*1.35&&upQty>0&&upMove/upQty<mid*.0008;
  const absorption=buyAbsorb?{side:"buy" as const,strength:clamp((sell/Math.max(buy,1e-12)-1)/1.5,0,1),explanation:"Aggressive selling is comparatively strong while traded prices remain near the midpoint; this is an absorption proxy, not proof of hidden orders."}:sellAbsorb?{side:"sell" as const,strength:clamp((buy/Math.max(sell,1e-12)-1)/1.5,0,1),explanation:"Aggressive buying is comparatively strong while traded prices remain near the midpoint; this is an absorption proxy, not proof of hidden orders."}:{side:null,strength:0,explanation:"No clear absorption pattern in the sampled trades."};
  const last=parsed.at(-1)!,first=parsed[0]!,bullReject=last.p>first.p&&deltaPct>12,bearReject=last.p<first.p&&deltaPct< -12;
  const rejection={side:bullReject?"bullish" as const:bearReject?"bearish" as const:null,detected:bullReject||bearReject,explanation:bullReject?"Recent trades moved upward with positive aggressor delta.":bearReject?"Recent trades moved downward with negative aggressor delta.":"No directional rejection confirmed by sampled trade movement and delta."};
  const intervals:Record<string,"bullish"|"bearish"|"neutral">={};for(const tf of ["1m","5m","15m"])intervals[tf]=trend(candles[tf]??[]);
  const vals=Object.values(intervals),aligned=vals.every(x=>x==="bullish")?"bullish":vals.every(x=>x==="bearish")?"bearish":vals.some(x=>x==="bullish")&&vals.some(x=>x==="bearish")?"mixed":"neutral";
  const bidWall=walls.some(w=>w.side==="bid"),askWall=walls.some(w=>w.side==="ask");
  const long=spreadBps<=30&&score>=.12&&deltaPct>=12&&(aligned==="bullish")&&(absorption.side==="buy"||rejection.side==="bullish"||bidWall);
  const short=spreadBps<=30&&score<=-.12&&deltaPct<=-12&&(aligned==="bearish")&&(absorption.side==="sell"||rejection.side==="bearish"||askWall);
  const reasons:string[]=[];if(Math.abs(score)<.12)reasons.push("Order-book imbalance is below the qualification threshold.");if(Math.abs(deltaPct)<12)reasons.push("Aggressor volume delta is below the qualification threshold.");if(aligned!=="bullish"&&aligned!=="bearish")reasons.push("1m/5m/15m trend is not fully aligned.");if(spreadBps>30)reasons.push("Top-of-book spread exceeds the 30 bps signal-quality ceiling.");if(long||short)reasons.push("Order-book, aggressor flow, liquidity context and timeframe trend agree.");
  const confidence=clamp(Math.round((Math.abs(score)*35+Math.abs(deltaPct)/100*25+(aligned==="mixed"||aligned==="neutral"?0:25)+(absorption.strength*10)+(walls.length?5:0))),0,100);
  const impactNotional=10000,buyImpact=estimateMarketImpact(asks,"buy",mid,impactNotional),sellImpact=estimateMarketImpact(bids,"sell",mid,impactNotional);
  const roundTripCost=buyImpact.fully_filled&&sellImpact.fully_filled&&buyImpact.impact_bps!==null&&sellImpact.impact_bps!==null?Number((spreadBps+buyImpact.impact_bps+sellImpact.impact_bps).toFixed(3)):null;
  const impactScenarios=[1000,10000,50000].map(notional=>{const buySide=estimateMarketImpact(asks,"buy",mid,notional),sellSide=estimateMarketImpact(bids,"sell",mid,notional);return {notional_usdt:notional,buy:buySide,sell:sellSide,estimated_round_trip_cost_bps:buySide.fully_filled&&sellSide.fully_filled&&buySide.impact_bps!==null&&sellSide.impact_bps!==null?Number((spreadBps+buySide.impact_bps+sellSide.impact_bps).toFixed(3)):null}});
  return {symbol,observed_at:Math.floor(Date.now()/1000),source:"Binance USD-M futures public depth, aggregate trades and klines",spread_bps:Number(spreadBps.toFixed(2)),market_impact:{sample_notional_usdt:impactNotional,buy:buyImpact,sell:sellImpact,estimated_round_trip_cost_bps:roundTripCost,scenarios:impactScenarios,method:"visible_top20_levels",warning:"Indicative depth-walk estimate only; excludes hidden liquidity, queue position, latency, fees, funding and market movement."},
    imbalance:{bid_notional:Number(bidN.toFixed(4)),ask_notional:Number(askN.toFixed(4)),ratio:Number(ratio.toFixed(4)),score:Number(score.toFixed(4))},
    liquidity_walls:walls.slice(0,10),volume_delta:{buy_initiated:Number(buy.toFixed(6)),sell_initiated:Number(sell.toFixed(6)),delta:Number(delta.toFixed(6)),delta_pct:Number(deltaPct.toFixed(2))},
    absorption,rejection,trend:{intervals,aligned},regime:classifyMarketRegime(candles["15m"]??candles["5m"]??candles["1m"]??[]),signal:{side:long?"long":short?"short":"none",confidence,qualified:long||short,reasons},
    risk:{engine_required:true,risk_per_trade_pct:.5,max_daily_loss_pct:2,max_drawdown_pct:8,execution:"disabled",note:"Advisory signal only. Any future paper entry must pass the existing deterministic PaperEngine sizing, cost, stop, daily-loss and drawdown checks. No live orders are supported."}};
}
export function validateTradeFreshness(trades:any[],now=Date.now()):number{
 if(!Array.isArray(trades)||!trades.length)throw new Error("stale_market_data");
 const times=trades.map(t=>Number(t?.T)).filter(Number.isFinite);
 if(!times.length)throw new Error("market_timestamp_missing");
 const age=now-Math.max(...times);
 if(age>30000||age< -5000)throw new Error("stale_market_data");
 return age;
}
export async function fetchOrderFlow(symbol:string,market:"crypto"|"perpetual"="perpetual"):Promise<OrderFlowSnapshot>{
  if(!/^[A-Z0-9]{5,20}$/.test(symbol))throw new Error("Invalid symbol");
  const base=market==="perpetual"?"https://fapi.binance.com/fapi/v1/":"https://api.binance.com/api/v3/",q="symbol="+encodeURIComponent(symbol);
  const [depth,trades,k1,k5,k15]=await Promise.all([
    getJson(base+"depth?"+q+"&limit=100"),getJson(base+"aggTrades?"+q+"&limit=1000"),
    getJson(base+"klines?"+q+"&interval=1m&limit=60"),getJson(base+"klines?"+q+"&interval=5m&limit=60"),
    getJson(base+"klines?"+q+"&interval=15m&limit=60")
  ]);
  const age=validateTradeFreshness(trades);
  const closed=(rows:any[])=>Array.isArray(rows)?rows.filter(r=>Array.isArray(r)&&Number(r[6])<Date.now()).map(r=>r as CandleRow):[];
  const result=analyzeOrderFlow(symbol,depth,trades,{ "1m":closed(k1),"5m":closed(k5),"15m":closed(k15)});
  result.data_quality={latest_trade_age_ms:age,stale_after_ms:30000,status:"fresh"};
  return result;
}
