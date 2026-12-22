-- ============================================================================
-- Teaa~ Profile Watcher Cloud Persistence Migration (Supabase PostgreSQL)
-- ============================================================================

CREATE TABLE IF NOT EXISTS profile_watcher_targets (
  user_id TEXT PRIMARY KEY,
  username TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  added_by TEXT NOT NULL,
  last_check_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profile_watcher_snapshots (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  global_username TEXT,
  display_name TEXT,
  avatar_url TEXT,
  server_nickname TEXT,
  server_avatar_url TEXT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pw_snapshots_user ON profile_watcher_snapshots(user_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS profile_watcher_worker_health (
  id INT PRIMARY KEY CHECK (id = 1),
  worker_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('healthy', 'degraded', 'offline')),
  checked_count INT NOT NULL DEFAULT 0,
  diffs_detected INT NOT NULL DEFAULT 0,
  last_check_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Row Level Security (RLS) Configuration
ALTER TABLE profile_watcher_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_watcher_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_watcher_worker_health ENABLE ROW LEVEL SECURITY;

-- Service Role Full Access Policies
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'service_role_all_targets') THEN
    CREATE POLICY service_role_all_targets ON profile_watcher_targets FOR ALL USING (auth.role() = 'service_role');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'service_role_all_snapshots') THEN
    CREATE POLICY service_role_all_snapshots ON profile_watcher_snapshots FOR ALL USING (auth.role() = 'service_role');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'service_role_all_health') THEN
    CREATE POLICY service_role_all_health ON profile_watcher_worker_health FOR ALL USING (auth.role() = 'service_role');
  END IF;
END $$;
