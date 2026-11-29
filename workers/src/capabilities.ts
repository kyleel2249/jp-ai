type User = { sub: string };
type Env = { DB: D1Database };
const FEATURES = [
{id:"internet_access",name:"Internet access",state:"partial",detail:"Outbound HTTPS is available to configured provider endpoints; unrestricted browsing is not exposed."},
{id:"web_search",name:"Web search",state:"partial",detail:"OpenAI Responses web_search is wired for eligible research requests; citations depend on provider output."},
{id:"function_calling",name:"Function calling and execution",state:"foundation",detail:"Tool audit storage is prepared; permissioned tool registry and execution loop remain."},
{id:"file_search",name:"File search and vector retrieval",state:"foundation",detail:"File metadata, text chunks and FTS index are prepared; object storage, ingestion and vector index remain."},
{id:"code_interpreter",name:"Code interpreter",state:"external_dependency",detail:"Requires an isolated sandbox; untrusted code must never execute inside the public Worker."},
{id:"computer_use",name:"Computer-use automation",state:"external_dependency",detail:"Requires remote browser/desktop runtime, user approval and domain/action policies."},
{id:"mcp",name:"MCP integrations",state:"foundation",detail:"Per-user connection and approval metadata are prepared; protocol client, OAuth and secure tool proxy remain."},
{id:"image_generation",name:"Image generation",state:"external_dependency",detail:"Requires an image-capable provider/model and media storage pipeline."},
{id:"video_generation",name:"Video generation",state:"external_dependency",detail:"Requires provider, asynchronous job runner and object storage; quotas or paid credits may apply."},
{id:"file_attachments",name:"File attachments",state:"foundation",detail:"Attachment metadata is prepared; R2/object storage, upload endpoints and Android picker UI remain."},
{id:"image_vision",name:"Image attachments and vision",state:"external_dependency",detail:"Requires multimodal request parsing, image storage and configured vision model."},
{id:"voice_audio_video",name:"Voice, audio, UGC video",state:"external_dependency",detail:"Requires Android capture/playback UI and speech, transcription and video provider adapters."},
{id:"autonomous_skills",name:"Autonomous skill-loading runtime",state:"foundation",detail:"Skill manifests and user enablement storage are prepared; signing, policy validation and sandboxed loading remain."},
{id:"automatic_memory",name:"Automatic memory summarisation",state:"foundation",detail:"Summary storage is prepared; consent-aware summarisation, deduplication and retrieval remain."}
] as const;
const json = (data: unknown, status: number, headers: Headers) => new Response(JSON.stringify(data), {status, headers});
export async function handleCapabilitiesApi(request: Request, env: Env, user: User, headers: Headers): Promise<Response> {
 if (request.method !== "GET") return json({detail:"Method not allowed"},405,headers);
 const rows = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('file_assets','knowledge_chunks','tool_execution_audit','mcp_connections','skill_definitions','user_skill_settings','memory_summaries','media_jobs','agent_runs')").all<{name:string}>();
 const ready = new Set((rows.results ?? []).map(x => x.name));
 const storageReady = ready.has("file_assets") && ready.has("knowledge_chunks");
 return json({
  product:"Jopearl AI",orchestrator:"JP-Alpha",version:"3.0-capability-foundation",user_id:user.sub,
  capabilities:FEATURES.map(f => ({...f,...(f.id === "file_search" ? {storage_ready:storageReady} : {})})),
  foundation:{schema_ready:ready.size === 9,tables_ready:ready.size,expected_tables:9,full_text_index_ready:storageReady},
  security:{user_scoped_data:true,tool_audit_trail:ready.has("tool_execution_audit"),external_actions_require_approval:true,arbitrary_code_in_worker:false,secrets_exposed_to_client:false},
  notice:"Capability state distinguishes implemented integrations from database foundations and external dependencies."
 },200,headers);
}
