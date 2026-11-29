import React, { type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

type Props = {
  email?: string;
  syncLabel: string;
  apiConfigured: boolean;
  children?: ReactNode;
  onChat: () => void;
  onAgents: () => void;
  onTrading: () => void;
  onResearch: () => void;
  onWorkflows: () => void;
  onTools: () => void;
  onFiles: () => void;
  onMedia: () => void;
  onBrowser: () => void;
  onMcp: () => void;
  onSettings: () => void;
  onAnalytics: () => void;
};

const palette = {
  bg: "#090B18", panel: "#10162B", panel2: "#141B35", border: "#29345B",
  text: "#F5F6FF", muted: "#9AA5C8", purple: "#9A65FF", cyan: "#37BFFF",
};

function Action({ icon, title, subtitle, onPress, tint = palette.purple }: {
  icon: string; title: string; subtitle: string; onPress: () => void; tint?: string;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.action, pressed && s.pressed]}>
      <View style={[s.actionIcon, { borderColor: tint + "88", backgroundColor: tint + "20" }]}><Text style={[s.icon, { color: tint }]}>{icon}</Text></View>
      <View style={s.flex}><Text style={s.actionTitle}>{title}</Text><Text style={s.actionSub}>{subtitle}</Text></View>
      <Text style={s.arrow}>›</Text>
    </Pressable>
  );
}

export default function HomeDashboard(p: Props) {
  const nav = [
    ["⌂", "Home", () => {}], ["◉", "Chat", p.onChat], ["✣", "Agents", p.onAgents],
    ["◈", "JP-Alpha", p.onAgents], ["⌕", "Research", p.onResearch], ["⇄", "Workflows", p.onWorkflows],
    ["⚒", "Tools", p.onTools], ["▤", "Files", p.onFiles], ["↗", "Trading", p.onTrading],
    ["▥", "Analytics", p.onAnalytics], ["⚙", "Settings", p.onSettings],
  ] as const;
  return (
    <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
      <View style={s.brandRow}>
        <View style={s.brandMark}><Text style={s.brandMarkText}>✦</Text></View>
        <View style={s.flex}><Text style={s.brand}>Jopearl AI</Text><Text style={s.tagline}>THINK · CREATE · EXECUTE</Text></View>
        <View style={s.online}><View style={s.dot}/><Text style={s.onlineText}>ONLINE</Text></View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.nav}>
        {nav.map(([icon, label, action], i) => <Pressable key={label} onPress={action} style={[s.navItem, i === 0 && s.navActive]}>
          <Text style={s.navIcon}>{icon}</Text><Text style={[s.navText, i === 0 && s.navTextActive]}>{label}</Text>
        </Pressable>)}
      </ScrollView>

      <View style={s.hero}>
        <View style={s.heroGlow}/>
        <Text style={s.heroEyebrow}>YOUR INTELLIGENCE WORKSPACE</Text>
        <Text style={s.heroTitle}>Welcome to{"\n"}Jopearl AI</Text>
        <Text style={s.heroCopy}>Your intelligent partner for research, creation and autonomous execution.</Text>
        <Pressable accessibilityRole="button" onPress={p.onChat} style={s.heroButton}><Text style={s.heroButtonText}>＋  Start a New Chat  →</Text></Pressable>
        <View style={s.heroChecks}>
          {["Advanced reasoning", "Multimodal vision", "Code execution", "Web browsing", "Document processing", "Autonomous agents"].map(x =>
            <View key={x} style={s.checkRow}><Text style={s.check}>✓</Text><Text style={s.checkText}>{x}</Text></View>
          )}
        </View>
        <Text style={s.heroOrb}>✧</Text>
      </View>

      <View style={s.quickGrid}>
        <Action icon="◉" title="Chat" subtitle="Ask anything" onPress={p.onChat}/>
        <Action icon="✣" title="Agents" subtitle="Automate tasks" onPress={p.onAgents} tint={palette.cyan}/>
        <Action icon="▥" title="JP-Alpha" subtitle="Trading intelligence" onPress={p.onTrading} tint="#32D6A0"/>
        <Action icon="⎇" title="Workflows" subtitle="Plan & execute" onPress={p.onWorkflows} tint="#FFAA45"/>
        <Action icon="⚒" title="Tools" subtitle="Extend your power" onPress={p.onTools} tint="#36D8E8"/>
        <Action icon="➤" title="Research" subtitle="Explore & learn" onPress={p.onResearch}/>
      </View>

      <View style={s.sectionHeading}><Text style={s.sectionTitle}>Your Workspace</Text><Text style={s.sectionMeta}>{p.syncLabel}</Text></View>
      <View style={s.workspaceCard}>
        <View style={s.workspaceHeader}><Text style={s.cardTitle}>Recent conversations</Text><Pressable onPress={p.onChat}><Text style={s.link}>NEW CHAT →</Text></Pressable></View>
        {p.children}
      </View>

      <View style={s.sectionHeading}><Text style={s.sectionTitle}>Multimodal Input</Text><Text style={s.sectionMeta}>TEXT · IMAGE · AUDIO · VIDEO · FILE</Text></View>
      <View style={s.multimodal}>
        <Text style={s.multimodalTitle}>Bring your work into Jopearl</Text>
        <Text style={s.body}>Ask questions, analyse images, transcribe audio, or work with documents in your private file library.</Text>
        <View style={s.mediaRow}>
          {["Text", "Image", "Audio", "Video", "File"].map((x, i) => <View key={x} style={s.mediaChip}><Text style={s.mediaIcon}>{["▤","▧","♫","▶","▱"][i]}</Text><Text style={s.mediaText}>{x}</Text></View>)}
        </View>
        <Pressable onPress={p.onFiles} style={s.uploadBox}><Text style={s.uploadIcon}>⇧</Text><Text style={s.uploadTitle}>Open your private file library</Text><Text style={s.uploadSub}>Upload and manage supported files securely</Text></Pressable>
      </View>

      <View style={s.sectionHeading}><Text style={s.sectionTitle}>Live Intelligence</Text><Text style={s.sectionMeta}>CONNECTION STATUS</Text></View>
      <View style={s.statusCard}>
        <View style={s.statusRow}><Text style={s.statusName}>AI gateway</Text><Text style={[s.statusValue, { color: p.apiConfigured ? "#40DDA6" : "#F4B45E" }]}>{p.apiConfigured ? "Connected" : "Not configured"}</Text></View>
        <View style={s.statusRow}><Text style={s.statusName}>Conversation sync</Text><Text style={s.statusValue}>{p.syncLabel}</Text></View>
        <View style={s.statusRow}><Text style={s.statusName}>Market data</Text><Text style={s.statusValue}>Not connected</Text></View>
        <Text style={s.disclaimer}>Market prices are not displayed until a verified live data feed is connected.</Text>
      </View>

      <View style={s.sectionHeading}><Text style={s.sectionTitle}>Capabilities at a Glance</Text></View>
      <View style={s.capGrid}>
        {["Advanced reasoning", "Computer use", "Document OCR", "Media studio", "MCP integration", "Trading analytics"].map((x, i) =>
          <View key={x} style={s.capability}><Text style={s.capIcon}>{["✧","▣","▤","◉","⇄","▥"][i]}</Text><Text style={s.capText}>{x}</Text></View>
        )}
      </View>
      <View style={s.bottomActions}>
        <Action icon="◉" title="Media Studio" subtitle="Images, narration and storyboards" onPress={p.onMedia}/>
        <Action icon="⌘" title="Interactive Browser" subtitle="Browser sessions and approved actions" onPress={p.onBrowser} tint={palette.cyan}/>
        <Action icon="⇄" title="MCP Connections" subtitle="Connect tools and manage approvals" onPress={p.onMcp}/>
        <Action icon="⚙" title="Settings & providers" subtitle="Manage account and model connections" onPress={p.onSettings}/>
      </View>
      <Text style={s.footer}>JOPEARL AI · SECURE INTELLIGENCE WORKSPACE</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 16, paddingBottom: 42, backgroundColor: palette.bg, gap: 15 },
  flex: { flex: 1 },
  pressed: { opacity: 0.76, transform: [{ scale: 0.99 }] },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 4 },
  brandMark: { width: 46, height: 46, borderRadius: 16, backgroundColor: "#30235D", borderWidth: 1, borderColor: "#8D69FF", alignItems: "center", justifyContent: "center" },
  brandMarkText: { color: "#D8C9FF", fontSize: 28 },
  brand: { color: palette.text, fontSize: 23, fontWeight: "900", letterSpacing: -0.8 },
  tagline: { color: "#A99AE8", fontSize: 8, letterSpacing: 1.8, marginTop: 2, fontWeight: "800" },
  online: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: "#245C50", backgroundColor: "#102D2A", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7 },
  dot: { width: 7, height: 7, borderRadius: 5, backgroundColor: "#31D99C" },
  onlineText: { color: "#72E7BB", fontSize: 9, fontWeight: "800" },
  nav: { gap: 7, paddingVertical: 3 },
  navItem: { minWidth: 67, paddingHorizontal: 10, paddingVertical: 9, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#11172C", borderWidth: 1, borderColor: "#222B49", gap: 4 },
  navActive: { backgroundColor: "#392A79", borderColor: "#8C68FF" },
  navIcon: { color: "#C6B7FF", fontSize: 17 },
  navText: { color: "#A8B1D0", fontSize: 9, fontWeight: "700" },
  navTextActive: { color: "#FFFFFF" },
  hero: { overflow: "hidden", minHeight: 280, borderRadius: 22, borderWidth: 1, borderColor: "#6851BA", backgroundColor: "#111C48", padding: 20, justifyContent: "center" },
  heroGlow: { position: "absolute", width: 230, height: 230, borderRadius: 130, right: -65, top: -60, backgroundColor: "#452B91", opacity: 0.55 },
  heroEyebrow: { color: "#BDA8FF", fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  heroTitle: { color: "#FFFFFF", fontSize: 31, lineHeight: 35, fontWeight: "900", marginTop: 12, letterSpacing: -1 },
  heroCopy: { color: "#D3D9FF", fontSize: 13, lineHeight: 19, marginTop: 9, maxWidth: 260 },
  heroButton: { alignSelf: "flex-start", marginTop: 17, backgroundColor: "#7546EF", borderRadius: 13, paddingHorizontal: 16, paddingVertical: 12, borderWidth: 1, borderColor: "#B08DFF" },
  heroButtonText: { color: "#FFFFFF", fontWeight: "900", fontSize: 12 },
  heroChecks: { flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 17, maxWidth: 310 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 5, width: "47%" },
  check: { color: "#39D9A1", fontSize: 12, fontWeight: "900" },
  checkText: { color: "#D8DFFF", fontSize: 9, fontWeight: "600" },
  heroOrb: { position: "absolute", right: 21, top: 62, color: "#BDA4FF", fontSize: 78, opacity: 0.75 },
  quickGrid: { gap: 8 },
  action: { flexDirection: "row", alignItems: "center", gap: 11, padding: 12, minHeight: 66, borderRadius: 15, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.panel },
  actionIcon: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  icon: { fontSize: 21, fontWeight: "800" },
  actionTitle: { color: palette.text, fontSize: 12, fontWeight: "800" },
  actionSub: { color: palette.muted, fontSize: 10, marginTop: 3 },
  arrow: { color: "#A99BFF", fontSize: 24 },
  sectionHeading: { marginTop: 5, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sectionTitle: { color: palette.text, fontSize: 17, fontWeight: "900" },
  sectionMeta: { color: "#8491B7", fontSize: 8, fontWeight: "800", flexShrink: 1, textAlign: "right" },
  workspaceCard: { backgroundColor: palette.panel, borderRadius: 17, borderWidth: 1, borderColor: palette.border, padding: 13 },
  workspaceHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  cardTitle: { color: palette.text, fontSize: 13, fontWeight: "800" },
  link: { color: "#58BFFF", fontSize: 9, fontWeight: "900" },
  multimodal: { padding: 15, backgroundColor: palette.panel, borderRadius: 17, borderWidth: 1, borderColor: palette.border },
  multimodalTitle: { color: palette.text, fontSize: 14, fontWeight: "800" },
  body: { color: palette.muted, fontSize: 11, lineHeight: 17, marginTop: 6 },
  mediaRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 14 },
  mediaChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: "#20294A" },
  mediaIcon: { color: "#C6B5FF", fontSize: 13 }, mediaText: { color: "#DCE2FF", fontSize: 10, fontWeight: "700" },
  uploadBox: { marginTop: 12, minHeight: 94, borderRadius: 13, borderWidth: 1, borderStyle: "dashed", borderColor: "#6372A8", backgroundColor: "#111A32", alignItems: "center", justifyContent: "center", padding: 12 },
  uploadIcon: { color: "#AFA0FF", fontSize: 24 }, uploadTitle: { color: "#E9E9FF", fontSize: 11, fontWeight: "800", marginTop: 4 }, uploadSub: { color: palette.muted, fontSize: 9, marginTop: 3 },
  statusCard: { backgroundColor: palette.panel, borderRadius: 17, borderWidth: 1, borderColor: palette.border, padding: 14, gap: 11 },
  statusRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  statusName: { color: "#DDE3FF", fontSize: 11 }, statusValue: { color: "#B9C3E3", fontSize: 10, textAlign: "right", flexShrink: 1 },
  disclaimer: { color: "#7784A9", fontSize: 9, lineHeight: 14, borderTopWidth: 1, borderTopColor: "#283353", paddingTop: 9 },
  capGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  capability: { width: "31%", minHeight: 82, backgroundColor: "#11182E", borderWidth: 1, borderColor: "#29365A", borderRadius: 14, alignItems: "center", justifyContent: "center", padding: 7 },
  capIcon: { color: "#A991FF", fontSize: 22 }, capText: { color: "#D9DFFF", fontSize: 9, textAlign: "center", marginTop: 6, fontWeight: "700" },
  bottomActions: { gap: 8 },
  footer: { color: "#657194", fontSize: 8, textAlign: "center", letterSpacing: 1.5, marginTop: 10 },
});