const test=require("node:test");
const assert=require("node:assert/strict");
const {dispatchQueuedAgentJobs}=require("../.test-dist/agent-dispatcher.js");
test("scheduled JP-Alpha dispatcher fails closed while AI is disabled",async()=>{
 let queries=0;const env={AI_ENABLED:"false",DB:{prepare(){queries++;throw new Error("database should not be queried");}}};
 const result=await dispatchQueuedAgentJobs(env,1);
 assert.deepEqual(result,{claimed:0,completed:0,failed:0,reason:"ai_disabled"});
 assert.equal(queries,0);
});
test("scheduled JP-Alpha dispatcher safely idles when the durable queue is empty",async()=>{
 let queries=0,runs=0;const env={AI_ENABLED:"true",DB:{prepare(sql){queries++;return {bind(){return this;},async first(){assert.match(sql,/status='queued'/);return null;},async run(){runs++;return {meta:{changes:0}};}};}}};
 const result=await dispatchQueuedAgentJobs(env,1);
 assert.deepEqual(result,{claimed:0,completed:0,failed:0});
 assert.equal(queries,2);assert.equal(runs,1);
});

test("scheduled dispatcher reclaims expired leases and backs off failed attempts",async()=>{
 const job={id:"11111111-1111-4111-8111-111111111111",user_id:"user-1",status:"running",lease_until:"2000-01-01T00:00:00.000Z",attempt_count:0,max_attempts:3,budget_json:JSON.stringify({max_wall_seconds:60}),input_json:"{}"};
 const events=[],queries=[],traceOps=[];
 const env={AI_ENABLED:"true",DB:{prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){queries.push(sql);return sql.includes("SELECT * FROM agent_jobs")?job:null;},async run(){queries.push(sql);if(sql.includes("SET status='running'")){job.status="running";job.lease_owner=args[0];job.attempt_count++;return {meta:{changes:1}};}if(sql.includes("SET status=?,available_at=?")){job.status=args[0];job.available_at=args[1];return {meta:{changes:1}};}if(sql.includes("INSERT INTO agent_job_events"))events.push(args[3]);if(sql.includes("agent_traces"))traceOps.push({sql,args});return {meta:{changes:1}};}};}}};
 const result=await dispatchQueuedAgentJobs(env,1);
 assert.equal(result.claimed,1);assert.equal(result.failed,1);assert.equal(job.status,"queued");
 assert.ok(events.includes("job.reclaimed"));assert.ok(events.includes("job.retry_scheduled"));
 assert.ok(queries.some(q=>q.includes("status='running' AND lease_until<=?")));assert.ok(traceOps.some(x=>x.sql.startsWith("INSERT INTO agent_traces")));assert.ok(traceOps.some(x=>x.sql.startsWith("UPDATE agent_traces SET status='failed'")));
});
