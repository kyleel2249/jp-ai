ALTER TABLE mcp_connections ADD COLUMN session_id TEXT;
ALTER TABLE mcp_connections ADD COLUMN last_connected_at TEXT;
ALTER TABLE mcp_connections ADD COLUMN server_info_json TEXT;

INSERT OR IGNORE INTO skill_definitions(id,name,description,version,manifest_json,enabled,trust_level,created_at,updated_at) VALUES
('research','Research','Internet research and evidence synthesis','1.0.0','{"instructions":"Search public web sources, compare evidence, cite URLs and state uncertainty.","tools":["web_search","web_fetch"]}',1,'builtin','2026-11-29T00:00:00.000Z','2026-11-29T00:00:00.000Z'),
('document-analysis','Document analysis','Search and synthesize user documents','1.0.0','{"instructions":"Search indexed user attachments before answering document questions and cite filenames.","tools":["file_search"]}',1,'builtin','2026-11-29T00:00:00.000Z','2026-11-29T00:00:00.000Z'),
('data-analysis','Data analysis','Structured data and arithmetic','1.0.0','{"instructions":"Use bounded arithmetic tools and explain assumptions; never claim arbitrary code execution.","tools":["calculator","file_search"]}',1,'builtin','2026-11-29T00:00:00.000Z','2026-11-29T00:00:00.000Z');
