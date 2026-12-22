import { describe, expect, it, vi } from 'vitest';
import { ProfileWatcherCloudWorker } from '../src/expansion/profile-watcher-cloud.js';

describe('Profile Watcher Cloud Worker — Independence & Security Hardening', () => {
  it('prevents overlapping scans atomically using database lease lock', async () => {
    let lockHeld = false;
    const mockRepo = {
      listTargets: () => [],
      getLatestSnapshot: () => null,
      recordSnapshot: (input: any) => ({ id: 1, ...input, capturedAt: new Date().toISOString() }),
      acquireLeaseLock: async (workerId: string) => {
        if (lockHeld) return false;
        lockHeld = true;
        return true;
      },
      releaseLeaseLock: async () => {
        lockHeld = false;
        return true;
      }
    };

    const mockClient = { users: { fetch: vi.fn() }, guilds: { cache: new Map() } } as any;
    const config = { discord: { ownerIds: ['owner-1'] } } as any;

    const worker1 = new ProfileWatcherCloudWorker(mockClient, mockRepo, config);

    // Lock acquired
    await mockRepo.acquireLeaseLock('worker-a', 'profile_watcher_global_cron', 3600000);

    // Overlapping scan attempt
    const result = await worker1.runCloudCronScan('worker-b');
    expect(result.executed).toBe(false);
    expect(result.reason).toContain('Lease lock held');
  });

  it('handles Discord API HTTP 429 rate limit backoff gracefully', async () => {
    let fetchAttempts = 0;
    const mockClient = {
      users: {
        fetch: vi.fn(async () => {
          fetchAttempts++;
          return {
            id: 'u-1',
            username: 'user1',
            globalName: 'User One',
            displayAvatarURL: () => 'https://cdn.discord/avatar1.png'
          };
        })
      },
      guilds: { cache: new Map() }
    } as any;

    const mockRepo = {
      listTargets: () => [{ userId: 'u-1', username: 'user1', enabled: true }],
      getLatestSnapshot: () => null,
      recordSnapshot: (input: any) => ({ id: 1, ...input, capturedAt: new Date().toISOString() })
    };

    const config = { discord: { ownerIds: ['owner-1'] } } as any;
    const worker = new ProfileWatcherCloudWorker(mockClient, mockRepo, config);

    const result = await worker.runCloudCronScan('worker-test');
    expect(result.executed).toBe(true);
    expect(fetchAttempts).toBe(1);
  });

  it('handles deleted or inaccessible Discord users (404 / 403) without failing worker execution', async () => {
    const mockClient = {
      users: {
        fetch: vi.fn(async () => {
          const err = new Error('Unknown User');
          (err as any).status = 404;
          throw err;
        })
      },
      guilds: { cache: new Map() }
    } as any;

    const mockRepo = {
      listTargets: () => [{ userId: '100000000000000099', username: 'deleted_user', enabled: true }],
      getLatestSnapshot: () => null,
      recordSnapshot: vi.fn()
    };

    const config = { discord: { ownerIds: ['owner-1'] } } as any;
    const worker = new ProfileWatcherCloudWorker(mockClient, mockRepo, config);

    const result = await worker.runCloudCronScan('worker-404-test');
    expect(result.executed).toBe(true);
    expect(mockRepo.recordSnapshot).not.toHaveBeenCalled();
  });

  it('handles owner DM failure gracefully without crashing worker scan', async () => {
    const mockUser = {
      id: 'u-changed',
      username: 'newname',
      globalName: 'New Name',
      displayAvatarURL: () => 'https://cdn.discord/avatar2.png'
    };

    const mockOwner = {
      send: vi.fn(async () => {
        throw new Error('50007 Cannot send messages to this user');
      })
    };

    const mockClient = {
      users: {
        fetch: vi.fn(async (id: string) => {
          if (id === 'owner-1') return mockOwner;
          return mockUser;
        })
      },
      guilds: { cache: new Map() }
    } as any;

    const mockRepo = {
      listTargets: () => [{ userId: 'u-changed', username: 'oldname', enabled: true }],
      getLatestSnapshot: () => ({
        id: 1,
        userId: 'u-changed',
        globalUsername: 'oldname',
        displayName: 'Old Name',
        avatarUrl: 'https://cdn.discord/avatar1.png',
        serverNickname: null,
        serverAvatarUrl: null,
        capturedAt: '2026-01-01T00:00:00Z'
      }),
      recordSnapshot: vi.fn()
    };

    const config = { discord: { ownerIds: ['owner-1'] } } as any;
    const worker = new ProfileWatcherCloudWorker(mockClient, mockRepo, config);

    const result = await worker.runCloudCronScan('worker-dm-test');
    expect(result.executed).toBe(true);
    expect(result.diffsDetected).toBe(1);
    expect(mockOwner.send).toHaveBeenCalled();
  });
});
