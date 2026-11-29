export type MessageRole = "user" | "assistant" | "system" | "tool";
export type LocalMessage = {
  id: string; role: MessageRole; content: string; createdAt: string;
  /** Server identifier once the message is stored remotely. */
  remoteId?: string;
  /** Waiting to be uploaded. */
  pending?: boolean;
  /** The server permanently refused it; it stays on this device. */
  rejected?: boolean;
  /** Saved by an earlier app version, so it may already exist on the server. */
  legacy?: boolean;
};
export type LocalConversation = {
  /** Stable local identifier. It never changes, even after upload. */
  id: string; title: string; updatedAt: string; messages: LocalMessage[];
  remoteId?: string;
  titleDirty?: boolean;
  /** Deleted on this device, server deletion still outstanding. */
  deleted?: boolean;
  /** The server no longer has it; the local copy is preserved and not re-uploaded. */
  remoteGone?: boolean;
};

const ROLES: MessageRole[] = ["user", "assistant", "system", "tool"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Validates stored data and upgrades records written by the previous app version. */
export function normalizeConversations(input: unknown): LocalConversation[] {
  if (!Array.isArray(input)) throw new Error("Stored conversations are not a list");
  const result: LocalConversation[] = [];
  for (const raw of input) {
    if (!isRecord(raw) || !text(raw.id)) continue;
    const id = raw.id as string;
    // Version 1 had no remoteId or flags: a non-local id was the server id.
    const isOld = !("schema" in raw);
    const remoteId = text(raw.remoteId) ?? (isOld && !id.startsWith("local-") ? id : undefined);
    const updatedAt = text(raw.updatedAt) ?? new Date(0).toISOString();
    const messages: LocalMessage[] = [];
    for (const m of Array.isArray(raw.messages) ? raw.messages : []) {
      if (!isRecord(m) || !text(m.id) || typeof m.content !== "string") continue;
      const messageId = m.id as string;
      const message: LocalMessage = {
        id: messageId,
        role: ROLES.includes(m.role as MessageRole) ? m.role as MessageRole : "user",
        content: m.content,
        createdAt: text(m.createdAt) ?? updatedAt,
      };
      if (isOld) {
        if (messageId.startsWith("local-")) {
          message.pending = true;
          if (remoteId) message.legacy = true;
        } else message.remoteId = messageId;
      } else {
        if (text(m.remoteId)) message.remoteId = m.remoteId as string;
        if (m.pending === true) message.pending = true;
        if (m.rejected === true) message.rejected = true;
        if (m.legacy === true) message.legacy = true;
      }
      messages.push(message);
    }
    const item: LocalConversation = { id, title: text(raw.title) ?? "Conversation", updatedAt, messages };
    if (remoteId) item.remoteId = remoteId;
    if (raw.titleDirty === true) item.titleDirty = true;
    if (raw.deleted === true) item.deleted = true;
    if (raw.remoteGone === true) item.remoteGone = true;
    result.push(item);
  }
  return result;
}

export function serializeConversations(items: LocalConversation[]): string {
  return JSON.stringify(items.map(item => ({ ...item, schema: 2 })));
}
