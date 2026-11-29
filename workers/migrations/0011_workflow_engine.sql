CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','running','compensating','succeeded','failed','compensated','compensation_failed','cancelled')),
  input_json TEXT NOT NULL, result_json TEXT, error_code TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_user ON workflow_runs(user_id,created_at);
CREATE TABLE IF NOT EXISTS workflow_steps (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, user_id TEXT NOT NULL,
  step_key TEXT NOT NULL, ordinal INTEGER NOT NULL, depends_on_json TEXT NOT NULL,
  action_json TEXT NOT NULL, compensation_json TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','running','succeeded','failed','compensation_pending','compensating','compensated','compensation_failed','skipped')),
  result_json TEXT, error_code TEXT, completed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(workflow_id,step_key),
  FOREIGN KEY(workflow_id) REFERENCES workflow_runs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_workflow_steps_ready ON workflow_steps(workflow_id,status,ordinal);
CREATE TABLE IF NOT EXISTS workflow_events (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, user_id TEXT NOT NULL,
  event_type TEXT NOT NULL, detail_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workflow_events ON workflow_events(workflow_id,created_at);
CREATE TABLE IF NOT EXISTS workflow_evaluations (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, user_id TEXT NOT NULL,
  evaluator TEXT NOT NULL, correctness REAL NOT NULL, completeness REAL NOT NULL,
  groundedness REAL NOT NULL, policy_compliance REAL NOT NULL, overall_score REAL NOT NULL,
  notes TEXT NOT NULL, created_at TEXT NOT NULL,
  FOREIGN KEY(workflow_id) REFERENCES workflow_runs(id) ON DELETE CASCADE
);
