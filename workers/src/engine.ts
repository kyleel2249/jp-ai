/**
 * Deterministic, closed-candle paper engine ported from backend/app/trading.
 * No network access, clocks, broker calls or live-order functionality.
 */
export type Candle = [number, number, number, number, number, number];
export type AssetClass = "forex"|"crypto"|"stock"|"index"|"perpetual";
export interface Instrument {
 symbol:string; asset_class:AssetClass; qty_step:number; min_qty:number;
 fee_bps:number; spread_bps:number; slippage_bps:number; max_leverage:number;
 can_short:boolean; session:"always"|"fx"|"us_equity"; funding_bps_8h:number;
 maintenance_margin:number;
}
export interface BotConfig {
 starting_balance:number; risk_per_trade_pct:number; max_daily_loss_pct:number;
 max_drawdown_pct:number; max_trades_per_day:number; max_consecutive_losses:number;
 cooldown_bars:number; leverage:number; max_cost_to_risk:number; stop_atr:number;
 target_r:number; break_even_r:number; trail_atr:number; partial_r:number;
 partial_fraction:number; max_hold_bars:number; min_votes:number; strategies:string[];
}
export const DEFAULT_CONFIG:BotConfig={
 starting_balance:10000,risk_per_trade_pct:.5,max_daily_loss_pct:2,max_drawdown_pct:8,
 max_trades_per_day:30,max_consecutive_losses:4,cooldown_bars:20,leverage:1,
 max_cost_to_risk:.25,stop_atr:1.5,target_r:1.6,break_even_r:.8,trail_atr:1.2,
 partial_r:1,partial_fraction:.5,max_hold_bars:30,min_votes:1,
 strategies:["momentum_pullback","vwap_reversion","range_breakout"]
};
const LIMITS:Record<string,[number,number]>={starting_balance:[100,1e8],risk_per_trade_pct:[.05,2],max_daily_loss_pct:[.2,10],max_drawdown_pct:[1,30],max_trades_per_day:[1,200],max_consecutive_losses:[1,20],cooldown_bars:[0,500],leverage:[1,30],max_cost_to_risk:[.02,.6],stop_atr:[.5,6],target_r:[.5,6],break_even_r:[0,5],trail_atr:[0,6],partial_r:[0,5],partial_fraction:[.1,.9],max_hold_bars:[1,500],min_votes:[1,3]};
const WHOLE=new Set(["max_trades_per_day","max_consecutive_losses","cooldown_bars","max_hold_bars","min_votes"]);
const STRATEGIES=["momentum_pullback","vwap_reversion","range_breakout","pro_trader_confluence","pro_scalper_confluence"];
export function validateConfig(input:Partial<BotConfig>={}):BotConfig {
 const unknown=Object.keys(input).filter(k=>!Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG,k));
 if(unknown.length) throw new Error("Unknown setting: "+unknown.sort().join(", "));
 const c={...DEFAULT_CONFIG,...input};
 for(const [k,[lo,hi]] of Object.entries(LIMITS)){
  const v=(c as any)[k];
  if(typeof v!=="number"||!Number.isFinite(v)||v<lo||v>hi|| (WHOLE.has(k)&&!Number.isInteger(v)))
   throw new Error(k+" is outside its safe range");
 }
 if(!Array.isArray(c.strategies)||!c.strategies.length||c.strategies.some(x=>!STRATEGIES.includes(x))||new Set(c.strategies).size!==c.strategies.length)
  throw new Error("Invalid strategy selection");
 if(c.min_votes>c.strategies.length) throw new Error("min_votes exceeds selected strategies");
 return c;
}
const DEFAULTS:Record<AssetClass,Omit<Instrument,"symbol">>={
 forex:{asset_class:"forex",qty_step:1000,min_qty:1000,fee_bps:0,spread_bps:1,slippage_bps:.2,max_leverage:30,can_short:true,session:"fx",funding_bps_8h:0,maintenance_margin:.005},
 crypto:{asset_class:"crypto",qty_step:.00001,min_qty:.0001,fee_bps:10,spread_bps:2,slippage_bps:1,max_leverage:1,can_short:false,session:"always",funding_bps_8h:0,maintenance_margin:.005},
 stock:{asset_class:"stock",qty_step:1,min_qty:1,fee_bps:.5,spread_bps:3,slippage_bps:1,max_leverage:2,can_short:true,session:"us_equity",funding_bps_8h:0,maintenance_margin:.005},
 index:{asset_class:"index",qty_step:.1,min_qty:.1,fee_bps:0,spread_bps:1.5,slippage_bps:.5,max_leverage:20,can_short:true,session:"us_equity",funding_bps_8h:0,maintenance_margin:.005},
 perpetual:{asset_class:"perpetual",qty_step:.001,min_qty:.001,fee_bps:5,spread_bps:1,slippage_bps:1,max_leverage:20,can_short:true,session:"always",funding_bps_8h:1,maintenance_margin:.005}
};
export function makeInstrument(symbol:string,assetClass:AssetClass,overrides:Partial<Instrument>={}):Instrument {
 if(!Object.prototype.hasOwnProperty.call(DEFAULTS,assetClass))throw new Error("Unknown asset class");
 symbol=symbol.trim().toUpperCase();
 if(!/^[A-Z0-9]{1,20}$/.test(symbol)) throw new Error("Invalid symbol");
 if(assetClass==="forex"&&symbol.length!==6) throw new Error("Forex symbols must have six letters");
 if(!["stock","index"].includes(assetClass)&&!symbol.endsWith("USD")&&!symbol.endsWith("USDT")&&!symbol.endsWith("USDC")&&!(assetClass==="forex"&&symbol.startsWith("USD")&&symbol.length===6))
  throw new Error("Only USD-quoted and USD-based symbols are supported");
 const allowed=["fee_bps","spread_bps","slippage_bps","funding_bps_8h"];
 for(const k of Object.keys(overrides)) if(!allowed.includes(k)) throw new Error("Unsupported cost override");
 const i={symbol,...DEFAULTS[assetClass],...overrides};
 for(const k of allowed){const v=(i as any)[k];if(typeof v!=="number"||!Number.isFinite(v)||v<(k==="funding_bps_8h"?-100:0)||v>500)throw new Error(k+" out of range");}
 return i;
}
export function parseCandle(raw:unknown):Candle {
 if(!Array.isArray(raw)||raw.length!==6) throw new Error("A candle needs ts, open, high, low, close and volume");
 const v=raw.map(Number);
 if(!v.every(Number.isFinite)) throw new Error("Candle values must be finite");
 const [ts,o,h,l,c,vol]=v;
 if(ts<=0||Math.min(o,h,l,c)<=0||vol<0||h<Math.max(o,c,l)||l>Math.min(o,c)) throw new Error("Invalid OHLCV candle");
 return [Math.trunc(ts),o,h,l,c,vol];
}
function quoteRate(i:Instrument,price:number){return i.asset_class==="stock"||i.asset_class==="index"||i.symbol.endsWith("USD")||i.symbol.endsWith("USDT")||i.symbol.endsWith("USDC")?1:1/price;}
function nyParts(ts:number){const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(ts*1000));return Object.fromEntries(parts.map(p=>[p.type,p.value]));}
export function sessionOpen(i:Instrument,ts:number):boolean {
 if(i.session==="always")return true;
 const d=new Date(ts*1000),day=d.getUTCDay(),hour=d.getUTCHours();
 if(i.session==="fx")return !(day===6||(day===5&&hour>=22)||(day===0&&hour<22));
 const p=nyParts(ts),weekday=["Mon","Tue","Wed","Thu","Fri"].includes(p.weekday);
 const mins=Number(p.hour)*60+Number(p.minute);return weekday&&mins>=570&&mins<960;
}
const ema=(a:number[],n:number)=>{let r=a[0],alpha=2/(n+1);for(const v of a.slice(1))r+=alpha*(v-r);return r;};
const rsi=(a:number[],n=14)=>{if(a.length<=n)return 50;const changes=a.slice(1).map((v,j)=>v-a[j]);let gain=changes.slice(0,n).reduce((s,v)=>s+Math.max(v,0),0)/n,loss=changes.slice(0,n).reduce((s,v)=>s+Math.max(-v,0),0)/n;for(const v of changes.slice(n)){gain=(gain*(n-1)+Math.max(v,0))/n;loss=(loss*(n-1)+Math.max(-v,0))/n;}return loss===0?(gain>0?100:50):100-100/(1+gain/loss);};
const atr=(h:number[],l:number[],c:number[],n=14)=>{const tr=h.slice(1).map((v,j)=>Math.max(v-l[j+1],Math.abs(v-c[j]),Math.abs(l[j+1]-c[j])));if(!tr.length)return 0;const seed=tr.slice(0,n);let r=seed.reduce((a,b)=>a+b,0)/seed.length;for(const v of tr.slice(n))r=(r*(n-1)+v)/n;return r;};
const efficiency=(a:number[],n=20)=>{const w=a.slice(-(n+1));let path=0;for(let j=1;j<w.length;j++)path+=Math.abs(w[j]-w[j-1]);return path?Math.abs(w.at(-1)!-w[0])/path:0;};
function features(w:Candle[]){
 const h=w.map(x=>x[2]),l=w.map(x=>x[3]),c=w.map(x=>x[4]),v=w.map(x=>x[5]),recent=w.slice(-60),typ=recent.map(x=>(x[2]+x[3]+x[4])/3),vol=recent.map(x=>x[5]),weights=vol.reduce((a,b)=>a+b,0)>0?vol:vol.map(()=>1),total=weights.reduce((a,b)=>a+b,0),vw=typ.reduce((s,p,j)=>s+p*weights[j],0)/total,dev=Math.sqrt(typ.reduce((s,p,j)=>s+weights[j]*(p-vw)**2,0)/total),last=w.at(-1)!;
 return {o:last[1],h:last[2],low:last[3],c:last[4],volume:last[5],prev_low:l.at(-2)!,prev_high:h.at(-2)!,prev_close:c.at(-2)!,ema_fast:ema(c,9),ema_mid:ema(c,21),ema_slow:ema(c,50),rsi:rsi(c),atr:atr(h,l,c),efficiency:efficiency(c),vwap:vw,vwap_dev:dev,range_high:Math.max(...h.slice(-21,-1)),range_low:Math.min(...l.slice(-21,-1)),average_volume:v.slice(-21,-1).reduce((a,b)=>a+b,0)/20};
}
function signal(window:Candle[],names:string[],minVotes:number):{side:number;names:string[];atr:number}{
 const f=features(window);
 const votes:Record<string,number>={};
 votes.momentum_pullback=f.efficiency>=.3?(f.ema_fast>f.ema_mid&&f.ema_mid>f.ema_slow&&Math.min(f.low,f.prev_low)<=f.ema_fast&&f.c>f.ema_fast&&f.c>f.o&&f.rsi>=45&&f.rsi<=72?1:f.ema_fast<f.ema_mid&&f.ema_mid<f.ema_slow&&Math.max(f.h,f.prev_high)>=f.ema_fast&&f.c<f.ema_fast&&f.c<f.o&&f.rsi>=28&&f.rsi<=55?-1:0):0;
 votes.vwap_reversion=f.efficiency<.3&&f.vwap_dev>0?(f.prev_close<f.vwap-1.8*f.vwap_dev&&f.c>f.o&&f.c>f.prev_close&&f.rsi<45?1:f.prev_close>f.vwap+1.8*f.vwap_dev&&f.c<f.o&&f.c<f.prev_close&&f.rsi>55?-1:0):0;
 const expanding=f.h-f.low>1.1*f.atr,busy=f.average_volume<=0||f.volume>=1.4*f.average_volume;
 votes.range_breakout=expanding&&busy?(f.c>f.range_high&&f.c>f.o&&f.rsi<80?1:f.c<f.range_low&&f.c<f.o&&f.rsi>20?-1:0):0;
 const up=f.ema_fast>f.ema_mid&&f.ema_mid>f.ema_slow&&f.c>f.ema_slow&&f.rsi>=50&&f.rsi<=72&&f.efficiency>=.25&&f.c>f.vwap&&f.c>f.o&&f.volume>=1.15*f.average_volume;
 const down=f.ema_fast<f.ema_mid&&f.ema_mid<f.ema_slow&&f.c<f.ema_slow&&f.rsi>=28&&f.rsi<=50&&f.efficiency>=.25&&f.c<f.vwap&&f.c<f.o&&f.volume>=1.15*f.average_volume;
 votes.pro_trader_confluence=up?1:down?-1:0;
 const near=Math.abs(f.c-f.ema_fast)<=.45*f.atr,bu=f.c>f.range_high&&f.c>f.o&&f.volume>=1.15*f.average_volume,bd=f.c<f.range_low&&f.c<f.o&&f.volume>=1.15*f.average_volume;
 votes.pro_scalper_confluence=f.ema_fast>f.ema_mid&&f.ema_mid>f.ema_slow&&f.rsi>=50&&f.rsi<=72&&(near||bu)&&f.c>f.vwap&&f.c>f.o&&f.efficiency>=.25?1:f.ema_fast<f.ema_mid&&f.ema_mid<f.ema_slow&&f.rsi>=28&&f.rsi<=50&&(near||bd)&&f.c<f.vwap&&f.c<f.o&&f.efficiency>=.25?-1:0;
 const longs=names.filter(n=>votes[n]>0),shorts=names.filter(n=>votes[n]<0);
 return {side:longs.length>=minVotes&&!shorts.length?1:shorts.length>=minVotes&&!longs.length?-1:0,names:longs.length>=minVotes&&!shorts.length?longs:shorts.length>=minVotes&&!longs.length?shorts:[],atr:f.atr};
}
export function newState(config:BotConfig){const b=config.starting_balance;return {balance:b,equity:b,peak_equity:b,day:null as number|null,day_start_equity:b,trades_today:0,consecutive_losses:0,cooldown:0,halt:null as string|null,candles:[] as Candle[],pending:null as any,position:null as any,fees_paid:0,trade_count:0,rejections:{} as Record<string,number>};}
const WINDOW=150,FUNDING=28800,MAX_GAP=3;
export class PaperEngine {
 readonly instrument:Instrument;readonly config:BotConfig;readonly interval:number;state:ReturnType<typeof newState>;closed:any[]=[];
 constructor(i:Instrument,c:BotConfig,interval:number,state?:ReturnType<typeof newState>){
  if(!Number.isInteger(interval)||interval<=0)throw new Error("Invalid interval");
  this.instrument=i;this.config=c;this.interval=interval;this.state=state??newState(c);
  const s:any=this.state,finite=(v:any)=>typeof v==="number"&&Number.isFinite(v);
  if(!Array.isArray(s.candles)||s.candles.length>WINDOW||
     !["balance","equity","peak_equity","day_start_equity","fees_paid"].every(k=>finite(s[k]))||
     !["trade_count","trades_today","consecutive_losses","cooldown"].every(k=>Number.isInteger(s[k])&&s[k]>=0)||
     (s.day!==null&&!Number.isInteger(s.day))||
     !["daily_loss","max_drawdown","data_gap",null].includes(s.halt)||
     !s.rejections||typeof s.rejections!=="object"||Array.isArray(s.rejections)||
     Object.values(s.rejections).some((v:any)=>!Number.isInteger(v)||v<0))
    throw new Error("Invalid persisted engine state (base)");
  let previous=0;
  for(const raw of s.candles){const candle=parseCandle(raw);if(candle[0]<=previous)throw new Error("Invalid persisted engine state (candle)");previous=candle[0];}
  if(s.pending&&(![-1,1].includes(s.pending.side)||!finite(s.pending.atr)||s.pending.atr<=0||
     !Array.isArray(s.pending.strategies)||!s.pending.strategies.length||s.pending.strategies.some((x:any)=>!STRATEGIES.includes(x))||
     !finite(s.pending.ts)||s.pending.ts!==previous))
    throw new Error("Invalid persisted engine state (pending)");
  if(s.position){const p=s.position;
   if(![-1,1].includes(p.side)||!["qty","initial_qty","entry","stop","distance","target","risk_usd","realised","exit_value","opened_at","bars"].every(k=>finite(p[k]))||
      p.qty<=0||p.initial_qty<p.qty||p.entry<=0||p.stop<=0||p.distance<=0||p.target<=0||p.risk_usd<=0||p.exit_value<0||
      p.opened_at<=0||p.opened_at>previous||!Number.isInteger(p.bars)||p.bars<0||typeof p.partial_done!=="boolean"||
      (p.side===1?(p.stop>p.entry||p.target<=p.entry):(p.stop<p.entry||p.target>=p.entry))||
      !Array.isArray(p.strategies)||!p.strategies.length||p.strategies.some((x:any)=>!STRATEGIES.includes(x)))
    throw new Error("Invalid persisted engine state (position)");
  }
 }
 get lastTs(){return this.state.candles.at(-1)?.[0]??0;} get leverage(){return Math.min(this.config.leverage,this.instrument.max_leverage);}
 private reject(k:string){this.state.rejections[k]=(this.state.rejections[k]??0)+1;}
 private fill(price:number,dir:number,slip:boolean){const i=this.instrument,bps=i.spread_bps/2+(slip?i.slippage_bps:0);return price*(1+dir*bps/10000);}
 private fee(price:number,qty:number){return price*qty*quoteRate(this.instrument,price)*this.instrument.fee_bps/10000;}
 private unreal(price:number){const p=this.state.position;if(!p)return 0;const exit=this.fill(price,-p.side,false);return (exit-p.entry)*p.side*p.qty*quoteRate(this.instrument,price);}
 private roundQty(q:number){const step=this.instrument.qty_step;return Math.round(Math.floor(q/step+1e-9)*step*1e8)/1e8;}
 private close(price:number,ts:number,reason:string,qty?:number,slip=true){const s=this.state,p=s.position;if(!p)return;const closeQty=qty??p.qty;const fill=this.fill(price,-p.side,slip),gross=(fill-p.entry)*p.side*closeQty*quoteRate(this.instrument,fill),fee=this.fee(fill,closeQty);s.balance+=gross-fee;s.fees_paid+=fee;p.realised+=gross-fee;p.qty=Math.round((p.qty-closeQty)*1e8)/1e8;p.exit_value+=fill*closeQty;if(p.qty>0)return;this.closed.push({side:p.side>0?"long":"short",qty:p.initial_qty,entry:p.entry,exit:p.exit_value/p.initial_qty,opened_at:p.opened_at,closed_at:ts,net_pnl:p.realised,r_multiple:p.realised/p.risk_usd,reason,strategies:p.strategies,bars:p.bars});s.position=null;s.trade_count++;if(p.realised<0){s.consecutive_losses++;if(s.consecutive_losses>=this.config.max_consecutive_losses){s.cooldown=this.config.cooldown_bars;s.consecutive_losses=0;}}else s.consecutive_losses=0;}
 private open(order:any,c:Candle){const s=this.state,cfg=this.config,i=this.instrument,ts=c[0],price=c[1],side=order.side;if(side<0&&!i.can_short)return this.reject("short_not_allowed");const distance=order.atr*cfg.stop_atr,entry=this.fill(price,side,true),stop=entry-side*distance;if(stop<=0)return this.reject("invalid_stop");const stopFill=this.fill(stop,-side,true),rate=quoteRate(i,stopFill),unitLoss=Math.abs(entry-stopFill)*rate+this.fee(entry,1)+this.fee(stopFill,1),risk=s.equity*cfg.risk_per_trade_pct/100,notional=entry*quoteRate(i,entry),qty=this.roundQty(Math.min(risk/unitLoss,s.equity*this.leverage/notional));if(qty<i.min_qty)return this.reject("size_below_minimum");if(i.asset_class==="perpetual"){const liquidation=entry*(1-side*(1/this.leverage-i.maintenance_margin));if((side>0&&stop<=liquidation)||(side<0&&stop>=liquidation))return this.reject("stop_beyond_liquidation");}const fee=this.fee(entry,qty);s.balance-=fee;s.fees_paid+=fee;s.trades_today++;s.position={side,qty,initial_qty:qty,entry,stop,distance,target:entry+side*distance*cfg.target_r,risk_usd:unitLoss*qty,realised:-fee,exit_value:0,opened_at:ts,bars:0,partial_done:false,strategies:order.strategies};}
 private funding(prev:number,c:Candle){const p=this.state.position,i=this.instrument;if(!(p&&i.funding_bps_8h&&prev))return;const periods=Math.floor(c[0]/FUNDING)-Math.floor(prev/FUNDING);if(periods>0&&p.opened_at<c[0]){const cost=p.side*c[1]*p.qty*i.funding_bps_8h/10000*periods;this.state.balance-=cost;p.realised-=cost;}}
 private manage(c:Candle){const cfg=this.config,p=this.state.position;if(!p)return;const [ts,o,h,l,close]=c,side=p.side;p.bars++;const adverse=side>0?l:h,favourable=side>0?h:l;if((o-p.stop)*side<=0)return this.close(o,ts,"stop_gap");if((adverse-p.stop)*side<=0)return this.close(p.stop,ts,"stop");if(cfg.partial_r&&!p.partial_done&&cfg.partial_r<cfg.target_r){const level=p.entry+side*p.distance*cfg.partial_r,part=this.roundQty(p.initial_qty*cfg.partial_fraction);if((favourable-level)*side>=0&&part>=this.instrument.min_qty&&part<p.qty){this.close(level,ts,"partial",part,false);p.partial_done=true;if((p.entry-p.stop)*side>0)p.stop=p.entry;}}if((favourable-p.target)*side>=0)return this.close(p.target,ts,"target",undefined,false);if(p.bars>=cfg.max_hold_bars)return this.close(close,ts,"time");const progress=(close-p.entry)*side/p.distance;if(cfg.break_even_r&&progress>=cfg.break_even_r){const cost=p.entry*(this.instrument.spread_bps+2*this.instrument.fee_bps)/10000,candidate=p.entry+side*cost;if((close-candidate)*side>0&&(candidate-p.stop)*side>0)p.stop=candidate;if(cfg.trail_atr){const trail=close-side*p.distance/cfg.stop_atr*cfg.trail_atr;if((trail-p.stop)*side>0)p.stop=trail;}}}
 private limits(ts:number,price:number){const s=this.state,cfg=this.config;s.equity=s.balance+this.unreal(price);s.peak_equity=Math.max(s.peak_equity,s.equity);const dd=(1-s.equity/s.peak_equity)*100,daily=(1-s.equity/s.day_start_equity)*100,reason=dd>=cfg.max_drawdown_pct?"max_drawdown":daily>=cfg.max_daily_loss_pct?"daily_loss":null;if(reason&&s.halt!=="max_drawdown"){s.halt=reason;s.pending=null;this.close(price,ts,reason);s.equity=s.balance;}}
 private makeSignal(c:Candle,orderFlow?:{signal:{side:"long"|"short"|"none";qualified:boolean}}|null){const s=this.state,cfg=this.config;if(s.position||s.halt||s.candles.length<60)return;if(orderFlow===null)return;if(s.cooldown>0){s.cooldown--;return;}if(s.trades_today>=cfg.max_trades_per_day||!sessionOpen(this.instrument,c[0]+this.interval))return;const result=signal(s.candles,cfg.strategies,cfg.min_votes);if(orderFlow&&(!orderFlow.signal.qualified||(orderFlow.signal.side==="long"?1:orderFlow.signal.side==="short"?-1:0)!==result.side)){this.reject("orderbook_not_confirmed");return;}if(!result.side||result.atr<=0)return;if(result.side<0&&!this.instrument.can_short)return this.reject("short_not_allowed");const cost=this.instrument.spread_bps+2*this.instrument.slippage_bps+2*this.instrument.fee_bps;if(c[4]*cost/10000>cfg.max_cost_to_risk*result.atr*cfg.stop_atr)return this.reject("costs_too_high");s.pending={side:result.side,atr:result.atr,strategies:result.names,ts:c[0]};}
 step(raw:unknown,allowEntry=true,orderFlow?:{signal:{side:"long"|"short"|"none";qualified:boolean}}|null):boolean{const c=parseCandle(raw),s=this.state,ts=c[0],prev=this.lastTs;if(ts<=prev)return false;const day=Math.floor(ts/86400);if(s.day!==day){s.day=day;s.trades_today=0;s.day_start_equity=s.equity;if(s.halt==="daily_loss")s.halt=null;}const order=s.pending;s.pending=null;const open=sessionOpen(this.instrument,ts);if(order){if(!open||ts-prev>this.interval*MAX_GAP)this.reject("stale_signal");else if(!s.halt)this.open(order,c);}this.funding(prev,c);if(prev>0&&ts-prev>this.interval*MAX_GAP&&s.position){this.close(c[1],ts,"data_gap");s.halt="data_gap";s.pending=null;}this.manage(c);if(s.position&&!sessionOpen(this.instrument,ts+this.interval))this.close(c[4],ts,"session_close");this.limits(ts,c[4]);s.candles=[...s.candles,c].slice(-WINDOW);if(allowEntry&&open)this.makeSignal(c,orderFlow);return true;}
 warmUp(rows:unknown[]){for(const raw of rows){const c=parseCandle(raw);if(c[0]>this.lastTs)this.state.candles=[...this.state.candles,c].slice(-WINDOW);}}
 flatten(reason:string){this.state.pending=null;if(this.state.position&&this.state.candles.length){const c=this.state.candles.at(-1)!;this.close(c[4],c[0],reason);}this.state.equity=this.state.balance;}
 resetHalt(){this.state.halt=null;this.state.peak_equity=this.state.day_start_equity=this.state.equity;this.state.consecutive_losses=this.state.cooldown=0;}
}
export function processCandles(i:Instrument,cfg:BotConfig,interval:number,state:any,rows:unknown[],allowEntry=true){const e=new PaperEngine(i,cfg,interval,state);let processed=0;for(const row of rows)if(e.step(row,allowEntry))processed++;return {state:e.state,closed:e.closed,processed};}

export function analyzeIndicators(candles:Candle[],riskPct=.5):any {
 if(candles.length<60)throw new Error("At least 60 closed candles are required");
 if(!Number.isFinite(riskPct)||riskPct<=0||riskPct>2)throw new Error("risk_pct must be greater than 0 and at most 2");
 const f=features(candles.slice(-60)),close=f.c;
 if(f.atr<=0)throw new Error("ATR is zero; this market has no usable price range");
 const trendUp=f.ema_fast>f.ema_mid&&f.ema_mid>f.ema_slow&&close>f.ema_slow;
 const trendDown=f.ema_fast<f.ema_mid&&f.ema_mid<f.ema_slow&&close<f.ema_slow;
 const momentumUp=f.rsi>=50&&f.rsi<=72,momentumDown=f.rsi>=28&&f.rsi<=50;
 const volumeExpansion=f.average_volume<=0||f.volume>=1.15*f.average_volume;
 const bullish=close>f.o&&close>f.prev_close,bearish=close<f.o&&close<f.prev_close;
 const quality=f.efficiency>=.25,volPct=100*f.atr/close;
 const volatility=volPct>=1.5?"high":volPct<=.15?"low":"normal";
 const score=(parts:[boolean,number][])=>Math.round(100*parts.reduce((s,p)=>s+(p[0]?p[1]:0),0)/parts.reduce((s,p)=>s+p[1],0));
 const traderBuy=score([[trendUp,30],[momentumUp,20],[quality,15],[close>f.vwap,15],[volumeExpansion,10],[bullish,10]]);
 const traderSell=score([[trendDown,30],[momentumDown,20],[quality,15],[close<f.vwap,15],[volumeExpansion,10],[bearish,10]]);
 const traderSide=traderBuy>=65&&traderBuy>traderSell?1:traderSell>=65&&traderSell>traderBuy?-1:0;
 const near=Math.abs(close-f.ema_fast)<=.45*f.atr,breakUp=close>f.range_high&&bullish&&volumeExpansion,breakDown=close<f.range_low&&bearish&&volumeExpansion;
 const scalperBuy=score([[trendUp,25],[momentumUp,20],[near||breakUp,20],[close>f.vwap,15],[bullish,10],[quality,10]]);
 const scalperSell=score([[trendDown,25],[momentumDown,20],[near||breakDown,20],[close<f.vwap,15],[bearish,10],[quality,10]]);
 const scalperSide=scalperBuy>=60&&scalperBuy>scalperSell?1:scalperSell>=60&&scalperSell>scalperBuy?-1:0;
 const support=Math.min(...candles.slice(-20).map(c=>c[3])),resistance=Math.max(...candles.slice(-20).map(c=>c[2]));
 const stopDistance=1.5*f.atr;
 const plan=(side:number,value:number)=>!side
  ?{signal:"wait",score:value,entry:null,stop_loss:null,take_profit_1:null,take_profit_2:null,risk_reward_2:null}
  :{signal:side>0?"buy":"sell",score:value,entry:Number(close.toFixed(10)),stop_loss:Number((close-side*stopDistance).toFixed(10)),take_profit_1:Number((close+side*stopDistance).toFixed(10)),take_profit_2:Number((close+side*stopDistance*2).toFixed(10)),risk_reward_2:2};
 const warnings:string[]=[];
 if(!quality)warnings.push("Low directional efficiency: market may be choppy");
 if(volatility==="high")warnings.push("Elevated ATR: reduce exposure and expect wider swings");
 if(volatility==="low")warnings.push("Low ATR: movement may not cover costs");
 if(close>=resistance-.15*f.atr)warnings.push("Price is near the recent resistance zone");
 if(close<=support+.15*f.atr)warnings.push("Price is near the recent support zone");
 if(!warnings.length)warnings.push("No major volatility or range warning detected");
 return {as_of:candles.at(-1)![0],price:Number(close.toFixed(10)),trend:trendUp?"bullish":trendDown?"bearish":"mixed",
  trend_quality:Number(f.efficiency.toFixed(3)),momentum:{rsi_14:Number(f.rsi.toFixed(2)),state:f.rsi>55?"bullish":f.rsi<45?"bearish":"neutral"},
  volatility:{state:volatility,atr_14:Number(f.atr.toFixed(10)),atr_pct:Number(volPct.toFixed(3))},
  moving_averages:{ema_9:Number(f.ema_fast.toFixed(10)),ema_21:Number(f.ema_mid.toFixed(10)),ema_50:Number(f.ema_slow.toFixed(10))},
  vwap:Number(f.vwap.toFixed(10)),levels:{support_20:Number(support.toFixed(10)),resistance_20:Number(resistance.toFixed(10))},
  pro_trader:plan(traderSide,Math.max(traderBuy,traderSell)),pro_scalper:plan(scalperSide,Math.max(scalperBuy,scalperSell)),
  risk:{risk_per_trade_pct:riskPct,stop_distance_atr:1.5,note:"Illustrative levels only; execution costs, spread, slippage and broker rules are not included."},
  warnings:[...warnings,"Signals use closed candles only and do not guarantee outcomes.","Wait for confirmation; never treat a score as a probability of profit."]};
}
