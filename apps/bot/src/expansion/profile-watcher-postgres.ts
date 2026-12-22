import pg from 'pg';
import { sanitizeErrorMessage } from '@sonora/shared';
import type { CloudLeaseLockRepo } from './profile-watcher-cloud.js';
import type {
  ProfileWatcherRepo,
  ProfileWatcherSnapshotRecord,
  ProfileWatcherTargetRecord
} from './profile-watcher.js';

const { Pool } = pg;

export interface PostgresRepoOptions {
  connectionString: string;
  ssl?: boolean | object;
  poolSize?: number;
}

/**
 * Shared PostgreSQL repository for Profile Watcher data persistence.
 * Compatible with Supabase connection poolers (Supavisor) via atomic database lease locking.
 */
export class ProfileWatcherPostgresRepo implements ProfileWatcherRepo, CloudLeaseLockRepo {
  private readonly pool: pg.Pool;

  constructor(options: PostgresRepoOptions) {
    this.pool = new Pool({
      connectionString: options.connectionString,
      ssl:
        options.ssl ??
        (process.env.NODE_ENV === 'test'
          ? false
          : { rejectUnauthorized: true }),
      max: options.poolSize ?? 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000
    });
  }

  async close(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }

  /**
   * Initializes DDL tables and indexes if missing.
   */
  async initializeSchema(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(`
        CREATE TABLE IF NOT EXISTS profile_watcher_targets (
          user_id VARCHAR(32) PRIMARY KEY,
          username VARCHAR(255),
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          added_by VARCHAR(32) NOT NULL,
          last_check_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS profile_watcher_snapshots (
          id BIGSERIAL PRIMARY KEY,
          user_id VARCHAR(32) NOT NULL REFERENCES profile_watcher_targets(user_id) ON DELETE CASCADE,
          global_username VARCHAR(255),
          display_name VARCHAR(255),
          avatar_url TEXT,
          server_nickname VARCHAR(255),
          server_avatar_url TEXT,
          captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pw_snapshots_user_time ON profile_watcher_snapshots(user_id, captured_at DESC);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS profile_watcher_lease_lock (
          lock_key VARCHAR(64) PRIMARY KEY,
          worker_id VARCHAR(128) NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS profile_watcher_worker_health (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          worker_id VARCHAR(128) NOT NULL,
          status VARCHAR(64) NOT NULL,
          checked_count INTEGER NOT NULL DEFAULT 0,
          diffs_detected INTEGER NOT NULL DEFAULT 0,
          last_check_at TIMESTAMPTZ,
          last_error TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw new Error(`Failed to initialize PostgreSQL schema: ${sanitizeErrorMessage(err)}`);
    } finally {
      client.release();
    }
  }

  /**
   * Atomic database lease lock acquisition compatible with transaction poolers.
   */
  async acquireLeaseLock(workerId: string, lockKey: string, ttlMs: number): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
      const res = await client.query(
        `
        INSERT INTO profile_watcher_lease_lock (lock_key, worker_id, expires_at, updated_at)
        VALUES ($1, $2, NOW() + ($3 || ' seconds')::INTERVAL, NOW())
        ON CONFLICT (lock_key) DO UPDATE
        SET worker_id = EXCLUDED.worker_id,
            expires_at = EXCLUDED.expires_at,
            updated_at = NOW()
        WHERE profile_watcher_lease_lock.expires_at < NOW()
        RETURNING lock_key;
        `,
        [lockKey, workerId, ttlSeconds]
      );
      return res.rowCount !== null && res.rowCount > 0;
    } catch (err) {
      console.warn(`[Profile Watcher Postgres] Failed to acquire lease lock: ${sanitizeErrorMessage(err)}`);
      return false;
    } finally {
      client.release();
    }
  }

  async releaseLeaseLock(workerId: string, lockKey: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      const res = await client.query(
        `DELETE FROM profile_watcher_lease_lock WHERE lock_key = $1 AND worker_id = $2`,
        [lockKey, workerId]
      );
      return res.rowCount !== null && res.rowCount > 0;
    } finally {
      client.release();
    }
  }

  listTargets(): ProfileWatcherTargetRecord[] {
    throw new Error('Use async listTargetsAsync() on ProfileWatcherPostgresRepo');
  }

  async listTargetsAsync(): Promise<ProfileWatcherTargetRecord[]> {
    const res = await this.pool.query(`
      SELECT user_id, username, enabled, added_by, last_check_at, created_at, updated_at
      FROM profile_watcher_targets
      WHERE enabled = TRUE
      ORDER BY created_at ASC
    `);
    return res.rows.map((row: any) => ({
      userId: row.user_id,
      username: row.username,
      enabled: row.enabled,
      addedBy: row.added_by,
      lastCheckAt: row.last_check_at ? new Date(row.last_check_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString()
    }));
  }

  getLatestSnapshot(userId: string): ProfileWatcherSnapshotRecord | null {
    throw new Error('Use async getLatestSnapshotAsync() on ProfileWatcherPostgresRepo');
  }

  async getLatestSnapshotAsync(userId: string): Promise<ProfileWatcherSnapshotRecord | null> {
    const res = await this.pool.query(
      `
      SELECT id, user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at
      FROM profile_watcher_snapshots
      WHERE user_id = $1
      ORDER BY captured_at DESC
      LIMIT 1
      `,
      [userId]
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      id: Number(row.id),
      userId: row.user_id,
      globalUsername: row.global_username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      serverNickname: row.server_nickname,
      serverAvatarUrl: row.server_avatar_url,
      capturedAt: new Date(row.captured_at).toISOString()
    };
  }

  recordSnapshot(input: {
    userId: string;
    globalUsername?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    serverNickname?: string | null;
    serverAvatarUrl?: string | null;
  }): ProfileWatcherSnapshotRecord {
    throw new Error('Use async recordSnapshotAsync() on ProfileWatcherPostgresRepo');
  }

  async recordSnapshotAsync(input: {
    userId: string;
    globalUsername?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    serverNickname?: string | null;
    serverAvatarUrl?: string | null;
  }): Promise<ProfileWatcherSnapshotRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const res = await client.query(
        `
        INSERT INTO profile_watcher_snapshots (user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        RETURNING id, user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at
        `,
        [
          input.userId,
          input.globalUsername ?? null,
          input.displayName ?? null,
          input.avatarUrl ?? null,
          input.serverNickname ?? null,
          input.serverAvatarUrl ?? null
        ]
      );

      await client.query(
        `UPDATE profile_watcher_targets SET last_check_at = NOW(), updated_at = NOW() WHERE user_id = $1`,
        [input.userId]
      );

      await client.query('COMMIT');
      const row = res.rows[0];
      return {
        id: Number(row.id),
        userId: row.user_id,
        globalUsername: row.global_username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        serverNickname: row.server_nickname,
        serverAvatarUrl: row.server_avatar_url,
        capturedAt: new Date(row.captured_at).toISOString()
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
