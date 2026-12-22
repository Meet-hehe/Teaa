# Teaa~ Profile Watcher — Autonomous Cloud Worker Deployment & Security Guide

This guide details the architecture, Supabase PostgreSQL migration, environment configuration, cost safety analysis, and step-by-step deployment for running the Teaa~ Profile Watcher as an independent 24/7 cloud worker.

---

## 1. 100% Cloud-Independent Architecture

- **Zero Local API Dependency:** The cloud worker (`cloud-worker/profile-watcher/index.ts`) interacts directly with Supabase PostgreSQL via the Supabase REST API (`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`). It does **not** rely on the local Fastify API or local PC being online.
- **Persistent Cloud Storage:** Targets, snapshots, change history, and worker health records persist in Supabase PostgreSQL independently of local SQLite.
- **Discord REST API Integration:** Fetches user profiles (`GET /users/{userId}`) and opens owner DM channels (`POST /users/@me/channels`) directly using the Discord REST API with automatic HTTP 429 rate limit backoff.
- **Dedicated Worker Secret:** Replaces session secret reuse with a dedicated `TEAA_WORKER_SECRET` for server-side worker authentication.
- **Idempotent Execution:** Uses latest snapshot IDs and state comparison so crash recoveries or duplicate worker invocations never issue duplicate owner DMs.

---

## 2. Supabase PostgreSQL Schema & Security

The database schema is defined in `supabase/migrations/20260301000000_profile_watcher.sql`:

```sql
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

-- Enable Row Level Security (RLS)
ALTER TABLE profile_watcher_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_watcher_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_watcher_worker_health ENABLE ROW LEVEL SECURITY;
```

---

## 3. Required Environment Variables

Set the following environment variables in Supabase Dashboard -> Project Settings -> Functions:

| Variable Name | Purpose | Example / Value |
| :--- | :--- | :--- |
| `DISCORD_TOKEN` | Discord Bot Token for REST API profile queries & DM alerts | `MTI...` |
| `TEAA_OWNER_ID` | Discord User ID of Teaa~ Owner receiving DM alerts | `100000000000000004` |
| `SUPABASE_URL` | Supabase Project URL | `https://xyz.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Service Role Key for direct DB access | `eyJhb...` |
| `TEAA_WORKER_SECRET` | Dedicated secret token for HTTP invocation auth | `teaa-worker-secret-32chars` |
| `TEAA_API_URL` | (Optional) Local Fastify API URL for optional local sync | `https://api.teaa.app` |

---

## 4. Cost Safety & Free-Tier Plan Limits

- **Supabase Free Tier:** Includes **500,000 Edge Function invocations/month** and 500 MB database storage.
- **Hourly Cron Consumption:** 24 invocations/day × 30 days = **720 invocations/month** (< 0.15% of free tier allowance).
- **Monthly Cost:** **$0.00 / month (100% Free)**.
- **Cost Guarantee:** No paid compute or subscriptions required.

---

## 5. Exact Deployment Steps

### Step 1: Install & Login Supabase CLI
```bash
npm install -g supabase
supabase login
supabase link --project-ref <your-supabase-project-id>
```

### Step 2: Apply Supabase Migration
```bash
supabase db push
```

### Step 3: Deploy Profile Watcher Edge Function
```bash
supabase functions deploy profile-watcher --no-verify-jwt --workdir cloud-worker
```

### Step 4: Set Function Secrets
```bash
supabase secrets set DISCORD_TOKEN="<your_discord_bot_token>"
supabase secrets set TEAA_OWNER_ID="<your_owner_user_id>"
supabase secrets set SUPABASE_URL="https://<your-project-ref>.supabase.co"
supabase secrets set SUPABASE_SERVICE_ROLE_KEY="<your_service_role_key>"
supabase secrets set TEAA_WORKER_SECRET="<your_dedicated_worker_secret>"
```

### Step 5: Schedule Cron Trigger in Supabase SQL Editor
```sql
select cron.schedule(
  'profile-watcher-hourly-check',
  '0 * * * *', -- Every hour
  $$
  select net.http_post(
    url := 'https://<your-project-ref>.supabase.co/functions/v1/profile-watcher',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer <your_dedicated_worker_secret>"}'::jsonb
  );
  $$
);
```

---

## 6. Deployment Boundaries & Standby Status

- **Implementation Complete:** All cloud worker code, Supabase SQL migration, Fastify API endpoints, dedicated secrets, and dashboard health UI are fully implemented and verified.
- **Standby Mode:** The cloud worker code in `cloud-worker/profile-watcher/index.ts` remains in standby mode until you perform `supabase functions deploy` and link your Supabase account.
- **Independent Operation:** Once deployed, the cloud worker operates 24/7 without needing the local PC, local bot, or local dashboard to be powered on.
