type User = { sub: string };
type Env = { DB: D1Database };
const reply=(data:unknown,status=200,headers:Headers)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...Object.fromEntries(headers)}});
const stamp=()=>new Date().toISOString();
const id=()=>crypto.randomUUID();
const allowedStatus=new Set(["queued","running","compensating","succeeded","failed","compensated","compensation_failed","cancelled"]);
function topo(steps:any[]):any[] {
 if(!Array.isArray(steps)||steps.length<1||steps.length>20)throw new Error("workflow_steps_must_be_1_to_20");
 const keys=new Set<string>();
 for(const s of steps){if(!s||typeof s.key!=="string"||!/^[a-zA-Z0-9_-]{1,48}$/.test(s.key)||keys.has(s.key))throw new Error("invalid_or_duplicate_step_key");keys.add(s.key);if(!s.action||typeof s.action!=="object"||Array.isArray(s.action))throw new Error("step_action_required");if(JSON.stringify(s).length>8000)throw new Error("workflow_step_too_large");}
 const byKey=new Map(steps.map(s=>[s.key,s])),done=new Set<string>(),ordered:any[]=[];
 while(ordered.length<steps.length){const next=steps.find(s=>!done.has(s.key)&&(s.depends_on??[]).every((d:string)=>done.has(d)));if(!next)throw new Error("workflow_dependency_cycle_or_missing_dependency");for(const d of next.depends_on??[])if(!byKey.has(d))throw new Error("workflow_dependency_not_found");done.add(next.key);ordered.push(next);}
 return ordered;
}
async function event(env:Env,user:string,wid:string,type:string,detail:unknown={}){await env.DB.prepare("INSERT INTO workflow_events(id,workflow_id,user_id,event_type,detail_json,created_at) VALUES(?,?,?,?,?,?)").bind(id(),wid,user,type,JSON.stringify(detail).slice(0,6000),stamp()).run();}
async function owned(env:Env,user:string,wid:string){return env.DB.prepare("SELECT * FROM workflow_runs WHERE id=? AND user_id=?").bind(wid,user).first<any>();}
async function steps(env:Env,user:string,wid:string){const r=await env.DB.prepare("SELECT * FROM workflow_steps WHERE workflow_id=? AND user_id=? ORDER BY ordinal").bind(wid,user).all<any>();return r.results??[];}
function safeRun(r:any,s:any[]){return {id:r.id,name:r.name,status:r.status,input:JSON.parse(r.input_json),result:r.result_json?JSON.parse(r.result_json):null,error_code:r.error_code,steps:s.map(x=>({key:x.step_key,ordinal:x.ordinal,depends_on:JSON.parse(x.depends_on_json),action:JSON.parse(x.action_json),compensation:x.compensation_json?JSON.parse(x.compensation_json):null,status:x.status,result:x.result_json?JSON.parse(x.result_json):null,error_code:x.error_code})),created_at:r.created_at,updated_at:r.updated_at};}
export async function handleWorkflowApi(request:Request,env:Env,user:User,headers:Headers):Promise<Response>{
 const path=new URL(request.url).pathname.replace(/^\/api\/v1\/workflows\/?/,"");
 try{
  if(request.method==="POST"&&path===""){
   const p=await request.json() as any;const ordered=topo(p.steps);const wid=id(),t=stamp(),name=String(p.name||"Autonomous workflow").slice(0,120),input=JSON.stringify(p.input??{});if(input.length>12000) return reply({detail:"workflow_input_too_large"},413,headers);
   await env.DB.prepare("INSERT INTO workflow_runs(id,user_id,name,status,input_json,created_at,updated_at) VALUES(?,?,?,'queued',?,?,?)").bind(wid,user.sub,name,input,t,t).run();
   const stmts=ordered.map((s,i)=>env.DB.prepare("INSERT INTO workflow_steps(id,workflow_id,user_id,step_key,ordinal,depends_on_json,action_json,compensation_json,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?, 'pending',?,?)").bind(id(),wid,user.sub,s.key,i,JSON.stringify(s.depends_on??[]),JSON.stringify(s.action),s.compensation?JSON.stringify(s.compensation):null,t,t));
   await env.DB.batch(stmts);await event(env,user.sub,wid,"workflow.created",{steps:ordered.length});return reply({workflow:safeRun(await owned(env,user.sub,wid),await steps(env,user.sub,wid))},201,headers);
  }
  const m=path.match(/^([0-9a-f-]{36})(?:\/(advance|steps\/([a-zA-Z0-9_-]{1,48})\/(complete|fail)|compensations\/([a-zA-Z0-9_-]{1,48})\/complete|evaluate|events))?$/i);
  if(!m)return reply({detail:"Not found"},404,headers);
  const wid=m[1],action=m[2]||"",run=await owned(env,user.sub,wid);if(!run)return reply({detail:"Workflow not found"},404,headers);
  if(request.method==="GET"&&!action)return reply({workflow:safeRun(run,await steps(env,user.sub,wid))},200,headers);
  if(request.method==="GET"&&action==="events"){const r=await env.DB.prepare("SELECT event_type,detail_json,created_at FROM workflow_events WHERE workflow_id=? AND user_id=? ORDER BY created_at LIMIT 200").bind(wid,user.sub).all<any>();return reply({items:(r.results??[]).map(x=>({type:x.event_type,detail:JSON.parse(x.detail_json),created_at:x.created_at}))},200,headers);}
  if(request.method!=="POST")return reply({detail:"Method not allowed"},405,headers);
  const p=await request.json() as any,t=stamp();
  if(action==="advance"){
   if(run.status==="compensating"){
    const pending=await env.DB.prepare("SELECT * FROM workflow_steps WHERE workflow_id=? AND user_id=? AND status='compensation_pending' ORDER BY ordinal DESC LIMIT 1").bind(wid,user.sub).first<any>();
    if(!pending){await env.DB.prepare("UPDATE workflow_runs SET status='compensated',updated_at=? WHERE id=?").bind(t,wid).run();return reply({status:"compensated",compensation:null},200,headers);}
    const claimed=await env.DB.prepare("UPDATE workflow_steps SET status='compensating',updated_at=? WHERE id=? AND status='compensation_pending'").bind(t,pending.id).run();
    if(claimed.meta?.changes!==1)return reply({detail:"Compensation was claimed concurrently"},409,headers);
    await event(env,user.sub,wid,"compensation.started",{key:pending.step_key});
    return reply({status:"compensating",compensation:{key:pending.step_key,action:JSON.parse(pending.compensation_json)}},200,headers);
   }
   if(!["queued","running"].includes(run.status))return reply({detail:"Workflow is not runnable",status:run.status},409,headers);
   const all=await steps(env,user.sub,wid);
   const ready=all.find(s=>s.status==="pending"&&JSON.parse(s.depends_on_json).every((k:string)=>all.some(x=>x.step_key===k&&x.status==="succeeded")));
   if(!ready){const unfinished=all.some(s=>["pending","running"].includes(s.status));if(!unfinished){await env.DB.prepare("UPDATE workflow_runs SET status='succeeded',updated_at=? WHERE id=? AND user_id=?").bind(t,wid,user.sub);await event(env,user.sub,wid,"workflow.succeeded");return reply({status:"succeeded",step:null},200,headers);}return reply({status:run.status,step:null,detail:"Waiting for an active dependency"},200,headers);}
   const changed=await env.DB.prepare("UPDATE workflow_steps SET status='running',updated_at=? WHERE id=? AND status='pending'").bind(t,ready.id).run();if(changed.meta?.changes!==1)return reply({detail:"Step was claimed concurrently"},409,headers);
   await env.DB.prepare("UPDATE workflow_runs SET status='running',updated_at=? WHERE id=?").bind(t,wid).run();await event(env,user.sub,wid,"step.started",{key:ready.step_key});
   return reply({status:"running",step:{key:ready.step_key,action:JSON.parse(ready.action_json),compensation_available:!!ready.compensation_json}},200,headers);
  }
  const stepKey=m[3]||m[5];if(action.startsWith("steps/")&&stepKey){
   const step=await env.DB.prepare("SELECT * FROM workflow_steps WHERE workflow_id=? AND user_id=? AND step_key=?").bind(wid,user.sub,stepKey).first<any>();if(!step)return reply({detail:"Step not found"},404,headers);
   if(action.endsWith("/complete")){if(step.status!=="running")return reply({detail:"Step is not running"},409,headers);const result=JSON.stringify(p.result??{});if(result.length>10000)return reply({detail:"Step result too large"},413,headers);await env.DB.prepare("UPDATE workflow_steps SET status='succeeded',result_json=?,completed_at=?,updated_at=? WHERE id=? AND status='running'").bind(result,t,t,step.id).run();await event(env,user.sub,wid,"step.succeeded",{key:stepKey});return reply({status:"succeeded",step:stepKey},200,headers);}
   if(action.endsWith("/fail")){if(step.status!=="running")return reply({detail:"Step is not running"},409,headers);await env.DB.prepare("UPDATE workflow_steps SET status='failed',error_code=?,updated_at=? WHERE id=? AND status='running'").bind(String(p.error_code||"step_failed").slice(0,120),t,step.id).run();const all=await steps(env,user.sub,wid);const completed=all.filter(s=>s.status==="succeeded"&&s.compensation_json).sort((a,b)=>b.ordinal-a.ordinal);await env.DB.batch(completed.map(s=>env.DB.prepare("UPDATE workflow_steps SET status='compensation_pending',updated_at=? WHERE id=? AND status='succeeded'").bind(t,s.id)));await env.DB.prepare("UPDATE workflow_runs SET status=?,error_code=?,updated_at=? WHERE id=?").bind(completed.length?"compensating":"failed",String(p.error_code||"step_failed").slice(0,120),t,wid).run();await event(env,user.sub,wid,"workflow.compensation_started",{failed_step:stepKey,compensation_count:completed.length});return reply({status:completed.length?"compensating":"failed",compensation_count:completed.length},200,headers);}
  }
  if(action.startsWith("compensations/")&&stepKey&&action.endsWith("/complete")){const step=await env.DB.prepare("SELECT * FROM workflow_steps WHERE workflow_id=? AND user_id=? AND step_key=?").bind(wid,user.sub,stepKey).first<any>();if(!step||step.status!=="compensating")return reply({detail:"Compensation is not running"},409,headers);const later=await env.DB.prepare("SELECT COUNT(*) AS n FROM workflow_steps WHERE workflow_id=? AND status IN ('compensation_pending','compensating') AND ordinal>?").bind(wid,step.ordinal).first<any>();if(Number(later?.n||0)>0)return reply({detail:"Compensations must run in reverse completion order"},409,headers);await env.DB.prepare("UPDATE workflow_steps SET status='compensated',updated_at=? WHERE id=? AND status='compensating'").bind(t,step.id).run();const left=await env.DB.prepare("SELECT COUNT(*) AS n FROM workflow_steps WHERE workflow_id=? AND status IN ('compensation_pending','compensating')").bind(wid).first<any>();if(Number(left?.n||0)===0)await env.DB.prepare("UPDATE workflow_runs SET status='compensated',updated_at=? WHERE id=?").bind(t,wid).run();await event(env,user.sub,wid,"step.compensated",{key:stepKey});return reply({status:Number(left?.n||0)===0?"compensated":"compensating",remaining:Number(left?.n||0)},200,headers);}
  if(action==="evaluate"){const dims=["correctness","completeness","groundedness","policy_compliance"].map(k=>Number(p[k]));if(typeof p.evaluator!=="string"||dims.some(v=>!Number.isFinite(v)||v<0||v>1))return reply({detail:"Evaluator and four scores from 0 to 1 are required"},422,headers);const score=dims.reduce((a,b)=>a+b,0)/4;const eid=id();await env.DB.prepare("INSERT INTO workflow_evaluations(id,workflow_id,user_id,evaluator,correctness,completeness,groundedness,policy_compliance,overall_score,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(eid,wid,user.sub,p.evaluator.slice(0,100),...dims,score,String(p.notes||"").slice(0,2000),t).run();await event(env,user.sub,wid,"workflow.evaluated",{evaluation_id:eid,overall_score:score});return reply({id:eid,overall_score:Number(score.toFixed(4)),dimensions:{correctness:dims[0],completeness:dims[1],groundedness:dims[2],policy_compliance:dims[3]}},201,headers);}
  return reply({detail:"Not found"},404,headers);
 }catch(e){const msg=e instanceof Error?e.message:"workflow_error";if(msg==="workflow_steps_must_be_1_to_20"||msg.startsWith("invalid_")||msg.startsWith("workflow_")||msg.startsWith("step_"))return reply({detail:msg},422,headers);return reply({detail:"Workflow operation failed"},500,headers);}
}
