PRAGMA foreign_keys=ON;
ALTER TABLE media_jobs ADD COLUMN result_json TEXT;
ALTER TABLE media_jobs ADD COLUMN source_asset_id TEXT;
CREATE TABLE IF NOT EXISTS media_assets(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,job_id TEXT REFERENCES media_jobs(id) ON DELETE SET NULL,kind TEXT NOT NULL CHECK(kind IN ('image','audio','video','storyboard')),filename TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 0 AND 52428800),storage_key TEXT NOT NULL UNIQUE,prompt TEXT NOT NULL DEFAULT '',model TEXT,width INTEGER,height INTEGER,metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_media_assets_user_created ON media_assets(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS media_usage_daily(user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,usage_date TEXT NOT NULL,images INTEGER NOT NULL DEFAULT 0,speech_chars INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,PRIMARY KEY(user_id,usage_date));
CREATE TABLE IF NOT EXISTS media_global_usage_daily(usage_date TEXT PRIMARY KEY,images INTEGER NOT NULL DEFAULT 0,speech_chars INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
