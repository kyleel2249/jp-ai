import type {AssetClass,Interval} from "./trading";
export type MarketCandle=[number,number,number,number,number,number];
const INTERVALS:Interval[]=["1m","3m","5m","15m"];
export async function fetchClosedCandles(asset:AssetClass,symbol:string,interval:Interval,limit=150,startTime?:number):Promise<MarketCandle[]>{
 if(asset!=="crypto"&&asset!=="perpetual")throw new Error("Phone market feed currently supports crypto spot and perpetual markets only.");
 if(!/^[A-Z0-9]{1,20}$/.test(symbol)||!INTERVALS.includes(interval))throw new Error("Invalid market data request.");
 if(!Number.isInteger(limit)||limit<1||limit>1000)throw new Error("Candle request limit must be between 1 and 1000.");
 if(startTime!==undefined&&(!Number.isFinite(startTime)||startTime<=0))throw new Error("Invalid candle start time.");
 const host=asset==="perpetual"?"https://fapi.binance.com/fapi/v1/klines":"https://api.binance.com/api/v3/klines";
 const query=new URLSearchParams({symbol,interval,limit:String(limit)});
 if(startTime!==undefined)query.set("startTime",String(Math.trunc(startTime)));
 const request=async(url:string)=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{return await fetch(url,{headers:{Accept:"application/json","Cache-Control":"no-cache"},signal:controller.signal});}
  finally{clearTimeout(timer);}
 };
 let response:Response;
 try{response=await request(host+"?"+query.toString());}
 catch(e){
  if(asset!=="crypto")throw new Error("Perpetual market data is temporarily unavailable.");
  response=await request("https://data-api.binance.vision/api/v3/klines?"+query.toString());
 }
 if(!response.ok&&asset==="crypto")response=await request("https://data-api.binance.vision/api/v3/klines?"+query.toString());
 if(!response.ok)throw new Error("Market data provider returned HTTP "+response.status+".");
 const rows=await response.json();
 if(!Array.isArray(rows))throw new Error("Market data response was malformed.");
 const now=Date.now(),result:MarketCandle[]=[];
 for(const row of rows){
  if(!Array.isArray(row)||row.length<7)continue;
  const [openTime,o,h,l,c,v,closeTime]=row.map(Number);
  if(![openTime,o,h,l,c,v,closeTime].every(Number.isFinite)||closeTime>=now||openTime<=0||Math.min(o,h,l,c)<=0||v<0||h<Math.max(o,l,c)||l>Math.min(o,c))continue;
  const candle:MarketCandle=[Math.floor(openTime/1000),o,h,l,c,v];
  if(result.length&&candle[0]<=result[result.length-1][0])continue;
  result.push(candle);
 }
 return result;
}
