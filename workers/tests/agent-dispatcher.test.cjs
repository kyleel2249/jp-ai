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
 let queries=0;const env={AI_ENABLED:"true",DB:{prepare(sql){queries++;return {bind(){return this;},async first(){assert.match(sql,/status='queued'/);return null;}};}}};
 const result=await dispatchQueuedAgentJobs(env,1);
 assert.deepEqual(result,{claimed:0,completed:0,failed:0});
 assert.equal(queries,1);
});
