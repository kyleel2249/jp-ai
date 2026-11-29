const test = require("node:test");
const assert = require("node:assert/strict");
const { secure, storage, faults } = require("./stubs.cjs");

process.env.EXPO_PUBLIC_FIREBASE_API_KEY = "AIza" + "x".repeat(35);
const KEY = "jopearl.firebase-session.v1";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const seed = () => secure.set(KEY, JSON.stringify({ uid: "u", email: null, idToken: "old", refreshToken: "r", expiresAt: 0 }));
function freshAuth() {
  delete require.cache[require.resolve("../.test-build/auth.js")];
  return require("../.test-build/auth.js");
}
const firstState = auth => new Promise(resolve => auth.onAuthStateChanged(resolve));

for (const [name, answer] of [
  ["server error", () => json({ error: { message: "UNAVAILABLE" } }, 503)],
  ["non-JSON page", () => new Response("<html>")],
  ["network failure", () => { throw new TypeError("offline"); }],
]) {
  test(`session survives a ${name}`, async () => {
    seed(); global.fetch = async () => answer();
    assert.equal((await firstState(freshAuth()))?.uid, "u");
    assert.ok(secure.has(KEY));
  });
}

test("a revoked refresh token signs the user out", async () => {
  seed(); global.fetch = async () => json({ error: { message: "TOKEN_EXPIRED" } }, 400);
  assert.equal(await firstState(freshAuth()), null);
  assert.ok(!secure.has(KEY));
});

test("token refresh is shared and does not re-announce the user", async () => {
  secure.clear(); let refreshes = 0;
  global.fetch = async url => String(url).includes("securetoken")
    ? (refreshes++, json({ user_id: "u", id_token: "new", refresh_token: "r2", expires_in: "3600" }))
    : json({ localId: "u", idToken: "t", refreshToken: "r", expiresIn: "1" });
  const auth = freshAuth(); const seen = [];
  auth.onAuthStateChanged(u => seen.push(u));
  await auth.signIn("a@b.c", "secret1");
  const user = seen.at(-1); const count = seen.length;
  assert.deepEqual(await Promise.all([user.getIdToken(), user.getIdToken()]), ["new", "new"]);
  assert.equal(refreshes, 1);
  assert.equal(seen.length, count);
  await auth.logOut();
  assert.equal(seen.at(-1), null);
  await assert.rejects(user.getIdToken());
});

const credentials = { localId: "u", idToken: "t", refreshToken: "r", expiresIn: "3600" };
async function signedOutAuth() {
  secure.clear(); global.fetch = async () => json(credentials);
  const auth = freshAuth(); const seen = [];
  auth.onAuthStateChanged(u => seen.push(u));
  await new Promise(setImmediate);
  return { auth, seen };
}

for (const method of ["signUp", "signIn"]) {
  test(`${method} stores the session under a key SecureStore accepts`, async () => {
    const { auth, seen } = await signedOutAuth();
    await auth[method]("a@b.c", "secret1");
    assert.equal(seen.at(-1)?.uid, "u");
    assert.ok(secure.has(KEY));
    assert.equal(auth.sessionIsSaved(), true);
  });

  test(`${method} still works when secure storage cannot be written`, async t => {
    const { auth, seen } = await signedOutAuth();
    faults.write = true; t.after(() => { faults.write = false; });
    await auth[method]("a@b.c", "secret1");
    assert.equal(seen.at(-1)?.uid, "u");
    assert.equal(auth.sessionIsSaved(), false);
    assert.equal(await seen.at(-1).getIdToken(), "t");
  });
}

test("sign-out erases the stored session even when deletion fails", async t => {
  const { auth, seen } = await signedOutAuth();
  await auth.signIn("a@b.c", "secret1");
  faults.delete = true; t.after(() => { faults.delete = false; });
  await auth.logOut();
  assert.equal(seen.at(-1), null);
  assert.equal(await firstState(freshAuth()), null);
});

test("a temporary storage read failure does not destroy the saved session", async t => {
  seed(); faults.read = true; t.after(() => { faults.read = false; });
  assert.equal(await firstState(freshAuth()), null);
  assert.ok(secure.has(KEY));
});

test("a damaged saved session is removed", async () => {
  secure.set(KEY, "{broken");
  assert.equal(await firstState(freshAuth()), null);
  assert.ok(!secure.has(KEY));
});

test("unreadable stored conversations are backed up, not destroyed", async () => {
  const { loadConversations } = require("../.test-build/storage.js");
  storage.set("jopearl:conversations:v1:u", "{broken");
  assert.deepEqual(await loadConversations("u"), []);
  assert.ok([...storage].some(([k, v]) => k.includes(":corrupt:") && v === "{broken"));
});
