-- ============================================================================
-- Teaa~ Profile Watcher — Atomic PostgreSQL Lease Lock & Invocation Security
-- ============================================================================

-- 1. Create Atomic Lock Table
CREATE TABLE IF NOT EXISTS profile_watcher_locks (
  lock_name TEXT PRIMARY KEY,
  locked_by TEXT NOT NULL,
  lock_token TEXT NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- Enable RLS on Locks Table
ALTER TABLE profile_watcher_locks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'service_role_all_locks') THEN
    CREATE POLICY service_role_all_locks ON profile_watcher_locks FOR ALL USING (auth.role() = 'service_role');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'anon_deny_all_locks') THEN
    CREATE POLICY anon_deny_all_locks ON profile_watcher_locks FOR ALL TO anon USING (false);
  END IF;
END $$;

-- 2. Atomic Lock Acquisition Stored Function
CREATE OR REPLACE FUNCTION profile_watcher_acquire_lock(
  p_worker_id TEXT,
  p_lease_seconds INT DEFAULT 300
)
RETURNS TABLE (
  acquired BOOLEAN,
  lock_token TEXT,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_expires_at TIMESTAMPTZ := NOW() + (p_lease_seconds || ' seconds')::INTERVAL;
  v_token TEXT := gen_random_uuid()::TEXT;
  v_existing RECORD;
BEGIN
  -- Try to insert lock if not present, or overwrite if expired (atomic row operation)
  INSERT INTO profile_watcher_locks (lock_name, locked_by, lock_token, acquired_at, expires_at)
  VALUES ('global_scan_lock', p_worker_id, v_token, v_now, v_expires_at)
  ON CONFLICT (lock_name) DO UPDATE
    SET
      locked_by = EXCLUDED.locked_by,
      lock_token = EXCLUDED.lock_token,
      acquired_at = EXCLUDED.acquired_at,
      expires_at = EXCLUDED.expires_at
    WHERE profile_watcher_locks.expires_at < v_now;

  -- Check if we are the current lock holder
  SELECT * INTO v_existing FROM profile_watcher_locks WHERE lock_name = 'global_scan_lock';

  IF v_existing.lock_token = v_token THEN
    RETURN QUERY SELECT TRUE, v_token, 'Lock acquired successfully'::TEXT;
  ELSE
    RETURN QUERY SELECT FALSE, ''::TEXT, ('Lock held by ' || v_existing.locked_by || ' until ' || v_existing.expires_at::TEXT)::TEXT;
  END IF;
END;
$$;

-- 3. Atomic Lock Release Stored Function
CREATE OR REPLACE FUNCTION profile_watcher_release_lock(
  p_lock_token TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  DELETE FROM profile_watcher_locks
  WHERE lock_name = 'global_scan_lock' AND lock_token = p_lock_token;

  RETURN FOUND;
END;
$$;
