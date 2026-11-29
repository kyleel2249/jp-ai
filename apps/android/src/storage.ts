import AsyncStorage from "@react-native-async-storage/async-storage";
export type LocalMessage = { id: string; role: "user"; content: string; createdAt: string };
export type LocalConversation = { id: string; title: string; updatedAt: string; messages: LocalMessage[] };
const key = (uid: string) => \`jopearl:conversations:v1:\${uid}\`;
export async function loadConversations(uid: string): Promise<LocalConversation[]> {
  try {
    const raw = await AsyncStorage.getItem(key(uid));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as LocalConversation[] : [];
  } catch { return []; }
}
export async function saveConversations(uid: string, conversations: LocalConversation[]) {
  await AsyncStorage.setItem(key(uid), JSON.stringify(conversations));
}
