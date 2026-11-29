import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable,
  SafeAreaView, ScrollView, Share, StatusBar, StyleSheet, AppState, Text, TextInput, View, Modal,
} from "react-native";
import { onAuthStateChanged, signIn, signUp, resetPassword, logOut, firebaseConfigured, sessionIsSaved, type SessionUser } from "./src/auth";
import { apiConfigured, listRemoteConversations, getRemoteConversation, createRemoteConversation, appendRemoteMessage, deleteRemoteConversation, renameRemoteConversation, generateAssistantResponse, dispatchAgent, listMemories, createMemory, updateMemory, deleteMemory, listProviderPresets, listProviderCredentials, addProviderCredential, updateProviderCredential, deleteProviderCredential, uploadRuntimeFile, listRuntimeFiles, deleteRuntimeFile, exportRuntimeFile, runtimeFileDownloadUrl, listMcpApprovals, decideMcpApproval, askAboutRuntimeImage, ocrRuntimeImage, transcribeRuntimeAudio, runCodeInterpreter, type McpApproval, type RuntimeFile, type SpecialistAgent, type MemoryKind, type UserMemory, type ProviderId, type ProviderPreset, type ProviderCredential, type JPAlphaMode } from "./src/api";
import { createSyncEngine, pendingCount, type SyncApi } from "./src/sync";
import TradingScreen from "./src/TradingScreen";
import MediaStudio from "./MediaStudio";
import BrowserSession from "./src/BrowserSession";
import McpConnections from "./src/McpConnections";
import AgentOperations from "./src/AgentOperations";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as ImageManipulator from "expo-image-manipulator";
import { loadConversations, saveConversations, type LocalConversation, type LocalMessage } from "./src/storage";

const buildId = process.env.EXPO_PUBLIC_BUILD_ID || "local";
// The Cloudflare Phase 1 API persists conversations; AI inference is a separate Phase 2 service.
const aiInferenceEnabled = apiConfigured && process.env.EXPO_PUBLIC_AI_API_ENABLED === "true";
type Screen = "auth" | "home" | "chat";
type SyncState = "idle" | "syncing" | "synced" | "offline";
const syncApi: SyncApi = {
  list: listRemoteConversations, get: getRemoteConversation, create: createRemoteConversation,
  append: appendRemoteMessage, rename: renameRemoteConversation, remove: deleteRemoteConversation,
};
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
  const [generating, setGenerating] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<SpecialistAgent>("jp_alpha");
  const [jpAlphaMode, setJpAlphaMode] = useState<JPAlphaMode>("auto");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [providersOpen, setProvidersOpen] = useState(false);
  const [tradingOpen, setTradingOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [agentOpsOpen, setAgentOpsOpen] = useState(false);
  const [providerPresets, setProviderPresets] = useState<ProviderPreset[]>([]);
  const [providerCredentials, setProviderCredentials] = useState<ProviderCredential[]>([]);
  const [providerChoice, setProviderChoice] = useState<ProviderId>("openai");
  const [providerLabel, setProviderLabel] = useState("My API key");
  const [providerKey, setProviderKey] = useState("");
  const [providerModel, setProviderModel] = useState("");
  const [providerDefault, setProviderDefault] = useState(true);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerError, setProviderError] = useState("");
  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryEditingId, setMemoryEditingId] = useState<string | null>(null);
  const [memoryKind, setMemoryKind] = useState<MemoryKind>("fact");
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [error, setError] = useState("");
  const [conversations, setConversations] = useState<LocalConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<{id:string;filename:string}[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [fileLibraryOpen, setFileLibraryOpen] = useState(false);
  const [runtimeFiles, setRuntimeFiles] = useState<RuntimeFile[]>([]);
  const [fileLibraryLoading, setFileLibraryLoading] = useState(false);
  const [fileLibraryTotals, setFileLibraryTotals] = useState({ files: 0, bytes: 0 });
  const [fileLibraryError, setFileLibraryError] = useState("");
  const [mcpApprovalOpen, setMcpApprovalOpen] = useState(false);
  const [mcpApprovals, setMcpApprovals] = useState<McpApproval[]>([]);
  const [mcpApprovalLoading, setMcpApprovalLoading] = useState(false);
  const [mcpApprovalError, setMcpApprovalError] = useState("");
  const [visionFile, setVisionFile] = useState<RuntimeFile | null>(null);
  const [visionPrompt, setVisionPrompt] = useState("Describe this image and explain the important visible details.");
  const [visionAnswer, setVisionAnswer] = useState("");
  const [visionLoading, setVisionLoading] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrText, setOcrText] = useState("");
  const [audioFile, setAudioFile] = useState<RuntimeFile | null>(null);
  const [audioTranscript, setAudioTranscript] = useState("");
  const [audioVtt, setAudioVtt] = useState("");
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [sandboxLanguage, setSandboxLanguage] = useState<"python"|"javascript">("python");
  const [sandboxCode, setSandboxCode] = useState("print(1 + 1)");
  const [sandboxResult, setSandboxResult] = useState("");
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxFileIds,setSandboxFileIds]=useState<string[]>([]);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [screen, setScreen] = useState<Screen>("auth");
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [query, setQuery] = useState("");
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const [storageError, setStorageError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  // The ref is the newest state; async sync steps read it without stale closures.
  const conversationsRef = useRef<LocalConversation[]>([]);
  const engineRef = useRef<ReturnType<typeof createSyncEngine> | null>(null);
  const update = useCallback((change: (items: LocalConversation[]) => LocalConversation[]) => {
    conversationsRef.current = change(conversationsRef.current);
    setConversations(conversationsRef.current);
  }, []);
  const active = useMemo(() => conversations.find(c => c.id === activeId && !c.deleted) ?? null, [conversations, activeId]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return conversations.filter(c => !c.deleted && (!needle || c.title.toLowerCase().includes(needle)
      || c.messages.some(m => m.content.toLowerCase().includes(needle))));
  }, [conversations, query]);
  const total = useMemo(() => conversations.filter(c => !c.deleted).length, [conversations]);
  const waiting = useMemo(() => pendingCount(conversations), [conversations]);

  const runSync = useCallback(async (conversationId?: string) => {
    const engine = engineRef.current;
    if (!apiConfigured || !engine) return;
    setSyncState("syncing");
    const result = conversationId ? await engine.open(conversationId) : await engine.sync();
    if (engineRef.current === engine) setSyncState(result);
  }, []);

  useEffect(() => { if (!user) { setProviderKey(""); setProviderCredentials([]); setProvidersOpen(false); setTradingOpen(false); } }, [user]);

  useEffect(() => onAuthStateChanged((next) => {
    setUser(next);
    setAuthReady(true);
    setScreen(next ? "home" : "auth");
  }), []);

  useEffect(() => {
    update(() => []);
    setActiveId(null); setStorageReady(false); setStorageError(""); setSyncState("idle"); setQuery("");
    if (!user) return;
    let alive = true;
    (async () => {
      let local: LocalConversation[];
      try { local = await loadConversations(user.uid); }
      catch {
        if (alive) setStorageError("Saved conversations could not be read. Nothing has been overwritten.");
        return;
      }
      if (!alive) return;
      update(() => local);
      setStorageReady(true);
      // Changes from a previous account's requests are ignored once this effect is cleaned up.
      engineRef.current = createSyncEngine(syncApi, {
        read: () => (alive ? conversationsRef.current : []),
        update: change => { if (alive) update(change); },
      }, user.getIdToken);
      void runSync();
    })();
    return () => { alive = false; engineRef.current = null; };
  }, [user, loadAttempt, update, runSync]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void runSync(); });
    return () => subscription.remove();
  }, [runSync]);

  useEffect(() => {
    if (user && storageReady) saveConversations(user.uid, conversations)
      .then(() => setStorageError(""))
      .catch(() => setStorageError("Changes could not be saved on this device."));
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

  const createConversation = () => {
    if (!user || !storageReady) return;
    const item: LocalConversation = { id: newId(), title: "New conversation", updatedAt: new Date().toISOString(), messages: [] };
    update(prev => [item, ...prev]);
    setActiveId(item.id);
    setScreen("chat");
    void runSync(item.id);
  };

  const pickAndUploadFiles = async () => {
    if (!user || !apiConfigured || uploadingFiles) return;
    setUploadingFiles(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
      if (picked.canceled) return;
      const token = await user.getIdToken();
      const uploaded: {id:string;filename:string}[] = [];
      for (const file of picked.assets) {
        if (file.size && file.size > 6 * 1024 * 1024) {
          Alert.alert("File too large", file.name + " exceeds the current 6 MB upload transport limit.");
          continue;
        }
        let uploadUri=file.uri,uploadName=file.name,uploadMime=file.mimeType||"application/octet-stream";
        if(uploadMime.startsWith("image/")&&(file.size||0)>800*1024){
          try{
            const compressed=await ImageManipulator.manipulateAsync(file.uri,[{resize:{width:1800}}],{compress:0.82,format:ImageManipulator.SaveFormat.JPEG});
            const info=await FileSystem.getInfoAsync(compressed.uri);
            if(info.exists&&(!file.size||info.size<file.size)){uploadUri=compressed.uri;uploadName=file.name.replace(/\\.[^.]+$/,"")+".jpg";uploadMime="image/jpeg";}
          }catch{/* Keep the original image when device-side optimization is unavailable. */}
        }
        const data = await FileSystem.readAsStringAsync(uploadUri, { encoding: FileSystem.EncodingType.Base64 });
        if(data.length>8*1024*1024){Alert.alert("File too large",file.name+" exceeds the safe encoded upload limit after processing.");continue;}
        const saved = await uploadRuntimeFile(token, { filename: uploadName, mime_type: uploadMime, data_base64: data });
        uploaded.push({ id: saved.id, filename: saved.filename });
      }
      if (uploaded.length) setAttachedFiles(current => [...current, ...uploaded]);
    } catch {
      Alert.alert("Attachment unavailable", "The file could not be uploaded. Check your connection, R2 bucket and file size.");
    } finally { setUploadingFiles(false); }
  };

  const sendMessage = () => {
    const textContent = draft.trim();
    const pendingAttachments = attachedFiles;
    const content = [textContent, pendingAttachments.length ? "Attached files uploaded to your private Jopearl library: " + pendingAttachments.map(x => x.filename).join(", ") + ". Please inspect relevant files using file search." : ""].filter(Boolean).join("\n\n");
    if ((!textContent && !pendingAttachments.length) || !active || !user || generating) return;
    const conversationId = active.id;
    const messageId = newId();
    const message: LocalMessage = { id: messageId, role: "user", content, createdAt: new Date().toISOString(), pending: true };
    setDraft("");
    setAttachedFiles([]);
    update(prev => prev.map(c => {
      if (c.id !== conversationId) return c;
      const first = !c.messages.length;
      return { ...c, title: first ? content.slice(0, 48) : c.title, titleDirty: first || c.titleDirty, updatedAt: message.createdAt, messages: [...c.messages, message] };
    }));
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    if (!apiConfigured) return;
    if (!aiInferenceEnabled) { void runSync(conversationId); return; }
    setGenerating(true);
    void (async () => {
      try {
        // Upload the user message first. The gateway only accepts messages already persisted
        // under this authenticated user's conversation.
        await runSync(conversationId);
        const latest = conversationsRef.current.find(item => item.id === conversationId);
        const saved = latest?.messages.find(item => item.id === messageId);
        if (!latest?.remoteId || !saved || saved.pending || saved.rejected) {
          throw new Error("Your message is saved on this device, but could not reach the AI service.");
        }
        const token = await user.getIdToken();
        const attachmentIds = pendingAttachments.map(file => file.id);
        const answer = selectedAgent === "general"
          ? await generateAssistantResponse(token, latest.remoteId, content, messageId, attachmentIds)
          : await dispatchAgent(token, selectedAgent, content, latest.remoteId, jpAlphaMode, attachmentIds);
        const remoteMessageId = "message_id" in answer ? answer.message_id : answer.id;
        const answerTime = answer.created_at || new Date().toISOString();
        update(items => items.map(item => item.id !== conversationId ? item : ({
          ...item,
          updatedAt: answerTime,
          messages: remoteMessageId && item.messages.some(existing => existing.remoteId === remoteMessageId) ? item.messages
            : [...item.messages, {
              id: "assistant-" + (remoteMessageId || answer.id),
              ...(remoteMessageId ? { remoteId: remoteMessageId } : {}),
              role: "assistant", content: answer.content, createdAt: answerTime,
            }],
        })));
        requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      } catch (error) {
        const status = (error as { status?: number })?.status;
        const detail = status === 503
          ? "AI service is not configured yet. Your message remains saved."
          : status === 429
            ? "The AI request limit has been reached. Please try again later."
            : status === 504
              ? "The AI service timed out. Your message remains saved."
              : "Jopearl AI could not generate a response. Your message remains saved; please retry later.";
        Alert.alert("AI response unavailable", detail);
      } finally {
        setGenerating(false);
      }
    })();
  };

  const openConversation = (id: string) => {
    setActiveId(id); setScreen("chat");
    void runSync(id);
  };

  const openMemory = async () => {
    setMemoryOpen(true);
    setMemoryError("");
    if (!apiConfigured || !user) {
      setMemoryError("Connect a backend to manage your private saved memories.");
      return;
    }
    setMemoryLoading(true);
    try { setMemories(await listMemories(await user.getIdToken())); }
    catch { setMemoryError("Could not load saved memories. Check your connection and backend."); }
    finally { setMemoryLoading(false); }
  };

  const openProviders = async () => {
    setProvidersOpen(true);
    setProviderError("");
    if (!apiConfigured || !user) {
      setProviderError("Connect the HTTPS backend first. API keys are never stored in the APK.");
      return;
    }
    setProviderLoading(true);
    try {
      const token = await user.getIdToken();
      const [presets, credentials] = await Promise.all([listProviderPresets(token), listProviderCredentials(token)]);
      setProviderPresets(presets);
      setProviderCredentials(credentials);
      const chosen = presets.find(item => item.id === providerChoice);
      if (chosen) setProviderModel(chosen.model);
    } catch {
      setProviderError("Could not load provider settings. Check backend deployment and encryption-key configuration.");
    } finally { setProviderLoading(false); }
  };

  const saveProviderKey = async () => {
    if (!user || !providerKey.trim() || providerLoading) return;
    setProviderLoading(true);
    setProviderError("");
    try {
      const item = await addProviderCredential(await user.getIdToken(), {
        provider: providerChoice, label: providerLabel.trim() || "My API key",
        api_key: providerKey.trim(), model: providerModel.trim() || undefined, make_default: providerDefault,
      });
      setProviderCredentials(previous => [...previous, item]);
      setProviderKey("");
      Alert.alert("API key saved", "The key is encrypted on the backend. It will not be shown again.");
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setProviderError(status === 503
        ? "The backend key-vault encryption key is not configured. Ask the backend administrator to configure AI_CREDENTIAL_ENCRYPTION_KEY."
        : "Could not save this API key. Check the provider key and backend connection.");
    } finally { setProviderLoading(false); }
  };

  const changeProviderKey = async (item: ProviderCredential, changes: { enabled?: boolean; make_default?: boolean }) => {
    if (!user || providerLoading) return;
    setProviderLoading(true);
    try {
      const updated = await updateProviderCredential(await user.getIdToken(), item.id, changes);
      setProviderCredentials(previous => previous.map(existing => ({ ...existing, ...(changes.make_default ? { is_default: false } : {}), ...(existing.id === updated.id ? updated : {}) })));
    } catch { setProviderError("Could not update this provider key. Please retry."); }
    finally { setProviderLoading(false); }
  };

  const removeProviderKey = async (id: string) => {
    if (!user || providerLoading) return;
    setProviderLoading(true);
    try {
      await deleteProviderCredential(await user.getIdToken(), id);
      setProviderCredentials(previous => previous.filter(item => item.id !== id));
    } catch { setProviderError("Could not delete this API key. Please retry."); }
    finally { setProviderLoading(false); }
  };

  const saveMemory = async () => {
    const content = memoryDraft.trim();
    if (!content || !user || memoryLoading) return;
    setMemoryLoading(true);
    setMemoryError("");
    try {
      const token = await user.getIdToken();
      const item = memoryEditingId
        ? await updateMemory(token, memoryEditingId, { kind: memoryKind, content })
        : await createMemory(token, memoryKind, content);
      setMemories(previous => memoryEditingId
        ? previous.map(existing => existing.id === item.id ? item : existing)
        : [item, ...previous]);
      setMemoryDraft("");
      setMemoryEditingId(null);
    } catch { setMemoryError("Could not save this memory. Your note has not been submitted."); }
    finally { setMemoryLoading(false); }
  };

  const removeMemory = async (id: string) => {
    if (!user || memoryLoading) return;
    setMemoryLoading(true);
    try {
      await deleteMemory(await user.getIdToken(), id);
      setMemories(previous => previous.filter(item => item.id !== id));
    } catch { setMemoryError("Could not delete this memory. Please retry."); }
    finally { setMemoryLoading(false); }
  };

  const saveRename = () => {
    const id = renameId;
    const title = renameTitle.trim();
    if (!id || !title || !user) return;
    update(prev => prev.map(c => c.id === id ? { ...c, title, titleDirty: true, updatedAt: new Date().toISOString() } : c));
    setRenameId(null);
    void runSync(id);
  };

  const removeConversation = (id: string) => {
    Alert.alert("Delete conversation?", "This removes the conversation from this device and, when connected, the server.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => {
        // A conversation that may exist on the server stays as a hidden marker until deletion succeeds.
        update(prev => prev.flatMap(c => c.id !== id ? [c]
          : apiConfigured && !c.remoteGone ? [{ ...c, deleted: true }] : []));
        if (activeId === id) { setActiveId(null); setScreen("home"); }
        void runSync(id);
      }},
    ]);
  };

  const shareConversation = (item: LocalConversation) => {
    const body = item.messages.map(m => `[${new Date(m.createdAt).toLocaleString()}] ${m.role === "user" ? "You" : m.role}: ${m.content}`).join("\n\n");
    void Share.share({ title: item.title, message: `${item.title}\n\n${body || "No messages yet."}` })
      .catch(() => Alert.alert("Could not share", "This conversation could not be shared."));
  };

  const executeSandboxCode = async () => {
    if (!user || !sandboxCode.trim() || sandboxLoading) return;
    setSandboxLoading(true); setSandboxResult("");
    try {
      const result = await runCodeInterpreter(await user.getIdToken(), sandboxLanguage, sandboxCode, sandboxFileIds);
      setSandboxResult([result.stdout, result.stderr, result.result ? "Result: " + result.result : "",result.mounted_files?.length?"Mounted files: "+result.mounted_files.join(", "):""].filter(Boolean).join("\n\n") || "(No output)");
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setSandboxResult(status === 503
        ? "The isolated sandbox is unavailable. Confirm that the Cloudflare Browser Run binding is active and the latest Worker is deployed."
        : "Execution failed. Check the code and retry. Each run is limited to 25 seconds and 15 KB of source.");
    } finally { setSandboxLoading(false); }
  };

  const exportSandboxOutput = async () => {
    if (!user || !sandboxResult) return;
    try {
      const saved = await exportRuntimeFile(await user.getIdToken(), { filename:"jopearl-code-output.txt", mime_type:"text/plain", content:sandboxResult });
      await downloadLibraryFile(saved);
      Alert.alert("Export created","The code output was saved to your private file library.");
    } catch { Alert.alert("Export failed","Could not save the code output."); }
  };

  const transcribeAudioFile = async () => {
    if (!user || !audioFile || audioLoading) return;
    setAudioLoading(true); setAudioError(""); setAudioTranscript(""); setAudioVtt("");
    try {
      const result = await transcribeRuntimeAudio(await user.getIdToken(), audioFile.id);
      setAudioTranscript(result.text); setAudioVtt(result.vtt || "");
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setAudioError(status === 503
        ? "Audio transcription is disabled until AI_AUDIO_TRANSCRIPTION_ENABLED is enabled in Cloudflare. Whisper usage is metered."
        : "Transcription failed. Use a supported audio file under 2 MB and retry.");
    } finally { setAudioLoading(false); }
  };

  const exportAudioTranscript = async () => {
    if (!audioTranscript || !audioFile) return;
    const filename = (audioFile.filename.replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9_-]/g,"-").slice(0,48) || "transcript") + ".txt";
    try {
      if (user && apiConfigured) {
        const saved = await exportRuntimeFile(await user.getIdToken(), { filename, mime_type:"text/plain", content:audioTranscript });
        await downloadLibraryFile(saved);
      } else {
        const directory = FileSystem.cacheDirectory || FileSystem.documentDirectory;
        if (!directory) throw new Error("No writable export directory");
        const uri = directory + Date.now() + "-" + filename;
        await FileSystem.writeAsStringAsync(uri,audioTranscript,{encoding:FileSystem.EncodingType.UTF8});
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri,{mimeType:"text/plain",dialogTitle:"Export transcript"});
      }
      Alert.alert("Transcript exported","The transcript was saved as a TXT file.");
    } catch { Alert.alert("Export failed","Could not export the transcript."); }
  };

  const askAboutImage = async () => {
    if (!user || !visionFile || !visionPrompt.trim() || visionLoading) return;
    setVisionLoading(true); setVisionAnswer("");
    try { const result = await askAboutRuntimeImage(await user.getIdToken(), visionFile.id, visionPrompt.trim()); setVisionAnswer(result.answer); }
    catch (error) {
      const status = (error as { status?: number })?.status;
      setVisionAnswer(status === 503
        ? "Vision is unavailable until Workers AI is enabled and the model licence is accepted in Cloudflare."
        : "Image analysis failed. Confirm the file is a supported JPEG, PNG or WebP image under 4 MB and retry.");
    } finally { setVisionLoading(false); }
  };

  const runImageOcr = async () => {
    if (!user || !visionFile || ocrLoading) return;
    setOcrLoading(true); setOcrText("");
    try { const result = await ocrRuntimeImage(await user.getIdToken(), visionFile.id); setOcrText(result.text || "No readable text was detected."); }
    catch (error) { const status=(error as {status?:number})?.status; setOcrText(status===503?"OCR is unavailable until image vision is enabled in Cloudflare.":"OCR failed. Confirm the image is a supported JPEG, PNG or WebP under 4 MB."); }
    finally { setOcrLoading(false); }
  };

  const openMcpApprovals = async () => {
    setMcpApprovalOpen(true); setMcpApprovalLoading(true); setMcpApprovalError("");
    try { setMcpApprovals(await listMcpApprovals(await user!.getIdToken())); }
    catch { setMcpApprovalError("Could not load MCP approvals. Apply the latest database migration and deploy the Worker."); }
    finally { setMcpApprovalLoading(false); }
  };

  const handleMcpApproval = (item: McpApproval, decision: "approve" | "deny") => {
    const message = decision === "approve"
      ? "This will execute the external MCP tool on its connected server. Review the arguments before proceeding."
      : "This will permanently deny this pending tool request.";
    Alert.alert(decision === "approve" ? "Approve external action?" : "Deny tool request?", item.tool_name + "\n\n" + JSON.stringify(item.arguments).slice(0, 900) + "\n\n" + message, [
      { text: "Cancel", style: "cancel" },
      { text: decision === "approve" ? "Approve and execute" : "Deny", style: decision === "approve" ? "default" : "destructive", onPress: () => void (async () => {
        if (!user) return;
        setMcpApprovalLoading(true);
        try { const result = await decideMcpApproval(await user.getIdToken(), item.id, decision) as {status?:string;result?:unknown}; if (decision === "approve") Alert.alert("MCP tool result", JSON.stringify(result.result ?? result).slice(0, 1800)); setMcpApprovals(await listMcpApprovals(await user.getIdToken())); }
        catch { setMcpApprovalError("The approval could not be completed. Refresh and check its current status before retrying."); }
        finally { setMcpApprovalLoading(false); }
      })() },
    ]);
  };

  const refreshFileLibrary = async () => {
    if (!user || !apiConfigured) return;
    setFileLibraryLoading(true); setFileLibraryError("");
    try {
      const result = await listRuntimeFiles(await user.getIdToken());
      setRuntimeFiles(result.items); setFileLibraryTotals({ files: result.total_files, bytes: result.total_bytes });
    } catch { setFileLibraryError("Could not load your private file library. Check the backend and storage connection."); }
    finally { setFileLibraryLoading(false); }
  };

  const openFileLibrary = () => { setFileLibraryOpen(true); void refreshFileLibrary(); };

  const downloadLibraryFile = async (item: RuntimeFile) => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const base = FileSystem.cacheDirectory || FileSystem.documentDirectory;
      if (!base) throw new Error("No writable download directory");
      const safeName = item.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
      const result = await FileSystem.downloadAsync(runtimeFileDownloadUrl(item.id), base + item.id + "-" + safeName, { headers: { Authorization: "Bearer " + token } });
      if (result.status < 200 || result.status >= 300) throw new Error("Download failed");
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(result.uri, { mimeType: item.mime_type, dialogTitle: "Save or share " + item.filename });
      else Alert.alert("Downloaded", "File saved to the app cache: " + result.uri);
    } catch { Alert.alert("Download failed", "The file could not be downloaded. Check your connection and try again."); }
  };

  const removeLibraryFile = (item: RuntimeFile) => {
    Alert.alert("Delete file permanently?", item.filename + " will be removed from your private R2 storage and its search index.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void (async () => {
        if (!user) return;
        setFileLibraryLoading(true);
        try { await deleteRuntimeFile(await user.getIdToken(), item.id); await refreshFileLibrary(); }
        catch { setFileLibraryError("Deletion failed. The file has not been confirmed as deleted."); setFileLibraryLoading(false); }
      })() },
    ]);
  };

  const exportConversationFile = async (item: LocalConversation) => {
    const content = "# " + item.title + "\n\n" + item.messages.map(m => "## " + (m.role === "user" ? "You" : m.role) + "\n\n" + m.content + "\n\n---\n").join("\n");
    const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "conversation";
    try {
      if (!user || !apiConfigured) {
        const directory = FileSystem.cacheDirectory || FileSystem.documentDirectory;
        if (!directory) throw new Error("No writable export directory");
        const uri = directory + slug + "-" + Date.now() + ".md";
        await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "text/markdown", dialogTitle: "Export " + item.title });
        else Alert.alert("Export created", "Markdown file saved locally: " + uri);
        return;
      }
      const saved = await exportRuntimeFile(await user.getIdToken(), { filename: slug + ".md", mime_type: "text/markdown", content });
      await downloadLibraryFile(saved);
      Alert.alert("Export created", "A Markdown copy was saved to your private Jopearl file library.");
    } catch { Alert.alert("Export unavailable", "Could not create or share the Markdown export."); }
  };

  const syncLabel = !apiConfigured ? "Saved on this device · cloud sync not configured"
    : syncState === "syncing" ? "Syncing…"
    : waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} waiting to sync · tap to retry`
    : syncState === "offline" ? "Offline · tap to retry"
    : syncState === "synced" ? "All changes synced" : "Tap to sync";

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
          <Text selectable style={styles.footnote}>Build {buildId}</Text>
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
          {!sessionIsSaved() && <View style={styles.notice}><Text style={styles.noticeTitle}>Sign-in not saved on this device</Text><Text style={styles.noticeText}>You can keep working, but you will need to sign in again after closing the app.</Text></View>}
          <Pressable accessibilityRole="button" style={styles.memoryShortcut} onPress={() => setAgentOpsOpen(true)}><Text style={styles.memoryShortcutIcon}>⌁</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>JP-Alpha operations</Text><Text style={styles.memoryShortcutSub}>Durable agent jobs, approvals, traces and evaluation metrics</Text></View><Text style={styles.arrow}>›</Text></Pressable>
          <Pressable accessibilityRole="button" style={styles.memoryShortcut} onPress={() => setTradingOpen(true)}><Text style={styles.memoryShortcutIcon}>↗</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>Auto trading bot</Text><Text style={styles.memoryShortcutSub}>Paper scalping for forex, crypto, stocks, indices and perpetuals</Text></View><Text style={styles.arrow}>›</Text></Pressable>
          {apiConfigured && <>
            <Pressable style={styles.memoryShortcut} onPress={() => { setSandboxOpen(true); setSandboxResult(""); setSandboxFileIds([]); void refreshFileLibrary(); }}><Text style={styles.memoryShortcutIcon}>⌘</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>Python / JavaScript sandbox</Text><Text style={styles.memoryShortcutSub}>Run isolated code and export the output</Text></View><Text style={styles.arrow}>›</Text></Pressable>
            <Pressable style={styles.memoryShortcut} onPress={openFileLibrary}><Text style={styles.memoryShortcutIcon}>⇩</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>File library</Text><Text style={styles.memoryShortcutSub}>Export, download, review and delete your private files</Text></View><Text style={styles.arrow}>›</Text></Pressable>
            <Pressable style={styles.memoryShortcut} onPress={() => void openMcpApprovals()}><Text style={styles.memoryShortcutIcon}>✓</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>MCP action approvals</Text><Text style={styles.memoryShortcutSub}>Review external tool calls before they execute</Text></View><Text style={styles.arrow}>›</Text></Pressable>
            
            <Pressable style={styles.memoryShortcut} onPress={() => void openProviders()}><Text style={styles.memoryShortcutIcon}>⌘</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>AI provider connections</Text><Text style={styles.memoryShortcutSub}>Add multiple OpenAI, Grok, Gemini and other API keys</Text></View><Text style={styles.arrow}>›</Text></Pressable>
            <Pressable style={styles.memoryShortcut} onPress={() => void openMemory()}><Text style={styles.memoryShortcutIcon}>✧</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>Personal memory</Text><Text style={styles.memoryShortcutSub}>Review and manage what Jopearl AI remembers</Text></View><Text style={styles.arrow}>›</Text></Pressable>
          </>}
          {apiConfigured && <Pressable accessibilityRole="button" style={styles.memoryShortcut} onPress={() => setMediaOpen(true)}><Text style={styles.memoryShortcutIcon}>✦</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>Media Studio</Text><Text style={styles.memoryShortcutSub}>Create AI images, product visuals, UGC scripts, narration and storyboards</Text></View><Text style={styles.arrow}>›</Text></Pressable>}
          {apiConfigured && <Pressable accessibilityRole="button" style={styles.memoryShortcut} onPress={() => setBrowserOpen(true)}><Text style={styles.memoryShortcutIcon}>⌘</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>Interactive Browser</Text><Text style={styles.memoryShortcutSub}>Browse allowlisted websites with screenshots and explicit human approval</Text></View><Text style={styles.arrow}>›</Text></Pressable>}
          {apiConfigured && <Pressable accessibilityRole="button" style={styles.memoryShortcut} onPress={() => setMcpOpen(true)}><Text style={styles.memoryShortcutIcon}>⇄</Text><View style={styles.flex}><Text style={styles.memoryShortcutTitle}>MCP Connections</Text><Text style={styles.memoryShortcutSub}>Verify MCP servers, approve OAuth scopes and revoke access</Text></View><Text style={styles.arrow}>›</Text></Pressable>}
          <Pressable style={styles.newChat} onPress={createConversation}><Text style={styles.newChatIcon}>＋</Text><View style={styles.flex}><Text style={styles.newChatTitle}>Start a conversation</Text><Text style={styles.newChatSub}>Open a fresh workspace</Text></View><Text style={styles.arrow}>›</Text></Pressable>
          <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Recent conversations</Text><Text style={styles.count}>{total}</Text></View>
          <Pressable accessibilityRole="button" disabled={!apiConfigured || syncState === "syncing"} onPress={() => void runSync()} style={styles.syncRow}><Text style={styles.syncText}>{syncLabel}</Text></Pressable>
          {!!storageError && <Pressable accessibilityRole="button" onPress={() => setLoadAttempt(n => n + 1)} disabled={storageReady}><Text accessibilityLiveRegion="polite" style={styles.error}>{storageError}{storageReady ? "" : " Tap to try again."}</Text></Pressable>}
          {total > 0 && <TextInput value={query} onChangeText={setQuery} placeholder="Search titles and messages" placeholderTextColor="#777D9A" accessibilityLabel="Search conversations" autoCorrect={false} style={styles.field} />}
          {total === 0 ? <View style={styles.empty}><Text style={styles.emptyIcon}>✧</Text><Text style={styles.emptyTitle}>Your space is ready</Text><Text style={styles.muted}>Start a conversation. Your messages are saved on this device.</Text></View> :
            visible.length === 0 ? <Text style={styles.muted}>No conversations match your search.</Text> :
            visible.map(c => <Pressable key={c.id} onPress={() => openConversation(c.id)} onLongPress={() => { setRenameId(c.id); setRenameTitle(c.title); }} style={styles.conversation}><View style={styles.conversationIcon}><Text style={styles.conversationGlyph}>◈</Text></View><View style={styles.flex}><Text style={styles.conversationTitle} numberOfLines={1}>{c.title}</Text><Text style={styles.conversationMeta}>{c.messages.length} messages · {new Date(c.updatedAt).toLocaleDateString()}</Text></View><Pressable onPress={() => Alert.alert("Conversation actions", c.title, [
              { text: "Share", onPress: () => shareConversation(c) },
              { text: "Export Markdown", onPress: () => void exportConversationFile(c) },
              { text: "Rename", onPress: () => { setRenameId(c.id); setRenameTitle(c.title); } },
              { text: "Delete", style: "destructive", onPress: () => removeConversation(c.id) },
            ], { cancelable: true })} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Actions for ${c.title}`}><Text style={styles.delete}>⋯</Text></Pressable></Pressable>)
          }
          <View style={styles.notice}><Text style={styles.noticeTitle}>Phase 2 · Intelligence foundation</Text><Text style={styles.noticeText}>Choose a specialist in chat and manage saved memories. Live responses require an enabled server-side model provider.</Text></View>
        </ScrollView>
      ) : (
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <View style={styles.chatHead}><Pressable onPress={() => setScreen("home")}><Text style={styles.back}>‹  Chats</Text></Pressable><Text style={styles.chatTitle} numberOfLines={1}>{active?.title ?? "Conversation"}</Text><Pressable disabled={!active} onPress={() => active && void exportConversationFile(active)}><Text style={styles.syncText}>EXPORT CONVERSATION ↓</Text></Pressable>{!!storageError && <Text style={styles.error}>{storageError}</Text>}{!!active?.remoteGone && <Text style={styles.syncText}>Removed from the server. This copy stays on this device.</Text>}</View>
          <ScrollView ref={scrollRef} contentContainerStyle={styles.messages} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}>
            {!active?.messages.length ? <View style={styles.empty}><Text style={styles.emptyIcon}>✧</Text><Text style={styles.emptyTitle}>Start with a thought</Text><Text style={styles.muted}>Your conversation will be saved as you go.</Text></View> :
              active.messages.map(m => <View key={m.id} style={[styles.message, m.role !== "user" && styles.reply]}><Text style={styles.messageRole}>{m.role === "user" ? "YOU" : m.role.toUpperCase()}</Text><Text selectable style={styles.messageText}>{m.content}</Text>{apiConfigured && (m.pending || m.rejected) && <Text style={styles.messageStatus}>{m.rejected ? "Not accepted by server · saved here" : "Waiting to sync"}</Text>}</View>)}
            {generating && <View style={styles.notice}><Text style={styles.noticeTitle}>JP-Alpha is coordinating specialist intelligence…</Text><Text style={styles.noticeText}>JP-Alpha is routing your task across available model engines and specialist agents.</Text></View>}
            {!aiInferenceEnabled && <Text style={styles.jpAlphaHint}>AI inference is not enabled yet. Add a provider key and enable the gateway; conversations can still sync.</Text> }
          </ScrollView>
          {aiInferenceEnabled && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.agentBar}>
            {(["jp_alpha", "general", "research", "writing", "coding", "analysis", "planning", "orchestrator", "software_delivery", "frontend_experience", "ai_solutions_architect", "ai_engineer", "multi_agent_systems_engineer", "quantitative_developer", "trading_systems_engineer", "financial_risk_specialist", "data_scientist", "data_engineer", "cybersecurity_engineer", "cloud_platform_engineer", "database_engineer", "blockchain_engineer", "product_strategist", "technology_entrepreneur", "business_development_specialist", "digital_transformation_consultant", "web_application_developer", "product_ux_designer", "technical_writer_educator", "research_scientist", "computational_optimization_engineer", "enterprise_systems_architect"] as SpecialistAgent[]).map(agent =>
              <Pressable key={agent} accessibilityRole="button" accessibilityState={{ selected: selectedAgent === agent }}
                onPress={() => setSelectedAgent(agent)} style={[styles.agentChip, selectedAgent === agent && styles.agentChipActive]}>
                <Text style={[styles.agentChipText, selectedAgent === agent && styles.agentChipTextActive]}>{agent === "jp_alpha" ? "JP-ALPHA · UNIFIED MODEL" : agent.replace(/_/g, " ").toUpperCase()}</Text>
              </Pressable>
            )}
          </ScrollView>}
          {aiInferenceEnabled && selectedAgent === "jp_alpha" && <View style={styles.jpAlphaModes}>
            {(["fast", "auto", "deep", "consensus"] as JPAlphaMode[]).map(item =>
              <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: jpAlphaMode === item }}
                onPress={() => setJpAlphaMode(item)} style={[styles.jpAlphaMode, jpAlphaMode === item && styles.jpAlphaModeActive]}>
                <Text style={[styles.jpAlphaModeText, jpAlphaMode === item && styles.jpAlphaModeTextActive]}>
                  {item === "auto" ? "BALANCED" : item.toUpperCase()}
                </Text>
              </Pressable>
            )}
          </View>}
          {aiInferenceEnabled && selectedAgent === "jp_alpha" && <Text style={styles.jpAlphaHint}>
            {jpAlphaMode === "fast" ? "Quick response · compact specialist review"
              : jpAlphaMode === "deep" ? "Full council · all 16 specialists · higher provider usage"
                : jpAlphaMode === "consensus" ? "Multi-engine panel · research, analysis, security and QA"
                  : "Adaptive routing · specialist selection · architecture and QA review"}
          </Text>}
          <View style={styles.composer}>{attachedFiles.length>0&&<Text style={styles.attachmentLabel}>Attached: {attachedFiles.map(x=>x.filename).join(", ")}</Text>}<Pressable accessibilityRole="button" accessibilityLabel="Attach files" onPress={pickAndUploadFiles} disabled={uploadingFiles||generating} style={styles.send}><Text style={styles.sendText}>{uploadingFiles?"…":"＋"}</Text></Pressable><TextInput value={draft} onChangeText={setDraft} placeholder={aiInferenceEnabled ? "Message JP-Alpha…" : "Write a message…"} placeholderTextColor="#777D9A" style={styles.composerInput} multiline maxLength={100000} /><Pressable accessibilityRole="button" accessibilityLabel="Send message" onPress={sendMessage} disabled={(!draft.trim()&&!attachedFiles.length)||generating} style={[styles.send, ((!draft.trim()&&!attachedFiles.length)||generating) && styles.disabled]}><Text style={styles.sendText}>{generating ? "…" : "↑"}</Text></Pressable></View>
        </KeyboardAvoidingView>
      )}
      {/* Mounted per user, so one account never sees another's bots. */}
      {user && <TradingScreen key={user.uid} visible={tradingOpen} getToken={user.getIdToken} onClose={() => setTradingOpen(false)} />}
      <Modal visible={providersOpen && apiConfigured} transparent animationType="slide" onRequestClose={() => { setProvidersOpen(false); setProviderKey(""); }}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.memoryModal]}>
            <View style={styles.memoryHeader}><Text style={styles.modalTitle}>AI provider connections</Text><Pressable onPress={() => { setProvidersOpen(false); setProviderKey(""); }}><Text style={styles.memoryClose}>CLOSE</Text></Pressable></View>
            <Text style={styles.noticeText}>Add more than one key per provider. Keys are encrypted by the backend and are never returned to this device or embedded in the APK. Usage and charges are controlled by each provider account.</Text>
            <Text style={styles.label}>PROVIDER</Text>
            <View style={styles.memoryKinds}>
              {providerPresets.map(item => <Pressable key={item.id} onPress={() => { setProviderChoice(item.id); setProviderModel(item.model); }} style={[styles.agentChip, providerChoice === item.id && styles.agentChipActive]}><Text style={[styles.agentChipText, providerChoice === item.id && styles.agentChipTextActive]}>{item.name.toUpperCase()}</Text></Pressable>)}
              {providerPresets.length === 0 && <Text style={styles.muted}>Provider list loads when the backend is connected.</Text>}
            </View>
            <Text style={styles.label}>LABEL</Text>
            <TextInput value={providerLabel} onChangeText={setProviderLabel} placeholder="Work key / Backup key" placeholderTextColor="#777D9A" style={styles.field} />
            <Text style={styles.label}>API KEY</Text>
            <TextInput value={providerKey} onChangeText={setProviderKey} placeholder="Paste provider API key" placeholderTextColor="#777D9A" secureTextEntry autoCapitalize="none" autoCorrect={false} style={styles.field} />
            <Text style={styles.label}>MODEL (OPTIONAL)</Text>
            <TextInput value={providerModel} onChangeText={setProviderModel} placeholder="Provider default model" placeholderTextColor="#777D9A" autoCapitalize="none" style={styles.field} />
            <Pressable onPress={() => setProviderDefault(value => !value)} style={styles.modalCancel}><Text style={styles.modalCancelText}>{providerDefault ? "✓  Make this the default key" : "○  Save as backup key"}</Text></Pressable>
            <Pressable onPress={() => void saveProviderKey()} disabled={!providerKey.trim() || providerLoading || !providerPresets.length} style={[styles.primary, (!providerKey.trim() || providerLoading || !providerPresets.length) && styles.disabled]}><Text style={styles.primaryText}>{providerLoading ? "PLEASE WAIT…" : "SAVE API KEY"}</Text></Pressable>
            {!!providerError && <Text style={styles.error}>{providerError}</Text>}
            <Text style={styles.sectionTitle}>Saved keys ({providerCredentials.length})</Text>
            <ScrollView style={styles.memoryList}>
              {providerCredentials.map(item => <View key={item.id} style={styles.memoryCard}>
                <View style={styles.memoryHeader}><Text style={styles.memoryKind}>{item.provider_name.toUpperCase()}</Text><Pressable onPress={() => void removeProviderKey(item.id)}><Text style={styles.memoryDelete}>DELETE</Text></Pressable></View>
                <Text style={styles.memoryContent}>{item.label} · {item.model}{item.is_default ? " · DEFAULT" : ""}</Text>
                <Text style={styles.muted}>{item.enabled ? "Enabled" : "Disabled"} · {item.masked_key}</Text>
                <View style={styles.memoryActions}>
                  <Pressable onPress={() => void changeProviderKey(item, { enabled: !item.enabled })}><Text style={styles.memoryEdit}>{item.enabled ? "DISABLE" : "ENABLE"}</Text></Pressable>
                  {!item.is_default && <Pressable onPress={() => void changeProviderKey(item, { make_default: true })}><Text style={styles.memoryEdit}>MAKE DEFAULT</Text></Pressable>}
                </View>
              </View>)}
              {!providerLoading && providerCredentials.length === 0 && <Text style={styles.muted}>No provider keys saved yet.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={memoryOpen && apiConfigured} transparent animationType="slide" onRequestClose={() => setMemoryOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.memoryModal]}>
            <View style={styles.memoryHeader}><Text style={styles.modalTitle}>Personal memory</Text><Pressable onPress={() => setMemoryOpen(false)}><Text style={styles.memoryClose}>CLOSE</Text></Pressable></View>
            <Text style={styles.noticeText}>Only notes you save here are used as memory context. When AI is enabled, relevant notes are sent to the configured model provider. You can edit or delete them at any time.</Text>
            <Text style={styles.label}>MEMORY TYPE</Text>
            <View style={styles.memoryKinds}>
              {(["fact", "preference", "goal", "project", "instruction"] as MemoryKind[]).map(kind =>
                <Pressable key={kind} onPress={() => setMemoryKind(kind)} style={[styles.agentChip, memoryKind === kind && styles.agentChipActive]}>
                  <Text style={[styles.agentChipText, memoryKind === kind && styles.agentChipTextActive]}>{kind.toUpperCase()}</Text>
                </Pressable>
              )}
            </View>
            <TextInput value={memoryDraft} onChangeText={setMemoryDraft} placeholder="Add something Jopearl AI should remember…" placeholderTextColor="#777D9A" multiline style={styles.memoryInput} maxLength={8000} />
            <Pressable onPress={() => void saveMemory()} disabled={!memoryDraft.trim() || memoryLoading} style={[styles.primary, (!memoryDraft.trim() || memoryLoading) && styles.disabled]}>
              <Text style={styles.primaryText}>{memoryLoading ? "PLEASE WAIT…" : memoryEditingId ? "UPDATE MEMORY" : "SAVE MEMORY"}</Text>
            </Pressable>
            {memoryEditingId && <Pressable onPress={() => { setMemoryEditingId(null); setMemoryDraft(""); }}><Text style={styles.memoryEdit}>CANCEL EDIT</Text></Pressable>}
            {!!memoryError && <Text style={styles.error}>{memoryError}</Text>}
            <Text style={styles.sectionTitle}>Saved memories ({memories.length})</Text>
            <ScrollView style={styles.memoryList}>
              {memories.map(item => <View key={item.id} style={styles.memoryCard}>
                <View style={styles.memoryHeader}><Text style={styles.memoryKind}>{item.kind.toUpperCase()}</Text><View style={styles.memoryActions}><Pressable onPress={() => { setMemoryEditingId(item.id); setMemoryDraft(item.content); setMemoryKind(item.kind); }}><Text style={styles.memoryEdit}>EDIT</Text></Pressable><Pressable onPress={() => void removeMemory(item.id)}><Text style={styles.memoryDelete}>DELETE</Text></Pressable></View></View>
                <Text selectable style={styles.memoryContent}>{item.content}</Text>
              </View>)}
              {!memoryLoading && memories.length === 0 && <Text style={styles.muted}>No saved memories yet.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={mediaOpen} animationType="slide" onRequestClose={() => setMediaOpen(false)}><MediaStudio getToken={() => user!.getIdToken()} onClose={() => setMediaOpen(false)} /></Modal>
      <Modal visible={browserOpen} animationType="slide" onRequestClose={() => setBrowserOpen(false)}><BrowserSession getToken={() => user!.getIdToken()} onClose={() => setBrowserOpen(false)} /></Modal>
      <Modal visible={mcpOpen} animationType="slide" onRequestClose={() => setMcpOpen(false)}><McpConnections getToken={() => user!.getIdToken()} onClose={() => setMcpOpen(false)} /></Modal>
      <Modal visible={fileLibraryOpen} transparent animationType="slide" onRequestClose={() => setFileLibraryOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.memoryModal]}>
            <View style={styles.memoryHeader}><Text style={styles.modalTitle}>Private file library</Text><Pressable onPress={() => setFileLibraryOpen(false)}><Text style={styles.memoryClose}>CLOSE</Text></Pressable></View>
            <Text style={styles.noticeText}>{fileLibraryTotals.files} files · {(fileLibraryTotals.bytes / 1048576).toFixed(2)} MB stored. Downloads are authenticated and files are private to your account.</Text>
            {fileLibraryLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!fileLibraryError && <Text style={styles.error}>{fileLibraryError}</Text>}
            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              {runtimeFiles.map(item => <View key={item.id} style={styles.conversation}>
                <View style={styles.flex}><Text style={styles.conversationTitle} numberOfLines={2}>{item.filename}</Text><Text style={styles.conversationMeta}>{(item.size_bytes / 1024).toFixed(1)} KB · {item.status} · {item.mime_type}</Text></View>
                {["image/jpeg","image/png","image/webp"].includes(item.mime_type) && <Pressable onPress={() => { setVisionFile(item); setVisionPrompt("Describe this image and explain the important visible details."); setVisionAnswer(""); }} hitSlop={8}><Text style={styles.memoryClose}>ASK</Text></Pressable>}{["audio/mpeg","audio/wav","audio/webm","audio/ogg","audio/mp4","audio/aac"].includes(item.mime_type) && <Pressable onPress={() => { setAudioFile(item); setAudioTranscript(""); setAudioVtt(""); setAudioError(""); }} hitSlop={8}><Text style={styles.memoryClose}>STT</Text></Pressable>}<Pressable onPress={() => void downloadLibraryFile(item)} hitSlop={8}><Text style={styles.memoryClose}>↓</Text></Pressable>
                <Pressable onPress={() => removeLibraryFile(item)} hitSlop={8}><Text style={styles.delete}>×</Text></Pressable>
              </View>)}
              {!fileLibraryLoading && runtimeFiles.length === 0 && <Text style={styles.muted}>No files yet. Attach a document in chat or export a conversation.</Text>}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable onPress={() => void refreshFileLibrary()} style={styles.modalCancel}><Text style={styles.modalCancelText}>Refresh</Text></Pressable>
              <Pressable onPress={() => setFileLibraryOpen(false)} style={styles.modalSave}><Text style={styles.primaryText}>Done</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={mcpApprovalOpen} transparent animationType="slide" onRequestClose={() => setMcpApprovalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.memoryModal]}>
            <View style={styles.memoryHeader}><Text style={styles.modalTitle}>MCP action approvals</Text><Pressable onPress={() => setMcpApprovalOpen(false)}><Text style={styles.memoryClose}>CLOSE</Text></Pressable></View>
            <Text style={styles.noticeText}>External MCP tool calls stay blocked until you explicitly approve them. Requests expire after 10 minutes and execute at most once.</Text>
            {mcpApprovalLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!mcpApprovalError && <Text style={styles.error}>{mcpApprovalError}</Text>}
            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              {mcpApprovals.map(item => <View key={item.id} style={styles.conversation}>
                <View style={styles.flex}><Text style={styles.conversationTitle}>{item.tool_name}</Text><Text style={styles.conversationMeta}>Expires {new Date(item.expires_at).toLocaleTimeString()}</Text><Text style={styles.noticeText} numberOfLines={5}>{JSON.stringify(item.arguments)}</Text>
                  <View style={styles.modalActions}><Pressable onPress={() => handleMcpApproval(item,"deny")} style={styles.modalCancel}><Text style={styles.modalCancelText}>Deny</Text></Pressable><Pressable onPress={() => handleMcpApproval(item,"approve")} style={styles.modalSave}><Text style={styles.primaryText}>Approve</Text></Pressable></View>
                </View>
              </View>)}
              {!mcpApprovalLoading && mcpApprovals.length === 0 && <Text style={styles.muted}>No pending MCP actions.</Text>}
            </ScrollView>
            <View style={styles.modalActions}><Pressable onPress={() => void openMcpApprovals()} style={styles.modalCancel}><Text style={styles.modalCancelText}>Refresh</Text></Pressable><Pressable onPress={() => setMcpApprovalOpen(false)} style={styles.modalSave}><Text style={styles.primaryText}>Done</Text></Pressable></View>
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(visionFile)} transparent animationType="slide" onRequestClose={() => setVisionFile(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Ask Jopearl about this image</Text>
            <Text style={styles.noticeText}>{visionFile?.filename}</Text>
            <TextInput value={visionPrompt} onChangeText={setVisionPrompt} placeholder="Ask a question about the image" placeholderTextColor="#777D9A" multiline style={[styles.field,{height:92,paddingTop:12,textAlignVertical:"top"}]} />
            <Pressable onPress={() => void runImageOcr()} disabled={ocrLoading} style={[styles.primary,ocrLoading&&styles.disabled]}><Text style={styles.primaryText}>{ocrLoading?"Reading text…":"Extract text (OCR)"}</Text></Pressable>
            {ocrLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!ocrText && <ScrollView style={{maxHeight:180}}><Text style={styles.noticeText}>{ocrText}</Text></ScrollView>}
            <Pressable onPress={() => void askAboutImage()} disabled={!visionPrompt.trim() || visionLoading} style={[styles.primary,(!visionPrompt.trim()||visionLoading)&&styles.disabled]}><Text style={styles.primaryText}>{visionLoading?"Analysing image…":"Ask image question"}</Text></Pressable>
            {visionLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!visionAnswer && <ScrollView style={{maxHeight:250}}><Text style={styles.noticeText}>{visionAnswer}</Text></ScrollView>}
            <Pressable onPress={() => setVisionFile(null)} style={styles.modalCancel}><Text style={styles.modalCancelText}>Close</Text></Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(audioFile)} transparent animationType="slide" onRequestClose={() => setAudioFile(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Audio transcription</Text>
            <Text style={styles.noticeText}>{audioFile?.filename} · Whisper large-v3-turbo · maximum 2 MB</Text>
            <Pressable onPress={() => void transcribeAudioFile()} disabled={audioLoading} style={[styles.primary,audioLoading&&styles.disabled]}><Text style={styles.primaryText}>{audioLoading?"Transcribing…":"Transcribe audio"}</Text></Pressable>
            {audioLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!audioError && <Text style={styles.error}>{audioError}</Text>}
            {!!audioTranscript && <ScrollView style={{maxHeight:300}}><Text style={styles.noticeText}>{audioTranscript}</Text></ScrollView>}
            {!!audioTranscript && <Pressable onPress={() => void exportAudioTranscript()} style={styles.modalSave}><Text style={styles.primaryText}>Export transcript TXT</Text></Pressable>}
            <Pressable onPress={() => setAudioFile(null)} style={styles.modalCancel}><Text style={styles.modalCancelText}>Close</Text></Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={sandboxOpen} transparent animationType="slide" onRequestClose={() => setSandboxOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard,styles.memoryModal]}>
            <View style={styles.memoryHeader}><Text style={styles.modalTitle}>Isolated code interpreter</Text><Pressable onPress={() => setSandboxOpen(false)}><Text style={styles.memoryClose}>CLOSE</Text></Pressable></View>
            <Text style={styles.noticeText}>Disposable Chromium sandbox · 25-second limit · no host files, secrets or external network. Select up to three indexed private files; only extracted text copies are mounted in an ephemeral workspace.</Text>
            <View style={styles.modalActions}>
              <Pressable onPress={() => {setSandboxLanguage("python");setSandboxCode("print(1 + 1)");setSandboxResult("");}} style={[styles.modalCancel,sandboxLanguage==="python"&&styles.modalSave]}><Text style={sandboxLanguage==="python"?styles.primaryText:styles.modalCancelText}>Python</Text></Pressable>
              <Pressable onPress={() => {setSandboxLanguage("javascript");setSandboxCode('console.log("Hello from Jopearl");\n2 + 2');setSandboxResult("");}} style={[styles.modalCancel,sandboxLanguage==="javascript"&&styles.modalSave]}><Text style={sandboxLanguage==="javascript"?styles.primaryText:styles.modalCancelText}>JavaScript</Text></Pressable>
            </View>
            <Text style={styles.noticeText}>Optional read-only source mounts ({sandboxFileIds.length}/3)</Text>
            <ScrollView style={{maxHeight:110}}>
              {runtimeFiles.filter(file=>file.status==="indexed").slice(0,12).map(file=><Pressable key={file.id} onPress={()=>setSandboxFileIds(current=>current.includes(file.id)?current.filter(id=>id!==file.id):current.length<3?[...current,file.id]:current)} style={{paddingVertical:6,borderBottomWidth:1,borderBottomColor:"#303654"}}><Text style={styles.noticeText}>{sandboxFileIds.includes(file.id)?"☑":"□"} {file.filename}</Text></Pressable>)}
              {!runtimeFiles.some(file=>file.status==="indexed")&&<Text style={styles.muted}>Upload and index files in the private file library to mount them here.</Text>}
            </ScrollView>
            <TextInput value={sandboxCode} onChangeText={setSandboxCode} multiline autoCapitalize="none" autoCorrect={false} spellCheck={false} placeholder="Enter Python or JavaScript code" placeholderTextColor="#777D9A" style={[styles.field,{height:180,paddingTop:12,textAlignVertical:"top",fontFamily:"monospace"}]} />
            <Pressable onPress={() => void executeSandboxCode()} disabled={sandboxLoading||!sandboxCode.trim()} style={[styles.primary,(sandboxLoading||!sandboxCode.trim())&&styles.disabled]}><Text style={styles.primaryText}>{sandboxLoading?"Running…":"Run code"}</Text></Pressable>
            {sandboxLoading && <ActivityIndicator color="#9B8CFF" />}
            {!!sandboxResult && <ScrollView style={{maxHeight:220}}><Text style={styles.noticeText}>{sandboxResult}</Text></ScrollView>}
            {!!sandboxResult && <Pressable onPress={() => void exportSandboxOutput()} style={styles.modalSave}><Text style={styles.primaryText}>Export output TXT</Text></Pressable>}
          </View>
        </View>
      </Modal>
      <Modal visible={agentOpsOpen} transparent animationType="slide" onRequestClose={() => setAgentOpsOpen(false)}>
        <View style={styles.modalBackdrop}>
          <AgentOperations getToken={() => user!.getIdToken()} onClose={() => setAgentOpsOpen(false)} />
        </View>
      </Modal>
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
  if (messages[code]) return messages[code];
  // Firebase errors carry a code; anything else is an internal fault.
  return code && error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:"#090B18",paddingTop:Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0},
  syncRow:{minHeight:44,justifyContent:"center"},syncText:{color:"#9CA3C2",fontSize:11},messageStatus:{color:"#C8BEFF",fontSize:10,marginTop:6},reply:{alignSelf:"flex-start",backgroundColor:"#1B2038"},flex:{flex:1},center:{flex:1,alignItems:"center",justifyContent:"center",gap:14},authWrap:{flexGrow:1,justifyContent:"center",padding:24,paddingBottom:40},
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
  agentBar:{paddingHorizontal:12,paddingVertical:8,gap:8},jpAlphaModes:{flexDirection:"row",justifyContent:"center",gap:7,paddingHorizontal:12,paddingBottom:8},jpAlphaMode:{borderRadius:16,borderWidth:1,borderColor:"#343A59",paddingHorizontal:13,paddingVertical:7},jpAlphaModeActive:{backgroundColor:"#30295F",borderColor:"#7869E8"},jpAlphaModeText:{fontSize:9,fontWeight:"800",color:"#858BAA",letterSpacing:.5},jpAlphaModeTextActive:{color:"#DAD4FF"},jpAlphaHint:{color:"#858BAA",fontSize:9,textAlign:"center",paddingHorizontal:12,paddingBottom:7},agentChip:{borderRadius:20,borderWidth:1,borderColor:"#343A59",paddingHorizontal:12,paddingVertical:8},agentChipActive:{backgroundColor:"#30295F",borderColor:"#7869E8"},agentChipText:{fontSize:9,fontWeight:"800",color:"#858BAA",letterSpacing:0.7},agentChipTextActive:{color:"#DAD4FF"},
  memoryShortcut:{marginTop:14,backgroundColor:"#171B32",borderColor:"#343A5D",borderWidth:1,borderRadius:16,padding:15,flexDirection:"row",alignItems:"center",gap:12},memoryShortcutIcon:{fontSize:25,color:"#AFA4FF"},memoryShortcutTitle:{color:"#F2F0FF",fontSize:13,fontWeight:"800"},memoryShortcutSub:{color:"#969DBB",fontSize:10,marginTop:4},memoryModal:{maxHeight:"90%"},memoryHeader:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"},memoryClose:{color:"#B8AEFF",fontSize:10,fontWeight:"800"},memoryKinds:{flexDirection:"row",flexWrap:"wrap",gap:7,marginBottom:10},memoryInput:{minHeight:70,maxHeight:120,borderRadius:13,backgroundColor:"#0D1122",borderWidth:1,borderColor:"#303655",padding:12,color:"#FFFFFF",fontSize:13,marginBottom:10},memoryList:{marginTop:12},memoryCard:{padding:12,borderRadius:13,backgroundColor:"#101428",borderWidth:1,borderColor:"#303655",marginBottom:8},memoryKind:{fontSize:9,fontWeight:"800",color:"#AFA4FF",letterSpacing:1},memoryActions:{flexDirection:"row",gap:14},memoryEdit:{fontSize:9,fontWeight:"800",color:"#AFA4FF"},memoryDelete:{fontSize:9,fontWeight:"800",color:"#FF8EAA"},memoryContent:{fontSize:13,color:"#E9EAF7",lineHeight:19,marginTop:8},
  attachmentLabel:{color:"#AFA4FF",fontSize:10,paddingHorizontal:6,maxWidth:"100%"},composer:{flexDirection:"row",alignItems:"flex-end",gap:10,padding:13,borderTopWidth:1,borderTopColor:"#252B46",backgroundColor:"#101428"},composerInput:{flex:1,maxHeight:120,minHeight:46,borderRadius:15,backgroundColor:"#1B2038",paddingHorizontal:14,paddingTop:13,paddingBottom:11,color:"#FFFFFF",fontSize:14},send:{width:46,height:46,borderRadius:15,backgroundColor:"#705BEE",alignItems:"center",justifyContent:"center"},sendText:{color:"#FFFFFF",fontSize:24,fontWeight:"800"}
});
