import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { apiConfigured, getOrderFlowSnapshot, type OrderFlowSnapshot } from "./api";
import { fetchClosedCandles } from "./marketData";
import {
  ASSET_CLASSES, DEFAULT_FORM, INTERVALS, STRATEGIES, SYMBOLS, backtestLines, botState, buildMarket,
  hasAutomaticData, tradingApi, tradingError, type Bot, type BotForm, type Trade, type IndicatorReport,
} from "./trading";

type Props = { visible: boolean; getToken: () => Promise<string>; onClose: () => void };
const REFRESH_MS = 15_000;

function Button({ label, onPress, disabled, tone }: { label: string; onPress: () => void; disabled?: boolean; tone?: "danger" | "primary" }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
    style={[s.button, tone === "danger" && s.danger, tone === "primary" && s.primary, disabled && s.disabled]}><Text style={s.buttonText}>{label}</Text></Pressable>;
}
function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[s.chip, selected && s.chipOn]}><Text style={s.chipText}>{label}</Text></Pressable>;
}
function Field({ label, value, onChange, numeric }: { label: string; value: string; onChange: (v: string) => void; numeric?: boolean }) {
  return <View><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={numeric ? "decimal-pad" : "default"} autoCapitalize={numeric ? "none" : "characters"} autoCorrect={false} style={s.input} /></View>;
}

export default function TradingScreen({ visible, getToken, onClose }: Props) {
  const [bots, setBots] = useState<Bot[]>([]);
  const [form, setForm] = useState<BotForm>(DEFAULT_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [report, setReport] = useState<string[]>([]);
  const [indicators, setIndicators] = useState<IndicatorReport | null>(null);
  const [history, setHistory] = useState<{ id: string; items: Trade[] } | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [paperEnabled, setPaperEnabled] = useState(false);
  const [orderFlowSymbol,setOrderFlowSymbol]=useState("BTCUSDT");
  const [orderFlow,setOrderFlow]=useState<OrderFlowSnapshot|null>(null);
  const [orderFlowLoading,setOrderFlowLoading]=useState(false);
  const feedInFlight = useRef(new Set<string>());
  // Reused until a create succeeds, so a retry cannot make a second bot.
  const createKey = useRef<{ key: string; body: string } | null>(null);
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const refresh = useCallback(async () => {
    if (!apiConfigured) return;
    try { setBots(await tradingApi.list(await tokenRef.current())); setError(""); }
    catch (problem) { setError(tradingError(problem)); }
  }, []);

  const refreshOrderFlow=async()=>{
    if(!apiConfigured||orderFlowLoading)return;
    const symbol=orderFlowSymbol.trim().toUpperCase();
    if(!/^[A-Z0-9]{5,20}$/.test(symbol)){setError("Enter a valid Binance symbol such as BTCUSDT.");return;}
    setOrderFlowLoading(true);
    try{setOrderFlow(await getOrderFlowSnapshot(await tokenRef.current(),symbol));}
    catch(problem){setError(tradingError(problem));}
    finally{setOrderFlowLoading(false);}
  };

  const syncMarketData = useCallback(async () => {
    if (!visible || !apiConfigured || !paperEnabled) return;
    let feedProblem = "";
    try {
      const token = await tokenRef.current();
      const current = await tradingApi.list(token);
      setBots(current);
      for (const bot of current) {
        if (bot.status !== "running" || bot.feed !== "push" || !hasAutomaticData(bot.asset_class)) continue;
        if (feedInFlight.current.has(bot.id)) continue;
        feedInFlight.current.add(bot.id);
        try {
          const warmup = bot.candles_loaded < bot.warmup_required;
          const intervalSeconds = Number(bot.interval.replace("m", "")) * 60;
          const startTime = !warmup && bot.last_candle_at
            ? (bot.last_candle_at + intervalSeconds) * 1000 : undefined;
          const candles = await fetchClosedCandles(bot.asset_class, bot.symbol, bot.interval, warmup ? 150 : 1000, startTime);
          if (!candles.length) continue;
          if (warmup) {
            if (candles.length < bot.warmup_required) {
              feedProblem = `${bot.symbol}: not enough closed candles to warm up the engine.`;
              continue;
            }
            const batchId = `warmup-${bot.id}-${candles[0][0]}-${candles[candles.length - 1][0]}`;
            await tradingApi.candles(token, bot.id, batchId, candles, true);
          } else {
            for (let offset = 0; offset < candles.length; offset += 100) {
              const chunk = candles.slice(offset, offset + 100);
              const batchId = `batch-${bot.id}-${chunk[0][0]}-${chunk[chunk.length - 1][0]}`;
              await tradingApi.candles(token, bot.id, batchId, chunk, false);
            }
          }
        } catch (problem) {
          feedProblem = `${bot.symbol}: ${tradingError(problem)}`;
        } finally {
          feedInFlight.current.delete(bot.id);
        }
      }
      setBots(await tradingApi.list(token));
      if (feedProblem) setError(feedProblem);
    } catch (problem) {
      setError(tradingError(problem));
    }
  }, [visible, paperEnabled]);

  useEffect(() => {
    if (!visible || !apiConfigured) return;
    void refresh();
    void (async () => {
      try { const options = await tradingApi.options(await tokenRef.current()); setAutomatic(options.automatic_data_enabled); setPaperEnabled(options.paper_trading_enabled); }
      catch { /* The bot list reports connection problems. */ }
    })();
    const timer = setInterval(() => { void refresh(); void syncMarketData(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [visible, refresh, syncMarketData]);

  const act = async (task: (token: string) => Promise<unknown>) => {
    setBusy(true); setError(""); setNotice("");
    try { await task(await tokenRef.current()); await refresh(); }
    catch (problem) { setError(tradingError(problem)); }
    finally { setBusy(false); }
  };
  const set = (changes: Partial<BotForm>) => { setForm(previous => ({ ...previous, ...changes })); setReport([]); setIndicators(null); };

  const create = () => {
    const market = buildMarket(form);
    if ("error" in market) { setError(market.error); return; }
    const body = { ...market.payload, name: form.name.trim() || `${market.payload.symbol} scalper`, feed: "push" as const };
    const text = JSON.stringify(body);
    if (createKey.current?.body !== text) createKey.current = { key: `bot-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, body: text };
    void act(async token => {
      await tradingApi.create(token, body, createKey.current!.key);
      createKey.current = null;
      setNotice("Paper bot created. Start it when ready.");
    });
  };
  const test = (walkForward: boolean) => {
    const market = buildMarket(form);
    if ("error" in market) { setError(market.error); return; }
    setReport([]);
    void act(async token => setReport(backtestLines(await tradingApi.backtest(token, { ...market.payload, walk_forward: walkForward }))));
  };
  const analyze = () => {
    const market = buildMarket(form);
    if ("error" in market) { setError(market.error); return; }
    setIndicators(null);
    void act(async token => setIndicators(await tradingApi.analyze(token, { ...market.payload, risk_pct: Number(form.risk) })));
  };
  const kill = () => void act(async token => {
    const { stopped } = await tradingApi.kill(token);
    setNotice(stopped ? `Emergency stop complete: ${stopped} bot(s) stopped and positions closed.` : "No running bots or open positions.");
  });
  const confirm = (title: string, message: string, action: string, run: () => void) =>
    Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: action, style: "destructive", onPress: run }]);

  const canTest = hasAutomaticData(form.asset);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={s.root}>
        <View style={s.head}><Button label="‹ Back" onPress={onClose} /><Text accessibilityRole="header" style={s.title}>Auto trading</Text></View>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <View style={s.banner}><Text style={s.bannerTitle}>PAPER TRADING · NO REAL MONEY</Text><Text style={s.muted}>Orders are simulated. Results do not predict real profit, and live trading is not connected.</Text></View>
          {!apiConfigured ? <Text style={s.error}>Auto trading runs on the Jopearl AI server, which this build is not connected to. Deploy the backend, set EXPO_PUBLIC_API_BASE_URL and rebuild the app.</Text> : <>
            {/* Never disabled: the emergency stop must work while other requests are pending. */}
            <Button label="EMERGENCY STOP · close all" tone="danger" onPress={kill} />
            {!!error && <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text>}
            {!!notice && <Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text>}
            {!paperEnabled && <Text style={s.error}>Paper execution is locked by the backend safety gate. Bot setup is available, but Start remains disabled until the backend passes its safety review.</Text>}
            {paperEnabled && <Text style={s.muted}>Phone market feed runs while this trading screen is open. Keep Jopearl AI open to continue sending closed candles.</Text>}

            <View style={s.card}>
              <Text style={s.cardTitle}>Deterministic order-flow intelligence</Text>
              <Text style={s.muted}>Binance USD-M futures · live depth, aggressor flow, multi-timeframe trend and visible-liquidity slippage</Text>
              <View style={{flexDirection:"row",alignItems:"center",gap:8,marginTop:10}}>
                <TextInput value={orderFlowSymbol} onChangeText={setOrderFlowSymbol} autoCapitalize="characters" autoCorrect={false} style={[s.input,{flex:1,marginBottom:0}]} placeholder="BTCUSDT"/>
                <Button label={orderFlowLoading?"Loading…":"Analyse"} onPress={()=>void refreshOrderFlow()} disabled={orderFlowLoading}/>
              </View>
              {orderFlow&&<>
                <Text style={s.value}>{orderFlow.symbol} · spread {orderFlow.spread_bps.toFixed(2)} bps · regime {orderFlow.regime.state.replace(/_/g," ")}</Text>
                <Text style={s.muted}>Book imbalance {orderFlow.imbalance.score.toFixed(3)} · aggressor delta {orderFlow.volume_delta.delta_pct.toFixed(1)}% · trend {orderFlow.trend.aligned}</Text>
                <Text style={s.value}>Signal: {orderFlow.signal.side.toUpperCase()} · confidence {orderFlow.signal.confidence}/100 · {orderFlow.signal.qualified?"qualified":"not qualified"}</Text>
                <Text style={s.muted}>Estimated $10,000 round-trip spread + visible-depth impact: {orderFlow.market_impact?.estimated_round_trip_cost_bps===null||orderFlow.market_impact?.estimated_round_trip_cost_bps===undefined?"insufficient displayed depth":orderFlow.market_impact.estimated_round_trip_cost_bps.toFixed(2)+" bps"}</Text>
                <Text style={s.muted}>Buy depth filled: {orderFlow.market_impact?.buy.fully_filled?"yes":"no"} · sell depth filled: {orderFlow.market_impact?.sell.fully_filled?"yes":"no"}</Text>
                <Text style={s.muted}>Impact scenarios: {orderFlow.market_impact?.scenarios.map(x=>x.notional_usdt+" USDT: "+(x.estimated_round_trip_cost_bps===null?"insufficient depth":x.estimated_round_trip_cost_bps.toFixed(2)+" bps")).join(" · ")}</Text>
                <Text style={s.muted}>Advisory only. Paper/live order execution is not enabled by this analysis.</Text>
              </>}
            </View>
            <Text style={s.section}>Your bots</Text>
            {bots.length === 0 && <Text style={s.muted}>No bots yet. Configure one below.</Text>}
            {bots.map(bot => <View key={bot.id} style={s.card}>
              <Text style={s.cardTitle}>{bot.name}</Text>
              <Text style={s.muted}>{bot.symbol} · {bot.asset_class} · {bot.interval} · paper</Text>
              <Text style={s.value}>Equity {bot.equity.toFixed(2)} ({bot.return_pct >= 0 ? "+" : ""}{bot.return_pct.toFixed(2)}%) · {bot.trade_count} trades</Text>
              <Text style={s.state}>{botState(bot)}</Text>
              {bot.feed === "binance" && !automatic && <Text style={s.error}>The server's market-data worker is switched off.</Text>}
              {bot.feed === "push" && <Text style={s.muted}>{hasAutomaticData(bot.asset_class) ? "Phone feed sends closed market candles while this screen is open." : "No free phone market feed is configured for this asset class yet."}</Text>}
              {bot.position && <Text style={s.muted}>{bot.position.side > 0 ? "Long" : "Short"} {bot.position.qty} @ {bot.position.entry.toFixed(5)} · stop {bot.position.stop.toFixed(5)} · target {bot.position.target.toFixed(5)}</Text>}
              {Object.keys(bot.rejections).length > 0 && <Text style={s.muted}>Skipped setups: {Object.entries(bot.rejections).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}</Text>}
              <View style={s.row}>
                {(bot.halt === "max_drawdown" || bot.halt === "data_gap")
                  ? <Button label="Review, reset and start" disabled={busy || !paperEnabled || !hasAutomaticData(bot.asset_class)} onPress={() => confirm("Review safety halt?", "Review the trade history and any missed-candle gap first. Risk tracking restarts from the current equity.", "Reset", () => void act(t => tradingApi.start(t, bot.id, true)))} />
                  : bot.status === "running"
                    ? <Button label="Stop" disabled={busy} onPress={() => confirm("Stop bot?", "Any open paper position is closed.", "Stop", () => void act(t => tradingApi.stop(t, bot.id)))} />
                    : <Button label="Start" tone="primary" disabled={busy || !paperEnabled || !hasAutomaticData(bot.asset_class)} onPress={() => void act(t => tradingApi.start(t, bot.id))} />}
                <Button label={history?.id === bot.id ? "Hide trades" : "Trades"} disabled={busy} onPress={() => history?.id === bot.id ? setHistory(null) : void act(async t => setHistory({ id: bot.id, items: await tradingApi.trades(t, bot.id) }))} />
                {bot.status === "stopped" && <Button label="Delete" disabled={busy} onPress={() => confirm("Delete bot?", "Its trade history is deleted too.", "Delete", () => void act(t => tradingApi.remove(t, bot.id)))} />}
              </View>
              {history?.id === bot.id && (history.items.length === 0 ? <Text style={s.muted}>No closed trades yet.</Text> :
                history.items.map(trade => <Text key={trade.id} style={s.muted}>{new Date(trade.closed_at * 1000).toLocaleString()} · {trade.side} · {trade.net_pnl >= 0 ? "+" : ""}{trade.net_pnl.toFixed(2)} ({trade.r_multiple.toFixed(2)}R) · {trade.reason.replace(/_/g, " ")}</Text>))}
            </View>)}

            <Text style={s.section}>New scalping bot</Text>
            <View style={s.row}>{ASSET_CLASSES.map(item => <Chip key={item.id} label={item.label} selected={form.asset === item.id} onPress={() => set({ asset: item.id, symbol: SYMBOLS[item.id][0], leverage: "1" })} />)}</View>
            <View style={s.row}>{SYMBOLS[form.asset].map(symbol => <Chip key={symbol} label={symbol} selected={form.symbol === symbol} onPress={() => set({ symbol })} />)}</View>
            <Field label="Symbol" value={form.symbol} onChange={symbol => set({ symbol })} />
            <Field label="Bot name (optional)" value={form.name} onChange={name => set({ name })} />
            <Text style={s.label}>Candle interval</Text>
            <View style={s.row}>{INTERVALS.map(interval => <Chip key={interval} label={interval} selected={form.interval === interval} onPress={() => set({ interval })} />)}</View>
            <Text style={s.label}>Strategies</Text>
            <View style={s.row}>{STRATEGIES.map(item => <Chip key={item.id} label={item.label} selected={form.strategies.includes(item.id)} onPress={() => set({ strategies: form.strategies.includes(item.id) ? form.strategies.filter(x => x !== item.id) : [...form.strategies, item.id] })} />)}</View>
            <Field numeric label="Paper balance (USD)" value={form.balance} onChange={balance => set({ balance })} />
            <Field numeric label="Risk per trade % (0.05–2)" value={form.risk} onChange={risk => set({ risk })} />
            <Field numeric label="Daily loss limit % (0.2–10)" value={form.dailyLoss} onChange={dailyLoss => set({ dailyLoss })} />
            <Field numeric label="Maximum drawdown % (1–30)" value={form.drawdown} onChange={drawdown => set({ drawdown })} />
            <Field numeric label="Leverage (capped by market)" value={form.leverage} onChange={leverage => set({ leverage })} />
            <View style={s.row}>
              <Button label="Analyze Pro indicators" disabled={busy || !canTest} onPress={analyze} />
              <Button label="Backtest" disabled={busy || !canTest} onPress={() => test(false)} />
              <Button label="Walk-forward test" disabled={busy || !canTest} onPress={() => test(true)} />
              <Button label="Create bot" tone="primary" disabled={busy} onPress={create} />
            </View>
            {!canTest && <Text style={s.muted}>Forex, stock and index data is not connected yet. Backtest and run these through the API with your own candles.</Text>}
            {busy && <Text style={s.muted}>Working…</Text>}
            {report.length > 0 && <View style={s.card}><Text style={s.cardTitle}>Test report</Text>{report.map(line => <Text key={line} style={s.value}>{line}</Text>)}</View>}
            {indicators && <View style={s.card}>
              <Text style={s.cardTitle}>Pro Trader + Pro Scalper · {indicators.market.symbol}</Text>
              <Text style={s.value}>Trend: {indicators.trend} · RSI: {indicators.momentum.rsi_14} · Volatility: {indicators.volatility.state} ({indicators.volatility.atr_pct}% ATR)</Text>
              <Text style={s.value}>EMA 9 / 21 / 50: {indicators.moving_averages.ema_9} / {indicators.moving_averages.ema_21} / {indicators.moving_averages.ema_50}</Text>
              <Text style={s.value}>VWAP: {indicators.vwap} · Support: {indicators.levels.support_20} · Resistance: {indicators.levels.resistance_20}</Text>
              <Text style={s.value}>Multi-timeframe: {indicators.multi_timeframe.status} · {indicators.multi_timeframe.aligned_timeframes}/{indicators.multi_timeframe.available_timeframes} aligned</Text>
              {Object.entries(indicators.multi_timeframe.confirmations).map(([timeframe, confirmation]) => <Text key={timeframe} style={s.muted}>{timeframe}: {confirmation.trend} · Trader {confirmation.pro_trader_signal} ({confirmation.pro_trader_score}) · Scalper {confirmation.pro_scalper_signal} ({confirmation.pro_scalper_score})</Text>)}
              <Text style={s.cardTitle}>Pro Trader: {indicators.pro_trader.signal.toUpperCase()} · score {indicators.pro_trader.score}/100</Text>
              <Text style={s.value}>{indicators.pro_trader.entry === null ? "No qualified setup. Wait for confirmation." : `Entry ${indicators.pro_trader.entry} · SL ${indicators.pro_trader.stop_loss} · TP1 ${indicators.pro_trader.take_profit_1} · TP2 ${indicators.pro_trader.take_profit_2}`}</Text>
              <Text style={s.cardTitle}>Pro Scalper: {indicators.pro_scalper.signal.toUpperCase()} · score {indicators.pro_scalper.score}/100</Text>
              <Text style={s.value}>{indicators.pro_scalper.entry === null ? "No qualified setup. Wait for confirmation." : `Entry ${indicators.pro_scalper.entry} · SL ${indicators.pro_scalper.stop_loss} · TP1 ${indicators.pro_scalper.take_profit_1} · TP2 ${indicators.pro_scalper.take_profit_2}`}</Text>
              {indicators.warnings.map((warning, index) => <Text key={index} style={s.muted}>• {warning}</Text>)}
            </View>}
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#090B18", paddingTop: Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 44 },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  title: { color: "#F5F6FF", fontSize: 20, fontWeight: "800" },
  body: { padding: 16, gap: 10, paddingBottom: 48 },
  banner: { backgroundColor: "#2A2312", borderColor: "#B8912F", borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
  bannerTitle: { color: "#FFD76A", fontWeight: "800", fontSize: 13 },
  section: { color: "#F5F6FF", fontSize: 17, fontWeight: "700", marginTop: 12 },
  card: { backgroundColor: "#15192D", borderColor: "#292F4D", borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  cardTitle: { color: "#F5F6FF", fontSize: 15, fontWeight: "700" },
  value: { color: "#E4E6F5", fontSize: 13 }, state: { color: "#C8BEFF", fontSize: 13, fontWeight: "600" },
  muted: { color: "#9CA3C2", fontSize: 12 }, label: { color: "#9CA3C2", fontSize: 12, marginBottom: 4 },
  error: { color: "#FF91A8", fontSize: 13 }, notice: { color: "#8BE0B0", fontSize: 13 },
  input: { minHeight: 46, color: "#F5F6FF", backgroundColor: "#0F1223", borderColor: "#2F3556", borderWidth: 1, borderRadius: 10, paddingHorizontal: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: "#2F3556" },
  chipOn: { backgroundColor: "#4B3BA8", borderColor: "#9B8CFF" }, chipText: { color: "#F5F6FF", fontSize: 12 },
  button: { minHeight: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: 16, borderRadius: 10, backgroundColor: "#262C48" },
  primary: { backgroundColor: "#705DF2" }, danger: { backgroundColor: "#B3243B" }, disabled: { opacity: 0.45 },
  buttonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
