CREATE TABLE IF NOT EXISTS mcp_tool_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','executed','failed','expired')),
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  result_summary TEXT,
  idempotency_key TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_approvals_user_status ON mcp_tool_approvals(user_id,status,requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_approvals_idempotency ON mcp_tool_approvals(user_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
