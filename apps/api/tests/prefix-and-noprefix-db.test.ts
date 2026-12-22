import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COMMAND_PREFIX, validateCustomPrefix } from '@sonora/shared';
import { SonoraDatabase } from '../src/db/database.js';
import { ApprovedUserRepository, NoPrefixRepository, ServerRepository } from '../src/db/repositories.js';

describe('Custom Server Prefix & No-Prefix Grants Persistence (Migration v3)', () => {
  it('validates custom prefixes and rejects whitespace, slashes, mentions, empty, or unsafe inputs', () => {
    for (const valid of ['$', '!', '.', '?', 's!', 'music!', '~', '-']) {
      expect(validateCustomPrefix(valid), valid).toEqual({ ok: true, prefix: valid });
    }
    for (const invalid of ['', ' ', '! ', 'a b', '/play', '@bot', '#chan', '<@1', 'waytoolongprefix', 'music', '`']) {
      expect(validateCustomPrefix(invalid).ok, `Expected "${invalid}" to be invalid`).toBe(false);
    }
  });

  it('isolates custom prefixes across servers, resets to $, and survives SQLite restart', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonora-prefix-db-'));
    const dbPath = path.join(tempDir, 'sonora-prefix.db');

    let db1: SonoraDatabase | null = null;
    let db2: SonoraDatabase | null = null;
    try {
      db1 = new SonoraDatabase(dbPath);
      expect(db1.getMigrationVersion()).toBeGreaterThanOrEqual(12);
      const servers1 = new ServerRepository(db1.db);

      servers1.ensureServer('guild-a', 'Studio A');
      servers1.ensureServer('guild-b', 'Studio B');
      expect(servers1.getGuildPrefix('guild-a')).toBe(DEFAULT_COMMAND_PREFIX);
      expect(servers1.getGuildPrefix('guild-b')).toBe(DEFAULT_COMMAND_PREFIX);

      servers1.setGuildPrefix('guild-a', 'Studio A', '!');
      servers1.setGuildPrefix('guild-b', 'Studio B', 's!');
      expect(servers1.getGuildPrefix('guild-a')).toBe('!');
      expect(servers1.getGuildPrefix('guild-b')).toBe('s!');

      // Reset guild-a without disturbing guild-b
      servers1.setGuildPrefix('guild-a', 'Studio A', DEFAULT_COMMAND_PREFIX);
      expect(servers1.getGuildPrefix('guild-a')).toBe('$');
      expect(servers1.getGuildPrefix('guild-b')).toBe('s!');
      db1.close();
      db1 = null;

      // Re-open database from disk to verify persistence after restart
      db2 = new SonoraDatabase(dbPath);
      const servers2 = new ServerRepository(db2.db);
      expect(servers2.getGuildPrefix('guild-a')).toBe('$');
      expect(servers2.getGuildPrefix('guild-b')).toBe('s!');
      db2.close();
      db2 = null;
    } finally {
      db1?.close();
      db2?.close();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('persists guild-scoped and global no-prefix grants with clean revocation and isolation', () => {
    const db = new SonoraDatabase(':memory:');
    try {
      const repo = new NoPrefixRepository(db.db);

      // Guild-scoped grant applies only to guild-a
      repo.grantAccess({
        guildId: 'guild-a',
        userId: 'friend-1',
        username: 'FriendOne',
        grantedBy: 'owner-1',
        note: 'DJ privileges'
      });
      expect(repo.hasAccess('guild-a', 'friend-1')).toBe(true);
      expect(repo.hasAccess('guild-b', 'friend-1')).toBe(false);

      // Global grant applies across servers
      repo.grantAccess({
        guildId: '*',
        userId: 'owner-1',
        username: 'Owner',
        grantedBy: 'owner-1',
        note: 'Global owner access'
      });
      expect(repo.hasAccess('guild-a', 'owner-1')).toBe(true);
      expect(repo.hasAccess('guild-b', 'owner-1')).toBe(true);

      // List returns both guild-a and global grants
      expect(repo.listGrants('guild-a')).toHaveLength(2);
      expect(repo.listGrants('guild-b').map((g) => g.userId)).toEqual(['owner-1']);

      // Revoke friend-1 in guild-a takes effect immediately
      expect(repo.revokeAccess('guild-a', 'friend-1')).toBe(true);
      expect(repo.hasAccess('guild-a', 'friend-1')).toBe(false);
    } finally {
      db.close();
    }
  });

  it('persists approved users across SQLite restarts separately from no-prefix grants', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teaa-approved-users-'));
    const dbPath = path.join(tempDir, 'teaa.db');

    let db1: SonoraDatabase | null = null;
    let db2: SonoraDatabase | null = null;
    try {
      db1 = new SonoraDatabase(dbPath);
      expect(db1.getMigrationVersion()).toBeGreaterThanOrEqual(12);
      const access1 = new ApprovedUserRepository(db1.db);
      const noPrefix1 = new NoPrefixRepository(db1.db);

      access1.addUser({
        guildId: 'guild-a',
        userId: 'second-account',
        username: 'AltAccount',
        addedBy: 'owner-1',
        note: 'Second Discord account'
      });
      access1.addUser({
        guildId: '*',
        userId: 'trusted-friend',
        username: 'TrustedFriend',
        addedBy: 'owner-1',
        note: 'Global friend access'
      });

      expect(access1.hasAccess('guild-a', 'second-account')).toBe(true);
      expect(access1.hasAccess('guild-b', 'second-account')).toBe(false);
      expect(access1.hasAccess('guild-a', 'trusted-friend')).toBe(true);
      expect(access1.hasAccess('guild-b', 'trusted-friend')).toBe(true);
      // Separate from no-prefix
      expect(noPrefix1.hasAccess('guild-a', 'second-account')).toBe(false);
      expect(noPrefix1.hasAccess('guild-a', 'trusted-friend')).toBe(false);
      db1.close();
      db1 = null;

      db2 = new SonoraDatabase(dbPath);
      const access2 = new ApprovedUserRepository(db2.db);
      expect(access2.listEffectiveUserIds('guild-a')).toEqual(
        expect.arrayContaining(['second-account', 'trusted-friend'])
      );
      expect(access2.listEffectiveUserIds('guild-b')).toEqual(['trusted-friend']);

      expect(access2.removeUser('guild-a', 'second-account')).toBe(true);
      expect(access2.hasAccess('guild-a', 'second-account')).toBe(false);
      db2.close();
      db2 = null;
    } finally {
      db1?.close();
      db2?.close();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
