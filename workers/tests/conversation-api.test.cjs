const test = require("node:test");
const assert = require("node:assert/strict");
const { handleConversationApi } = require("../.test-dist/conversation-api.js");
function fakeDb(conversation = null) {
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; calls.push({ sql, args }); return this; },
        async first() {
          if (sql.includes("SELECT request_hash,response_json")) return null;
          if (sql.includes("FROM conversations WHERE id=? AND user_id=?")) return conversation;
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true, meta: { changes: 1 } }; },
      };
    },
    async batch(statements) { calls.push({ batch: statements.length }); return []; },
  };
  return db;
}
const user = { sub: "firebase-user-a", email: "a@example.test" };
const headers = new Headers();
test("conversation list is owner-scoped and returns a cursor envelope", async () => {
  const db = fakeDb();
  const response = await handleConversationApi(new Request("https://worker.test/api/v1/conversations?limit=25"), { DB: db }, user, headers);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items: [], next_cursor: null });
  assert.ok(db.calls.some(call => call.sql?.includes("WHERE c.user_id=?") && call.args[0] === user.sub));
});
test("conversation creation persists profile, conversation and idempotency atomically", async () => {
  const db = fakeDb();
  const response = await handleConversationApi(new Request("https://worker.test/api/v1/conversations", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "conversation-create-0001" },
    body: JSON.stringify({ title: "My first chat" }),
  }), { DB: db }, user, headers);
  const data = await response.json();
  assert.equal(response.status, 201);
  assert.match(data.id, /^[0-9a-f-]{36}$/i);
  assert.equal(data.title, "My first chat");
  assert.ok(db.calls.some(call => call.sql?.includes("INSERT INTO user_profiles")));
  assert.ok(db.calls.some(call => call.batch === 2));
});
test("message creation rejects assistant-role writes from clients", async () => {
  const conversation = { id: "d9e47e6e-17c5-4a91-83b0-06f75f9319e1", user_id: user.sub, title: "Chat", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" };
  const db = fakeDb(conversation);
  const response = await handleConversationApi(new Request("https://worker.test/api/v1/conversations/" + conversation.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "assistant", content: "spoofed output" }),
  }), { DB: db }, user, headers);
  assert.equal(response.status, 422);
});
test("conversation lookup hides records not owned by the caller", async () => {
  const db = fakeDb(null);
  const response = await handleConversationApi(new Request("https://worker.test/api/v1/conversations/d9e47e6e-17c5-4a91-83b0-06f75f9319e1"), { DB: db }, user, headers);
  assert.equal(response.status, 404);
});
