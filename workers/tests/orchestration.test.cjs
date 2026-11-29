const test = require("node:test");
const assert = require("node:assert/strict");
const { handleOrchestrationApi } = require("../.test-dist/orchestration.js");
function db() {
  const rows = new Map(), events = [], traces = [], evaluations = [];
  return { rows, events, traces, evaluations, prepare(sql) {
    return { args: [], bind(...args) { this.args=args; return this; },
      async first() {
        if (sql.includes("WHERE user_id=? AND idempotency_key=?")) return [...rows.values()].find(x=>x.user_id===this.args[0]&&x.idempotency_key===this.args[1])||null;
        if (sql.includes("SELECT * FROM agent_jobs")) return rows.get(this.args[0])?.user_id===this.args[1] ? rows.get(this.args[0]) : null;
        if (sql.includes("SELECT status,COUNT")) return {results:[]};
        return {};
      },
      async all() {
        if (sql.includes("FROM agent_jobs")) return {results:[...rows.values()].filter(x=>x.user_id===this.args[0]&&(!this.args[1]||x.status===this.args[1])).slice(0,this.args.at(-1))};
        if (sql.includes("agent_job_events")) return {results:events.filter(x=>x.job_id===this.args[0]&&x.user_id===this.args[1])};
        return {results:[]};
      },
      async run() {
        const a=this.args;
        if (sql.startsWith("INSERT INTO agent_jobs")) { const row={id:a[0],user_id:a[1],job_type:a[2],status:"queued",priority:a[3],input_json:a[4],budget_json:a[5],checkpoint_json:"{}",idempotency_key:a[6],available_at:a[7],created_at:a[8],updated_at:a[9],attempt_count:0,max_attempts:3};rows.set(row.id,row); }
        else if (sql.startsWith("INSERT INTO agent_job_events")) events.push({id:a[0],job_id:a[1],user_id:a[2],event_type:a[3],detail_json:a[4],created_at:a[5]});
        else if (sql.startsWith("UPDATE agent_jobs SET status='running'")) { const row=rows.get(a[3]); if(row&&row.user_id===a[4]&&row.available_at<=a[5]&&(row.status==="queued"||(row.status==="running"&&(!row.lease_until||row.lease_until<=a[6])))){row.status="running";row.lease_owner=a[0];row.lease_until=a[1];row.attempt_count++;row.updated_at=a[2];return {meta:{changes:1}};}return {meta:{changes:0}}; }
        else if (sql.startsWith("UPDATE agent_jobs SET status='waiting_approval'")) { const row=rows.get(a[2]);if(row&&row.user_id===a[3]&&row.status==="running"&&row.lease_owner===a[4]){row.status="waiting_approval";row.checkpoint_json=a[0];row.lease_owner=null;row.lease_until=null;return {meta:{changes:1}};}return {meta:{changes:0}}; }
        else if (sql.startsWith("UPDATE agent_jobs SET status=?,available_at=?")) { const row=rows.get(a[3]);if(row&&row.user_id===a[4]&&row.status==="waiting_approval"){row.status=a[0];row.available_at=a[1];return {meta:{changes:1}};}return {meta:{changes:0}}; }
        else if (sql.startsWith("UPDATE agent_jobs SET status='cancelled'")) { const row=rows.get(a[1]);if(row&&row.user_id===a[2]&&!["succeeded","failed","cancelled"].includes(row.status)){row.status="cancelled";row.lease_owner=null;row.lease_until=null;return {meta:{changes:1}};}return {meta:{changes:0}}; }
        else if (sql.startsWith("UPDATE agent_jobs SET status='succeeded'")) { const row=rows.get(a[2]);if(row&&row.user_id===a[3]&&row.status==="running"&&row.lease_owner===a[4]){row.status="succeeded";row.result_json=a[0];row.lease_owner=null;row.lease_until=null;return {meta:{changes:1}};}return {meta:{changes:0}}; }
        else if (sql.startsWith("INSERT INTO agent_traces")) traces.push(a);
        else if (sql.startsWith("INSERT INTO agent_evaluations")) evaluations.push(a);
        else if (sql.startsWith("UPDATE agent_jobs SET checkpoint_json")) {const row=rows.get(a[3]);if(row){row.checkpoint_json=a[0];row.lease_until=a[1];}}
        else if (sql.startsWith("UPDATE agent_jobs SET status=?,error_code")) {const row=rows.get(a[5]);if(row){row.status=a[0];row.error_code=a[1];row.available_at=a[2];row.lease_owner=null;row.lease_until=null;}}
        return {success:true,meta:{changes:1}};
      }
    };
  }, async batch(statements) { for (const statement of statements) await statement.run(); } };
}
const headers = new Headers();
const user = {sub:"user-1"};
function request(path,method="GET",body,extra={}) { return new Request("https://worker.test/api/v1/orchestration/"+path,{method,headers:{"content-type":"application/json",...extra},body:body===undefined?undefined:JSON.stringify(body)}); }
test("durable jobs are user-scoped, idempotent and budget-bounded",async()=>{
 const database=db(),env={DB:database};
 let r=await handleOrchestrationApi(request("jobs","POST",{job_type:"research",input:{goal:"Compare strategies"},budget:{max_tokens:999999,max_tool_calls:8},idempotency_key:"same"}),env,user,headers);
 assert.equal(r.status,201);let x=await r.json();assert.equal(x.job.budget.max_tokens,20000);const id=x.job.id;
 r=await handleOrchestrationApi(request("jobs","POST",{job_type:"research",input:{goal:"ignored"},idempotency_key:"same"}),env,user,headers);
 x=await r.json();assert.equal(x.deduplicated,true);assert.equal(x.job.id,id);
 const other=await handleOrchestrationApi(request("jobs/"+id),env,{sub:"user-2"},headers);assert.equal(other.status,404);
});
test("job claim uses an expiring lease and prevents concurrent claims",async()=>{
 const database=db(),env={DB:database};
 let r=await handleOrchestrationApi(request("jobs","POST",{job_type:"code_review",input:{repo:"private"}}),env,user,headers);const id=(await r.json()).job.id;
 r=await handleOrchestrationApi(request("jobs/"+id+"/claim","POST",{worker_id:"agent-1"}),env,user,headers);assert.equal(r.status,200);
 r=await handleOrchestrationApi(request("jobs/"+id+"/claim","POST",{worker_id:"agent-2"}),env,user,headers);assert.equal(r.status,409);
});
test("only the active lease owner can complete a job",async()=>{
 const database=db(),env={DB:database};
 let r=await handleOrchestrationApi(request("jobs","POST",{job_type:"research",input:{q:"x"}}),env,user,headers);const id=(await r.json()).job.id;
 await handleOrchestrationApi(request("jobs/"+id+"/claim","POST",{worker_id:"worker-a"}),env,user,headers);
 r=await handleOrchestrationApi(request("jobs/"+id+"/complete","POST",{worker_id:"worker-b",result:{answer:42}}),env,user,headers);assert.equal(r.status,409);
 r=await handleOrchestrationApi(request("jobs/"+id+"/complete","POST",{worker_id:"worker-a",result:{answer:42}}),env,user,headers);assert.equal(r.status,200);assert.equal((await r.json()).status,"succeeded");
});
test("agent traces accept bounded spans and evaluations enforce normalized scores",async()=>{
 const database=db(),env={DB:database};
 let r=await handleOrchestrationApi(request("traces","POST",{spans:[{agent_name:"researcher",operation:"search",status:"succeeded",duration_ms:120,input_tokens:10,output_tokens:20}]}),env,user,headers);
 assert.equal(r.status,202);assert.equal((await r.json()).accepted,1);
 r=await handleOrchestrationApi(request("evaluations","POST",{evaluator:"rubric-v1",correctness:1,completeness:.8,groundedness:.9,policy_compliance:1}),env,user,headers);
 assert.equal(r.status,201);assert.equal((await r.json()).overall_score,.925);
 r=await handleOrchestrationApi(request("evaluations","POST",{evaluator:"bad",correctness:2,completeness:1,groundedness:1,policy_compliance:1}),env,user,headers);assert.equal(r.status,422);
});
test("oversized payloads are rejected before database writes",async()=>{
 const database=db();const response=await handleOrchestrationApi(request("jobs","POST",{job_type:"research",input:{blob:"x".repeat(40000)}}),{DB:database},user,headers);
 assert.equal(response.status,413);assert.equal(database.rows.size,0);
});

test("recent execution traces are owner-scoped and decode structured attributes",async()=>{
 const database={prepare(sql){return {bind(...args){this.args=args;return this;},async all(){assert.match(sql,/FROM agent_traces WHERE user_id=\?/);return {results:[{id:"trace-1",job_id:"job-1",trace_id:"trace-root",span_id:"span-1",parent_span_id:null,agent_name:"JP-Alpha",operation:"scheduled_research",status:"succeeded",started_at:"2026-11-29T00:00:00.000Z",ended_at:"2026-11-29T00:00:01.000Z",duration_ms:1000,input_tokens:20,output_tokens:30,estimated_cost_usd:0,error_code:null,attributes_json:JSON.stringify({provider:"cloudflare"})}]};}}}};
 const response=await handleOrchestrationApi(request("traces?limit=5"),{DB:database},user,headers);
 const result=await response.json();assert.equal(response.status,200);assert.equal(result.items[0].attributes.provider,"cloudflare");assert.equal(result.items[0].user_id,undefined);
});
test("job-level approval pauses a leased job and approval requeues it exactly once",async()=>{
 const database=db(),env={DB:database};
 let response=await handleOrchestrationApi(request("jobs","POST",{job_type:"research",input:{goal:"Prepare a report"}}),env,user,headers);
 const id=(await response.json()).job.id;
 response=await handleOrchestrationApi(request("jobs/"+id+"/claim","POST",{worker_id:"worker-approval"}),env,user,headers);
 assert.equal(response.status,200);
 response=await handleOrchestrationApi(request("jobs/"+id+"/request-approval","POST",{worker_id:"worker-approval",action_summary:"Publish the report externally"}),env,user,headers);
 assert.equal(response.status,202);
 const jobResponse=await handleOrchestrationApi(request("jobs/"+id),env,user,headers);
 const job=await jobResponse.json();assert.equal(job.job.status,"waiting_approval");assert.equal(job.job.checkpoint.approval_request,"Publish the report externally");
 response=await handleOrchestrationApi(request("jobs/"+id+"/approval","POST",{decision:"approve"}),env,user,headers);
 assert.equal(response.status,200);assert.equal((await response.json()).status,"queued");
 response=await handleOrchestrationApi(request("jobs/"+id+"/approval","POST",{decision:"approve"}),env,user,headers);
 assert.equal(response.status,409);
});
