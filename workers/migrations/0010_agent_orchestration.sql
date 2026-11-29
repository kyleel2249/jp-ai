PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS agent_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK(job_type IN ('research','document_analysis','code_review','trading_research','strategy_evaluation')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','waiting_approval','succeeded','failed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 5 CHECK(priority BETWEEN 1 AND 10),
  input_json TEXT NOT NULL CHECK(json_valid(input_json)),
  budget_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(budget_json)),
  checkpoint_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(checkpoint_json)),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  error_code TEXT,
  idempotency_key TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 10),
  available_at TEXT NOT NULL,
  lease_owner TEXT,
  lease_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_jobs_user_created ON agent_jobs(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_jobs_queue ON agent_jobs(status,priority DESC,available_at,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_jobs_idempotency ON agent_jobs(user_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS agent_job_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(detail_json)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_job_events_job ON agent_job_events(job_id,created_at);
CREATE TABLE IF NOT EXISTS agent_traces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES agent_jobs(id) ON DELETE SET NULL,
  trace_id TEXT NOT NULL,
  span_id TEXT NOT NULL,
  parent_span_id TEXT,
  agent_name TEXT NOT NULL,
  operation TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','succeeded','failed','cancelled')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms >= 0),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK(input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK(output_tokens >= 0),
  estimated_cost_usd REAL NOT NULL DEFAULT 0 CHECK(estimated_cost_usd >= 0),
  error_code TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(attributes_json))
);
CREATE INDEX IF NOT EXISTS idx_agent_traces_user_started ON agent_traces(user_id,started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_traces_trace ON agent_traces(trace_id);
CREATE TABLE IF NOT EXISTS agent_evaluations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES agent_jobs(id) ON DELETE SET NULL,
  evaluator TEXT NOT NULL,
  rubric_version TEXT NOT NULL,
  correctness REAL NOT NULL CHECK(correctness BETWEEN 0 AND 1),
  completeness REAL NOT NULL CHECK(completeness BETWEEN 0 AND 1),
  groundedness REAL NOT NULL CHECK(groundedness BETWEEN 0 AND 1),
  policy_compliance REAL NOT NULL CHECK(policy_compliance BETWEEN 0 AND 1),
  overall_score REAL NOT NULL CHECK(overall_score BETWEEN 0 AND 1),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_evaluations_user_created ON agent_evaluations(user_id,created_at DESC);
