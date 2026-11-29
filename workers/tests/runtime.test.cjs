const test=require("node:test");
const assert=require("node:assert/strict");
const {executeRuntimeTool,handleRuntimeApi}=require("../.test-dist/runtime.js");
function db(){const calls=[];return {calls,prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},async first(){return null;},async all(){return {results:[]};},async run(){calls.push({sql,args:this.args});return {success:true};}}}}}
test("calculator tool evaluates bounded arithmetic and records an audit event",async()=>{const database=db();const result=await executeRuntimeTool({DB:database},"user-1","calculator",{expression:"(12+8)*3"});assert.equal(result.result,60);assert.ok(database.calls.some(x=>x.sql.includes("tool_execution_audit")));});
test("calculator rejects non-arithmetic input instead of evaluating arbitrary code",async()=>{await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-1","calculator",{expression:"process.exit()"}),/invalid_expression/);});
test("sandbox endpoint requires the isolated Browser Run runtime",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({language:"python",code:"print(2**8+1)"})}),{DB:db()},{sub:"u"},new Headers());const x=await r.json();assert.equal(r.status,503);assert.equal(x.detail,"sandbox_unavailable");});
test("MCP connection rejects non-HTTPS and private network targets",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp",{method:"POST",body:JSON.stringify({name:"bad",server_url:"http://127.0.0.1:8080"})}),{DB:db()},{sub:"u"},new Headers());assert.equal(r.status,422);});
test("runtime status declares only implemented public tools and safe sandbox boundary",async()=>{const r=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/status"),{DB:db()},{sub:"u"},new Headers());const x=await r.json();assert.ok(x.tools.includes("web_search"));assert.ok(x.tools.includes("semantic_search"));assert.ok(x.tools.includes("file_export"));assert.ok(x.tools.includes("browser_render"));assert.ok(x.tools.includes("code_interpreter"));assert.ok(x.tools.includes("audio_transcribe"));assert.ok(x.tools.includes("image_qa"));assert.match(x.sandbox,/sandbox unavailable/);});

test("semantic file search ranks private chunks by embedding similarity",async()=>{
 const database={prepare(sql){return {bind(){return this;},async all(){return {results:sql.includes("knowledge_chunks_fts")?[{chunk_id:"c1",file_id:"f1",filename:"strategy.md",source:"strategy.md",content:"order flow imbalance and liquidity",score:-1}]:[{id:"c1",file_id:"f1",source:"strategy.md",content:"order flow imbalance and liquidity",embedding_json:JSON.stringify([1,0,0])},{id:"c2",file_id:"f2",source:"notes.md",content:"unrelated weather notes",embedding_json:JSON.stringify([0,1,0])}]};}}}};
 const env={DB:database,AI:{run:async()=>({data:[[1,0,0]]})}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/semantic-search",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"order flow imbalance"})}),env,{sub:"u"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.mode,"hybrid_lexical_vector_rrf");
 assert.equal(result.lexical_matches,1);
 assert.equal(result.results[0].chunk_id,"c1");
 assert.ok(result.results[0].semantic_similarity>0.99);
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

test("file export creates a private indexed Markdown artifact",async()=>{
 const calls=[],stored=[];
 const database={prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return null;},async all(){return {results:[]};},async run(){calls.push({sql,args:this.args});return {success:true};}}}};
 const bucket={async put(key,value,options){stored.push({key,value,options});},async delete(){},async get(){return null;}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/export",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({filename:"analysis.md",mime_type:"text/markdown",content:"# Analysis\\n\\nVerified result"})}),{DB:database,MEDIA_BUCKET:bucket},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,201);
 assert.equal(result.filename,"analysis.md");
 assert.equal(result.status,"indexed");
 assert.equal(stored.length,1);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO file_assets")));
});
test("file export rejects executable or unsupported file formats",async()=>{
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/export",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({filename:"payload.html",mime_type:"text/html",content:"<script>bad()</script>"})}),{DB:db(),MEDIA_BUCKET:{put:async()=>{throw new Error("should not write")}}},{sub:"user-a"},new Headers());
 assert.equal(response.status,422);
});
test("file download is private and returns attachment security headers",async()=>{
 const row={id:"11111111-1111-4111-8111-111111111111",user_id:"user-a",filename:"report.csv",mime_type:"text/csv",size_bytes:4,storage_key:"users/user-a/report"};
 const database={prepare(sql){return {bind(){return this;},async first(){return row;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+row.id),{DB:database,MEDIA_BUCKET:{get:async()=>({body:new Response("data").body})}},{sub:"user-a"},new Headers());
 assert.equal(response.status,200);
 assert.equal(response.headers.get("content-disposition"),'attachment; filename="report.csv"');
 assert.equal(response.headers.get("cache-control"),"private, no-store");
 assert.equal(await response.text(),"data");
});
test("file deletion is owner-scoped and removes only that file's indexed chunks",async()=>{
 const row={id:"11111111-1111-4111-8111-111111111111",user_id:"user-a",filename:"same-name.md",storage_key:"users/user-a/file"};
 const calls=[],deleted=[];
 const database={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},async first(){return row;},async all(){return {results:[{id:"chunk-1"},{id:"chunk-2"}]};},async run(){calls.push({sql,args:this.args});return {success:true};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+row.id,{method:"DELETE"}),{DB:database,MEDIA_BUCKET:{delete:async key=>deleted.push(key)}},{sub:"user-a"},new Headers());
 assert.equal(response.status,204);
 assert.deepEqual(deleted,[row.storage_key]);
 assert.ok(calls.some(x=>x.sql.includes("chunk_id IN (SELECT id FROM knowledge_chunks WHERE file_id=? AND user_id=?)")));
 assert.ok(!calls.some(x=>x.sql.includes("DELETE FROM knowledge_chunks_fts WHERE user_id=? AND source=?")));
});
test("file deletion also removes the user's Vectorize embeddings before storage cleanup",async()=>{
 const row={id:"11111111-1111-4111-8111-111111111111",user_id:"user-a",filename:"vector.md",storage_key:"users/user-a/vector"},removed=[],deleted=[];
 const database={prepare(sql){return {bind(){return this;},async first(){return row;},async all(){return {results:[{id:"chunk-a"},{id:"chunk-b"}]};},async run(){return {success:true};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+row.id,{method:"DELETE"}),{DB:database,MEDIA_BUCKET:{delete:async key=>deleted.push(key)},VECTORIZE:{deleteByIds:async ids=>removed.push(...ids)}},{sub:"user-a"},new Headers());
 assert.equal(response.status,204);assert.deepEqual(removed,["chunk-a","chunk-b"]);assert.deepEqual(deleted,[row.storage_key]);
});
test("file deletion fails closed when Vectorize cleanup fails",async()=>{
 const row={id:"11111111-1111-4111-8111-111111111111",user_id:"user-a",filename:"vector.md",storage_key:"users/user-a/vector"};let deleted=false;
 const database={prepare(sql){return {bind(){return this;},async first(){return row;},async all(){return {results:[{id:"chunk-a"}]};},async run(){return {success:true};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+row.id,{method:"DELETE"}),{DB:database,MEDIA_BUCKET:{delete:async()=>{deleted=true;}},VECTORIZE:{deleteByIds:async()=>{throw new Error("index unavailable");}}},{sub:"user-a"},new Headers());
 assert.equal(response.status,503);assert.equal(deleted,false);
});
test("file deletion does not reveal or remove another user's file",async()=>{
 let deleted=false;
 const database={prepare(){return {bind(){return this;},async first(){return null;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/11111111-1111-4111-8111-111111111111",{method:"DELETE"}),{DB:database,MEDIA_BUCKET:{delete:async()=>{deleted=true;}}},{sub:"user-b"},new Headers());
 assert.equal(response.status,404);
 assert.equal(deleted,false);
});

test("JP-Alpha file_export tool writes a bounded private Markdown artifact",async()=>{
 const calls=[],stored=[];
 const database={prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return null;},async all(){return {results:[]};},async run(){calls.push(sql);return {success:true};}}}};
 const bucket={async put(key,value,options){stored.push({key,value,options});}};
 const result=await executeRuntimeTool({DB:database,MEDIA_BUCKET:bucket},"user-a","file_export",{filename:"answer.md",content:"# Answer\\nVerified"});
 assert.equal(result.filename,"answer.md");
 assert.equal(result.status,"indexed");
 assert.equal(stored.length,1);
 assert.ok(calls.some(sql=>sql.includes("INSERT INTO file_assets")));
 assert.ok(calls.some(sql=>sql.includes("tool_execution_audit")));
});
test("JP-Alpha file_export refuses unsupported file types",async()=>{
 await assert.rejects(()=>executeRuntimeTool({DB:db(),MEDIA_BUCKET:{put:async()=>{}}},"user-a","file_export",{filename:"payload.html",content:"<script>unsafe</script>",mime_type:"text/html"}),/unsupported_export_format/);
});

test("MCP tool calls are queued for approval and never executed on request",async()=>{
 const statements=[];
 const database={prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return sql.includes("FROM mcp_connections")?{id:"22222222-2222-4222-8222-222222222222"}:null;},async all(){return {results:[]};},async run(){statements.push({sql,args:this.args});return {success:true,meta:{changes:1}};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp/22222222-2222-4222-8222-222222222222/tools",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"call",name:"send_message",arguments:{text:"hello"}})}),{DB:database},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,202);
 assert.equal(result.status,"pending_approval");
 assert.ok(statements.some(x=>x.sql.includes("INSERT INTO mcp_tool_approvals")));
 assert.ok(!statements.some(x=>x.sql.includes("UPDATE mcp_connections SET session_id")));
});
test("MCP approval denial is user-scoped and does not contact the remote server",async()=>{
 const approvalId="33333333-3333-4333-8333-333333333333";
 const row={id:approvalId,user_id:"user-a",connection_id:"22222222-2222-4222-8222-222222222222",tool_name:"send_message",arguments_json:"{}",status:"pending",expires_at:new Date(Date.now()+60000).toISOString()};
 const statements=[];
 const database={prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return row;},async run(){statements.push(sql);return {success:true,meta:{changes:1}};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp/approvals/"+approvalId,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({decision:"deny"})}),{DB:database},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.status,"denied");
 assert.ok(statements.some(sql=>sql.includes("status='denied'")));
 assert.ok(!statements.some(sql=>sql.includes("UPDATE mcp_connections SET session_id")));
});
test("MCP approval cannot be read by a different user",async()=>{
 const database={prepare(){return {bind(){return this;},async first(){return null;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp/approvals/33333333-3333-4333-8333-333333333333",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({decision:"approve"})}),{DB:database},{sub:"user-b"},new Headers());
 assert.equal(response.status,404);
});

test("image question endpoint uses the private image and Workers AI vision model",async()=>{
 const fileId="44444444-4444-4444-8444-444444444444";
 const row={id:fileId,filename:"chart.png",mime_type:"image/png",size_bytes:4,storage_key:"users/user-a/chart"};
 let modelInput;
 const database={prepare(){return {bind(){return this;},async first(){return row;},async run(){return {success:true};}}}};
 const bucket={async get(){return {arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer};}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+fileId+"/vision",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({question:"What does this chart show?"})}),{DB:database,MEDIA_BUCKET:bucket,AI_VISION_ENABLED:"true",AI:{run:async(model,input)=>{assert.equal(model,"@cf/meta/llama-3.2-11b-vision-instruct");modelInput=input;return {response:"A simple chart."};}}},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.answer,"A simple chart.");
 assert.match(modelInput.image,/^data:image\/png;base64,/);
});
test("image vision is disabled by default and does not invoke Workers AI",async()=>{
 let called=false;
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/44444444-4444-4444-8444-444444444444/vision",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({question:"Describe"})}),{DB:db(),AI:{run:async()=>{called=true;return {};}}},{sub:"user-a"},new Headers());
 assert.equal(response.status,503);
 assert.equal(called,false);
});
test("image vision cannot read another user's image",async()=>{
 const database={prepare(){return {bind(){return this;},async first(){return null;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/44444444-4444-4444-8444-444444444444/vision",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({question:"Describe"})}),{DB:database,MEDIA_BUCKET:{get:async()=>null},AI_VISION_ENABLED:"true",AI:{run:async()=>({response:"should not run"})}},{sub:"user-b"},new Headers());
 assert.equal(response.status,422);
 const result=await response.json();
 assert.equal(result.detail,"file_not_found");
});

test("private audio transcription uses Whisper and returns text and captions",async()=>{
 const fileId="55555555-5555-4555-8555-555555555555";
 const row={id:fileId,filename:"voice.webm",mime_type:"audio/webm",size_bytes:4,storage_key:"users/user-a/voice"};
 let modelInput;
 const database={prepare(){return {bind(){return this;},async first(){return row;},async run(){return {success:true};}}}};
 const bucket={async get(){return {arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer};}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/"+fileId+"/transcribe",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}),{DB:database,MEDIA_BUCKET:bucket,AI_AUDIO_TRANSCRIPTION_ENABLED:"true",AI:{run:async(model,input)=>{assert.equal(model,"@cf/openai/whisper-large-v3-turbo");modelInput=input;return {text:"Hello from Jopearl.",word_count:3,vtt:"WEBVTT"};}}},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.text,"Hello from Jopearl.");
 assert.equal(result.vtt,"WEBVTT");
 assert.ok(modelInput.audio.length>0);
});
test("audio transcription is disabled by default and does not call Workers AI",async()=>{
 let called=false;
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/55555555-5555-4555-8555-555555555555/transcribe",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}),{DB:db(),AI:{run:async()=>{called=true;return {text:"no"};}}},{sub:"user-a"},new Headers());
 assert.equal(response.status,503);
 assert.equal(called,false);
});
test("audio transcription cannot read another user's private file",async()=>{
 const database={prepare(){return {bind(){return this;},async first(){return null;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/55555555-5555-4555-8555-555555555555/transcribe",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}),{DB:database,MEDIA_BUCKET:{get:async()=>null},AI_AUDIO_TRANSCRIPTION_ENABLED:"true",AI:{run:async()=>({text:"should not run"})}},{sub:"user-b"},new Headers());
 assert.equal(response.status,422);
 const result=await response.json();
 assert.equal(result.detail,"file_not_found");
});

test("browser rendering fails closed when the Browser Run binding is unavailable",async()=>{
 await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-a","browser_render",{url:"https://example.com"}),/browser_run_unavailable/);
});

test("public HTTPS tools and browser navigation reject every IP literal and local hostname",async()=>{
 for(const url of ["https://127.0.0.1/","https://10.0.0.1/","https://192.0.2.1/","https://[::1]/","https://[fd00::1]/","https://localhost/","https://service.local/","https://host.test/"]){
  await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-a","web_fetch",{url}),/unsafe_url/);
 }
});

test("code interpreter fails closed when the isolated Browser Run sandbox is unavailable",async()=>{
 await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-a","code_interpreter",{language:"python",code:"print(1+1)"}),/sandbox_unavailable/);
});
test("code interpreter rejects unsupported languages and oversized source before launching a browser",async()=>{
 await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-a","code_interpreter",{language:"ruby",code:"puts 1"}),/unsupported_language/);
 await assert.rejects(()=>executeRuntimeTool({DB:db()},"user-a","code_interpreter",{language:"javascript",code:"x".repeat(15001)}),/code_size_limit/);
});

test("sandbox execute API routes to the isolated interpreter and fails closed without Browser Run",async()=>{
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({language:"python",code:"print(2 + 2)"})}),{DB:db()},{sub:"user-a"},new Headers());
 assert.equal(response.status,503);
 const result=await response.json();
 assert.equal(result.detail,"sandbox_unavailable");
});
test("sandbox execute API rejects oversized source without truncating it",async()=>{
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({language:"javascript",code:"x".repeat(15001)})}),{DB:db()},{sub:"user-a"},new Headers());
 assert.equal(response.status,413);
 const result=await response.json();
 assert.equal(result.detail,"code_size_limit");
});

test("MCP approval listing expires stale requests before returning pending actions",async()=>{
 const statements=[];
 const database={prepare(sql){return {bind(...args){this.args=args;return this;},async run(){statements.push(sql);return {success:true,meta:{changes:1}};},async all(){return {results:[]};}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/mcp/approvals"),{DB:database},{sub:"user-a"},new Headers());
 assert.equal(response.status,200);
 assert.ok(statements.some(sql=>sql.includes("status='expired'")&&sql.includes("expires_at<=")));
});

test("Vectorize retrieval applies per-user metadata filtering and hydrates matched private chunks",async()=>{
 const chunkId="11111111-1111-4111-8111-111111111111";
 const database={prepare(sql){return {bind(){return this;},async all(){if(sql.includes("knowledge_chunks_fts"))return {results:[]};if(sql.includes("k.id IN"))return {results:[{chunk_id:chunkId,file_id:"f-1",filename:"notes.md",source:"notes.md",content:"private vector result"}]};return {results:[]};}}}};
 let queryOptions;
 const vectorize={query:async(vector,options)=>{queryOptions=options;return {matches:[{id:chunkId,score:.98,metadata:{user_id:"user-a"}}]};},upsert:async()=>({})};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/files/semantic-search",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:"private notes"})}),{DB:database,AI:{run:async()=>({data:[[1,0,0]]})},VECTORIZE:vectorize},{sub:"user-a"},new Headers());
 const result=await response.json();
 assert.equal(response.status,200);
 assert.equal(result.mode,"vectorize_hybrid_rrf");
 assert.deepEqual(queryOptions.filter,{user_id:"user-a"});
 assert.equal(result.results[0].content,"private vector result");
});

test("JP-Alpha orderflow tool returns bounded public Binance analytics and market impact",async()=>{
 const original=global.fetch,now=Date.now();
 const depth={bids:Array.from({length:20},(_,i)=>[String(100-i*.01),"100"]),asks:Array.from({length:20},(_,i)=>[String(100.1+i*.01),"100"])};
 const trades=Array.from({length:50},(_,i)=>({p:String(100+i*.001),q:"1",m:false,T:now-1000+i*10}));
 const candles=Array.from({length:60},(_,i)=>[now-3600000+i*60000,"100","100.2","99.8",String(100+i*.01),"10",now-3540001+i*60000]);
 global.fetch=async url=>new Response(JSON.stringify(String(url).includes("depth?")?depth:String(url).includes("aggTrades?")?trades:candles),{status:200,headers:{"content-type":"application/json"}});
 try{
  const result=await executeRuntimeTool({DB:db()},"user-1","orderflow_analysis",{symbol:"BTCUSDT"});
  assert.equal(result.symbol,"BTCUSDT");
  assert.equal(result.risk.execution,"disabled");
  assert.equal(result.market_impact.sample_notional_usdt,10000);
  assert.equal(result.market_impact.buy.fully_filled,true);
 }finally{global.fetch=original;}
});

test("isolated sandbox rejects more than three private file mounts",async()=>{
 const ids=["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222","33333333-3333-4333-8333-333333333333","44444444-4444-4444-8444-444444444444"];
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({language:"python",code:"print(1)",file_ids:ids})}),{DB:db()},{sub:"user-1"},new Headers());
 assert.equal(response.status,422);assert.equal((await response.json()).detail,"sandbox_file_limit");
});
test("isolated sandbox rejects private file mounts owned by another user",async()=>{
 const database={prepare(sql){return {bind(){return this;},async first(){assert.match(sql,/file_assets WHERE id=\? AND user_id=\?/);return null;}}}};
 const response=await handleRuntimeApi(new Request("https://worker.test/api/v1/runtime/sandbox/execute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({language:"javascript",code:"files",file_ids:["11111111-1111-4111-8111-111111111111"]})}),{DB:database},{sub:"user-2"},new Headers());
 assert.equal(response.status,422);assert.equal((await response.json()).detail,"sandbox_file_not_found");
});
