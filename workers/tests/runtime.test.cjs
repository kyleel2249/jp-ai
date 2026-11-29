const test=require("node:test");
const assert=require("node:assert/strict");
const {executeRuntimeTool,handleRuntimeApi}=require("../.test-dist/runtime.js");
function db(){const calls=[];return {calls,prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},async first(){return null;},async all(){return {results:[]};},async run(){calls.push({sql,args:this.args});return {success:true};}}}}}
test("calculator tool evaluates bounded arithmetic and records an audit event",async()=>{const database=db();const result=await executeRuntimeTool({DB:database},"user-1","calculator",{expression:"(12+8)*3"});assert.equal(result.result,60);assert.ok(database.calls.some(x=>x.sql.includes("tool_execution_audit")));});
test("calculator rejects non-arithmetic input instead of evaluating arbitrary code",async()=>{await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-1","calculator",{expression:"process.exit()"}),/invalid_expression/);});
test("sandbox endpoint is deliberately limited to arithmetic",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",body:JSON.stringify({expression:"2^8+1"})}),{DB:db()},{sub:"u"},new Headers());const x=await r.json();assert.equal(r.status,200);assert.equal(x.result,257);assert.match(x.note,/not an arbitrary-code shell/);});
test("MCP connection rejects non-HTTPS and private network targets",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp",{method:"POST",body:JSON.stringify({name:"bad",server_url:"http://127.0.0.1:8080"})}),{DB:db()},{sub:"u"},new Headers());assert.equal(r.status,422);});
test("runtime status declares only implemented public tools and safe sandbox boundary",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/status"),{DB:db()},{sub:"u"},new Headers());const x=await r.json();assert.ok(x.tools.includes("web_search"));assert.ok(x.tools.includes("semantic_search"));assert.match(x.sandbox,/arithmetic evaluator/);});

test("semantic file search ranks private chunks by embedding similarity",async()=>{
 const database={prepare(sql){return {bind(){return this;},async all(){return {results:[{id:"c1",file_id:"f1",source:"strategy.md",content:"order flow imbalance and liquidity",embedding_json:JSON.stringify([1,0,0])},{id:"c2",file_id:"f2",source:"notes.md",content:"unrelated weather notes",embedding_json:JSON.stringify([0,1,0])}]};}}}};
 const env={DB:database,AI:{run:async()=>({data:[[1,0,0]]})}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/semantic-search",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"order flow imbalance"})}),env,{sub:"u"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.mode,"semantic_bounded_scan");
 assert.equal(result.results[0].id,"c1");
 assert.ok(result.results[0].similarity>0.99);
});
test("semantic file search safely falls back to lexical retrieval without Workers AI",async()=>{
 const database={prepare(sql){return {bind(){return this;},async all(){return {results:[]};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/semantic-search",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"risk management"})}),{DB:database},{sub:"u"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.mode,"lexical_fallback");
});

test("built-in skill registry exposes engineering, security, trading and evaluation profiles",async()=>{
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/skills"),{DB:db()},{sub:"u"},new Headers());
 const data=await response.json();
 const ids=data.items.map(x=>x.id);
 assert.ok(ids.includes("engineering-quality"));
 assert.ok(ids.includes("security-review"));
 assert.ok(ids.includes("trading-orderflow-analysis"));
 assert.ok(ids.includes("agent-evaluation"));
 assert.ok(data.items.find(x=>x.id==="trading-orderflow-analysis").instructions.includes("Never place orders"));
});
