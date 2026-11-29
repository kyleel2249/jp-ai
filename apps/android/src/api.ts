const baseUrl = (process.env.EXPO_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");
async function request<T>(token: string, path: string, init: RequestInit = {}): Promise<T | null> {
  if (!baseUrl) return null;
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  if (!response.ok) throw new Error(`API request failed (${response.status})`);
  if (response.status === 204) return null;
  return response.json() as Promise<T>;
}
export async function listRemoteConversations(token: string) {
  const result = await request<{items: Array<{id:string;title:string;updated_at:string}>}>(token, "/conversations");
  return result?.items.map(c => ({ id:c.id, title:c.title, updatedAt:c.updated_at, messages:[] })) ?? null;
}
export async function getRemoteConversation(token: string, conversationId: string) {
  if (conversationId.startsWith("local-")) return null;
  return request<{id:string;title:string;updated_at:string;messages:Array<{id:string;role:"user";content:string;created_at:string}>}>(
    token, `/conversations/${encodeURIComponent(conversationId)}`
  );
}
export async function createRemoteConversation(token: string, title: string) {
  return request<{id:string}>(token, "/conversations", { method:"POST", body:JSON.stringify({title}) });
}
export async function appendRemoteMessage(token: string, conversationId: string, content: string) {
  if (conversationId.startsWith("local-")) return null;
  return request(token, `/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method:"POST", body:JSON.stringify({role:"user",content}),
  });
}
export async function renameRemoteConversation(token: string, conversationId: string, title: string) {
  if (conversationId.startsWith("local-")) return null;
  return request(token, `/conversations/${encodeURIComponent(conversationId)}`, {
    method:"PATCH", body:JSON.stringify({title}),
  });
}
export async function deleteRemoteConversation(tokenPromise: Promise<string>, conversationId: string) {
  if (!baseUrl || conversationId.startsWith("local-")) return null;
  return request(await tokenPromise, `/conversations/${encodeURIComponent(conversationId)}`, { method:"DELETE" });
}
