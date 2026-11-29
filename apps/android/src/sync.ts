import type { LocalConversation, LocalMessage } from "./model";
import type { RemoteConversation, RemoteSummary } from "./api";

export type SyncApi = {
  list(token: string): Promise<RemoteSummary[] | null>;
  get(token: string, id: string): Promise<RemoteConversation | null>;
  create(token: string, title: string, key: string): Promise<{ id: string; title?: string } | null>;
  append(token: string, id: string, content: string, key: string): Promise<{ id: string } | null>;
  rename(token: string, id: string, title: string): Promise<unknown>;
  remove(token: string, id: string): Promise<unknown>;
};
export type SyncStore = {
  read(): LocalConversation[];
  /** Applies a change to the newest state, so edits made during a request are kept. */
  update(change: (items: LocalConversation[]) => LocalConversation[]): void;
};
export type SyncResult = "synced" | "offline";

const statusOf = (error: unknown) => (error as { status?: number })?.status ?? 0;
/** The server understood the request and will never accept it. */
const isPermanent = (error: unknown) => [400, 413, 422].includes(statusOf(error));
const newestFirst = (a: LocalConversation, b: LocalConversation) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const latest = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a);

export function pendingCount(items: LocalConversation[]): number {
  return items.reduce((total, c) => {
    if (c.remoteGone) return total;
    if (c.deleted) return total + 1;
    return total + (c.remoteId ? 0 : 1) + (c.titleDirty ? 1 : 0) + c.messages.filter(m => m.pending).length;
  }, 0);
}

export function mergeRemoteList(local: LocalConversation[], remote: RemoteSummary[]): LocalConversation[] {
  const byRemote = new Map(remote.map(r => [r.id, r]));
  const known = new Set<string>();
  const merged = local.map(c => {
    const r = c.remoteId ? byRemote.get(c.remoteId) : undefined;
    if (!r) return c;
    known.add(r.id);
    return { ...c, title: c.titleDirty ? c.title : r.title, updatedAt: latest(c.updatedAt, r.updated_at) };
  });
  for (const r of remote) {
    if (!known.has(r.id)) merged.push({ id: r.id, remoteId: r.id, title: r.title, updatedAt: r.updated_at, messages: [] });
  }
  return merged.sort(newestFirst);
}

/** Union of both sides: remote messages are added, unsent local messages are never dropped. */
export function mergeMessages(local: LocalMessage[], remote: RemoteConversation["messages"]): LocalMessage[] {
  const result = local.map(m => ({ ...m }));
  const claimed = new Set(result.map(m => m.remoteId).filter(Boolean));
  for (const r of remote) {
    if (claimed.has(r.id)) continue;
    const twin = result.find(m => m.legacy && !m.remoteId && m.role === r.role && m.content === r.content);
    if (twin) { twin.remoteId = r.id; delete twin.pending; delete twin.legacy; }
    else result.push({ id: r.id, remoteId: r.id, role: r.role, content: r.content, createdAt: r.created_at });
    claimed.add(r.id);
  }
  return result.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function createSyncEngine(api: SyncApi, store: SyncStore, getToken: () => Promise<string>) {
  let queue: Promise<unknown> = Promise.resolve();
  // One network operation chain at a time prevents duplicate uploads.
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.catch(() => undefined).then(task);
    queue = next;
    return next;
  }
  const find = (id: string) => store.read().find(c => c.id === id);
  const patch = (id: string, change: (c: LocalConversation) => LocalConversation) =>
    store.update(items => items.map(c => (c.id === id ? change(c) : c)));
  const patchMessage = (id: string, messageId: string, change: (m: LocalMessage) => LocalMessage) =>
    patch(id, c => ({ ...c, messages: c.messages.map(m => (m.id === messageId ? change(m) : m)) }));
  const drop = (id: string) => store.update(items => items.filter(c => c.id !== id));

  async function reconcile(id: string) {
    const remoteId = find(id)?.remoteId;
    if (!remoteId) return;
    const remote = await api.get(await getToken(), remoteId);
    if (!remote) return;
    patch(id, c => ({
      ...c,
      title: c.titleDirty ? c.title : remote.title,
      updatedAt: latest(c.updatedAt, remote.updated_at),
      messages: mergeMessages(c.messages, remote.messages).map(m => {
        // The full history was returned, so an unmatched old message was never uploaded.
        if (!remote.has_more && m.legacy) { const { legacy: _, ...rest } = m; return rest; }
        return m;
      }),
    }));
  }

  async function pushOne(id: string) {
    let c = find(id);
    if (!c || c.remoteGone) return;
    if (c.deleted) {
      if (c.remoteId) {
        try { await api.remove(await getToken(), c.remoteId); }
        catch (error) { if (statusOf(error) !== 404) throw error; }
      }
      drop(id);
      return;
    }
    try {
      if (!c.remoteId) {
        const sentTitle = c.title;
        const created = await api.create(await getToken(), sentTitle, c.id);
        if (!created) return;
        // A replayed create answers with the originally stored title, which may be older.
        const storedTitle = created.title ?? sentTitle;
        patch(id, now => ({ ...now, remoteId: created.id, titleDirty: now.title !== storedTitle }));
      }
      if (find(id)?.messages.some(m => m.legacy)) await reconcile(id);
      c = find(id);
      if (!c?.remoteId || c.deleted) return;
      if (c.titleDirty) {
        const sentTitle = c.title;
        try {
          await api.rename(await getToken(), c.remoteId, sentTitle);
          patch(id, now => ({ ...now, titleDirty: now.title !== sentTitle }));
        } catch (error) {
          if (!isPermanent(error)) throw error;
          patch(id, now => ({ ...now, titleDirty: false }));
        }
      }
      for (const message of find(id)?.messages.filter(m => m.pending && !m.legacy) ?? []) {
        const target = find(id);
        if (!target?.remoteId || target.deleted) return;
        try {
          const saved = await api.append(await getToken(), target.remoteId, message.content, message.id);
          if (!saved) return;
          patch(id, now => ({
            ...now,
            // Remove a copy of the same server record that a refresh may already have added.
            messages: now.messages
              .filter(m => m.id === message.id || m.remoteId !== saved.id)
              .map(m => (m.id === message.id ? { ...m, remoteId: saved.id, pending: false } : m)),
          }));
        } catch (error) {
          if (!isPermanent(error)) throw error;
          patchMessage(id, message.id, m => ({ ...m, pending: false, rejected: true }));
        }
      }
    } catch (error) {
      if (statusOf(error) !== 404 || !find(id)?.remoteId) throw error;
      patch(id, now => ({ ...now, remoteGone: true }));
    }
  }

  async function pushAll(): Promise<boolean> {
    let complete = true;
    for (const { id } of store.read()) {
      try { await pushOne(id); }
      catch (error) {
        complete = false;
        // Without connectivity or authorisation the remaining items would fail too.
        const status = statusOf(error);
        if (status === 0 || status === 401 || status === 429 || status === 503) break;
      }
    }
    return complete;
  }

  return {
    sync: () => serial(async (): Promise<SyncResult> => {
      const pushed = await pushAll();
      try {
        const remote = await api.list(await getToken());
        if (remote) store.update(items => mergeRemoteList(items, remote));
        return pushed ? "synced" : "offline";
      } catch { return "offline"; }
    }),
    open: (id: string) => serial(async (): Promise<SyncResult> => {
      try {
        await pushOne(id);
        if (!find(id)?.deleted && !find(id)?.remoteGone) await reconcile(id);
        return "synced";
      } catch (error) {
        if (statusOf(error) === 404) { patch(id, c => ({ ...c, remoteGone: true })); return "synced"; }
        return "offline";
      }
    }),
  };
}
