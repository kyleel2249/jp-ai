import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeConversations, serializeConversations, type LocalConversation } from "./model";

export type { LocalConversation, LocalMessage } from "./model";

const key = (uid: string) => `jopearl:conversations:v1:${uid}`;
let writes: Promise<unknown> = Promise.resolve();

/**
 * Throws if the device store cannot be read, so the caller never overwrites it with an
 * empty list. Unreadable content is copied to a backup key before starting fresh.
 */
export async function loadConversations(uid: string): Promise<LocalConversation[]> {
  const raw = await AsyncStorage.getItem(key(uid));
  if (!raw) return [];
  try {
    return normalizeConversations(JSON.parse(raw));
  } catch {
    await AsyncStorage.setItem(`${key(uid)}:corrupt:${Date.now()}`, raw);
    return [];
  }
}
/** Writes run in call order, so an older snapshot cannot overwrite a newer one. */
export function saveConversations(uid: string, conversations: LocalConversation[]): Promise<void> {
  const value = serializeConversations(conversations);
  const next = writes.catch(() => undefined).then(() => AsyncStorage.setItem(key(uid), value));
  writes = next;
  return next;
}
