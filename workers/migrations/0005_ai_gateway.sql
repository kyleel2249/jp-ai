PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS provider_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('openai','groq','gemini','xai','anthropic','deepseek','mistral','openrouter')),
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
  encrypted_key TEXT NOT NULL,
  model TEXT NOT NULL CHECK(length(model) BETWEEN 1 AND 160),
  base_url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_provider_credentials_user_enabled
  ON provider_credentials(user_id,enabled,is_default,created_at);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('preference','fact','goal','project','instruction')),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 8000),
  source_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_user_updated ON memories(user_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS ai_idempotency (
  user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK(json_valid(response_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,idempotency_key)
);
ALTER TABLE messages ADD COLUMN model_provider TEXT;
ALTER TABLE messages ADD COLUMN model_name TEXT;
ALTER TABLE messages ADD COLUMN token_usage_json TEXT NOT NULL DEFAULT '{}';
