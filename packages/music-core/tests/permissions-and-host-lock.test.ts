import { describe, expect, it } from 'vitest';
import {
  HostLockConflictError,
  HostLockManager,
  PERMISSION_ERRORS,
  evaluateAdminPermission,
  evaluateDjPermission,
  evaluatePermission,
  evaluatePlaybackPermission,
  evaluateServerAdminPermission,
  type HostLeaseStore
} from '@sonora/music-core';
import type { HostLease } from '@sonora/shared';

function createMemoryLeaseStore(): HostLeaseStore {
  let latest: HostLease | null = null;
  return {
    getLatestLease: () => latest,
    upsertLease: (lease) => {
      latest = lease;
    }
  };
}

describe('permissions & host locking', () => {
  it('enforces server allowlist and 4-tier PUBLIC -> DJ -> SERVER_ADMIN -> BOT_OWNER permissions', () => {
    const base = {
      ownerIds: ['owner-1'],
      allowedGuildIds: ['guild-allowed'],
      djRoleId: 'role-dj'
    };

    // Unallowlisted server always denied
    expect(evaluatePlaybackPermission({ ...base, userId: 'owner-1', guildId: 'guild-other' }).allowed).toBe(false);

    // PUBLIC playback enabled by default for ordinary server members when DJ-only mode is off
    expect(evaluatePlaybackPermission({ ...base, userId: 'owner-1', guildId: 'guild-allowed' }).role).toBe('owner');
    expect(evaluatePlaybackPermission({ ...base, userId: 'ordinary-member', guildId: 'guild-allowed' })).toMatchObject({
      allowed: true,
      role: 'public',
      level: 'PUBLIC'
    });
    expect(
      evaluatePlaybackPermission({
        ...base,
        userId: 'member-dj',
        guildId: 'guild-allowed',
        userRoleIds: ['role-dj']
      }).role
    ).toBe('dj');

    // DJ-only playback requires configured DJ role, Server Admin, or Bot Owner
    const djOnlyDeny = evaluatePlaybackPermission({
      ...base,
      userId: 'ordinary-member',
      guildId: 'guild-allowed',
      djOnlyPlayback: true
    });
    expect(djOnlyDeny.allowed).toBe(false);
    expect(djOnlyDeny.reason).toBe(PERMISSION_ERRORS.djRequired);

    expect(
      evaluateDjPermission({
        ...base,
        userId: 'member-dj',
        guildId: 'guild-allowed',
        userRoleIds: ['role-dj']
      }).allowed
    ).toBe(true);

    // SERVER_ADMIN blocks ordinary members and DJs, allows server admins and bot owner
    expect(
      evaluateServerAdminPermission({ ...base, userId: 'ordinary-member', guildId: 'guild-allowed' })
    ).toMatchObject({ allowed: false, reason: PERMISSION_ERRORS.serverAdminRequired });
    expect(
      evaluateServerAdminPermission({
        ...base,
        userId: 'server-admin',
        guildId: 'guild-allowed',
        isServerAdmin: true
      }).role
    ).toBe('server_admin');

    // BOT_OWNER blocks ordinary members AND server admins; allows only DISCORD_OWNER_IDS
    expect(evaluateAdminPermission({ ...base, userId: 'ordinary-member', guildId: 'guild-allowed' }).allowed).toBe(false);
    expect(
      evaluatePermission(
        { ...base, userId: 'server-admin', guildId: 'guild-allowed', isServerAdmin: true },
        'BOT_OWNER'
      )
    ).toMatchObject({ allowed: false, reason: PERMISSION_ERRORS.botOwnerRequired });
    expect(evaluateAdminPermission({ ...base, userId: 'owner-1', guildId: 'guild-allowed' }).allowed).toBe(true);
  });

  it('prevents two active hosts simultaneously and supports handover & expiry recovery', () => {
    let currentTime = new Date('2026-12-13T12:00:00.000Z');
    const store = createMemoryLeaseStore();

    const primaryHost = new HostLockManager(
      store,
      { hostId: 'owner-laptop', hostName: 'Owner Laptop', pid: 1001, ttlSeconds: 30 },
      () => currentTime
    );
    const friendHost = new HostLockManager(
      store,
      { hostId: 'friend-pc', hostName: 'Friend PC', pid: 2002, ttlSeconds: 30 },
      () => currentTime
    );

    const lease = primaryHost.acquire();
    expect(lease.status).toBe('active');

    // Friend PC cannot start while Owner Laptop lease is active
    expect(() => friendHost.acquire()).toThrow(HostLockConflictError);

    // Controlled handover releases the lease immediately
    primaryHost.release();
    const friendLease = friendHost.acquire();
    expect(friendLease.hostId).toBe('friend-pc');
    expect(friendLease.status).toBe('active');

    // Simulate crash on Friend PC: after TTL passes, Primary Laptop can recover
    currentTime = new Date('2026-12-13T12:01:00.000Z');
    expect(primaryHost.getStatus().leaseActive).toBe(false);
    const recovered = primaryHost.acquire();
    expect(recovered.hostId).toBe('owner-laptop');
    expect(recovered.status).toBe('active');
  });
});
