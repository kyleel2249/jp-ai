import { StatusBar, SafeAreaView, StyleSheet, Text, View } from "react-native";

export default function App() {
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor="#090B18" />
      <View style={styles.content}>
        <View style={styles.mark}><Text style={styles.star}>✦</Text></View>
        <Text style={styles.eyebrow}>YOUR INTELLIGENCE, CONNECTED</Text>
        <Text style={styles.title}>JP <Text style={styles.accent}>AI</Text></Text>
        <Text style={styles.subtitle}>One intelligent platform. Multiple models. One unified intelligence system.</Text>
        <View style={styles.pill}><View style={styles.dot}/><Text style={styles.pillText}>Foundation initialised</Text></View>
        <Text style={styles.note}>Your AI workspace is taking shape.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#090B18" },
  content: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  mark: { width: 68, height: 68, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "#25205A", borderWidth: 1, borderColor: "#766BFF", marginBottom: 28 },
  star: { color: "#A69CFF", fontSize: 34 },
  eyebrow: { color: "#8B91B5", fontSize: 10, letterSpacing: 3, fontWeight: "700" },
  title: { color: "#F5F6FF", fontSize: 48, fontWeight: "800", letterSpacing: -2, marginTop: 8 },
  accent: { color: "#8D7CFF" },
  subtitle: { color: "#A6AAC4", fontSize: 15, lineHeight: 24, textAlign: "center", maxWidth: 300, marginTop: 14 },
  pill: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 42, backgroundColor: "#171B32", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#50E3B1" },
  pillText: { color: "#C8D0E8", fontSize: 12, fontWeight: "600" },
  note: { color: "#666D91", fontSize: 12, marginTop: 18 }
});
