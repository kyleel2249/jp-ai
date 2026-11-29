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
  const candidate=await env.DB.prepare("SELECT * FROM agent_jobs WHERE status='queued' AND available_at<=? AND attempt_count<max_attempts ORDER BY priority DESC,available_at ASC,created_at ASC LIMIT 1").bind(now).first<any>();
  if(!candidate)break;
  const leaseUntil=new Date(Date.now()+Math.max(60000,Math.min(360000,Number(JSON.parse(candidate.budget_json||"{}").max_wall_seconds||300)*1000+30000))).toISOString();
  const claimed=await env.DB.prepare("UPDATE agent_jobs SET status='running',lease_owner=?,lease_until=?,attempt_count=attempt_count+1,updated_at=? WHERE id=? AND status='queued' AND available_at<=?").bind(workerId,leaseUntil,now,candidate.id,now).run();
  if(claimed.meta?.changes!==1)continue;
  summary.claimed++;
  await addEvent(env,candidate.user_id,candidate.id,"job.claimed",{worker_id:workerId,source:"scheduled_dispatcher",lease_until:leaseUntil});
  const conversationId=uuid(),userMessageId=uuid(),created=stamp();
  try{
   const input=JSON.parse(candidate.input_json||"{}"),task=String(input.goal||input.task||input.query||"").trim();
   if(!task)throw new Error("job_task_missing");
   await env.DB.batch([
    env.DB.prepare("INSERT INTO conversations(id,user_id,title,created_at,updated_at) VALUES(?,?,?,?,?)").bind(conversationId,candidate.user_id,("JP-Alpha: "+task).slice(0,240),created,created),
    env.DB.prepare("INSERT INTO messages(id,conversation_id,user_id,role,content,created_at) VALUES(?,?,?,'user',?,?)").bind(userMessageId,conversationId,candidate.user_id,task.slice(0,30000),created)
   ]);
   const request=new Request("https://internal.local/api/v1/jp-alpha/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({task:task.slice(0,30000),conversation_id:conversationId,mode:"auto"})});
   const response=await handleJpAlphaApi(request,env,{sub:candidate.user_id},new Headers());
   const payload=await response.json() as any;
   if(!response.ok||payload.status!=="succeeded")throw new Error(String(payload.detail?.code||payload.detail||"agent_execution_failed").slice(0,120));
   const result=JSON.stringify({conversation_id:conversationId,content:payload.content,specialists:payload.specialists,provider:payload.provider,model:payload.model,usage:payload.usage,message_id:payload.message_id}).slice(0,24000);
   const finished=stamp();
   const updated=await env.DB.prepare("UPDATE agent_jobs SET status='succeeded',result_json=?,checkpoint_json=?,lease_owner=NULL,lease_until=NULL,error_code=NULL,updated_at=? WHERE id=? AND status='running' AND lease_owner=?").bind(result,JSON.stringify({conversation_id:conversationId,completed_at:finished}),finished,candidate.id,workerId).run();
   if(updated.meta?.changes!==1)throw new Error("job_lease_lost_before_completion");
   await addEvent(env,candidate.user_id,candidate.id,"job.succeeded",{conversation_id:conversationId,provider:payload.provider,model:payload.model});
   summary.completed++;
  }catch(error){
   const message=error instanceof Error?error.message:"agent_execution_failed",attempt=Number(candidate.attempt_count||0)+1,exhausted=attempt>=Number(candidate.max_attempts||3),next=new Date(Date.now()+Math.min(3600000,30000*Math.pow(2,Math.max(0,attempt-1)))).toISOString(),finished=stamp();
   const nextStatus=exhausted?"failed":"queued";
   await env.DB.prepare("UPDATE agent_jobs SET status=?,available_at=?,error_code=?,lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND status='running' AND lease_owner=?").bind(nextStatus,next,message.slice(0,120),finished,candidate.id,workerId).run();
   await addEvent(env,candidate.user_id,candidate.id,exhausted?"job.failed":"job.retry_scheduled",{error_code:message.slice(0,120),next_attempt_at:exhausted?null:next});
   summary.failed++;
  }
 }
 return summary;
}
