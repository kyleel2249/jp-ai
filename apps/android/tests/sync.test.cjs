const test = require("node:test");
const assert = require("node:assert/strict");
const { createSyncEngine, mergeMessages, pendingCount } = require("../.test-build/sync.js");
const { normalizeConversations, serializeConversations } = require("../.test-build/model.js");

const at = "2026-01-01T00:00:00Z";
const fail = status => Object.assign(new Error("x"), status ? { status } : {});
const message = (id, extra = {}) => ({ id, role: "user", content: id, createdAt: at, pending: true, ...extra });
const conversation = (extra = {}) => ({ id: "local-1", title: "T", updatedAt: at, messages: [], ...extra });

function fakeServer() {
  const rows = new Map(); const keys = new Map(); let n = 0;
  const server = {
    rows, offline: false, loseNextResponse: false, calls: [],
    check(name) { server.calls.push(name); if (server.offline) throw fail(); },
    reply(value) { if (server.loseNextResponse) { server.loseNextResponse = false; throw fail(); } return value; },
    api: {
      async list() { server.check("list"); return [...rows.values()].map(({ messages, ...r }) => r); },
      async get(_, id) { server.check("get"); const r = rows.get(id); if (!r) throw fail(404); return structuredClone(r); },
      async create(_, title, key) {
        server.check("create");
        if (!keys.has(key)) { const id = `s${++n}`; rows.set(id, { id, title, updated_at: at, messages: [] }); keys.set(key, { id, title }); }
        return server.reply(keys.get(key));
      },
      async append(_, id, content, key) {
        server.check("append");
        const r = rows.get(id); if (!r) throw fail(404);
        if (content === "bad") throw fail(422);
        if (!keys.has(key)) { const mid = `m${++n}`; r.messages.push({ id: mid, role: "user", content, created_at: at }); keys.set(key, { id: mid }); }
        return server.reply(keys.get(key));
      },
      async rename(_, id, title) { server.check("rename"); const r = rows.get(id); if (!r) throw fail(404); r.title = title; },
      async remove(_, id) { server.check("remove"); if (!rows.delete(id)) throw fail(404); },
    },
  };
  return server;
}
function setup(items) {
  const server = fakeServer(); let state = items;
  const engine = createSyncEngine(server.api, { read: () => state, update: f => { state = f(state); } }, async () => "token");
  return { server, engine, state: () => state, set: f => { state = f(state); } };
}

test("offline work uploads once connectivity returns", async () => {
  const t = setup([conversation({ messages: [message("a"), message("b")] })]);
  t.server.offline = true;
  assert.equal(await t.engine.sync(), "offline");
  assert.equal(pendingCount(t.state()), 3);
  t.server.offline = false;
  assert.equal(await t.engine.sync(), "synced");
  assert.equal(pendingCount(t.state()), 0);
  assert.deepEqual(t.server.rows.get("s1").messages.map(m => m.content), ["a", "b"]);
  assert.equal(t.state().length, 1);
  assert.equal(t.state()[0].id, "local-1");
});

test("opening a conversation never discards unsent messages", async () => {
  const t = setup([conversation({ id: "s9", remoteId: "s9", messages: [message("unsent")] })]);
  t.server.rows.set("s9", { id: "s9", title: "T", updated_at: at, messages: [] });
  t.server.offline = true;
  await t.engine.open("s9");
  assert.equal(t.state()[0].messages.length, 1);
});

test("lost responses do not create duplicates", async () => {
  const t = setup([conversation({ messages: [message("a")] })]);
  t.server.loseNextResponse = true;
  await t.engine.sync();
  t.server.loseNextResponse = false;
  await t.engine.sync();
  t.server.loseNextResponse = true;
  t.set(s => [{ ...s[0], messages: [...s[0].messages, message("b")] }]);
  await t.engine.sync();
  await t.engine.open("local-1");
  assert.equal(t.server.rows.size, 1);
  assert.equal(t.server.rows.get("s1").messages.length, 2);
  assert.equal(t.state()[0].messages.length, 2);
});

test("rename made before a replayed create is still uploaded", async () => {
  const t = setup([conversation()]);
  t.server.loseNextResponse = true;
  await t.engine.sync();
  t.set(s => [{ ...s[0], title: "New", titleDirty: true }]);
  await t.engine.sync();
  assert.equal(t.server.rows.get("s1").title, "New");
  assert.equal(t.state()[0].title, "New");
});

test("edits made while a request is in flight are kept", async () => {
  const t = setup([conversation({ messages: [message("a")] })]);
  const create = t.server.api.create;
  t.server.api.create = async (...args) => {
    t.set(s => [conversation({ id: "local-2" }), ...s.map(c => ({ ...c, messages: [...c.messages, message("late")] }))]);
    t.server.api.create = create;
    return create(...args);
  };
  await t.engine.sync(); await t.engine.sync();
  assert.equal(t.state().length, 2);
  assert.equal(pendingCount(t.state()), 0);
});

test("offline deletion is retried and does not resurrect", async () => {
  const t = setup([conversation({ id: "s9", remoteId: "s9", deleted: true })]);
  t.server.rows.set("s9", { id: "s9", title: "T", updated_at: at, messages: [] });
  t.server.offline = true;
  await t.engine.sync();
  assert.equal(t.state().length, 1);
  t.server.offline = false;
  await t.engine.sync();
  assert.equal(t.state().length, 0);
  assert.equal(t.server.rows.size, 0);
});

test("a conversation missing on the server is preserved locally", async () => {
  const t = setup([conversation({ id: "gone", remoteId: "gone", messages: [message("keep")] })]);
  await t.engine.sync();
  assert.equal(t.state()[0].remoteGone, true);
  assert.equal(t.state()[0].messages[0].content, "keep");
  assert.equal(t.server.rows.size, 0);
});

test("a permanently rejected message does not block later ones", async () => {
  const t = setup([conversation({ messages: [message("bad"), message("good")] })]);
  await t.engine.sync();
  assert.equal(t.state()[0].messages[0].rejected, true);
  assert.deepEqual(t.server.rows.get("s1").messages.map(m => m.content), ["good"]);
});

test("simultaneous sync calls upload once", async () => {
  const t = setup([conversation({ messages: [message("a")] })]);
  await Promise.all([t.engine.sync(), t.engine.sync(), t.engine.open("local-1")]);
  assert.equal(t.server.calls.filter(c => c === "create").length, 1);
  assert.equal(t.server.calls.filter(c => c === "append").length, 1);
});

test("version 1 data is upgraded without duplicating already uploaded messages", async () => {
  const old = [{ id: "s9", title: "T", updatedAt: at, messages: [
    { id: "local-a", role: "user", content: "already sent", createdAt: at },
    { id: "local-b", role: "user", content: "never sent", createdAt: at }] }];
  const t = setup(normalizeConversations(old));
  t.server.rows.set("s9", { id: "s9", title: "T", updated_at: at, messages: [{ id: "m0", role: "user", content: "already sent", created_at: at }] });
  await t.engine.sync();
  assert.deepEqual(t.server.rows.get("s9").messages.map(m => m.content), ["already sent", "never sent"]);
  assert.equal(t.state()[0].messages.length, 2);
});

test("stored data round-trips and malformed entries are skipped", () => {
  const items = [conversation({ messages: [message("a")], titleDirty: true })];
  assert.deepEqual(normalizeConversations(JSON.parse(serializeConversations(items))), items);
  assert.equal(normalizeConversations([null, 3, {}, { id: "x" }]).length, 1);
  assert.throws(() => normalizeConversations({}));
});

test("assistant replies keep their role", () => {
  assert.equal(mergeMessages([], [{ id: "r", role: "assistant", content: "hi", created_at: at }])[0].role, "assistant");
});
