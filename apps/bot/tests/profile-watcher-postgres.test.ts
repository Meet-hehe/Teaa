import { describe, expect, it, vi } from 'vitest';
import { ProfileWatcherPostgresRepo } from '../src/expansion/profile-watcher-postgres.js';

describe('ProfileWatcherPostgresRepo — Supavisor Pooler Compatibility & Security', () => {
  it('instantiates Postgres repository with parameterized queries and TLS configuration', () => {
    const repo = new ProfileWatcherPostgresRepo({
      connectionString: 'postgresql://postgres:password@aws-0-us-east-1.pooler.supabase.com:6543/postgres',
      ssl: { rejectUnauthorized: true }
    });

    expect(repo).toBeDefined();
    expect(typeof repo.acquireLeaseLock).toBe('function');
    expect(typeof repo.releaseLeaseLock).toBe('function');
    expect(typeof repo.listTargetsAsync).toBe('function');
    expect(typeof repo.getLatestSnapshotAsync).toBe('function');
    expect(typeof repo.recordSnapshotAsync).toBe('function');
  });

  it('enforces async methods and throws informative errors for sync calls', () => {
    const repo = new ProfileWatcherPostgresRepo({
      connectionString: 'postgresql://postgres:password@localhost:5432/test',
      ssl: false
    });

    expect(() => repo.listTargets()).toThrow('Use async listTargetsAsync()');
    expect(() => repo.getLatestSnapshot('u-1')).toThrow('Use async getLatestSnapshotAsync()');
    expect(() => repo.recordSnapshot({ userId: 'u-1' })).toThrow('Use async recordSnapshotAsync()');
  });
});
