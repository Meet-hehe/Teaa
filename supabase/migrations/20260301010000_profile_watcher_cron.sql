-- ============================================================================
-- Teaa~ Profile Watcher — Supabase Hourly Cron Scheduling & Control Functions
-- ============================================================================

-- 1. Enable Required Supabase Extensions for Scheduled Cron Jobs & HTTP Requests
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 2. Create Scheduler Configuration Table
CREATE TABLE IF NOT EXISTS profile_watcher_app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable RLS on Config Table
ALTER TABLE profile_watcher_app_config ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'service_role_all_app_config') THEN
    CREATE POLICY service_role_all_app_config ON profile_watcher_app_config FOR ALL USING (auth.role() = 'service_role');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'anon_deny_all_app_config') THEN
    CREATE POLICY anon_deny_all_app_config ON profile_watcher_app_config FOR ALL TO anon USING (false);
  END IF;
END $$;

-- Insert default placeholder config values if not present
INSERT INTO profile_watcher_app_config (key, value)
VALUES
  ('edge_function_url', 'https://<your-project-ref>.supabase.co/functions/v1/profile-watcher'),
  ('worker_secret', 'teaa-worker-secret-placeholder')
ON CONFLICT (key) DO NOTHING;

-- 3. Schedule Hourly Execution via pg_cron (Every hour at minute 0)
SELECT cron.schedule(
  'profile-watcher-hourly-scan',
  '0 * * * *',
  $$
  SELECT net.http_post(
    url := (SELECT value FROM profile_watcher_app_config WHERE key = 'edge_function_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT value FROM profile_watcher_app_config WHERE key = 'worker_secret')
    )
  );
  $$
);

-- 4. Helper Stored Functions for Inspecting, Pausing, and Resuming Scheduler

CREATE OR REPLACE FUNCTION profile_watcher_cron_status()
RETURNS TABLE (
  jobid BIGINT,
  schedule TEXT,
  command TEXT,
  active BOOLEAN
)
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT jobid, schedule, command, active
  FROM cron.job
  WHERE jobname = 'profile-watcher-hourly-scan';
$$;

CREATE OR REPLACE FUNCTION profile_watcher_cron_pause()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  PERFORM cron.unschedule('profile-watcher-hourly-scan');
  RETURN TRUE;
EXCEPTION
  WHEN OTHERS THEN
    RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION profile_watcher_cron_resume()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Unschedule existing if present, then reschedule cleanly
  PERFORM cron.unschedule('profile-watcher-hourly-scan');
  PERFORM cron.schedule(
    'profile-watcher-hourly-scan',
    '0 * * * *',
    $cron$
    SELECT net.http_post(
      url := (SELECT value FROM profile_watcher_app_config WHERE key = 'edge_function_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT value FROM profile_watcher_app_config WHERE key = 'worker_secret')
      )
    );
    $cron$
  );
  RETURN TRUE;
END;
$$;
