ALTER TABLE workflow_steps ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workflow_steps ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE workflow_steps ADD COLUMN available_at TEXT;
ALTER TABLE workflow_steps ADD COLUMN lease_until TEXT;
ALTER TABLE workflow_steps ADD COLUMN lease_owner TEXT;
CREATE INDEX IF NOT EXISTS idx_workflow_steps_retry ON workflow_steps(status,available_at,lease_until);
