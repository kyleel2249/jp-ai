type User = { sub: string; email?: string };
type Env = { DB: D1Database };
const json = (data: unknown, status: number, headers: Headers) =>
  new Response(JSON.stringify(data), { status, headers });
const parse = (value: string) => JSON.parse(value);
const validId = (value: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const now = () => new Date().toISOString();
async function hash(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function bad(message: string, headers: Headers, status = 422) {
  return json({ detail: message }, status, headers);
}
async function body(request: Request) {
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
async function replay(db: D1Database, userId: string, key: string, requestHash: string, headers: Headers) {
  const old = await db.prepare("SELECT request_hash,response_json FROM paper_idempotency WHERE user_id=? AND idempotency_key=?")
    .bind(userId, key).first<{ request_hash: string; response_json: string }>();
  if (!old) return null;
  if (old.request_hash !== requestHash) return bad("Idempotency key was already used for a different request", headers, 409);
  return json(parse(old.response_json), 200, headers);
}
async function ensureProfile(db: D1Database, user: User) {
  await db.prepare("INSERT INTO user_profiles (id,email,created_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email")
    .bind(user.sub, user.email ?? null, now()).run();
}
function idempotencyKey(request: Request) {
  const key = request.headers.get("Idempotency-Key");
  return key && /^[A-Za-z0-9._:-]{8,128}$/.test(key) ? key : null;
}
function summary(row: any) {
  return { id: row.id, title: row.title, created_at: row.created_at, updated_at: row.updated_at };
}
export async function handleConversationApi(request: Request, env: Env, user: User, headers: Headers): Promise<Response> {
  const db = env.DB, url = new URL(request.url), path = url.pathname.replace(/^\/api\/v1\/conversations/, "").replace(/\/$/, "");
  const method = request.method, uid = user.sub;
  if (path === "" && method === "GET") {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") ?? 30) || 30));
    const before = url.searchParams.get("before"), beforeId = url.searchParams.get("before_id");
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    let sql = "SELECT c.id,c.title,c.created_at,c.updated_at FROM conversations c WHERE c.user_id=?";
    const args: unknown[] = [uid];
    if (before) { sql += " AND (c.updated_at<? OR (c.updated_at=? AND c.id<?))"; args.push(before, before, beforeId ?? ""); }
    if (q) { sql += " AND (lower(c.title) LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.user_id=c.user_id AND lower(m.content) LIKE ?))"; args.push("%" + q.toLowerCase() + "%", "%" + q.toLowerCase() + "%"); }
    sql += " ORDER BY c.updated_at DESC,c.id DESC LIMIT ?";
    args.push(limit + 1);
    const result = await db.prepare(sql).bind(...args).all<any>();
    const rows = result.results ?? [], items = rows.slice(0, limit), last = items.at(-1);
    return json({ items: items.map(summary), next_cursor: rows.length > limit && last ? { before: last.updated_at, before_id: last.id } : null }, 200, headers);
  }
  if (path === "" && method === "POST") {
    const payload = await body(request);
    if (!payload) return bad("Invalid JSON object", headers, 400);
    const title = typeof payload.title === "string" ? payload.title.trim() : "New conversation";
    if (!title || title.length > 240) return bad("Title must contain 1 to 240 characters", headers);
    const key = idempotencyKey(request);
    if (request.headers.has("Idempotency-Key") && !key) return bad("Invalid Idempotency-Key", headers);
    await ensureProfile(db, user);
    const requestHash = await hash({ operation: "conversation.create" });
    if (key) { const previous = await replay(db, uid, key, requestHash, headers); if (previous) return previous; }
    const id = crypto.randomUUID(), timestamp = now(), result = { id, title, created_at: timestamp, updated_at: timestamp };
    const statements = [db.prepare("INSERT INTO conversations (id,user_id,title,created_at,updated_at) VALUES (?,?,?,?,?)").bind(id, uid, title, timestamp, timestamp)];
    if (key) statements.push(db.prepare("INSERT INTO paper_idempotency (user_id,idempotency_key,request_hash,response_json,created_at) VALUES (?,?,?,?,?)")
      .bind(uid, key, requestHash, JSON.stringify(result), Math.floor(Date.now() / 1000)));
    try { await db.batch(statements); }
    catch (error) {
      if (key) { const previous = await replay(db, uid, key, requestHash, headers); if (previous) return previous; }
      throw error;
    }
    await db.prepare("INSERT INTO audit_log (id,user_id,action,target,created_at,metadata_json) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), uid, "conversation.create", id, Math.floor(Date.now() / 1000), "{}").run();
    return json(result, 201, headers);
  }
  const match = path.match(/^\/([0-9a-f-]{36})(?:\/(messages))?$/i);
  if (!match || !validId(match[1])) return bad("Conversation not found", headers, 404);
  const id = match[1], messages = match[2] === "messages";
  const conversation = await db.prepare("SELECT id,user_id,title,created_at,updated_at FROM conversations WHERE id=? AND user_id=?").bind(id, uid).first<any>();
  if (!conversation) return bad("Conversation not found", headers, 404);
  if (messages && method === "POST") {
    const payload = await body(request);
    if (!payload) return bad("Invalid JSON object", headers, 400);
    const content = typeof payload.content === "string" ? payload.content.trim() : "";
    if (!content || content.length > 100000 || (payload.role !== undefined && payload.role !== "user"))
      return bad("Only non-empty user messages up to 100000 characters are accepted", headers);
    const key = idempotencyKey(request);
    if (request.headers.has("Idempotency-Key") && !key) return bad("Invalid Idempotency-Key", headers);
    const requestHash = await hash({ operation: "message.create", conversation_id: id, role: "user", content });
    if (key) { const previous = await replay(db, uid, key, requestHash, headers); if (previous) return previous; }
    const messageId = crypto.randomUUID(), timestamp = now(), result = { id: messageId };
    const statements = [
      db.prepare("INSERT INTO messages (id,conversation_id,user_id,role,content,created_at) VALUES (?,?,?,'user',?,?)").bind(messageId, id, uid, content, timestamp),
      db.prepare("UPDATE conversations SET updated_at=? WHERE id=? AND user_id=?").bind(timestamp, id, uid)
    ];
    if (key) statements.push(db.prepare("INSERT INTO paper_idempotency (user_id,idempotency_key,request_hash,response_json,created_at) VALUES (?,?,?,?,?)")
      .bind(uid, key, requestHash, JSON.stringify(result), Math.floor(Date.now() / 1000)));
    try { await db.batch(statements); }
    catch (error) { if (key) { const previous = await replay(db, uid, key, requestHash, headers); if (previous) return previous; } throw error; }
    await db.prepare("INSERT INTO audit_log (id,user_id,action,target,created_at,metadata_json) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), uid, "message.create", id, Math.floor(Date.now() / 1000), "{}").run();
    return json(result, 201, headers);
  }
  if (messages) return bad("Method not allowed", headers, 405);
  if (method === "GET") {
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") ?? 500) || 500));
    const rows = await db.prepare("SELECT id,conversation_id,role,content,created_at FROM messages WHERE conversation_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT ?")
      .bind(id, uid, limit + 1).all<any>();
    const items = (rows.results ?? []).slice(0, limit).reverse();
    return json({ ...summary(conversation), messages: items, has_more: (rows.results ?? []).length > limit }, 200, headers);
  }
  if (method === "PATCH") {
    const payload = await body(request);
    if (!payload || typeof payload.title !== "string") return bad("A title is required", headers);
    const title = payload.title.trim();
    if (!title || title.length > 240) return bad("Title must contain 1 to 240 characters", headers);
    const timestamp = now();
    await db.prepare("UPDATE conversations SET title=?,updated_at=? WHERE id=? AND user_id=?").bind(title, timestamp, id, uid).run();
    await db.prepare("INSERT INTO audit_log (id,user_id,action,target,created_at,metadata_json) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), uid, "conversation.rename", id, Math.floor(Date.now() / 1000), "{}").run();
    return json({ ...summary(conversation), title, updated_at: timestamp }, 200, headers);
  }
  if (method === "DELETE") {
    await db.prepare("DELETE FROM conversations WHERE id=? AND user_id=?").bind(id, uid).run();
    await db.prepare("INSERT INTO audit_log (id,user_id,action,target,created_at,metadata_json) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), uid, "conversation.delete", id, Math.floor(Date.now() / 1000), "{}").run();
    return new Response(null, { status: 204, headers });
  }
  return bad("Method not allowed", headers, 405);
}
