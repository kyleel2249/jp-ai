import * as SecureStore from "expo-secure-store";

type StoredSession = {
  uid: string;
  email: string | null;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
};
export type SessionUser = {
  uid: string;
  email: string | null;
  getIdToken: () => Promise<string>;
};

const apiKey = process.env.EXPO_PUBLIC_FIREBASE_API_KEY || "";
const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || "jopearl-ai";
const configured = Boolean(apiKey.startsWith("AIza") && apiKey.length >= 30 && projectId === "jopearl-ai");
// SecureStore keys may contain only letters, digits, ".", "-" and "_".
const SESSION_KEY = "jopearl.firebase-session.v1";
const REQUEST_TIMEOUT_MS = 15_000;
// Only these answers prove the stored refresh token can never work again.
const FATAL_REFRESH_ERRORS = [
  "TOKEN_EXPIRED", "USER_DISABLED", "USER_NOT_FOUND", "INVALID_REFRESH_TOKEN",
  "MISSING_REFRESH_TOKEN", "INVALID_GRANT_TYPE", "PROJECT_NUMBER_MISMATCH",
];
let current: StoredSession | null = null;
let cachedUser: SessionUser | null = null;
let refreshTask: Promise<void> | null = null;
let restoreTask: Promise<SessionUser | null> | null = null;
const listeners = new Set<(user: SessionUser | null) => void>();

export const firebaseConfigured = configured;

let saved = true;
let writes: Promise<unknown> = Promise.resolve();
/** False when the device refused to store the session, so it will not survive a restart. */
export function sessionIsSaved() { return saved; }

// Listeners hear about identity changes only. A token refresh keeps the same user object,
// so the UI does not reload or navigate away every time a token rotates.
function publish() {
  const previous = cachedUser;
  const user = resolveUser();
  if (user !== previous) listeners.forEach(listener => listener(user));
}
function resolveUser(): SessionUser | null {
  if (!current) cachedUser = null;
  else if (cachedUser?.uid !== current.uid) cachedUser = createUser();
  return cachedUser;
}
async function timedFetch(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}
function createUser(): SessionUser {
  const record = current!;
  return {
    uid: record.uid,
    email: record.email,
    getIdToken: async () => {
      // A user object from an earlier sign-in must never receive another account's token.
      if (!current || current.uid !== record.uid) throw new Error("Your session has ended. Sign in again.");
      if (current.expiresAt <= Date.now() + 60_000) await refreshSession();
      if (!current) throw new Error("Your session has expired. Sign in again.");
      return current.idToken;
    },
  };
}
function requireConfig() {
  if (!configured) {
    const error = new Error("Firebase is not configured in this build. Add the Firebase Android configuration secret and rebuild.") as Error & { code: string };
    error.code = "auth/configuration-not-found";
    throw error;
  }
}
function authError(message: string) {
  const normalized = message.toUpperCase();
  const mapping: Record<string, string> = {
    EMAIL_EXISTS: "auth/email-already-in-use",
    INVALID_EMAIL: "auth/invalid-email",
    WEAK_PASSWORD: "auth/weak-password",
    INVALID_LOGIN_CREDENTIALS: "auth/invalid-credential",
    EMAIL_NOT_FOUND: "auth/invalid-credential",
    INVALID_PASSWORD: "auth/invalid-credential",
    USER_DISABLED: "auth/user-disabled",
    TOO_MANY_ATTEMPTS_TRY_LATER: "auth/too-many-requests",
    OPERATION_NOT_ALLOWED: "auth/operation-not-allowed",
    API_KEY_INVALID: "auth/api-key-not-valid",
    "API KEY NOT VALID": "auth/api-key-not-valid",
    NETWORK_REQUEST_FAILED: "auth/network-request-failed",
  };
  const code = Object.keys(mapping).find(key => normalized.includes(key));
  const error = new Error(code ? mapping[code] : message) as Error & { code: string };
  error.code = code ? mapping[code] : "auth/unknown";
  return error;
}
async function firebaseRequest<T>(endpoint: string, body: Record<string, string | boolean>) {
  requireConfig();
  let response: Response;
  try {
    response = await timedFetch(`https://identitytoolkit.googleapis.com/v1/${endpoint}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    const error = new Error("Network request failed. Check your connection.") as Error & { code: string };
    error.code = "auth/network-request-failed";
    throw error;
  }
  let data: T & { error?: { message?: string } };
  try { data = await response.json() as T & { error?: { message?: string } }; }
  catch { throw authError("NETWORK_REQUEST_FAILED"); }
  if (!response.ok) throw authError(data.error?.message || "Authentication request failed.");
  return data;
}
async function persist(record: StoredSession | null) {
  current = record;
  // Writes run in order, so a slow save cannot restore a session after sign-out.
  const write = writes.then(() => store(record));
  writes = write;
  await write;
  publish();
}
// Firebase has already accepted the user here, so a storage fault must not fail the sign-in.
async function store(record: StoredSession | null) {
  try {
    if (record) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(record));
    else await SecureStore.deleteItemAsync(SESSION_KEY);
    saved = true;
  } catch {
    saved = false;
    // Never leave an older session behind: erase it, or overwrite it if erasing fails.
    await SecureStore.deleteItemAsync(SESSION_KEY)
      .catch(() => SecureStore.setItemAsync(SESSION_KEY, "{}"))
      .catch(() => undefined);
  }
}
// Concurrent callers share one refresh request.
function refreshSession(): Promise<void> {
  if (!refreshTask) refreshTask = performRefresh().finally(() => { refreshTask = null; });
  return refreshTask;
}
async function performRefresh() {
  const previous = current;
  if (!previous) return;
  let response: Response;
  let data: {
    user_id?: string; id_token?: string; refresh_token?: string; expires_in?: string;
    error?: { message?: string };
  };
  try {
    response = await timedFetch(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(previous.refreshToken)}`,
    });
    data = await response.json();
  } catch {
    throw authError("NETWORK_REQUEST_FAILED");
  }
  if (!response.ok || !data.id_token || !data.refresh_token || !data.user_id) {
    const reason = (data.error?.message || "").toUpperCase();
    // Outages, rate limits and malformed answers are temporary: keep the session.
    if (!FATAL_REFRESH_ERRORS.some(code => reason.includes(code))) {
      throw authError("NETWORK_REQUEST_FAILED");
    }
    if (current?.refreshToken === previous.refreshToken) await persist(null);
    throw authError(reason);
  }
  // A logout or newer sign-in may have completed while this request was in flight.
  if (!current || current.refreshToken !== previous.refreshToken) return;
  await persist({
    uid: data.user_id,
    email: previous.email,
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  });
}
async function restoreSession(): Promise<SessionUser | null> {
  if (!configured) return null;
  let raw: string | null;
  // A read fault may be temporary, so the stored session is left in place.
  try { raw = await SecureStore.getItemAsync(SESSION_KEY); }
  catch { return null; }
  if (!raw) return null;
  try {
    current = JSON.parse(raw) as StoredSession;
    if (!current.uid || !current.refreshToken || !current.idToken) throw new Error("Invalid session");
    if (current.expiresAt <= Date.now() + 60_000) await refreshSession();
    return resolveUser();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "auth/network-request-failed" && current) return resolveUser();
    current = null;
    await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
    return null;
  }
}
function ensureRestored() {
  if (!restoreTask) restoreTask = restoreSession();
  return restoreTask;
}
export function onAuthStateChanged(callback: (user: SessionUser | null) => void) {
  listeners.add(callback);
  void ensureRestored().then(() => {
    // Report the live session, which may be newer than the restored one.
    if (listeners.has(callback)) callback(resolveUser());
  });
  return () => { listeners.delete(callback); };
}
async function acceptAuthResponse(data: {
  localId: string; email?: string; idToken: string; refreshToken: string; expiresIn: string;
}) {
  await persist({
    uid: data.localId,
    email: data.email || null,
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn || 3600) * 1000,
  });
}
export async function signIn(email: string, password: string) {
  await ensureRestored();
  const data = await firebaseRequest<{
    localId: string; email?: string; idToken: string; refreshToken: string; expiresIn: string;
  }>("accounts:signInWithPassword", { email, password, returnSecureToken: true });
  await acceptAuthResponse(data);
}
export async function signUp(email: string, password: string) {
  await ensureRestored();
  const data = await firebaseRequest<{
    localId: string; email?: string; idToken: string; refreshToken: string; expiresIn: string;
  }>("accounts:signUp", { email, password, returnSecureToken: true });
  await acceptAuthResponse(data);
}
export async function resetPassword(email: string) {
  await firebaseRequest("accounts:sendOobCode", { requestType: "PASSWORD_RESET", email });
}
export async function logOut() {
  restoreTask = Promise.resolve(null);
  await persist(null);
}
