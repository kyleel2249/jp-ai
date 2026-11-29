ALTER TABLE mcp_connections ADD COLUMN session_id TEXT;
ALTER TABLE mcp_connections ADD COLUMN last_connected_at TEXT;
ALTER TABLE mcp_connections ADD COLUMN server_info_json TEXT;
