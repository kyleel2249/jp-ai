import { handlePaperApi } from "./paper-api";
import { fetchOrderFlow } from "./orderbook";
import { handleConversationApi } from "./conversation-api";
import { handleAiApi, handleJpAlphaApi, handleMemoryApi } from "./ai";
import { handleCapabilitiesApi } from "./capabilities";
import { handleMediaApi } from "./media";
import { handleRuntimeApi } from "./runtime";
import { handleOrchestrationApi } from "./orchestration";
import { handleWorkflowApi } from "./workflow-api";
import { handleFxApi } from "./fx";
import { dispatchQueuedAgentJobs } from "./agent-dispatcher";
import { dispatchQueuedWorkflows } from "./workflow-dispatcher";
import { dispatchWorkflowEvaluations } from "./workflow-evaluator";

export interface Env {
  DB: D1Database;
  KV_BINDING: KVNamespace;
  AI?: Ai;
  MEDIA_BUCKET?: R2Bucket;
  FIREBASE_PROJECT_ID: string;
  PAPER_TRADING_ENABLED?: string;
  ORDERBOOK_ENABLED?: string;
  ALLOWED_ORIGINS?: string;
  AI_ENABLED?: string;
  AI_CREDENTIAL_ENCRYPTION_KEY?: string;
  AI_DEFAULT_PROVIDER?: string;
  AI_DEFAULT_MODEL?: string;
  AI_MAX_OUTPUT_TOKENS?: string;
  AI_REQUESTS_PER_MINUTE?: string;
  AI_UNMETERED_DEVELOPMENT?: string;
  MEDIA_UNMETERED_DEVELOPMENT?: string;
  MEDIA_VIDEO_ENABLED?: string;
  AI_VISION_ENABLED?: string;
  AI_AUDIO_TRANSCRIPTION_ENABLED?: string;
  BROWSER?: Fetcher;
  VECTORIZE?: { upsert(vectors: Array<{id:string;values:number[];metadata?:Record<string,string|number|boolean>}>): Promise<unknown>; query(vector:number[],options?:{topK?:number;filter?:Record<string,unknown>;returnMetadata?:"all"|"indexed"|"none"}): Promise<{matches?:Array<{id:string;score?:number;metadata?:Record<string,unknown>}>}>; deleteByIds?(ids:string[]):Promise<unknown> };
  OPENAI_API_KEY?: string; GROQ_API_KEY?: string; GEMINI_API_KEY?: string;
  XAI_API_KEY?: string; ANTHROPIC_API_KEY?: string; DEEPSEEK_API_KEY?: string;
  MISTRAL_API_KEY?: string; OPENROUTER_API_KEY?: string;
}
type Claims = { sub: string; user_id?: string; aud: string; iss: string; exp: number; iat: number; auth_time?: number; email?: string; email_verified?: boolean };
const MAX_BODY = 64 * 1024;
const WINDOW_SECONDS = 60;
const MAX_REQUESTS = 60;
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", "x-content-type-options":"nosniff", "referrer-policy":"no-referrer", ...headers } });
function cors(request: Request, env: Env): Headers {
  const h = new Headers(); const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map(x=>x.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) { h.set("access-control-allow-origin", origin); h.set("vary","Origin"); h.set("access-control-allow-headers","Authorization, Content-Type, X-Request-ID, Idempotency-Key"); h.set("access-control-allow-methods","GET, POST, PATCH, DELETE, OPTIONS"); }
  return h;
}
function b64url(input: string): Uint8Array { const s=input.replace(/-/g,"+").replace(/_/g,"/"); const raw=atob(s+"=".repeat((4-s.length%4)%4)); return Uint8Array.from(raw,c=>c.charCodeAt(0)); }
function asArrayBuffer(bytes: Uint8Array): ArrayBuffer { const copy=new Uint8Array(bytes.byteLength); copy.set(bytes); return copy.buffer; }
let jwksCache: { expires: number; keys: JsonWebKey[] } | undefined;
async function firebaseClaims(token: string, project: string): Promise<Claims> {
 const parts=token.split("."); if(parts.length!==3)throw new Error("invalid_token");
 const header=JSON.parse(new TextDecoder().decode(b64url(parts[0]))); if(header.alg!=="RS256"||typeof header.kid!=="string")throw new Error("invalid_token");
 if(!jwksCache||jwksCache.expires<Date.now()){let response:Response;try{response=await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")}catch{throw new Error("identity_unavailable")}if(!response.ok)throw new Error("identity_unavailable");const body=await response.json() as {keys:JsonWebKey[]};jwksCache={keys:body.keys,expires:Date.now()+50*60*1000};}
 const jwk=jwksCache.keys.find(k=>(k as JsonWebKey&{kid?:string}).kid===header.kid);if(!jwk){jwksCache=undefined;throw new Error("invalid_token")}
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
 const valid=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,asArrayBuffer(b64url(parts[2])),asArrayBuffer(new TextEncoder().encode(parts[0]+"."+parts[1])));
 if(!valid)throw new Error("invalid_token");
 const c=JSON.parse(new TextDecoder().decode(b64url(parts[1]))) as Claims,now=Math.floor(Date.now()/1000);
 if(c.aud!==project||c.iss!=="https://securetoken.google.com/"+project||!c.sub||c.sub.length>128||!Number.isFinite(c.exp)||c.exp<=now||!Number.isFinite(c.iat)||c.iat>now+300||c.iat<now-86400||(c.auth_time!==undefined&&c.auth_time>now+300))throw new Error("invalid_token");
 return c;
}
async function authenticate(request:Request,env:Env):Promise<Claims|null>{const value=request.headers.get("Authorization")??"",match=/^Bearer ([A-Za-z0-9._~-]+)$/.exec(value);if(!match)return null;try{return await firebaseClaims(match[1],env.FIREBASE_PROJECT_ID)}catch(e){if(e instanceof Error&&e.message==="identity_unavailable")throw e;throw new Error("invalid_token")}}
async function limited(env:Env,key:string):Promise<boolean>{const now=Math.floor(Date.now()/1000),bucket=Math.floor(now/WINDOW_SECONDS)*WINDOW_SECONDS;const result=await env.DB.prepare("INSERT INTO rate_limits (rate_key, window_start, hits) VALUES (?, ?, 1) ON CONFLICT(rate_key) DO UPDATE SET hits=CASE WHEN window_start=? THEN hits+1 ELSE 1 END, window_start=? RETURNING hits").bind(key,bucket,bucket,bucket).first<{hits:number}>();return(result?.hits??MAX_REQUESTS+1)>MAX_REQUESTS}
async function bodyJson(request:Request):Promise<any>{const length=Number(request.headers.get("content-length")??0);if(!Number.isFinite(length)||length>MAX_BODY)throw new Error("body_too_large");const text=await request.text();if(new TextEncoder().encode(text).length>MAX_BODY)throw new Error("body_too_large");return JSON.parse(text)}
export default { async fetch(request:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
 const headers=cors(request,env);if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 const url=new URL(request.url);
 if(url.pathname==="/health"&&request.method==="GET")return json({status:"ok",service:"jopearl-ai-worker",mode:"on-demand-paper",orderbook:"available"},200,headers);
 if(url.pathname==="/ready"&&request.method==="GET"){try{const tables=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('rate_limits','event_inbox','audit_log','paper_bots','paper_trades','paper_batches','paper_idempotency','user_profiles','conversations','messages','provider_credentials','memories','ai_idempotency','file_assets','knowledge_chunks','tool_execution_audit','mcp_connections','skill_definitions','user_skill_settings','memory_summaries','media_jobs','agent_runs','media_assets','media_usage_daily','media_global_usage_daily','agent_jobs','agent_job_events','agent_traces','agent_evaluations','workflow_runs','workflow_steps','workflow_events','workflow_evaluations','mcp_oauth_transactions','interpreter_workspaces','interpreter_workspace_files')").all<{name:string}>();if((tables.results??[]).length!==36)return json({status:"not_ready",database:"ok",migrations:"pending"},503,headers);await env.DB.prepare("SELECT 1 FROM paper_bots LIMIT 1").first();await env.KV_BINDING.get("__jopearl_healthcheck__");return json({status:"ready",database:"ok",kv:"ok",migrations:"ok",paper_engine:"available",orderbook:"on-demand",ai_gateway:"available",ai_enabled:env.AI_ENABLED==="true",media_ai_binding:!!env.AI,media_storage_binding:!!env.MEDIA_BUCKET,execution:"on-demand"},200,headers)}catch{return json({status:"not_ready",database:"or_kv_unavailable"},503,headers)}}
 if(!url.pathname.startsWith("/api/v1/"))return json({detail:"Not found"},404,headers);
 if(!["GET","POST","PATCH","DELETE"].includes(request.method))return json({detail:"Method not allowed"},405,headers);
 const requestId=request.headers.get("X-Request-ID")?.slice(0,80)??crypto.randomUUID();
 try{
  const claims=await authenticate(request,env);if(!claims)return json({detail:"Bearer token required"},401,headers);
  if(!(env.AI_UNMETERED_DEVELOPMENT==="true"&&url.pathname.startsWith("/api/v1/ai"))&&await limited(env,claims.sub)){const h=new Headers(headers);h.set("retry-after","60");return json({detail:"Too many requests"},429,h)}
  if(url.pathname==="/api/v1/capabilities")return await handleCapabilitiesApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/workflows"||url.pathname.startsWith("/api/v1/workflows/"))return await handleWorkflowApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/markets/fx"||url.pathname==="/api/v1/markets/fx/venues")return await handleFxApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/orchestration"||url.pathname.startsWith("/api/v1/orchestration/"))return await handleOrchestrationApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/runtime"||url.pathname.startsWith("/api/v1/runtime/")){await env.DB.prepare("INSERT INTO user_profiles(id,email,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email").bind(claims.sub,claims.email??null,new Date().toISOString()).run();return await handleRuntimeApi(request,env,claims,headers)}
  if(url.pathname==="/api/v1/media"||url.pathname.startsWith("/api/v1/media/"))return await handleMediaApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/ai"||url.pathname.startsWith("/api/v1/ai/"))return await handleAiApi(request,env,claims,headers,ctx);
  if(url.pathname==="/api/v1/memory"||url.pathname.startsWith("/api/v1/memory/"))return await handleMemoryApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/jp-alpha"||url.pathname.startsWith("/api/v1/jp-alpha/"))return await handleJpAlphaApi(request,env,claims,headers);
  if(["/api/v1/agents/dispatch","/api/v1/agents/orchestrate","/api/v1/agents/team-dispatch"].includes(url.pathname))return await handleJpAlphaApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/conversations"||url.pathname.startsWith("/api/v1/conversations/"))return await handleConversationApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/orderbook/analyze"&&request.method==="GET"){const symbol=(url.searchParams.get("symbol")??"BTCUSDT").toUpperCase(),snapshot=await fetchOrderFlow(symbol);await env.KV_BINDING.put("orderbook:last:"+claims.sub+":"+symbol,JSON.stringify(snapshot),{expirationTtl:300});return json(snapshot,200,headers)}
  if(url.pathname==="/api/v1/orderbook/latest"&&request.method==="GET"){const symbol=(url.searchParams.get("symbol")??"BTCUSDT").toUpperCase(),cached=await env.KV_BINDING.get("orderbook:last:"+claims.sub+":"+symbol);return cached?json(JSON.parse(cached),200,headers):json({detail:"No cached order-book analysis yet"},404,headers)}
  if((url.pathname.startsWith("/api/v1/trading/")||url.pathname==="/api/v1/trading")&&url.pathname!=="/api/v1/trading/events")return await handlePaperApi(request,env,claims,headers);
  if(url.pathname==="/api/v1/auth/me"&&request.method==="GET")return json({uid:claims.sub,email:claims.email??null,email_verified:claims.email_verified??false},200,headers);
  if(url.pathname==="/api/v1/trading/events"&&request.method==="POST"){const body=await bodyJson(request);if(!body||typeof body!=="object"||!Array.isArray(body.events)||body.events.length<1||body.events.length>100)return json({detail:"events must contain 1 to 100 items"},422,headers);const statements=[];for(const event of body.events){if(!event||typeof event.type!=="string"||!/^[a-z][a-z0-9_.-]{1,63}$/.test(event.type))return json({detail:"Invalid event type"},422,headers);const payload=JSON.stringify(event.payload??{});if(payload.length>8192)return json({detail:"Event payload too large"},413,headers);statements.push(env.DB.prepare("INSERT INTO event_inbox (id,user_id,event_type,payload_json,created_at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),claims.sub,event.type,payload,Math.floor(Date.now()/1000)))}await env.DB.batch(statements);return json({accepted:statements.length,processed:0,mode:"ingest-only",notice:"Events are durably queued; trading execution is not enabled in this migration phase."},202,headers)}
  return json({detail:"Not found"},404,headers);
 }catch(e){const m=e instanceof Error?e.message:"";if(m==="invalid_token")return json({detail:"Invalid or expired identity token"},401,headers);if(m==="identity_unavailable")return json({detail:"Identity verification temporarily unavailable"},503,headers);if(m==="body_too_large")return json({detail:"Request body too large"},413,headers);if(m==="market_unavailable")return json({detail:"Market data temporarily unavailable"},503,headers);if(m==="user_daily_quota"||m==="global_daily_quota")return json({detail:"Daily media generation limit reached. Limits reset at 00:00 UTC."},429,headers);if(m==="media_storage_unavailable")return json({detail:"Media storage is not configured. Create and bind the Jopearl R2 media bucket."},503,headers);if(e&&typeof e==="object"&&"status"in e){const s=Number((e as {status:unknown}).status);if([429,502,503,504].includes(s))return json({detail:m||"Media provider unavailable"},s,headers)}if(e instanceof SyntaxError)return json({detail:"Invalid JSON"},400,headers);return json({detail:"Internal server error",request_id:requestId},500,headers)}
 }, async scheduled(_controller:ScheduledController,env:Env,ctx:ExecutionContext){ctx.waitUntil(Promise.all([dispatchQueuedAgentJobs(env,1),dispatchQueuedWorkflows(env,1),dispatchWorkflowEvaluations(env,1)]));}
};
