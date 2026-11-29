const test=require("node:test");
const assert=require("node:assert/strict");
const {handleAiApi,handleJpAlphaApi,handleMemoryApi}=require("../.test-dist/ai.js");
const headers=new Headers();
const user={sub:"firebase-user-test",email:"test@example.invalid"};
function db(){
 const calls=[];
 return {calls,prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},async first(){return null;},async all(){return {results:[]};},async run(){calls.push({sql,args:this.args});return {success:true};}};},async batch(items){calls.push({batch:items.length});return [];}};
}
test("provider catalog exposes GPT-6.2 Sol and multiple provider options",async()=>{
 const response=await handleAiApi(new Request("https://worker.test/api/v1/ai/providers"),{DB:db()},user,headers);
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.providers.find(x=>x.id==="openai").model,"gpt-6.2-sol");
 assert.equal(data.multiple_keys_per_provider,true);
});
test("AI status remains disabled until an administrator enables inference",async()=>{
 const response=await handleAiApi(new Request("https://worker.test/api/v1/ai/status"),{DB:db(),AI_ENABLED:"false"},user,headers);
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.enabled,false);
 assert.equal(data.capabilities.memory,true);
 assert.equal(data.capabilities.vision,false);
});
test("AI generation fails closed when inference is disabled",async()=>{
 const response=await handleAiApi(new Request("https://worker.test/api/v1/ai/generate",{method:"POST",body:JSON.stringify({conversation_id:"11111111-1111-4111-8111-111111111111",message:"Hello"})}),{DB:db(),AI_ENABLED:"false"},user,headers);
 assert.equal(response.status,503);
 assert.equal((await response.json()).detail.code,"AI_PROVIDER_UNAVAILABLE");
});
test("JP-Alpha status identifies the unified orchestrator and specialist workforce",async()=>{
 const response=await handleJpAlphaApi(new Request("https://worker.test/api/v1/jp-alpha/status"),{DB:db(),AI_ENABLED:"false"},user,headers);
 const data=await response.json();
 assert.equal(data.model,"JP-Alpha");
 assert.equal(data.enabled,false);
 assert.ok(data.workforce_count>=16);
 assert.deepEqual(data.modes,["auto","fast","deep","consensus"]);
});
test("JP-Alpha agent routes fail closed until provider inference is enabled",async()=>{
 const response=await handleJpAlphaApi(new Request("https://worker.test/api/v1/agents/dispatch",{method:"POST",body:JSON.stringify({agent:"coding",task:"Review code",conversation_id:"11111111-1111-4111-8111-111111111111"})}),{DB:db(),AI_ENABLED:"false"},user,headers);
 assert.equal(response.status,503);
});
test("memory listing is user-scoped",async()=>{
 const database=db();
 const response=await handleMemoryApi(new Request("https://worker.test/api/v1/memory"),{DB:database},user,headers);
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{items:[]});
 assert.ok(database.calls.length===0);
});
test("provider credential creation requires a valid encryption secret",async()=>{
 const response=await handleAiApi(new Request("https://worker.test/api/v1/ai/credentials",{method:"POST",body:JSON.stringify({provider:"openai",api_key:"sk-test-key-123",label:"test"})}),{DB:db(),AI_ENABLED:"false"},user,headers);
 assert.equal(response.status,503);
});
test("provider credential creation encrypts key material before D1 write",async()=>{
 const database=db();
 const response=await handleAiApi(new Request("https://worker.test/api/v1/ai/credentials",{method:"POST",body:JSON.stringify({provider:"openai",api_key:"sk-test-key-123",label:"test"})}),{DB:database,AI_ENABLED:"false",AI_CREDENTIAL_ENCRYPTION_KEY:"MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="},user,headers);
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.masked_key,"Stored securely · never displayed");
 assert.ok(!JSON.stringify(data).includes("sk-test-key-123"));
 assert.ok(database.calls.some(x=>x.batch===2));
});

test("Cloudflare Workers AI activates JP-Alpha without an external provider key",async()=>{const response=await handleJpAlphaApi(new Request("https://worker.test/api/v1/jp-alpha/status"),{DB:db(),AI_ENABLED:"true",AI:{run:async()=>({response:"ok"})}},user,headers);const data=await response.json();assert.equal(data.enabled,true);assert.equal(data.engines[0].provider,"cloudflare");assert.equal(data.engines[0].model,"@hf/nousresearch/hermes-2-pro-mistral-7b");});
