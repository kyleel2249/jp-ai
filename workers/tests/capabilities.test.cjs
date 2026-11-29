const test=require("node:test");
const assert=require("node:assert/strict");
const {handleCapabilitiesApi}=require("../.test-dist/capabilities.js");
function db(){return {prepare(){return {async all(){return {results:["file_assets","knowledge_chunks","tool_execution_audit","mcp_connections","skill_definitions","user_skill_settings","memory_summaries","media_jobs","agent_runs","mcp_tool_approvals","agent_jobs","agent_job_events","agent_traces","agent_evaluations"].map(name=>({name}))};}};}};}
test("capabilities endpoint reports runtime state and safe boundaries",async()=>{
 const response=await handleCapabilitiesApi(new Request("https://worker.test/api/v1/capabilities"),{DB:db()},{sub:"user-1"},new Headers());
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.orchestrator,"JP-Alpha");
 assert.equal(data.foundation.schema_ready,true);
 assert.equal(data.capabilities.find(x=>x.id==="web_search").state,"implemented");
 assert.equal(data.capabilities.find(x=>x.id==="function_calling").state,"implemented");
 assert.equal(data.capabilities.find(x=>x.id==="automatic_memory").state,"implemented");
 assert.equal(data.capabilities.find(x=>x.id==="computer_use").state,"partial");
 assert.equal(data.capabilities.find(x=>x.id==="browser_render").state,"implemented");
 assert.match(data.capabilities.find(x=>x.id==="file_search").detail,/hybrid lexical\/vector reciprocal-rank fusion/);
 assert.equal(data.capabilities.find(x=>x.id==="agent_evaluation").state,"partial");
 assert.equal(data.capabilities.find(x=>x.id==="trading_intelligence").state,"partial");
 assert.equal(data.security.arbitrary_code_in_worker,false);
});
