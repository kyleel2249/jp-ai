import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable,
  SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, View, Modal,
} from "react-native";
import { onAuthStateChanged, signIn, signUp, resetPassword, logOut, firebaseConfigured, type SessionUser } from "./src/auth";
import { listRemoteConversations, getRemoteConversation, createRemoteConversation, appendRemoteMessage, deleteRemoteConversation, renameRemoteConversation } from "./src/api";
import { loadConversations, saveConversations, type LocalConversation, type LocalMessage } from "./src/storage";

type Screen = "auth" | "home" | "chat";
const newId = () => `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conversations, setConversations] = useState<LocalConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [screen, setScreen] = useState<Screen>("auth");
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const active = useMemo(() => conversations.find(c => c.id === activeId) ?? null, [conversations, activeId]);

  useEffect(() => onAuthStateChanged((next) => {
    setUser(next);
    setAuthReady(true);
    setScreen(next ? "home" : "auth");
  }), []);

  useEffect(() => {
    if (!user) { setConversations([]); setActiveId(null); setStorageReady(false); return; }
    setStorageReady(false);
    let alive = true;
    (async () => {
      const local = await loadConversations(user.uid);
      if (!alive) return;
      setConversations(local);
      setStorageReady(true);
      try {
        const remote = await listRemoteConversations(await user.getIdToken());
        if (!alive || !remote) return;
        // Merge server-owned records without discarding locally saved offline drafts.
        const merged = [...remote.filter(r => !local.some(l => l.id === r.id)), ...local];
        setConversations(merged);
        await saveConversations(user.uid, merged);
      } catch { /* Offline mode remains usable; sync resumes when API is configured. */ }
    })();
    return () => { alive = false; };
  }, [user]);

  useEffect(() => {
    if (user && storageReady) void saveConversations(user.uid, conversations);
  }, [user, conversations, storageReady]);

  const submitAuth = async () => {
    setError("");
    setBusy(true);
    try {
      if (mode === "register") await signUp(email.trim(), password);
      else await signIn(email.trim(), password);
      setPassword("");
    } catch (e) { setError(friendlyError(e)); }
    finally { setBusy(false); }
  };

  const createConversation = async () => {
    if (!user) return;
    const item: LocalConversation = { id: newId(), title: "New conversation", updatedAt: new Date().toISOString(), messages: [] };
    setConversations(prev => [item, ...prev]);
    setActiveId(item.id);
    setScreen("chat");
    try {
      const remote = await createRemoteConversation(await user.getIdToken(), item.title);
      if (remote) {
        setConversations(prev => prev.map(c => c.id === item.id ? { ...c, id: remote.id } : c));
        setActiveId(remote.id);
      }
    } catch { /* Keep local conversation until the API is available. */ }
  };

  const sendMessage = async () => {
    const content = draft.trim();
    if (!content || !active || !user) return;
    setDraft("");
    const message: LocalMessage = { id: newId(), role: "user", content, createdAt: new Date().toISOString() };
    setConversations(prev => prev.map(c => c.id === active.id
      ? { ...c, title: c.messages.length ? c.title : content.slice(0, 48), updatedAt: message.createdAt, messages: [...c.messages, message] }
      : c));
    try { await appendRemoteMessage(await user.getIdToken(), active.id, content); }
    catch { /* Local-first: the message remains saved on this device. */ }
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  };

  const openConversation = async (id: string) => {
    setActiveId(id); setScreen("chat");
    if (!user || id.startsWith("local-")) return;
    try {
      const remote = await getRemoteConversation(await user.getIdToken(), id);
      if (!remote) return;
      const messages: LocalMessage[] = remote.messages.map(m => ({
        id: m.id, role: "user", content: m.content, createdAt: m.created_at,
      }));
      setConversations(prev => prev.map(c => c.id === id ? { ...c, title: remote.title, updatedAt: remote.updated_at, messages } : c));
    } catch { /* Keep the locally cached conversation visible when offline. */ }
  };
  const saveRename = async () => {
    const id = renameId;
    const title = renameTitle.trim();
    if (!id || !title || !user) return;
    setConversations(prev => prev.map(c => c.id === id ? { ...c, title, updatedAt: new Date().toISOString() } : c));
    setRenameId(null);
    try { await renameRemoteConversation(await user.getIdToken(), id, title); }
    catch { Alert.alert("Saved on this device", "The title could not be synced to the server yet."); }
  };

  const removeConversation = (id: string) => {
    Alert.alert("Delete conversation?", "This removes the conversation from this device and, when connected, the server.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => {
        setConversations(prev => prev.filter(c => c.id !== id));
        if (activeId === id) { setActiveId(null); setScreen("home"); }
        if (user) void deleteRemoteConversation(user.getIdToken(), id).catch(() => undefined);
      }},
    ]);
  };

  if (!authReady) return <SafeAreaView style={styles.safe}><StatusBar barStyle="light-content" /><View style={styles.center}><ActivityIndicator color="#9B8CFF" /><Text style={styles.muted}>Preparing Jopearl AI…</Text></View></SafeAreaView>;

  if (!user) return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.authWrap} keyboardShouldPersistTaps="handled">
          <Brand />
          <Text style={styles.heading}>{mode === "login" ? "Welcome back" : "Create your account"}</Text>
          <Text style={styles.subheading}>Your intelligence, connected.</Text>
          {!firebaseConfigured && <View style={styles.notice}>
            <Text style={styles.noticeTitle}>Firebase setup required</Text>
            <Text style={styles.noticeText}>This APK has no valid Firebase client configuration. Add the FIREBASE_ANDROID_GOOGLE_SERVICES_JSON GitHub repository secret and rebuild the APK. Sign-in cannot work until a correctly configured build is installed.</Text>
          </View>}
          <View style={styles.panel}>
            <Text style={styles.label}>EMAIL ADDRESS</Text>
            <TextInput value={email} onChangeText={setEmail} placeholder="you@example.com" placeholderTextColor="#727895" autoCapitalize="none" keyboardType="email-address" autoComplete="email" style={styles.field} />
            <Text style={styles.label}>PASSWORD</Text>
            <View style={styles.passwordRow}><TextInput value={password} onChangeText={setPassword} placeholder="At least 6 characters" placeholderTextColor="#727895" secureTextEntry={!showPassword} autoCapitalize="none" autoCorrect={false} textContentType="password" autoComplete="password" style={styles.passwordInput} /><Pressable accessibilityRole="button" accessibilityLabel={showPassword ? "Hide password" : "Show password"} onPress={() => setShowPassword(value => !value)} hitSlop={10} style={styles.passwordToggle}><Text style={styles.passwordToggleText}>{showPassword ? "HIDE" : "SHOW"}</Text></Pressable></View>
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Pressable disabled={busy || !email.trim() || password.length < 6} onPress={submitAuth} style={({ pressed }) => [styles.primary, (busy || !email.trim() || password.length < 6) && styles.disabled, pressed && styles.pressed]}>
              {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{mode === "login" ? "Sign in" : "Create account"}</Text>}
            </Pressable>
            <Pressable onPress={() => { setError(""); setMode(mode === "login" ? "register" : "login"); }} style={styles.switch}>
              <Text style={styles.switchText}>{mode === "login" ? "New to Jopearl AI?  Create account" : "Already have an account?  Sign in"}</Text>
            </Pressable>
            {mode === "login" && <Pressable onPress={async () => {
              if (!email.trim()) { setError("Enter your email address first."); return; }
              setBusy(true); setError("");
              try { await resetPassword(email.trim()); Alert.alert("Check your email", "If the account exists, Firebase will send a password-reset link."); }
              catch (e) { setError(friendlyError(e)); }
              finally { setBusy(false); }
            }}><Text style={styles.forgot}>Forgot password?</Text></Pressable>}
          </View>
          <Text style={styles.footnote}>Secure sign-in powered by Firebase</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.topbar}>
        <View style={styles.brandMini}><Text style={styles.brandMiniIcon}>✦</Text></View>
        <View style={styles.flex}><Text style={styles.topTitle}>Jopearl <Text style={styles.accent}>AI</Text></Text><Text style={styles.topCaption}>INTELLIGENCE WORKSPACE</Text></View>
        <Pressable onPress={() => Alert.alert("Account", user.email ?? user.uid, [{ text: "Close" }, { text: "Sign out", style: "destructive", onPress: () => void logOut() }])} style={styles.avatar}><Text style={styles.avatarText}>{(user.email ?? "J").slice(0,1).toUpperCase()}</Text></Pressable>
      </View>
      {screen === "home" ? (
        <ScrollView contentContainerStyle={styles.home}>
          <Text style={styles.eyebrow}>YOUR PERSONAL AI SPACE</Text>
          <Text style={styles.homeTitle}>Good to see you.</Text>
          <Text style={styles.subheading}>What would you like to work on?</Text>
          <Pressable style={styles.newChat} onPress={createConversation}><Text style={styles.newChatIcon}>＋</Text><View style={styles.flex}><Text style={styles.newChatTitle}>Start a conversation</Text><Text style={styles.newChatSub}>Open a fresh workspace</Text></View><Text style={styles.arrow}>›</Text></Pressable>
          <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Recent conversations</Text><Text style={styles.count}>{conversations.length}</Text></View>
          {conversations.length === 0 ? <View style={styles.empty}><Text style={styles.emptyIcon}>✧</Text><Text style={styles.emptyTitle}>Your space is ready</Text><Text style={styles.muted}>Start a conversation. Your messages are saved on this device.</Text></View> :
            conversations.map(c => <Pressable key={c.id} onPress={() => openConversation(c.id)} onLongPress={() => { setRenameId(c.id); setRenameTitle(c.title); }} style={styles.conversation}><View style={styles.conversationIcon}><Text style={styles.conversationGlyph}>◈</Text></View><View style={styles.flex}><Text style={styles.conversationTitle} numberOfLines={1}>{c.title}</Text><Text style={styles.conversationMeta}>{c.messages.length} messages · {new Date(c.updatedAt).toLocaleDateString()}</Text></View><Pressable onPress={() => Alert.alert("Conversation actions", c.title, [
              { text: "Cancel", style: "cancel" },
              { text: "Rename", onPress: () => { setRenameId(c.id); setRenameTitle(c.title); } },
              { text: "Delete", style: "destructive", onPress: () => removeConversation(c.id) },
            ])} hitSlop={12}><Text style={styles.delete}>⋯</Text></Pressable></Pressable>)
          }
          <View style={styles.notice}><Text style={styles.noticeTitle}>Phase 1 · Foundation</Text><Text style={styles.noticeText}>Your account and conversation workspace are ready. AI model responses will be activated in the next phase.</Text></View>
        </ScrollView>
      ) : (
        <View style={styles.flex}>
          <View style={styles.chatHead}><Pressable onPress={() => setScreen("home")}><Text style={styles.back}>‹  Chats</Text></Pressable><Text style={styles.chatTitle} numberOfLines={1}>{active?.title ?? "Conversation"}</Text></View>
          <ScrollView ref={scrollRef} contentContainerStyle={styles.messages} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}>
            {!active?.messages.length ? <View style={styles.empty}><Text style={styles.emptyIcon}>✧</Text><Text style={styles.emptyTitle}>Start with a thought</Text><Text style={styles.muted}>Your conversation will be saved as you go.</Text></View> :
              active.messages.map(m => <View key={m.id} style={styles.message}><Text style={styles.messageRole}>YOU</Text><Text style={styles.messageText}>{m.content}</Text></View>)}
            <View style={styles.notice}><Text style={styles.noticeTitle}>AI responses coming in Phase 2</Text><Text style={styles.noticeText}>Your messages are saved. The model gateway is not connected yet.</Text></View>
          </ScrollView>
          <View style={styles.composer}><TextInput value={draft} onChangeText={setDraft} placeholder="Write a message…" placeholderTextColor="#777D9A" style={styles.composerInput} multiline maxLength={100000} /><Pressable onPress={sendMessage} disabled={!draft.trim()} style={[styles.send, !draft.trim() && styles.disabled]}><Text style={styles.sendText}>↑</Text></Pressable></View>
        </View>
      )}
      <Modal visible={Boolean(renameId)} transparent animationType="fade" onRequestClose={() => setRenameId(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Rename conversation</Text>
            <TextInput value={renameTitle} onChangeText={setRenameTitle} autoFocus maxLength={240} placeholder="Conversation title" placeholderTextColor="#777D9A" style={styles.field} />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setRenameId(null)} style={styles.modalCancel}><Text style={styles.modalCancelText}>Cancel</Text></Pressable>
              <Pressable onPress={saveRename} disabled={!renameTitle.trim()} style={[styles.modalSave, !renameTitle.trim() && styles.disabled]}><Text style={styles.primaryText}>Save title</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Brand() {
  return <View style={styles.brandBlock}><View style={styles.logo}><Text style={styles.logoGlyph}>✦</Text></View><Text style={styles.brandName}>Jopearl <Text style={styles.accent}>AI</Text></Text><Text style={styles.brandTag}>ONE INTELLIGENT PLATFORM</Text></View>;
}
function friendlyError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  const messages: Record<string,string> = {
    "auth/email-already-in-use": "An account already exists with this email. Sign in instead.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/weak-password": "Choose a stronger password with at least 6 characters.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again.",
    "auth/network-request-failed": "Network unavailable. Check your connection and try again.",
    "auth/operation-not-allowed": "Email/Password sign-in is not enabled in Firebase Console yet.",
    "auth/configuration-not-found": "Firebase client configuration is missing. A new APK must be built with the Firebase repository secret.",
    "auth/api-key-not-valid": "The Firebase Web API key is invalid. Check the Firebase Android configuration and rebuild.",
  };
  return messages[code] ?? (error instanceof Error ? error.message : "Something went wrong. Please try again.");
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:"#090B18"},flex:{flex:1},center:{flex:1,alignItems:"center",justifyContent:"center",gap:14},authWrap:{flexGrow:1,justifyContent:"center",padding:24,paddingBottom:40},
  brandBlock:{alignItems:"center",marginBottom:36},logo:{width:72,height:72,borderRadius:24,backgroundColor:"#25205A",borderWidth:1,borderColor:"#766BFF",alignItems:"center",justifyContent:"center",marginBottom:18},logoGlyph:{fontSize:36,color:"#B6A9FF"},
  brandName:{fontSize:34,fontWeight:"800",color:"#F5F6FF",letterSpacing:-1},accent:{color:"#9B8CFF"},brandTag:{color:"#858BAA",fontSize:9,fontWeight:"800",letterSpacing:3,marginTop:7},
  heading:{fontSize:27,fontWeight:"800",color:"#F5F6FF",textAlign:"center"},subheading:{fontSize:14,color:"#9CA3C2",textAlign:"center",marginTop:8,marginBottom:24},
  panel:{backgroundColor:"#15192D",borderRadius:22,borderWidth:1,borderColor:"#282E4D",padding:20},label:{color:"#9BA2C4",fontSize:10,fontWeight:"800",letterSpacing:1.4,marginBottom:9,marginTop:8},
  field:{height:52,borderRadius:13,backgroundColor:"#0D1122",borderWidth:1,borderColor:"#303655",paddingHorizontal:15,color:"#F6F7FF",fontSize:15,marginBottom:14},passwordRow:{height:52,borderRadius:13,backgroundColor:"#0D1122",borderWidth:1,borderColor:"#303655",flexDirection:"row",alignItems:"center",paddingLeft:15,paddingRight:13,marginBottom:14},passwordInput:{flex:1,height:50,color:"#F6F7FF",fontSize:15,paddingVertical:0},passwordToggle:{minWidth:48,minHeight:44,alignItems:"center",justifyContent:"center",marginLeft:8},passwordToggleText:{color:"#AFA4FF",fontSize:11,fontWeight:"800",letterSpacing:0.8},
  primary:{height:52,borderRadius:14,backgroundColor:"#705BEE",alignItems:"center",justifyContent:"center",marginTop:8},primaryText:{color:"#FFFFFF",fontWeight:"800",fontSize:15},disabled:{opacity:.4},pressed:{opacity:.8},
  switch:{alignItems:"center",paddingTop:20},switchText:{color:"#B7AEFF",fontSize:13,fontWeight:"600"},forgot:{textAlign:"center",color:"#9CA3C2",fontSize:12,marginTop:18},
  error:{color:"#FF8EAA",fontSize:12,lineHeight:18,marginBottom:8},footnote:{textAlign:"center",color:"#646B8A",fontSize:11,marginTop:22},
  topbar:{height:74,paddingHorizontal:20,flexDirection:"row",alignItems:"center",borderBottomWidth:1,borderBottomColor:"#202641",gap:12},brandMini:{width:42,height:42,borderRadius:14,backgroundColor:"#29245D",alignItems:"center",justifyContent:"center"},brandMiniIcon:{color:"#B6A9FF",fontSize:23},topTitle:{color:"#F5F6FF",fontSize:18,fontWeight:"800"},topCaption:{color:"#858BAA",fontSize:8,letterSpacing:2,marginTop:3},avatar:{width:36,height:36,borderRadius:18,backgroundColor:"#34305F",alignItems:"center",justifyContent:"center"},avatarText:{color:"#E5E0FF",fontWeight:"800"},
  home:{padding:22,paddingBottom:48},eyebrow:{fontSize:10,fontWeight:"800",letterSpacing:2.2,color:"#8F84FF",marginTop:12},homeTitle:{fontSize:31,fontWeight:"800",color:"#F6F6FF",marginTop:9},newChat:{marginTop:24,backgroundColor:"#25205A",borderColor:"#675AE0",borderWidth:1,borderRadius:18,padding:18,flexDirection:"row",alignItems:"center",gap:14},newChatIcon:{fontSize:28,color:"#C1B7FF"},newChatTitle:{color:"#FFFFFF",fontSize:15,fontWeight:"800"},newChatSub:{color:"#C1B9F4",fontSize:11,marginTop:4},arrow:{fontSize:28,color:"#D4CEFF"},sectionRow:{flexDirection:"row",alignItems:"center",marginTop:32,marginBottom:14},sectionTitle:{color:"#F0F1FF",fontSize:16,fontWeight:"800"},count:{color:"#A9A1FF",fontSize:12,marginLeft:9},
  empty:{alignItems:"center",paddingVertical:42,paddingHorizontal:20},emptyIcon:{fontSize:35,color:"#8C7CFF",marginBottom:12},emptyTitle:{fontSize:16,fontWeight:"800",color:"#EDEEFF",marginBottom:8},muted:{fontSize:12,color:"#8E95B5",textAlign:"center",lineHeight:19},
  conversation:{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:14,borderBottomWidth:1,borderBottomColor:"#1D233D"},conversationIcon:{width:40,height:40,borderRadius:13,backgroundColor:"#1D2140",alignItems:"center",justifyContent:"center"},conversationGlyph:{color:"#A99DFF",fontSize:20},conversationTitle:{color:"#F0F1FF",fontSize:14,fontWeight:"700"},conversationMeta:{color:"#7F86A5",fontSize:10,marginTop:5},delete:{color:"#9298B5",fontSize:20,paddingHorizontal:7},
  notice:{marginTop:22,padding:15,borderRadius:15,backgroundColor:"#151A30",borderWidth:1,borderColor:"#2D3152"},noticeTitle:{color:"#BDB4FF",fontSize:12,fontWeight:"800"},noticeText:{color:"#969DBB",fontSize:11,lineHeight:17,marginTop:6},
  chatHead:{paddingHorizontal:20,paddingVertical:13,borderBottomWidth:1,borderBottomColor:"#202641",gap:8},back:{color:"#B7AEFF",fontSize:13,fontWeight:"700"},chatTitle:{color:"#F5F6FF",fontSize:15,fontWeight:"800"},messages:{padding:18,paddingBottom:28,flexGrow:1},message:{alignSelf:"flex-end",maxWidth:"88%",backgroundColor:"#37306F",padding:14,borderRadius:16,borderBottomRightRadius:4,marginVertical:7},messageRole:{color:"#C8BEFF",fontSize:9,fontWeight:"800",letterSpacing:1,marginBottom:6},messageText:{color:"#FFFFFF",fontSize:14,lineHeight:21},
  modalBackdrop:{flex:1,backgroundColor:"rgba(0,0,0,0.72)",justifyContent:"center",padding:24},modalCard:{backgroundColor:"#171B30",borderRadius:20,borderWidth:1,borderColor:"#3A3D65",padding:20},modalTitle:{color:"#F5F6FF",fontSize:18,fontWeight:"800",marginBottom:18},modalActions:{flexDirection:"row",justifyContent:"flex-end",gap:10},modalCancel:{paddingHorizontal:16,paddingVertical:13,borderRadius:12,backgroundColor:"#282D49"},modalCancelText:{color:"#D1D5ED",fontWeight:"700"},modalSave:{paddingHorizontal:18,paddingVertical:13,borderRadius:12,backgroundColor:"#705BEE"},
  composer:{flexDirection:"row",alignItems:"flex-end",gap:10,padding:13,borderTopWidth:1,borderTopColor:"#252B46",backgroundColor:"#101428"},composerInput:{flex:1,maxHeight:120,minHeight:46,borderRadius:15,backgroundColor:"#1B2038",paddingHorizontal:14,paddingTop:13,paddingBottom:11,color:"#FFFFFF",fontSize:14},send:{width:46,height:46,borderRadius:15,backgroundColor:"#705BEE",alignItems:"center",justifyContent:"center"},sendText:{color:"#FFFFFF",fontSize:24,fontWeight:"800"}
});
