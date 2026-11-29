type User = { sub: string };
type Env = { DB: D1Database };
const json = (data: unknown, status = 200, headers: Headers) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...Object.fromEntries(headers) } });
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const JOB_TYPES = new Set(["research", "document_analysis", "code_review", "trading_research", "strategy_evaluation"]);
const STATUSES = new Set(["queued", "running", "waiting_approval", "succeeded", "failed", "cancelled"]);
async function readBody(request: Request): Promise<Record<string, any> | null> {
  const raw = await request.text();
  if (raw.length > 32768) throw new Error("body_too_large");
  try { const value = JSON.parse(raw); return value && typeof value === "object" && !Array.isArray(value) ? value : null; }
  catch { return null; }
}
function boundedJson(value: unknown, max: number, fallback: Record<string, unknown> = {}) {
  const encoded = JSON.stringify(value ?? fallback);
  if (encoded.length > max) throw new Error("payload_too_large");
  return encoded;
}
async function event(env: Env, userId: string, jobId: string, type: string, detail: unknown = {}) {
  await env.DB.prepare("INSERT INTO agent_job_events(id,job_id,user_id,event_type,detail_json,created_at) VALUES(?,?,?,?,?,?)")
    .bind(uuid(), jobId, userId, type, boundedJson(detail, 8000), now()).run();
}
async function ownedJob(env: Env, userId: string, jobId: string) {
  return env.DB.prepare("SELECT * FROM agent_jobs WHERE id=? AND user_id=?").bind(jobId, userId).first<any>();
}
function publicJob(row: any) {
  if (!row) return null;
  return { id: row.id, job_type: row.job_type, status: row.status, priority: row.priority,
    input: JSON.parse(row.input_json), budget: JSON.parse(row.budget_json),
    checkpoint: JSON.parse(row.checkpoint_json), result: row.result_json ? JSON.parse(row.result_json) : null,
    error_code: row.error_code, attempt_count: row.attempt_count, max_attempts: row.max_attempts,
    available_at: row.available_at, lease_until: row.lease_until, created_at: row.created_at, updated_at: row.updated_at };
}
export async function handleOrchestrationApi(request: Request, env: Env, user: User, headers: Headers): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/v1\/orchestration\/?/, "");
  try {
    if (request.method === "POST" && path === "jobs") {
      const p = await readBody(request);
      if (!p || !JOB_TYPES.has(String(p.job_type))) return json({ detail: "Unsupported job_type" }, 422, headers);
      const input = boundedJson(p.input, 24000);
      const priority = Number.isInteger(p.priority) ? Math.max(1, Math.min(10, p.priority)) : 5;
      const budget = {
        max_tokens: Number.isInteger(p.budget?.max_tokens) ? Math.max(100, Math.min(20000, p.budget.max_tokens)) : 4000,
        max_tool_calls: Number.isInteger(p.budget?.max_tool_calls) ? Math.max(0, Math.min(100, p.budget.max_tool_calls)) : 20,
        max_wall_seconds: Number.isInteger(p.budget?.max_wall_seconds) ? Math.max(5, Math.min(3600, p.budget.max_wall_seconds)) : 300
      };
      const idempotency = String(request.headers.get("Idempotency-Key") || p.idempotency_key || "").slice(0, 120) || null;
      const existing = idempotency ? await env.DB.prepare("SELECT * FROM agent_jobs WHERE user_id=? AND idempotency_key=?").bind(user.sub, idempotency).first<any>() : null;
      if (existing) return json({ job: publicJob(existing), deduplicated: true }, 200, headers);
      const id = uuid(), timestamp = now();
      await env.DB.prepare("INSERT INTO agent_jobs(id,user_id,job_type,status,priority,input_json,budget_json,checkpoint_json,idempotency_key,available_at,created_at,updated_at) VALUES(?,?,?,'queued',?,?,?,'{}',?,?,?,?)")
        .bind(id, user.sub, p.job_type, priority, input, JSON.stringify(budget), idempotency, timestamp, timestamp, timestamp).run();
      await event(env, user.sub, id, "job.queued", { job_type: p.job_type, priority });
      return json({ job: publicJob(await ownedJob(env, user.sub, id)), deduplicated: false }, 201, headers);
    }
    if (request.method === "GET" && path === "jobs") {
      const url = new URL(request.url), status = url.searchParams.get("status"), limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 30)));
      if (status && !STATUSES.has(status)) return json({ detail: "Invalid status" }, 422, headers);
      const result = status
        ? await env.DB.prepare("SELECT * FROM agent_jobs WHERE user_id=? AND status=? ORDER BY created_at DESC LIMIT ?").bind(user.sub, status, limit).all<any>()
        : await env.DB.prepare("SELECT * FROM agent_jobs WHERE user_id=? ORDER BY created_at DESC LIMIT ?").bind(user.sub, limit).all<any>();
      return json({ items: (result.results || []).map(publicJob) }, 200, headers);
    }
    if (request.method === "GET" && path === "traces") {
      const url=new URL(request.url),limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")||30))),jobId=String(url.searchParams.get("job_id")||"").slice(0,36);
      const rows=jobId
        ? await env.DB.prepare("SELECT id,job_id,trace_id,span_id,parent_span_id,agent_name,operation,status,started_at,ended_at,duration_ms,input_tokens,output_tokens,estimated_cost_usd,error_code,attributes_json FROM agent_traces WHERE user_id=? AND job_id=? ORDER BY started_at DESC LIMIT ?").bind(user.sub,jobId,limit).all<any>()
        : await env.DB.prepare("SELECT id,job_id,trace_id,span_id,parent_span_id,agent_name,operation,status,started_at,ended_at,duration_ms,input_tokens,output_tokens,estimated_cost_usd,error_code,attributes_json FROM agent_traces WHERE user_id=? ORDER BY started_at DESC LIMIT ?").bind(user.sub,limit).all<any>();
      return json({items:(rows.results||[]).map(x=>({...x,attributes:JSON.parse(x.attributes_json||"{}"),attributes_json:undefined}))},200,headers);
    }
    if (request.method === "GET" && path === "observability/summary") {
      const days = Math.max(1, Math.min(30, Number(new URL(request.url).searchParams.get("days") || 7)));
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const [jobs, traces, scores, failures] = await Promise.all([
        env.DB.prepare("SELECT status,COUNT(*) AS count FROM agent_jobs WHERE user_id=? AND created_at>=? GROUP BY status").bind(user.sub, since).all<any>(),
        env.DB.prepare("SELECT COUNT(*) AS spans,COALESCE(AVG(duration_ms),0) AS avg_duration_ms,COALESCE(SUM(input_tokens),0) AS input_tokens,COALESCE(SUM(output_tokens),0) AS output_tokens,COALESCE(SUM(estimated_cost_usd),0) AS estimated_cost_usd FROM agent_traces WHERE user_id=? AND started_at>=?").bind(user.sub, since).first<any>(),
        env.DB.prepare("SELECT COUNT(*) AS evaluations,COALESCE(AVG(overall_score),0) AS average_score FROM agent_evaluations WHERE user_id=? AND created_at>=?").bind(user.sub, since).first<any>(),
        env.DB.prepare("SELECT operation,COUNT(*) AS count FROM agent_traces WHERE user_id=? AND status='failed' AND started_at>=? GROUP BY operation ORDER BY count DESC LIMIT 10").bind(user.sub, since).all<any>()
      ]);
      return json({ period_days: days, jobs: jobs.results || [], traces: traces || {}, evaluations: scores || {}, failure_breakdown: failures.results || [] }, 200, headers);
    }
    if (request.method === "POST" && path === "traces") {
      const p = await readBody(request);
      if (!p || !Array.isArray(p.spans) || p.spans.length < 1 || p.spans.length > 50) return json({ detail: "spans must contain 1 to 50 items" }, 422, headers);
      const statements = [];
      for (const span of p.spans) {
        if (!span || typeof span.agent_name !== "string" || typeof span.operation !== "string" || !["running", "succeeded", "failed", "cancelled"].includes(span.status)) return json({ detail: "Invalid trace span" }, 422, headers);
        const start = typeof span.started_at === "string" ? span.started_at : now();
        const end = typeof span.ended_at === "string" ? span.ended_at : null;
        const duration = Number.isFinite(span.duration_ms) ? Math.max(0, Math.min(86400000, Math.floor(span.duration_ms))) : null;
        const inputTokens = Number.isInteger(span.input_tokens) ? Math.max(0, Math.min(1000000, span.input_tokens)) : 0;
        const outputTokens = Number.isInteger(span.output_tokens) ? Math.max(0, Math.min(1000000, span.output_tokens)) : 0;
        const cost = Number.isFinite(span.estimated_cost_usd) ? Math.max(0, Math.min(1000, span.estimated_cost_usd)) : 0;
        statements.push(env.DB.prepare("INSERT INTO agent_traces(id,user_id,job_id,trace_id,span_id,parent_span_id,agent_name,operation,status,started_at,ended_at,duration_ms,input_tokens,output_tokens,estimated_cost_usd,error_code,attributes_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(uuid(), user.sub, typeof span.job_id === "string" ? span.job_id : null, String(span.trace_id || uuid()).slice(0,120), String(span.span_id || uuid()).slice(0,120), String(span.parent_span_id || "").slice(0,120) || null, span.agent_name.slice(0,120), span.operation.slice(0,120), span.status, start, end, duration, inputTokens, outputTokens, cost, String(span.error_code || "").slice(0,120) || null, boundedJson(span.attributes, 4000)));
      }
      await env.DB.batch(statements);
      return json({ accepted: statements.length }, 202, headers);
    }
    if (request.method === "POST" && path === "evaluations") {
      const p = await readBody(request);
      if (!p || typeof p.evaluator !== "string") return json({ detail: "evaluator is required" }, 422, headers);
      const values = ["correctness", "completeness", "groundedness", "policy_compliance"].map(k => Number(p[k]));
      if (values.some(v => !Number.isFinite(v) || v < 0 || v > 1)) return json({ detail: "All evaluation dimensions must be between 0 and 1" }, 422, headers);
      const overall = values.reduce((a,b)=>a+b,0) / values.length, id = uuid();
      await env.DB.prepare("INSERT INTO agent_evaluations(id,user_id,job_id,evaluator,rubric_version,correctness,completeness,groundedness,policy_compliance,overall_score,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, user.sub, typeof p.job_id === "string" ? p.job_id : null, p.evaluator.slice(0,100), String(p.rubric_version || "1").slice(0,40), ...values, overall, String(p.notes || "").slice(0,2000), now()).run();
      return json({ id, overall_score: Number(overall.toFixed(4)), dimensions: { correctness: values[0], completeness: values[1], groundedness: values[2], policy_compliance: values[3] } }, 201, headers);
    }
    const match = path.match(/^jobs\/([0-9a-f-]{36})(?:\/(claim|checkpoint|complete|fail|cancel|events|request-approval|approval))?$/i);
    if (match) {
      const jobId = match[1], action = match[2] || "";
      const job = await ownedJob(env, user.sub, jobId);
      if (!job) return json({ detail: "Job not found" }, 404, headers);
      if (request.method === "GET" && !action) return json({ job: publicJob(job) }, 200, headers);
      if (request.method === "GET" && action === "events") {
        const rows = await env.DB.prepare("SELECT event_type,detail_json,created_at FROM agent_job_events WHERE job_id=? AND user_id=? ORDER BY created_at ASC LIMIT 200").bind(jobId,user.sub).all<any>();
        return json({ items: (rows.results || []).map(x=>({ type:x.event_type,detail:JSON.parse(x.detail_json),created_at:x.created_at })) },200,headers);
      }
      if (request.method !== "POST" || !action) return json({ detail: "Method not allowed" }, 405, headers);
      const p = await readBody(request) || {}, timestamp = now();
      if (action === "cancel") {
        if (["succeeded","failed","cancelled"].includes(job.status)) return json({ detail: "Job is already terminal", status: job.status }, 409, headers);
        const changed = await env.DB.prepare("UPDATE agent_jobs SET status='cancelled',lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND user_id=? AND status IN ('queued','running','waiting_approval')").bind(timestamp,jobId,user.sub).run();
        if (changed.meta?.changes !== 1) return json({ detail: "Job state changed; reload and retry" }, 409, headers);
        await event(env,user.sub,jobId,"job.cancelled");
        return json({ id:jobId,status:"cancelled" },200,headers);
      }
      if (action === "request-approval") {
        const owner = String(p.worker_id || "");
        if (job.status !== "running" || owner !== job.lease_owner || !job.lease_until || Date.parse(job.lease_until) <= Date.now()) return json({ detail:"Valid active job lease required" },409,headers);
        const summary = String(p.action_summary || "Agent requests approval for a consequential action").slice(0,1000);
        const changed = await env.DB.prepare("UPDATE agent_jobs SET status='waiting_approval',checkpoint_json=?,lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND user_id=? AND status='running' AND lease_owner=?")
          .bind(boundedJson({ ...JSON.parse(job.checkpoint_json), approval_request:summary },16000),timestamp,jobId,user.sub,owner).run();
        if (changed.meta?.changes !== 1) return json({ detail:"Job state changed; reload and retry" },409,headers);
        await event(env,user.sub,jobId,"job.approval_requested",{action_summary:summary});
        return json({ id:jobId,status:"waiting_approval",action_summary:summary },202,headers);
      }
      if (action === "approval") {
        if (job.status !== "waiting_approval") return json({ detail:"Job is not awaiting approval",status:job.status },409,headers);
        const decision = String(p.decision || "");
        if (decision !== "approve" && decision !== "deny") return json({ detail:"decision must be approve or deny" },422,headers);
        const next = decision === "approve" ? "queued" : "cancelled";
        const changed = await env.DB.prepare("UPDATE agent_jobs SET status=?,available_at=?,updated_at=? WHERE id=? AND user_id=? AND status='waiting_approval'")
          .bind(next,timestamp,timestamp,jobId,user.sub).run();
        if (changed.meta?.changes !== 1) return json({ detail:"Approval was already handled" },409,headers);
        await event(env,user.sub,jobId,decision === "approve" ? "job.approved" : "job.denied");
        return json({ id:jobId,status:next },200,headers);
      }
      if (action === "claim") {
        const owner = String(p.worker_id || "").slice(0,120);
        if (!owner) return json({ detail: "worker_id is required" },422,headers);
        if (!["queued","running"].includes(job.status) || (job.status === "running" && job.lease_until && Date.parse(job.lease_until) > Date.now())) return json({ detail:"Job is not claimable",status:job.status,lease_until:job.lease_until },409,headers);
        if (job.attempt_count >= job.max_attempts) return json({ detail:"Job retry budget exhausted" },409,headers);
        const leaseUntil = new Date(Date.now()+60000).toISOString();
        const changed = await env.DB.prepare("UPDATE agent_jobs SET status='running',lease_owner=?,lease_until=?,attempt_count=attempt_count+1,updated_at=? WHERE id=? AND user_id=? AND available_at<=? AND (status='queued' OR (status='running' AND (lease_until IS NULL OR lease_until<=?)))").bind(owner,leaseUntil,timestamp,jobId,user.sub,timestamp,timestamp).run();
        if (changed.meta?.changes !== 1) return json({ detail:"Job was claimed by another worker",status:"conflict" },409,headers);
        await event(env,user.sub,jobId,"job.claimed",{worker_id:owner,lease_until:leaseUntil});
        return json({ job:publicJob(await ownedJob(env,user.sub,jobId)) },200,headers);
      }
      if (action === "checkpoint") {
        const owner = String(p.worker_id || "");
        if (!owner || job.status !== "running" || owner !== job.lease_owner || !job.lease_until || Date.parse(job.lease_until) <= Date.now()) return json({ detail:"Valid active job lease required" },409,headers);
        const checkpoint = boundedJson(p.checkpoint,16000);
        const leaseUntil = new Date(Date.now()+60000).toISOString();
        await env.DB.prepare("UPDATE agent_jobs SET checkpoint_json=?,lease_until=?,updated_at=? WHERE id=? AND user_id=? AND lease_owner=? AND status='running'").bind(checkpoint,leaseUntil,timestamp,jobId,user.sub,owner).run();
        await event(env,user.sub,jobId,"job.checkpoint",{checkpoint_bytes:checkpoint.length});
        return json({ id:jobId,status:"running",lease_until:leaseUntil },200,headers);
      }
      if (action === "complete") {
        const owner = String(p.worker_id || "");
        if (job.status !== "running" || owner !== job.lease_owner || !job.lease_until || Date.parse(job.lease_until) <= Date.now()) return json({ detail:"Valid active job lease required" },409,headers);
        const result = boundedJson(p.result,24000);
        const changed = await env.DB.prepare("UPDATE agent_jobs SET status='succeeded',result_json=?,lease_owner=NULL,lease_until=NULL,error_code=NULL,updated_at=? WHERE id=? AND user_id=? AND status='running' AND lease_owner=?").bind(result,timestamp,jobId,user.sub,owner).run();
        if (changed.meta?.changes !== 1) return json({ detail:"Job state changed; reload and retry" },409,headers);
        await event(env,user.sub,jobId,"job.succeeded");
        return json({ id:jobId,status:"succeeded" },200,headers);
      }
      if (action === "fail") {
        const owner = String(p.worker_id || "");
        if (job.status !== "running" || owner !== job.lease_owner) return json({ detail:"Active job lease required" },409,headers);
        const retry = job.attempt_count < job.max_attempts && p.retry !== false;
        const delay = Math.min(300, Math.pow(2,Math.max(0,job.attempt_count-1))*5);
        const next = retry ? new Date(Date.now()+delay*1000).toISOString() : timestamp;
        const status = retry ? "queued" : "failed";
        await env.DB.prepare("UPDATE agent_jobs SET status=?,error_code=?,available_at=?,lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND user_id=? AND status='running' AND lease_owner=?")
          .bind(status,String(p.error_code || "agent_execution_failed").slice(0,120),next,timestamp,jobId,user.sub,owner).run();
        await event(env,user.sub,jobId,retry?"job.retry_scheduled":"job.failed",{error_code:String(p.error_code || "agent_execution_failed").slice(0,120),retry_at:retry?next:null});
        return json({ id:jobId,status,retry_at:retry?next:null },200,headers);
      }
    }
    return json({ detail: "Not found" },404,headers);
  } catch (error) {
    const message = error instanceof Error ? error.message : "orchestration_error";
    if (message === "body_too_large" || message === "payload_too_large") return json({ detail: message },413,headers);
    return json({ detail: "Orchestration request failed" },500,headers);
  }
}
