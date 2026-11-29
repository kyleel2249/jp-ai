const test=require("node:test");
const assert=require("node:assert/strict");
const worker=require("../.test-dist/index.js").default;
const enc=new TextEncoder();
const b64=value=>Buffer.from(value).toString("base64url");
const project="jopearl-test-project";
let privateKey,oldFetch;
async function token(claimOverrides={},tamper=false){
 const header=b64(JSON.stringify({alg:"RS256",typ:"JWT",kid:"test-key"}));
 const now=Math.floor(Date.now()/1000);
 const claims=b64(JSON.stringify({aud:project,iss:"https://securetoken.google.com/"+project,sub:"firebase-user-1",iat:now,exp:now+3600,auth_time:now,email:"user@example.test",email_verified:true,...claimOverrides}));
 const input=header+"."+claims;
 const signature=Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,enc.encode(input))).toString("base64url");
 const altered=signature.slice(0,8)+(signature[8]==="A"?"B":"A")+signature.slice(9);
 return input+"."+(tamper?altered:signature);
}
test("Firebase ID tokens are verified and invalid or expired tokens fail closed",async()=>{
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 privateKey=pair.privateKey;const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);jwk.kid="test-key";
 oldFetch=global.fetch;global.fetch=async()=>new Response(JSON.stringify({keys:[jwk]}),{status:200,headers:{"content-type":"application/json"}});
 const env={FIREBASE_PROJECT_ID:project,PAPER_TRADING_ENABLED:"false",DB:{prepare:()=>({bind:()=>({first:async()=>({hits:1})})})}};
 try{
  let r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options"),env);
  assert.equal(r.status,401);
  r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options",{headers:{Authorization:"Bearer not-a-jwt"}}),env);
  assert.equal(r.status,401);
  r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options",{headers:{Authorization:"Bearer "+await token()}}),env);
  assert.equal(r.status,200);const options=await r.json();assert.equal(options.paper_trading_enabled,false);
  r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options",{headers:{Authorization:"Bearer "+await token({},true)}}),env);
  assert.equal(r.status,401);
  r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options",{headers:{Authorization:"Bearer "+await token({exp:Math.floor(Date.now()/1000)-1})}}),env);
  assert.equal(r.status,401);
  for (const invalid of [
    {aud:"another-project"},
    {iss:"https://securetoken.google.com/another-project"},
    {iat:Math.floor(Date.now()/1000)+600},
    {sub:""}
  ]) {
    r=await worker.fetch(new Request("https://worker.test/api/v1/trading/options",{headers:{Authorization:"Bearer "+await token(invalid)}}),env);
    assert.equal(r.status,401);
  }
 }finally{global.fetch=oldFetch;}
});
test("health remains public while readiness requires provisioned migrations",async()=>{
 const healthy=await worker.fetch(new Request("https://worker.test/health"),{});
 assert.equal(healthy.status,200);
 const db={prepare(sql){return {all:async()=>({results:[]})};}};
 const ready=await worker.fetch(new Request("https://worker.test/ready"),{DB:db});
 assert.equal(ready.status,503);assert.equal((await ready.json()).migrations,"pending");
});

test("CORS never reflects an unapproved origin and oversized bodies are rejected",async()=>{
 const env={FIREBASE_PROJECT_ID:project,DB:{prepare:()=>({bind:()=>({first:async()=>({hits:1})})})},ALLOWED_ORIGINS:"https://app.example.test"};
 let r=await worker.fetch(new Request("https://worker.test/api/v1/trading/events",{method:"OPTIONS",headers:{Origin:"https://evil.example.test"}}),env);
 assert.equal(r.status,204);assert.equal(r.headers.get("access-control-allow-origin"),null);
 r=await worker.fetch(new Request("https://worker.test/api/v1/trading/events",{method:"OPTIONS",headers:{Origin:"https://app.example.test"}}),env);
 assert.equal(r.headers.get("access-control-allow-origin"),"https://app.example.test");
 const huge="x".repeat(65*1024);
 r=await worker.fetch(new Request("https://worker.test/api/v1/trading/events",{method:"POST",headers:{Authorization:"Bearer "+await token(),"Content-Type":"application/json"},body:huge}),env);
 assert.equal(r.status,413);
});
