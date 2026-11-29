type User = { sub: string };
type Env = { DB: D1Database; AI?: Ai; MEDIA_BUCKET?: R2Bucket };
const FEATURES = [
{id:"internet_access",name:"Internet access",state:"partial",detail:"Outbound HTTPS to configured provider endpoints."},
{id:"web_search",name:"Web search",state:"partial",detail:"OpenAI Responses web_search for eligible research requests."},
{id:"function_calling",name:"Function calling and execution",state:"foundation",detail:"Permissioned tool registry remains in development."},
{id:"file_search",name:"File search and vector retrieval",state:"foundation",detail:"D1 FTS foundation; object storage and vector indexing remain."},
{id:"code_interpreter",name:"Code interpreter",state:"external_dependency",detail:"Requires an isolated sandbox."},
{id:"computer_use",name:"Computer-use automation",state:"external_dependency",detail:"Requires remote browser runtime and approval policies."},
{id:"mcp",name:"MCP integrations",state:"foundation",detail:"Connection metadata is prepared; protocol runtime remains."},
{id:"image_generation",name:"Image generation",state:"partial",detail:"Cloudflare Workers AI FLUX.1 Schnell; private media bucket required."},
{id:"video_generation",name:"Video generation",state:"foundation",detail:"UGC storyboard and subtitle generation are implemented; MP4 assembly and paid generative video are not enabled."},
{id:"file_attachments",name:"File attachments",state:"foundation",detail:"File ingestion pipeline remains in development."},
{id:"image_vision",name:"Image attachments and vision",state:"foundation",detail:"Image editing and multimodal input are not yet enabled."},
{id:"voice_audio_video",name:"Voice, audio, UGC video",state:"partial",detail:"Cloudflare Aura-2 narration and UGC storyboards; full MP4 assembly is not yet implemented."},
{id:"autonomous_skills",name:"Autonomous skill-loading runtime",state:"foundation",detail:"Skill manifests are prepared; sandboxed runtime remains."},
{id:"automatic_memory",name:"Automatic memory summarisation",state:"foundation",detail:"Summary storage is prepared; summarisation remains."}
] as const;
const json=(data:unknown,status:number,headers:Headers)=>new Response(JSON.stringify(data),{status,headers});
export async function handleCapabilitiesApi(request:Request,env:Env,user:User,headers:Headers):Promise<Response>{
 if(request.method!=="GET")return json({detail:"Method not allowed"},405,headers);
 const rows=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('file_assets','knowledge_chunks','tool_execution_audit','mcp_connections','skill_definitions','user_skill_settings','memory_summaries','media_jobs','agent_runs')").all<{name:string}>();
 const ready=new Set((rows.results??[]).map(x=>x.name));
 return json({product:"Jopearl AI",orchestrator:"JP-Alpha",version:"3.1-media-studio",user_id:user.sub,capabilities:FEATURES.map(f=>({...f,...(f.id==="image_generation"?{available:!!env.AI&&!!env.MEDIA_BUCKET}:f.id==="voice_audio_video"?{available:!!env.AI&&!!env.MEDIA_BUCKET}: {})})),foundation:{schema_ready:ready.size===9,tables_ready:ready.size,expected_tables:9,full_text_index_ready:ready.has("knowledge_chunks")},media:{ai_binding:!!env.AI,private_storage:!!env.MEDIA_BUCKET,video_generation_enabled:false,video_assembly:"storyboard_only"},security:{user_scoped_data:true,tool_audit_trail:ready.has("tool_execution_audit"),external_actions_require_approval:true,arbitrary_code_in_worker:false,secrets_exposed_to_client:false}},200,headers);
}
