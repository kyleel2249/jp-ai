PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS paper_bots (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  symbol TEXT NOT NULL,
  asset_class TEXT NOT NULL CHECK(asset_class IN ('forex','crypto','stock','index','perpetual')),
  interval TEXT NOT NULL CHECK(interval IN ('1m','3m','5m','15m')),
  status TEXT NOT NULL DEFAULT 'stopped' CHECK(status IN ('stopped','running')),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  costs_json TEXT NOT NULL CHECK(json_valid(costs_json)),
  state_json TEXT NOT NULL CHECK(json_valid(state_json)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  last_error TEXT,
  last_checked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_bots_user_created ON paper_bots(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_paper_bots_user_status ON paper_bots(user_id,status);
CREATE TABLE IF NOT EXISTS paper_trades (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES paper_bots(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  closed_at INTEGER NOT NULL,
  data_json TEXT NOT NULL CHECK(json_valid(data_json))
);
CREATE INDEX IF NOT EXISTS idx_paper_trades_owner_closed ON paper_trades(user_id,bot_id,closed_at DESC);
CREATE TABLE IF NOT EXISTS paper_batches (
  bot_id TEXT NOT NULL REFERENCES paper_bots(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK(json_valid(response_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(bot_id,batch_id)
);
CREATE TABLE IF NOT EXISTS paper_idempotency (
  user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK(json_valid(response_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,idempotency_key)
);
