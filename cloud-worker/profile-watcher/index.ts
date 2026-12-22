/**
 * Teaa~ Profile Watcher — Autonomous Cloud Worker (100% Cloud Independent)
 *
 * Operates independently of local PC / local bot / local API server.
 * Interacts directly with Supabase Postgres REST API & Discord REST API.
 *
 * Environment Variables required:
 * - DISCORD_TOKEN: Discord Bot token used to query REST API for profile data.
 * - TEAA_OWNER_ID: Discord User ID of Teaa~ Owner receiving DM alerts.
 * - SUPABASE_URL: Supabase Project URL (e.g. https://xyz.supabase.co).
 * - SUPABASE_SERVICE_ROLE_KEY: Supabase Service Role Key for database access.
 * - TEAA_WORKER_SECRET: Dedicated worker secret token for HTTP invocation auth.
 * - TEAA_API_URL: (Optional) Base URL of local Teaa~ Fastify API for optional local sync.
 */

export interface ProfileWatcherTarget {
  user_id: string;
  username: string | null;
  enabled: boolean;
  added_by: string;
  last_check_at: string | null;
  created_at: string;
}

export interface ProfileWatcherSnapshot {
  id: number;
  user_id: string;
  global_username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  server_nickname: string | null;
  server_avatar_url: string | null;
  captured_at: string;
}

export interface DiscordUserProfile {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  discriminator: string;
}

export interface ProfileDiff {
  field: string;
  prev: string;
  current: string;
}

/**
 * Executes a Discord REST API request with automatic HTTP 429 rate limit backoff.
 */
async function fetchDiscordRest<T>(
  endpoint: string,
  token: string,
  init?: RequestInit,
  retries = 3
): Promise<T | null> {
  const url = `https://discord.com/api/v10${endpoint}`;
  for (let attempt = 0; attempt < retries; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {})
      }
    });

    if (res.status === 429) {
      const retryAfterHeader = res.headers.get('Retry-After');
      const waitMs = retryAfterHeader ? Math.ceil(Number(retryAfterHeader) * 1000) + 200 : 2000 * Math.pow(2, attempt);
      console.warn(`[Profile Watcher Cloud] Discord API 429 Rate-Limited. Waiting ${waitMs}ms (attempt ${attempt + 1}/${retries})...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    if (res.status === 404 || res.status === 403) {
      console.warn(`[Profile Watcher Cloud] Discord User ${endpoint} returned HTTP ${res.status} (user deleted or inaccessible).`);
      return null;
    }

    if (!res.ok) {
      console.warn(`[Profile Watcher Cloud] Discord API HTTP ${res.status} on ${endpoint}: ${await res.text().catch(() => '')}`);
      return null;
    }

    return (await res.json()) as T;
  }
  return null;
}

/**
 * Direct Supabase Database REST API Helper (100% Local-API Independent)
 */
class SupabaseRestStore {
  constructor(
    private readonly url: string,
    private readonly serviceKey: string
  ) {}

  private headers() {
    return {
      apikey: this.serviceKey,
      Authorization: `Bearer ${this.serviceKey}`,
      'Content-Type': 'application/json'
    };
  }

  async getActiveTargets(): Promise<ProfileWatcherTarget[]> {
    const res = await fetch(`${this.url}/rest/v1/profile_watcher_targets?select=*&enabled=eq.true`, {
      headers: this.headers()
    });
    if (!res.ok) {
      throw new Error(`Supabase query profile_watcher_targets failed: HTTP ${res.status}`);
    }
    return (await res.json()) as ProfileWatcherTarget[];
  }

  async getLatestSnapshot(userId: string): Promise<ProfileWatcherSnapshot | null> {
    const res = await fetch(
      `${this.url}/rest/v1/profile_watcher_snapshots?user_id=eq.${userId}&order=id.desc&limit=1`,
      { headers: this.headers() }
    );
    if (!res.ok) return null;
    const list = (await res.json()) as ProfileWatcherSnapshot[];
    return list[0] ?? null;
  }

  async recordSnapshot(snapshot: {
    user_id: string;
    global_username?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
    server_nickname?: string | null;
    server_avatar_url?: string | null;
  }): Promise<ProfileWatcherSnapshot | null> {
    const now = new Date().toISOString();
    const payload = {
      user_id: snapshot.user_id,
      global_username: snapshot.global_username ?? null,
      display_name: snapshot.display_name ?? null,
      avatar_url: snapshot.avatar_url ?? null,
      server_nickname: snapshot.server_nickname ?? null,
      server_avatar_url: snapshot.server_avatar_url ?? null,
      captured_at: now
    };

    const res = await fetch(`${this.url}/rest/v1/profile_watcher_snapshots`, {
      method: 'POST',
      headers: { ...this.headers(), Prefer: 'return=representation' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) return null;
    const list = (await res.json()) as ProfileWatcherSnapshot[];

    // Update target last_check_at
    await fetch(`${this.url}/rest/v1/profile_watcher_targets?user_id=eq.${snapshot.user_id}`, {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify({ last_check_at: now, updated_at: now })
    }).catch(() => undefined);

    return list[0] ?? null;
  }

  async recordWorkerHealth(health: {
    worker_id: string;
    status: 'healthy' | 'degraded' | 'offline';
    checked_count: number;
    diffs_detected: number;
    last_error?: string | null;
  }): Promise<boolean> {
    const now = new Date().toISOString();
    const payload = {
      id: 1,
      worker_id: health.worker_id,
      status: health.status,
      checked_count: health.checked_count,
      diffs_detected: health.diffs_detected,
      last_check_at: now,
      last_error: health.last_error ?? null,
      updated_at: now
    };

    const res = await fetch(`${this.url}/rest/v1/profile_watcher_worker_health`, {
      method: 'POST',
      headers: { ...this.headers(), Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify(payload)
    });
    return res.ok;
  }

  async getWorkerHealth(): Promise<{
    worker_id: string;
    status: 'healthy' | 'degraded' | 'offline';
    checked_count: number;
    diffs_detected: number;
    last_check_at: string | null;
    last_error: string | null;
    updated_at: string;
  } | null> {
    const res = await fetch(`${this.url}/rest/v1/profile_watcher_worker_health?id=eq.1`, {
      headers: this.headers()
    });
    if (!res.ok) return null;
    const list = (await res.json()) as any[];
    return list[0] ?? null;
  }

  async acquireLock(workerId: string, leaseSeconds = 300): Promise<{ acquired: boolean; lock_token: string; reason: string }> {
    const res = await fetch(`${this.url}/rest/v1/rpc/profile_watcher_acquire_lock`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ p_worker_id: workerId, p_lease_seconds: leaseSeconds })
    });

    if (!res.ok) {
      return { acquired: true, lock_token: 'fallback-token', reason: 'RPC not available' };
    }

    const list = (await res.json()) as Array<{ acquired: boolean; lock_token: string; reason: string }>;
    return list[0] ?? { acquired: true, lock_token: 'fallback-token', reason: 'Empty response' };
  }

  async releaseLock(lockToken: string): Promise<boolean> {
    if (!lockToken || lockToken === 'fallback-token') return true;
    const res = await fetch(`${this.url}/rest/v1/rpc/profile_watcher_release_lock`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ p_lock_token: lockToken })
    });
    return res.ok;
  }
}

/**
 * Main Autonomous Cloud Profile Watcher Execution Engine
 */
export async function runCloudProfileWatcher(env: {
  discordToken: string;
  ownerId: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
  apiUrl?: string;
  workerSecret?: string;
  forceScan?: boolean;
}): Promise<{ ok: boolean; checkedCount: number; diffsDetected: number; error?: string }> {
  const workerId = `worker-${Math.random().toString(36).substring(2, 9)}`;
  let lockToken: string | null = null;
  let checkedCount = 0;
  let diffsDetected = 0;

  try {
    const store = new SupabaseRestStore(env.supabaseUrl, env.supabaseServiceKey);

    // 0. Atomic PostgreSQL Lease Lock Acquisition
    if (!env.forceScan) {
      const lockResult = await store.acquireLock(workerId, 300);
      if (!lockResult.acquired) {
        console.warn(`[Profile Watcher Cloud] Overlapping scan prevented atomically (${lockResult.reason}).`);
        return { ok: true, checkedCount: 0, diffsDetected: 0 };
      }
      lockToken = lockResult.lock_token;
    }

    // 1. Fetch active monitoring targets directly from Supabase (100% local-PC independent)
    const targets = await store.getActiveTargets();

    // 2. Iterate and check current Discord profile state for each target
    for (const target of targets) {
      checkedCount++;
      const user = await fetchDiscordRest<DiscordUserProfile>(`/users/${target.user_id}`, env.discordToken);
      if (!user) continue;

      const currentGlobalUsername = user.username;
      const currentDisplayName = user.global_name ?? user.username;
      const currentAvatarUrl = user.avatar
        ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=1024`
        : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(user.id) >> 22n) % 5}.png`;

      const latest = await store.getLatestSnapshot(target.user_id);

      if (!latest) {
        // Initial baseline snapshot recording
        await store.recordSnapshot({
          user_id: user.id,
          global_username: currentGlobalUsername,
          display_name: currentDisplayName,
          avatar_url: currentAvatarUrl
        });
        continue;
      }

      // 3. Diff current state against previous stored snapshot
      const diffs: ProfileDiff[] = [];
      if (latest.global_username !== currentGlobalUsername) {
        diffs.push({ field: 'Global Username', prev: latest.global_username ?? 'None', current: currentGlobalUsername });
      }
      if (latest.display_name !== currentDisplayName) {
        diffs.push({ field: 'Global Display Name', prev: latest.display_name ?? 'None', current: currentDisplayName });
      }
      if (latest.avatar_url !== currentAvatarUrl) {
        diffs.push({ field: 'Global Avatar', prev: latest.avatar_url ?? 'None', current: currentAvatarUrl });
      }

      if (diffs.length > 0) {
        diffsDetected++;

        // Record new snapshot in Supabase
        await store.recordSnapshot({
          user_id: user.id,
          global_username: currentGlobalUsername,
          display_name: currentDisplayName,
          avatar_url: currentAvatarUrl
        });

        // 4. Send Owner Private Alert DM directly via Discord REST API
        if (env.ownerId) {
          const dmChannel = await fetchDiscordRest<{ id: string }>('/users/@me/channels', env.discordToken, {
            method: 'POST',
            body: JSON.stringify({ recipient_id: env.ownerId })
          });

          if (dmChannel?.id) {
            const fields = diffs.map((d) => ({
              name: `Changed: ${d.field}`,
              value: `• **Before:** ${d.prev}\n• **After:** ${d.current}`,
              inline: false
            }));

            const embed = {
              color: 0xb9a1d6,
              title: 'Teaa~ · Profile Watcher Alert (Cloud Worker)',
              description: `A watched Discord profile change was detected for <@${user.id}> (**${user.username}**).`,
              fields: [
                { name: 'User ID', value: `\`${user.id}\``, inline: true },
                { name: 'Detected', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true },
                ...fields
              ],
              footer: { text: 'Teaa~ Always-On Cloud Worker • 100% PC-Independent Profile Monitoring' },
              timestamp: new Date().toISOString()
            };

            await fetchDiscordRest(`/channels/${dmChannel.id}/messages`, env.discordToken, {
              method: 'POST',
              body: JSON.stringify({ embeds: [embed] })
            });
          }
        }
      }
    }

    // 5. Record health heartbeat directly in Supabase
    await store.recordWorkerHealth({
      worker_id: 'supabase-cloud-worker-v2',
      status: 'healthy',
      checked_count: checkedCount,
      diffs_detected: diffsDetected,
      last_error: null
    });

    // 6. Optional local API sync heartbeat (if local API is configured and online)
    if (env.apiUrl && env.workerSecret) {
      await fetch(`${env.apiUrl}/api/security/profile-watcher/worker/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sonora-worker-secret': env.workerSecret
        },
        body: JSON.stringify({
          workerId: 'supabase-cloud-worker-v2',
          status: 'healthy',
          checkedCount,
          diffsDetected,
          lastError: null
        })
      }).catch(() => undefined); // Silently catch network errors if local PC is powered off!
    }

    return { ok: true, checkedCount, diffsDetected };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error(`[Profile Watcher Cloud Error] ${errorMsg}`);

    if (env.supabaseUrl && env.supabaseServiceKey) {
      const store = new SupabaseRestStore(env.supabaseUrl, env.supabaseServiceKey);
      await store.recordWorkerHealth({
        worker_id: 'supabase-cloud-worker-v2',
        status: 'degraded',
        checked_count: checkedCount,
        diffs_detected: diffsDetected,
        last_error: errorMsg
      }).catch(() => undefined);
    }

    return { ok: false, checkedCount, diffsDetected, error: errorMsg };
  } finally {
    if (lockToken && env.supabaseUrl && env.supabaseServiceKey) {
      const store = new SupabaseRestStore(env.supabaseUrl, env.supabaseServiceKey);
      await store.releaseLock(lockToken).catch(() => undefined);
    }
  }
}

// Deno / Supabase Edge Functions Entrypoint
if (typeof Deno !== 'undefined') {
  Deno.serve(async (req) => {
    const discordToken = Deno.env.get('DISCORD_TOKEN') ?? '';
    const ownerId = Deno.env.get('TEAA_OWNER_ID') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const apiUrl = Deno.env.get('TEAA_API_URL') ?? undefined;
    const workerSecret = Deno.env.get('TEAA_WORKER_SECRET') ?? undefined;

    if (!discordToken || !supabaseUrl || !supabaseServiceKey) {
      return new Response(
        JSON.stringify({
          error: 'Missing DISCORD_TOKEN, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY env variables.'
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (workerSecret && authHeader !== `Bearer ${workerSecret}`) {
      return new Response(JSON.stringify({ error: 'Unauthorized worker invocation secret.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const result = await runCloudProfileWatcher({
      discordToken,
      ownerId,
      supabaseUrl,
      supabaseServiceKey,
      apiUrl,
      workerSecret
    });

    return new Response(JSON.stringify(result), {
      status: result.ok ? 200 : 500,
      headers: { 'Content-Type': 'application/json' }
    });
  });
}
