import { handleJpAlphaApi } from "./ai";
type Env={DB:D1Database;AI?:{run(model:string,input:Record<string,unknown>):Promise<any>};MEDIA_BUCKET?:R2Bucket;AI_ENABLED?:string;AI_CREDENTIAL_ENCRYPTION_KEY?:string;AI_DEFAULT_PROVIDER?:string;AI_DEFAULT_MODEL?:string;AI_MAX_OUTPUT_TOKENS?:string;OPENAI_API_KEY?:string;GROQ_API_KEY?:string;GEMINI_API_KEY?:string;XAI_API_KEY?:string;ANTHROPIC_API_KEY?:string;DEEPSEEK_API_KEY?:string;MISTRAL_API_KEY?:string;OPENROUTER_API_KEY?:string};
const stamp=()=>new Date().toISOString();
const uuid=()=>crypto.randomUUID();
async function addEvent(env:Env,userId:string,jobId:string,type:string,detail:unknown={}){await env.DB.prepare("INSERT INTO agent_job_events(id,job_id,user_id,event_type,detail_json,created_at) VALUES(?,?,?,?,?,?)").bind(uuid(),jobId,userId,type,JSON.stringify(detail).slice(0,8000),stamp()).run();}
export async function dispatchQueuedAgentJobs(env:Env,limit=1){
 if(env.AI_ENABLED!=="true")return {claimed:0,completed:0,failed:0,reason:"ai_disabled"};
 const summary={claimed:0,completed:0,failed:0};
 for(let index=0;index<Math.max(1,Math.min(3,limit));index++){
  const now=stamp(),workerId="cron-"+uuid();
  await env.DB.prepare("UPDATE agent_jobs SET status='failed',error_code='retry_budget_exhausted',lease_owner=NULL,lease_until=NULL,updated_at=? WHERE status='running' AND lease_until<=? AND attempt_count>=max_attempts").bind(now,now).run();
  const candidate=await env.DB.prepare("SELECT * FROM agent_jobs WHERE ((status='queued' AND available_at<=?) OR (status='running' AND lease_until<=?)) AND attempt_count<max_attempts ORDER BY priority DESC,available_at ASC,created_at ASC LIMIT 1").bind(now,now).first<any>();
  if(!candidate)break;
  const maxWallSeconds=Math.max(5,Math.min(300,Number(JSON.parse(candidate.budget_json||"{}").max_wall_seconds||300)));
  const leaseUntil=new Date(Date.now()+Math.max(60000,Math.min(360000,maxWallSeconds*1000+30000))).toISOString();
  const claimed=await env.DB.prepare("UPDATE agent_jobs SET status='running',lease_owner=?,lease_until=?,attempt_count=attempt_count+1,updated_at=? WHERE id=? AND ((status='queued' AND available_at<=?) OR (status='running' AND lease_until<=?))").bind(workerId,leaseUntil,now,candidate.id,now,now).run();
  if(claimed.meta?.changes!==1)continue;
  summary.claimed++;
  await addEvent(env,candidate.user_id,candidate.id,candidate.status==="running"?"job.reclaimed":"job.claimed",{worker_id:workerId,source:"scheduled_dispatcher",lease_until:leaseUntil});
  const traceRowId=uuid(),traceId=uuid(),spanId=uuid(),traceStartedAt=Date.now(),traceStart=stamp();
  await env.DB.prepare("INSERT INTO agent_traces(id,user_id,job_id,trace_id,span_id,parent_span_id,agent_name,operation,status,started_at,ended_at,duration_ms,input_tokens,output_tokens,estimated_cost_usd,error_code,attributes_json) VALUES(?,?,?,?,?,?,?,?, 'running',?,NULL,NULL,0,0,0,NULL,?)").bind(traceRowId,candidate.user_id,candidate.id,traceId,spanId,null,"JP-Alpha","scheduled_research",traceStart,JSON.stringify({attempt:Number(candidate.attempt_count||0)+1,job_type:candidate.job_type})).run();
  let conversationId="",payload:any=null;
  try{
   const input=JSON.parse(candidate.input_json||"{}"),task=String(input.goal||input.task||input.query||"").trim();
   if(!task)throw new Error("job_task_missing");
   let checkpoint:any={};try{checkpoint=JSON.parse(candidate.checkpoint_json||"{}")}catch{}
   conversationId=typeof checkpoint.conversation_id==="string"?checkpoint.conversation_id:uuid();
   let conversation=await env.DB.prepare("SELECT id FROM conversations WHERE id=? AND user_id=?").bind(conversationId,candidate.user_id).first<any>();
   if(!conversation){
    const created=stamp();
    await env.DB.batch([
     env.DB.prepare("INSERT INTO conversations(id,user_id,title,created_at,updated_at) VALUES(?,?,?,?,?)").bind(conversationId,candidate.user_id,("JP-Alpha: "+task).slice(0,240),created,created),
     env.DB.prepare("INSERT INTO messages(id,conversation_id,user_id,role,content,created_at) VALUES(?,?,?,'user',?,?)").bind(uuid(),conversationId,candidate.user_id,task.slice(0,30000),created)
    ]);
    checkpoint={...checkpoint,conversation_id:conversationId};
    await env.DB.prepare("UPDATE agent_jobs SET checkpoint_json=?,updated_at=? WHERE id=? AND user_id=? AND lease_owner=? AND status='running'").bind(JSON.stringify(checkpoint),stamp(),candidate.id,candidate.user_id,workerId).run();
   }
   const latest=await env.DB.prepare("SELECT id,role,content FROM messages WHERE conversation_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT 1").bind(conversationId,candidate.user_id).first<any>();
   if(latest?.role==="assistant"){
    payload={status:"succeeded",content:latest.content,message_id:latest.id,provider:"persisted",model:"persisted",specialists:[]};
   }else{
    const request=new Request("https://internal.local/api/v1/jp-alpha/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({task:task.slice(0,30000),conversation_id:conversationId,mode:"fast",max_tokens:Number(JSON.parse(candidate.budget_json||"{}").max_tokens||4000)})});
    let wallTimer:any;
    const response=await Promise.race([handleJpAlphaApi(request,env,{sub:candidate.user_id},new Headers()),new Promise<Response>((_,reject)=>{wallTimer=setTimeout(()=>reject(new Error("job_wall_time_budget_exceeded")),maxWallSeconds*1000)})]).finally(()=>{if(wallTimer)clearTimeout(wallTimer)}) as Response;
    payload=await response.json() as any;
    if(!response.ok||payload.status!=="succeeded")throw new Error(String(payload.detail?.code||payload.detail||"agent_execution_failed").slice(0,120));
   }
   const result=JSON.stringify({conversation_id:conversationId,content:String(payload.content||"").slice(0,12000),specialists:Array.isArray(payload.specialists)?payload.specialists.slice(0,8):[],provider:String(payload.provider||"").slice(0,80),model:String(payload.model||"").slice(0,120),usage:payload.usage&&typeof payload.usage==="object"?payload.usage:{},message_id:String(payload.message_id||"").slice(0,80)});
   const finished=stamp();
   const updated=await env.DB.prepare("UPDATE agent_jobs SET status='succeeded',result_json=?,checkpoint_json=?,lease_owner=NULL,lease_until=NULL,error_code=NULL,updated_at=? WHERE id=? AND status='running' AND lease_owner=?").bind(result,JSON.stringify({conversation_id:conversationId,completed_at:finished}),finished,candidate.id,workerId).run();
   if(updated.meta?.changes!==1)throw new Error("job_lease_lost_before_completion");
   await env.DB.prepare("UPDATE agent_traces SET status='succeeded',ended_at=?,duration_ms=?,input_tokens=?,output_tokens=?,attributes_json=? WHERE id=? AND user_id=?").bind(finished,Math.max(0,Date.now()-traceStartedAt),Math.max(0,Number(payload.usage?.prompt_tokens)||0),Math.max(0,Number(payload.usage?.completion_tokens)||0),JSON.stringify({conversation_id:conversationId,provider:payload.provider,model:payload.model,cost_estimate_status:"unavailable"}),traceRowId,candidate.user_id).run();
   await addEvent(env,candidate.user_id,candidate.id,"job.succeeded",{conversation_id:conversationId,provider:payload.provider,model:payload.model});
   summary.completed++;
  }catch(error){
   const message=error instanceof Error?error.message:"agent_execution_failed",attempt=Number(candidate.attempt_count||0)+1,exhausted=attempt>=Number(candidate.max_attempts||3),retryDelay=message==="job_wall_time_budget_exceeded"?(maxWallSeconds+30)*1000:Math.min(3600000,30000*Math.pow(2,Math.max(0,attempt-1))),next=new Date(Date.now()+retryDelay).toISOString(),finished=stamp();
   const nextStatus=exhausted?"failed":"queued";
   await env.DB.prepare("UPDATE agent_jobs SET status=?,available_at=?,error_code=?,lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND status='running' AND lease_owner=?").bind(nextStatus,next,message.slice(0,120),finished,candidate.id,workerId).run();
   await env.DB.prepare("UPDATE agent_traces SET status='failed',ended_at=?,duration_ms=?,error_code=?,attributes_json=? WHERE id=? AND user_id=?").bind(finished,Math.max(0,Date.now()-traceStartedAt),message.slice(0,120),JSON.stringify({conversation_id:conversationId||null,attempt,will_retry:!exhausted}),traceRowId,candidate.user_id).run();
   await addEvent(env,candidate.user_id,candidate.id,exhausted?"job.failed":"job.retry_scheduled",{error_code:message.slice(0,120),next_attempt_at:exhausted?null:next});
   summary.failed++;
  }
 }
 return summary;
}
