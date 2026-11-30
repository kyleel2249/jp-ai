const baseUrl = (process.env.EXPO_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");
const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export const apiConfigured = Boolean(baseUrl);

export class ApiError extends Error {
  constructor(readonly status: number) { super(`API request failed (${status})`); this.name = "ApiError"; }
}
export type RemoteMessage = { id: string; role: "user" | "assistant" | "system" | "tool"; content: string; created_at: string };
export type RemoteSummary = { id: string; title: string; updated_at: string };
export type RemoteConversation = RemoteSummary & { messages: RemoteMessage[]; has_more?: boolean };

export async function request<T>(token: string, path: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T | null> {
  if (!baseUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/api/v1${path}`, {
      ...init,
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
    });
    if (!response.ok) throw new ApiError(response.status);
    if (response.status === 204) return null;
    return await response.json() as T;
  } finally { clearTimeout(timer); }
}
const idempotency = (key?: string): Record<string, string> => (key ? { "Idempotency-Key": key } : {});
const path = (conversationId: string) => `/conversations/${encodeURIComponent(conversationId)}`;

export async function listRemoteConversations(token: string): Promise<RemoteSummary[] | null> {
  if (!baseUrl) return null;
  const items = new Map<string, RemoteSummary>();
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await request<{ items: RemoteSummary[] }>(token, `/conversations?limit=${PAGE_SIZE}${cursor}`);
    const batch = result?.items ?? [];
    batch.forEach(item => items.set(item.id, item));
    const last = batch[batch.length - 1];
    if (batch.length < PAGE_SIZE || !last) break;
    cursor = `&before=${encodeURIComponent(last.updated_at)}&before_id=${encodeURIComponent(last.id)}`;
  }
  return [...items.values()];
}
export async function getRemoteConversation(token: string, conversationId: string) {
  return request<RemoteConversation>(token, path(conversationId));
}
export async function createRemoteConversation(token: string, title: string, key?: string) {
  return request<{ id: string; title?: string }>(token, "/conversations", {
    method: "POST", headers: idempotency(key), body: JSON.stringify({ title }),
  });
}
export async function appendRemoteMessage(token: string, conversationId: string, content: string, key?: string) {
  return request<{ id: string }>(token, `${path(conversationId)}/messages`, {
    method: "POST", headers: idempotency(key), body: JSON.stringify({ role: "user", content }),
  });
}
export async function renameRemoteConversation(token: string, conversationId: string, title: string) {
  return request<RemoteSummary>(token, path(conversationId), { method: "PATCH", body: JSON.stringify({ title }) });
}
export async function deleteRemoteConversation(token: string, conversationId: string) {
  return request<null>(token, path(conversationId), { method: "DELETE" });
}


export type GeneratedAssistantMessage = {
  id: string;
  conversation_id: string;
  role: "assistant";
  content: string;
  model_provider: string;
  model_name: string;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  created_at: string;
};

export async function generateAssistantResponse(
  token: string, conversationId: string, message: string, requestKey: string, attachmentIds: string[] = [],
): Promise<GeneratedAssistantMessage> {
  const result = await request<GeneratedAssistantMessage>(token, "/ai/generate", {
    method: "POST",
    headers: idempotency(requestKey),
    body: JSON.stringify({ conversation_id: conversationId, message, attachment_ids: attachmentIds.slice(0,4) }),
  }, 120_000);
  if (!result) throw new ApiError(503);
  return result;
}


export async function generateAssistantResponseStream(
  token: string, conversationId: string, message: string, requestKey: string, attachmentIds: string[] = [],
  onDelta: (text: string) => void,
): Promise<GeneratedAssistantMessage> {
  if (!baseUrl) throw new ApiError(503);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(baseUrl + "/api/v1/ai/generate/stream", {
      method: "POST", signal: controller.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...idempotency(requestKey) },
      body: JSON.stringify({ conversation_id: conversationId, message, attachment_ids: attachmentIds.slice(0, 4) }),
    });
    if (!response.ok) throw new ApiError(response.status);
    let result: GeneratedAssistantMessage | null = null;
    let failure = "";
    const consume = (raw: string) => {
      const line = raw.trim();
      if (!line.startsWith("data:")) return;
      const value = line.slice(5).trim();
      if (!value || value === "[DONE]") return;
      let event: any;
      try { event = JSON.parse(value); } catch { return; }
      if (event.type === "delta" && typeof event.text === "string") onDelta(event.text);
      else if (event.type === "complete" && event.message) result = event.message as GeneratedAssistantMessage;
      else if (event.type === "error") failure = String(event.message || "AI generation failed");
    };
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          lines.forEach(consume);
        }
        if (buffer) consume(buffer);
      } finally { reader.releaseLock(); }
    } else {
      const body = await response.text();
      body.split(/\r?\n/).forEach(consume);
    }
    if (failure) throw new Error(failure);
    if (!result) throw new ApiError(502);
    return result;
  } finally { clearTimeout(timer); }
}

export async function getAiProviderStatus(token: string): Promise<{
  enabled: boolean; provider: string | null; model: string | null; reason: string | null;
} | null> {
  return request(token, "/ai/status");
}


export type JPAlphaMode = "auto" | "fast" | "deep" | "consensus";
export type SpecialistAgent = "general" | "research" | "writing" | "coding" | "analysis" | "planning" | "orchestrator" | "jp_alpha" | "software_delivery" | "frontend_experience" | "ai_solutions_architect" | "ai_engineer" | "multi_agent_systems_engineer" | "quantitative_developer" | "trading_systems_engineer" | "financial_risk_specialist" | "data_scientist" | "data_engineer" | "cybersecurity_engineer" | "cloud_platform_engineer" | "database_engineer" | "blockchain_engineer" | "product_strategist" | "technology_entrepreneur" | "business_development_specialist" | "digital_transformation_consultant" | "web_application_developer" | "product_ux_designer" | "technical_writer_educator" | "research_scientist" | "computational_optimization_engineer" | "enterprise_systems_architect";
export type AgentDispatchResult = {
  id: string;
  agent: SpecialistAgent;
  specialists?: string[];
  status: "succeeded";
  content: string;
  model: string;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  message_id: string | null;
  created_at: string | null;
};

export async function dispatchAgent(
  token: string, agent: SpecialistAgent, task: string, conversationId: string, jpAlphaMode: JPAlphaMode = "auto", attachmentIds: string[] = [],
): Promise<AgentDispatchResult> {
  const path = agent === "jp_alpha" ? "/jp-alpha/run"
    : agent === "orchestrator" ? "/agents/orchestrate"
      : agent === "software_delivery" || agent === "frontend_experience" ? "/agents/team-dispatch" : "/agents/dispatch";
  const body = agent === "jp_alpha"
    ? { task, conversation_id: conversationId, mode: jpAlphaMode, attachment_ids: attachmentIds.slice(0,4) }
    : agent === "orchestrator"
      ? { task, conversation_id: conversationId, attachment_ids: attachmentIds.slice(0,4) }
      : agent === "software_delivery" || agent === "frontend_experience"
        ? { team: agent, task, conversation_id: conversationId, attachment_ids: attachmentIds.slice(0,4) }
        : { agent, task, conversation_id: conversationId, attachment_ids: attachmentIds.slice(0,4) };
  const result = await request<AgentDispatchResult>(token, path, {
    method: "POST",
    body: JSON.stringify(body),
  }, agent === "jp_alpha" || agent === "software_delivery" || agent === "frontend_experience" ? 600_000 : 120_000);
  if (!result) throw new ApiError(503);
  return result;
}


export type MemoryKind = "preference" | "fact" | "goal" | "project" | "instruction";
export type UserMemory = {
  id: string; kind: MemoryKind; content: string; source_ref?: string | null;
  created_at: string; updated_at: string;
};

export async function listMemories(token: string): Promise<UserMemory[]> {
  const result = await request<{ items: UserMemory[] }>(token, "/memory?limit=100");
  return result?.items ?? [];
}
export async function createMemory(token: string, kind: MemoryKind, content: string): Promise<UserMemory> {
  const result = await request<UserMemory>(token, "/memory", {
    method: "POST", body: JSON.stringify({ kind, content }),
  });
  if (!result) throw new ApiError(503);
  return result;
}
export async function updateMemory(
  token: string, id: string, changes: { kind?: MemoryKind; content?: string },
): Promise<UserMemory> {
  const result = await request<UserMemory>(token, "/memory/" + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify(changes),
  });
  if (!result) throw new ApiError(503);
  return result;
}
export async function deleteMemory(token: string, id: string): Promise<void> {
  await request<null>(token, "/memory/" + encodeURIComponent(id), { method: "DELETE" });
}


export type ProviderId = "anthropic" | "openai" | "xai" | "gemini" | "groq" | "deepseek" | "mistral" | "openrouter";
export type ProviderPreset = { id: ProviderId; name: string; base_url: string; model: string };
export type ProviderCredential = {
  id: string; provider: ProviderId; provider_name: string; label: string; model: string;
  enabled: boolean; is_default: boolean; masked_key: string; last_used_at: string | null;
  created_at: string;
};
export async function listProviderPresets(token: string): Promise<ProviderPreset[]> {
  const result = await request<{ providers: ProviderPreset[] }>(token, "/ai/providers");
  return result?.providers ?? [];
}
export async function listProviderCredentials(token: string): Promise<ProviderCredential[]> {
  const result = await request<{ items: ProviderCredential[] }>(token, "/ai/credentials");
  return result?.items ?? [];
}
export async function addProviderCredential(
  token: string, data: { provider: ProviderId; label: string; api_key: string; model?: string; make_default: boolean },
): Promise<ProviderCredential> {
  const result = await request<ProviderCredential>(token, "/ai/credentials", {
    method: "POST", body: JSON.stringify(data),
  });
  if (!result) throw new ApiError(503);
  return result;
}
export async function deleteProviderCredential(token: string, id: string): Promise<void> {
  await request<null>(token, "/ai/credentials/" + encodeURIComponent(id), { method: "DELETE" });
}

export async function updateProviderCredential(
  token: string, id: string, changes: { enabled?: boolean; make_default?: boolean },
): Promise<ProviderCredential> {
  const result = await request<ProviderCredential>(token, "/ai/credentials/" + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify(changes),
  });
  if (!result) throw new ApiError(503);
  return result;
}


export type MediaQuota = {date_utc:string;limits:{images_per_user:number|"unlimited";speech_characters_per_user:number|"unlimited";global_images:number|"unlimited";global_speech_characters:number|"unlimited";videos_per_user?:number;global_videos?:number};used:{images:number;speech_characters:number;global_images:number;global_speech_characters:number;videos?:number;global_videos?:number};remaining:{images:number;speech_characters:number}|null;reset:string};
export type MediaAsset = {id:string;kind:string;filename:string;mime_type:string;size_bytes:number;download_url:string;created_at:string;metadata?:Record<string,unknown>};
export async function getMediaQuota(token:string){return (await request<MediaQuota>(token,"/media/quota"))!;}
export async function listMediaLibrary(token:string){const r=await request<{items:MediaAsset[]}>(token,"/media/library");return r?.items??[];}
export async function listMediaJobs(token:string){const r=await request<{items:any[]}>(token,"/media/jobs");return r?.items??[];}
export async function generateMediaImage(token:string,data:{prompt:string;style?:string;aspect_ratio?:string;source_image?:string;strength?:number}){return (await request<{job_id:string;status:string;asset:MediaAsset;quota:MediaQuota}>(token,"/media/generate/image",{method:"POST",body:JSON.stringify(data)},120000))!;}
export async function generateMediaSpeech(token:string,data:{text:string;speaker?:string}){return (await request<{job_id:string;status:string;asset:MediaAsset;quota:MediaQuota;notice:string}>(token,"/media/generate/speech",{method:"POST",body:JSON.stringify(data)},120000))!;}
export async function generateMediaVideo(token:string,data:{prompt:string;duration_seconds?:number;aspect_ratio?:"16:9"|"9:16"|"1:1"}){const r=await request<{job_id:string;status:string;provider:string;prediction_id:string;notice:string;quota:{user_daily_limit:number;global_daily_limit:number}}>(token,"/media/generate/video",{method:"POST",body:JSON.stringify(data)},30000);if(!r)throw new ApiError(503);return r;}
export async function getMediaJob(token:string,id:string){const r=await request<{id:string;status:string;media_type:string;result:any;error_code?:string}>(token,"/media/jobs/"+encodeURIComponent(id),{},30000);if(!r)throw new ApiError(503);return r;}
export async function createUgcPlan(token:string,data:{prompt:string;format?:string}){return (await request<{job_id:string;status:string;kind:string;result:any;notice:string}>(token,"/media/ugc/plan",{method:"POST",body:JSON.stringify(data)},30000))!;}

export type BrowserSessionView={session_id:string;status:string;url:string;title:string;screenshot_base64:string;expires_in_seconds:number;approval_id?:string};
export async function createBrowserSession(token:string,url:string){const r=await request<BrowserSessionView>(token,"/runtime/browser/sessions",{method:"POST",body:JSON.stringify({url})},45000);if(!r)throw new ApiError(503);return r;}
export async function inspectBrowserSession(token:string,id:string){const r=await request<BrowserSessionView>(token,"/runtime/browser/sessions/"+encodeURIComponent(id),{},30000);if(!r)throw new ApiError(503);return r;}
export async function browserSessionAction(token:string,id:string,data:{action:"navigate"|"type"|"screenshot";url?:string;selector?:string;text?:string}){const r=await request<BrowserSessionView>(token,"/runtime/browser/sessions/"+encodeURIComponent(id)+"/actions",{method:"POST",body:JSON.stringify(data)},45000);if(!r)throw new ApiError(503);return r;}
export async function requestBrowserHandoff(token:string,id:string){const r=await request<BrowserSessionView&{approval_id:string}>(token,"/runtime/browser/sessions/"+encodeURIComponent(id)+"/handoff",{method:"POST",body:JSON.stringify({})},30000);if(!r)throw new ApiError(503);return r;}
export async function approveBrowserAction(token:string,id:string,data:{approval_id:string;action:"click"|"type"|"navigate"|"screenshot";selector?:string;text?:string;url?:string}){const r=await request<BrowserSessionView>(token,"/runtime/browser/sessions/"+encodeURIComponent(id)+"/approve",{method:"POST",body:JSON.stringify(data)},45000);if(!r)throw new ApiError(503);return r;}
export async function closeBrowserSession(token:string,id:string){return request<null>(token,"/runtime/browser/sessions/"+encodeURIComponent(id),{method:"DELETE"});}
export type RuntimeFile={id:string;filename:string;mime_type:string;size_bytes:number;sha256?:string;status:string;created_at?:string};
export async function uploadRuntimeFile(token:string,data:{filename:string;mime_type:string;data_base64:string}){const r=await request<RuntimeFile&{indexed_chunks:number}>(token,"/runtime/files",{method:"POST",body:JSON.stringify(data)},180000);if(!r)throw new ApiError(503);return r;}
export async function exportRuntimeFile(token:string,data:{filename:string;mime_type:"text/plain"|"text/markdown"|"text/csv"|"application/json";content:string}){const r=await request<RuntimeFile&{indexed_chunks:number}>(token,"/runtime/files/export",{method:"POST",body:JSON.stringify(data)},120000);if(!r)throw new ApiError(503);return r;}
export async function listRuntimeFiles(token:string){const r=await request<{items:RuntimeFile[];total_files:number;total_bytes:number}>(token,"/runtime/files");return r??{items:[],total_files:0,total_bytes:0};}
export async function deleteRuntimeFile(token:string,id:string){return request<void>(token,"/runtime/files/"+encodeURIComponent(id),{method:"DELETE"});}
export async function askAboutRuntimeImage(token:string,id:string,question:string){const r=await request<{file_id:string;filename:string;model:string;answer:string}>(token,"/runtime/files/"+encodeURIComponent(id)+"/vision",{method:"POST",body:JSON.stringify({question})},120000);if(!r)throw new ApiError(503);return r;}
export async function ocrRuntimeImage(token:string,id:string){const r=await request<{file_id:string;filename:string;text:string;model:string}>(token,"/runtime/files/"+encodeURIComponent(id)+"/ocr",{method:"POST",body:"{}"},120000);if(!r)throw new ApiError(503);return r;}
export async function transcribeRuntimeVideo(token:string,id:string){const r=await request<{file_id:string;filename:string;model:string;extraction:string;text:string;word_count:number;language:string|null;vtt:string}>(token,"/runtime/files/"+encodeURIComponent(id)+"/transcribe-video",{method:"POST",body:"{}"},180000);if(!r)throw new ApiError(503);return r;}
export async function transcribeRuntimeAudio(token:string,id:string){const r=await request<{file_id:string;filename:string;model:string;text:string;word_count:number;language:string|null;vtt:string}>(token,"/runtime/files/"+encodeURIComponent(id)+"/transcribe",{method:"POST",body:"{}"},120000);if(!r)throw new ApiError(503);return r;}
export type CodeExecutionResult={language:string;stdout:string;stderr:string;result:string;execution_limit_ms:number;network_access:string;mounted_files?:string[];workspace_mode?:string};
export async function runCodeInterpreter(token:string,language:"python"|"javascript",code:string,fileIds:string[]=[]){const r=await request<CodeExecutionResult>(token,"/runtime/sandbox/execute",{method:"POST",body:JSON.stringify({language,code,file_ids:fileIds.slice(0,3)})},40000);if(!r)throw new ApiError(503);return r;}
export function runtimeFileDownloadUrl(id:string){return baseUrl+"/api/v1/runtime/files/"+encodeURIComponent(id);}
export async function searchRuntimeFiles(token:string,query:string){const r=await request<{results:any[]}>(token,"/runtime/files/search",{method:"POST",body:JSON.stringify({query})});return r?.results??[];}
export async function getRuntimeSkills(token:string){const r=await request<{items:{id:string;name:string;description:string;instructions:string;tools:string[];enabled:boolean}[]}>(token,"/runtime/skills");return r?.items??[];}
export async function setRuntimeSkill(token:string,id:string,enabled:boolean){return request(token,"/runtime/skills/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({enabled})});}
export async function getRuntimeStatus(token:string){return request(token,"/runtime/status");}
export async function createMcpConnection(token:string,data:{name:string;server_url:string;bearer_token?:string}){return request(token,"/runtime/mcp",{method:"POST",body:JSON.stringify(data)});}
export async function listMcpConnections(token:string){const r=await request<{items:any[]}>(token,"/runtime/mcp");return r?.items??[];}
export async function discoverMcpOAuth(token:string,id:string){return request<any>(token,"/runtime/mcp/"+encodeURIComponent(id)+"/trust/discover",{method:"POST",body:"{}"},30000);}
export async function trustMcpOAuth(token:string,id:string,scopes:string[]){return request<any>(token,"/runtime/mcp/"+encodeURIComponent(id)+"/trust",{method:"POST",body:JSON.stringify({approved:true,scopes})},30000);}
export async function startMcpOAuth(token:string,id:string,data:{client_id:string;client_secret?:string;redirect_uri:string;scopes:string[]}){return request<{authorization_url:string;expires_at:string;pkce:string}>(token,"/runtime/mcp/"+encodeURIComponent(id)+"/oauth/start",{method:"POST",body:JSON.stringify(data)},30000);}
export async function completeMcpOAuth(token:string,id:string,state:string,code:string){return request<any>(token,"/runtime/mcp/"+encodeURIComponent(id)+"/oauth/callback",{method:"POST",body:JSON.stringify({state,code})},30000);}
export async function revokeMcpOAuth(token:string,id:string){return request<any>(token,"/runtime/mcp/"+encodeURIComponent(id)+"/oauth/revoke",{method:"POST",body:"{}"},30000);}
export type McpApproval={id:string;connection_id:string;tool_name:string;arguments:Record<string,unknown>;status:string;requested_at:string;expires_at:string};
export async function listMcpApprovals(token:string){const r=await request<{items:McpApproval[]}>(token,"/runtime/mcp/approvals");return r?.items??[];}
export async function decideMcpApproval(token:string,id:string,decision:"approve"|"deny"){return request(token,"/runtime/mcp/approvals/"+encodeURIComponent(id),{method:"POST",body:JSON.stringify({decision})},60000);}
export async function callMcp(token:string,id:string,action:"tools"|"resources"|"read-resource"|"prompts",data:Record<string,unknown>={}){return request(token,"/runtime/mcp/"+encodeURIComponent(id)+"/"+action,{method:"POST",body:JSON.stringify(data)},30000);}

export type OrderFlowSnapshot={symbol:string;observed_at:number;spread_bps:number;imbalance:{bid_notional:number;ask_notional:number;ratio:number;score:number};volume_delta:{buy_initiated:number;sell_initiated:number;delta:number;delta_pct:number};trend:{intervals:Record<string,string>;aligned:string};regime:{state:string;description?:string};signal:{side:string;confidence:number;qualified:boolean;reasons:string[]};market_impact?:{sample_notional_usdt:number;buy:{impact_bps:number|null;fully_filled:boolean};sell:{impact_bps:number|null;fully_filled:boolean};estimated_round_trip_cost_bps:number|null;scenarios:Array<{notional_usdt:number;buy:{impact_bps:number|null;fully_filled:boolean};sell:{impact_bps:number|null;fully_filled:boolean};estimated_round_trip_cost_bps:number|null}>;warning:string};risk:{execution:string;note:string}};
export async function getOrderFlowSnapshot(token:string,symbol:string){const r=await request<OrderFlowSnapshot>(token,"/orderbook/analyze?symbol="+encodeURIComponent(symbol.toUpperCase()));if(!r)throw new ApiError(503);return r;}
export type VectorizeReindexResult={indexed:number;scanned:number;next_cursor:string|null;complete:boolean};
export async function reindexVectorKnowledge(token:string,cursor?:string){const r=await request<VectorizeReindexResult>(token,"/runtime/files/reindex-vectorize",{method:"POST",body:JSON.stringify({cursor})},60000);if(!r)throw new ApiError(503);return r;}
