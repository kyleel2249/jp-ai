ALTER TABLE mcp_connections ADD COLUMN oauth_issuer TEXT;
ALTER TABLE mcp_connections ADD COLUMN oauth_scopes_json TEXT;
ALTER TABLE mcp_connections ADD COLUMN trusted_at TEXT;
CREATE TABLE IF NOT EXISTS mcp_oauth_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  state_hash TEXT NOT NULL UNIQUE,
  encrypted_payload TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_user_expiry ON mcp_oauth_transactions(user_id,expires_at);
