import { request } from "./api";

export type AssetClass = "forex" | "crypto" | "stock" | "index" | "perpetual";
export type Interval = "1m" | "3m" | "5m" | "15m";
export type StrategyName = "momentum_pullback" | "vwap_reversion" | "range_breakout" | "pro_trader_confluence" | "pro_scalper_confluence";

export const ASSET_CLASSES: { id: AssetClass; label: string }[] = [
  { id: "forex", label: "Forex" }, { id: "crypto", label: "Crypto" }, { id: "stock", label: "Stocks" },
  { id: "index", label: "Index" }, { id: "perpetual", label: "Perpetuals" },
];
export const SYMBOLS: Record<AssetClass, string[]> = {
  forex: ["EURUSD", "GBPUSD", "AUDUSD", "USDJPY"], crypto: ["BTCUSDT", "ETHUSDT", "SOLUSDT"],
  stock: ["AAPL", "MSFT", "NVDA", "TSLA"], index: ["US500", "NAS100", "US30"],
  perpetual: ["BTCUSDT", "ETHUSDT", "SOLUSDT"],
};
export const INTERVALS: Interval[] = ["1m", "3m", "5m", "15m"];
export const STRATEGIES: { id: StrategyName; label: string }[] = [
  { id: "momentum_pullback", label: "Momentum pullback" },
  { id: "vwap_reversion", label: "VWAP reversion" },
  { id: "range_breakout", label: "Range breakout" },
  { id: "pro_trader_confluence", label: "Pro Trader" },
  { id: "pro_scalper_confluence", label: "Pro Scalper" },
];
/** The Android client can fetch public Binance candles for crypto and perpetuals. */
export const hasAutomaticData = (asset: AssetClass) => asset === "crypto" || asset === "perpetual";

export type BotForm = {
  name: string; asset: AssetClass; symbol: string; interval: Interval; strategies: StrategyName[];
  balance: string; risk: string; dailyLoss: string; drawdown: string; leverage: string;
};
export const DEFAULT_FORM: BotForm = {
  name: "", asset: "crypto", symbol: "BTCUSDT", interval: "1m",
  strategies: ["momentum_pullback", "vwap_reversion", "range_breakout"],
  balance: "10000", risk: "0.5", dailyLoss: "2", drawdown: "8", leverage: "1",
};
// The server enforces the same limits.
const FIELDS: [keyof BotForm, string, string, number, number][] = [
  ["balance", "starting_balance", "Paper balance", 100, 100_000_000],
  ["risk", "risk_per_trade_pct", "Risk per trade %", 0.05, 2],
  ["dailyLoss", "max_daily_loss_pct", "Daily loss limit %", 0.2, 10],
  ["drawdown", "max_drawdown_pct", "Maximum drawdown %", 1, 30],
  ["leverage", "leverage", "Leverage", 1, 30],
];

export type MarketPayload = {
  symbol: string; asset_class: AssetClass; interval: Interval; config: Record<string, number | string[]>;
};
export function buildMarket(form: BotForm): { payload: MarketPayload } | { error: string } {
  const symbol = form.symbol.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,20}$/.test(symbol)) return { error: "Enter a symbol using letters and digits only, for example BTCUSDT." };
  if (!form.strategies.length) return { error: "Choose at least one strategy." };
  const config: Record<string, number | string[]> = { strategies: form.strategies };
  for (const [field, key, label, low, high] of FIELDS) {
    const raw = String(form[field]).trim().replace(",", ".");
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || value < low || value > high) {
      return { error: `${label} must be between ${low} and ${high}.` };
    }
    config[key] = value;
  }
  return { payload: { symbol, asset_class: form.asset, interval: form.interval, config } };
}

export type Bot = {
  id: string; name: string; symbol: string; asset_class: AssetClass; interval: Interval;
  feed: "push" | "binance"; status: "running" | "stopped"; equity: number; return_pct: number;
  trade_count: number; halt: "daily_loss" | "max_drawdown" | "data_gap" | null;
  position: { side: number; qty: number; entry: number; stop: number; target: number } | null;
  candles_loaded: number; warmup_required: number; last_candle_at: number | null; last_error: string | null;
  rejections: Record<string, number>;
};
export type Summary = {
  trades: number; win_rate_pct: number; return_pct: number; profit_factor: number | null;
  max_drawdown_pct: number; expectancy_r: number; enough_trades: boolean;
};
export type BacktestResult = {
  summary?: Summary; fees_paid?: number; warning: string;
  monte_carlo?: { loss_probability_pct: number; max_drawdown_pct_p95: number } | null;
  folds?: unknown[]; average_out_of_sample_return_pct?: number; profitable_folds?: number;
  data: { source: string; candles: number };
};
export type Trade = { id: string; side: string; net_pnl: number; r_multiple: number; reason: string; closed_at: number };
export type TradingOptions = { automatic_data_enabled: boolean; mobile_market_feed_enabled: boolean; paper_trading_enabled: boolean };
export type Candle = [number,number,number,number,number,number];
export type IndicatorPlan = {
  signal: "buy" | "sell" | "wait"; score: number; entry: number | null;
  stop_loss: number | null; take_profit_1: number | null; take_profit_2: number | null;
  risk_reward_2: number | null;
};
export type IndicatorReport = {
  as_of: number; price: number; trend: string; trend_quality: number;
  momentum: { rsi_14: number; state: string };
  volatility: { state: string; atr_14: number; atr_pct: number };
  moving_averages: { ema_9: number; ema_21: number; ema_50: number };
  vwap: number; levels: { support_20: number; resistance_20: number };
  pro_trader: IndicatorPlan; pro_scalper: IndicatorPlan;
  multi_timeframe: { confirmations: Record<string, { trend: string; pro_trader_signal: string; pro_scalper_signal: string; pro_trader_score: number; pro_scalper_score: number }>; aligned_timeframes: number; available_timeframes: number; status: string };
  risk: { risk_per_trade_pct: number; stop_distance_atr: number; note: string };
  warnings: string[];
  market: { symbol: string; asset_class: AssetClass; interval: Interval; source: string; candles: number };
};

export function botState(bot: Bot, now = Date.now()): string {
  if (bot.halt === "max_drawdown") return "Halted: drawdown limit reached";
  if (bot.halt === "data_gap") return "Halted: market data gap; review and reset";
  if (bot.status === "stopped") return "Stopped";
  if (bot.halt === "daily_loss") return "Paused until tomorrow (UTC): daily loss limit";
  if (bot.last_error) return `Data problem: ${bot.last_error}`;
  if (bot.candles_loaded < bot.warmup_required) return `Warming up ${bot.candles_loaded}/${bot.warmup_required} candles`;
  const minutes = Number(bot.interval.replace("m", ""));
  if (bot.last_candle_at && now / 1000 - bot.last_candle_at > minutes * 60 * 4) return "Running, but no recent market data";
  return bot.position ? "In a trade" : "Watching for a setup";
}

export function backtestLines(result: BacktestResult): string[] {
  const lines = [`${result.data.candles} candles from ${result.data.source}`];
  const s = result.summary;
  if (s) {
    lines.push(`Return ${s.return_pct.toFixed(2)}% · max drawdown ${s.max_drawdown_pct.toFixed(2)}%`);
    lines.push(`${s.trades} trades · win rate ${s.win_rate_pct.toFixed(0)}% · profit factor ${s.profit_factor?.toFixed(2) ?? "n/a"}`);
    lines.push(`Average result ${s.expectancy_r.toFixed(2)}R · fees ${(result.fees_paid ?? 0).toFixed(2)}`);
    if (!s.enough_trades) lines.push("Too few trades to judge this strategy.");
  }
  if (result.monte_carlo) lines.push(`Resampled: ${result.monte_carlo.loss_probability_pct.toFixed(0)}% chance of loss · 95th percentile drawdown ${result.monte_carlo.max_drawdown_pct_p95.toFixed(1)}%`);
  if (result.folds) lines.push(`Unseen-data return ${result.average_out_of_sample_return_pct?.toFixed(2)}% average · ${result.profitable_folds}/${result.folds.length} periods profitable`);
  lines.push(result.warning);
  return lines;
}

export function tradingError(error: unknown): string {
  const status = (error as { status?: number })?.status;
  const messages: Record<number, string> = {
    401: "Your session has expired. Sign in again.",
    404: "Not found. The server may not have the trading update yet.",
    409: "That action is not allowed in the bot's current state, or the bot limit is reached.",
    422: "The server rejected these settings. Check the symbol and limits.",
    429: "Too many requests. Wait a minute and try again.",
    503: "The server or market data is temporarily unavailable.",
  };
  return (status && messages[status]) || "Could not reach the server. Check your connection and try again.";
}

async function call<T>(token: string, path: string, body?: unknown, extra: RequestInit = {}, timeout?: number): Promise<T> {
  const result = await request<T>(token, `/trading${path}`, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...extra,
  }, timeout);
  return result as T;
}
const botPath = (id: string) => `/bots/${encodeURIComponent(id)}`;
export const tradingApi = {
  options: (t: string) => call<TradingOptions>(t, "/options"),
  list: async (t: string) => (await call<{ items: Bot[] }>(t, "/bots")).items,
  create: (t: string, body: MarketPayload & { name: string; feed: Bot["feed"] }, key: string) =>
    call<Bot>(t, "/bots", body, { headers: { "Idempotency-Key": key } }),
  start: (t: string, id: string, resetHalt = false) => call<Bot>(t, `${botPath(id)}/start${resetHalt ? "?reset_halt=true" : ""}`, {}),
  candles: (t: string, id: string, batchId: string, candles: Candle[], warmup = false) => call<{ processed: number; bot: Bot }>(t, `${botPath(id)}/candles`, { batch_id: batchId, candles, warmup }),
  stop: (t: string, id: string) => call<Bot>(t, `${botPath(id)}/stop`, {}),
  remove: (t: string, id: string) => call<void>(t, botPath(id), undefined, { method: "DELETE" }),
  kill: (t: string) => call<{ stopped: number }>(t, "/kill", {}),
  trades: async (t: string, id: string) => (await call<{ items: Trade[] }>(t, `${botPath(id)}/trades?limit=20`)).items,
  backtest: (t: string, body: MarketPayload & { walk_forward: boolean }) =>
    call<BacktestResult>(t, "/backtest", body, {}, 60_000),
  analyze: (t: string, body: MarketPayload & { risk_pct: number }) =>
    call<IndicatorReport>(t, "/indicators/analyze", body, {}, 30_000),
};
