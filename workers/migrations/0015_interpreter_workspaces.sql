CREATE TABLE IF NOT EXISTS interpreter_workspaces (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 name TEXT NOT NULL,
 packages_json TEXT NOT NULL DEFAULT '[]',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interpreter_workspaces_user ON interpreter_workspaces(user_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS interpreter_workspace_files (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 filename TEXT NOT NULL,
 content TEXT NOT NULL,
 size_bytes INTEGER NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(workspace_id,filename),
 FOREIGN KEY(workspace_id) REFERENCES interpreter_workspaces(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_interpreter_workspace_files_user ON interpreter_workspace_files(user_id,workspace_id);
