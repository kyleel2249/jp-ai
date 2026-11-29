const test = require("node:test");
const assert = require("node:assert/strict");
process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.test";
const t = require("../.test-build/trading.js");

test("the default form is valid", () => {
  const result = t.buildMarket(t.DEFAULT_FORM);
  assert.equal(result.payload.config.risk_per_trade_pct, 0.5);
  assert.equal(result.payload.symbol, "BTCUSDT");
});

for (const [name, change] of [["risk too high", { risk: "25" }], ["blank balance", { balance: "" }],
  ["text leverage", { leverage: "max" }], ["bad symbol", { symbol: "BTC/USDT" }], ["no strategy", { strategies: [] }]]) {
  test(`rejects ${name}`, () => assert.ok(t.buildMarket({ ...t.DEFAULT_FORM, ...change }).error));
}

test("accepts a decimal comma", () => {
  assert.equal(t.buildMarket({ ...t.DEFAULT_FORM, risk: "0,25" }).payload.config.risk_per_trade_pct, 0.25);
});

test("bot state reports halts, warm-up and stale data honestly", () => {
  const bot = { status: "running", halt: null, last_error: null, candles_loaded: 150, warmup_required: 60, interval: "1m", last_candle_at: 1000, position: null };
  assert.match(t.botState(bot, 1_060_000), /Watching/);
  assert.match(t.botState(bot, 9_000_000), /no recent market data/);
  assert.match(t.botState({ ...bot, candles_loaded: 3 }, 1_060_000), /Warming up/);
  assert.match(t.botState({ ...bot, halt: "max_drawdown", status: "stopped" }), /drawdown/);
});

test("trading requests use the right routes and idempotency key", async () => {
  const calls = [];
  global.fetch = async (url, init) => { calls.push([url, init]); return new Response(JSON.stringify({ items: [], stopped: 0 })); };
  await t.tradingApi.create("tok", { symbol: "BTCUSDT" }, "bot-12345678");
  await t.tradingApi.kill("tok");
  await t.tradingApi.list("tok");
  assert.equal(calls[0][0], "https://api.example.test/api/v1/trading/bots");
  assert.equal(calls[0][1].headers["Idempotency-Key"], "bot-12345678");
  assert.equal(calls[0][1].headers.Authorization, "Bearer tok");
  assert.equal(calls[1][1].method, "POST");
  assert.equal(calls[2][1].method, "GET");
});

test("closed candle batches are sent with stable idempotency and warm-up mode", async () => {
  const calls = [];
  global.fetch = async (url, init) => { calls.push([url, init]); return new Response(JSON.stringify({ processed: 0, bot: {} })); };
  await t.tradingApi.candles("tok", "bot-123", "warmup-bot-123-100-200", [[100, 1, 2, 1, 2, 3]], true);
  assert.equal(calls[0][0], "https://api.example.test/api/v1/trading/bots/bot-123/candles");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(JSON.parse(calls[0][1].body).warmup, true);
  assert.equal(JSON.parse(calls[0][1].body).batch_id, "warmup-bot-123-100-200");
});
