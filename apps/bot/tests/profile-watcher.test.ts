import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { ProfileWatcherService, type ProfileWatcherRepo } from '../src/expansion/profile-watcher.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: '100000000000000004',
  ALLOWED_USER_IDS: '100000000000000004',
  ALLOWED_GUILD_IDS: '100000000000000000',
  COMMAND_PREFIX: '$'
});

class MockProfileWatcherRepo implements ProfileWatcherRepo {
  public targets = [
    {
      userId: '100000000000000001',
      username: 'TargetUser',
      enabled: true,
      addedBy: '100000000000000004',
      lastCheckAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  public snapshots: Array<{
    id: number;
    userId: string;
    globalUsername: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    serverNickname: string | null;
    serverAvatarUrl: string | null;
    capturedAt: string;
  }> = [];

  listTargets() {
    return this.targets;
  }

  getLatestSnapshot(userId: string) {
    const list = this.snapshots.filter((s) => s.userId === userId);
    return list.length > 0 ? list[list.length - 1]! : null;
  }

  recordSnapshot(input: {
    userId: string;
    globalUsername?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    serverNickname?: string | null;
    serverAvatarUrl?: string | null;
  }) {
    const record = {
      id: this.snapshots.length + 1,
      userId: input.userId,
      globalUsername: input.globalUsername ?? null,
      displayName: input.displayName ?? null,
      avatarUrl: input.avatarUrl ?? null,
      serverNickname: input.serverNickname ?? null,
      serverAvatarUrl: input.serverAvatarUrl ?? null,
      capturedAt: new Date().toISOString()
    };
    this.snapshots.push(record);
    return record;
  }
}

function makeMockDiscordClient(userData: {
  id: string;
  username: string;
  globalName?: string | null;
  avatarUrl?: string;
  nickname?: string | null;
}) {
  const sentDms: Array<any> = [];

  const targetUser = {
    id: userData.id,
    username: userData.username,
    globalName: userData.globalName ?? userData.username,
    displayAvatarURL: () => userData.avatarUrl ?? 'https://cdn.discordapp.com/avatars/target.png'
  };

  const ownerUser = {
    id: '100000000000000004',
    username: 'OwnerUser',
    send: vi.fn(async (payload) => {
      sentDms.push(payload);
      return {};
    })
  };

  const member = {
    id: userData.id,
    user: targetUser,
    nickname: userData.nickname ?? null,
    avatar: null,
    avatarURL: () => null
  };

  const guild = {
    id: '100000000000000000',
    name: 'Teaa Server',
    members: {
      fetch: async (id: string) => (id === userData.id ? member : null)
    }
  };

  const client = {
    users: {
      fetch: async (id: string) => {
        if (id === userData.id) return targetUser;
        if (id === '100000000000000004') return ownerUser;
        return null;
      }
    },
    guilds: {
      cache: new Map([[guild.id, guild]])
    }
  } as any;

  return { client, ownerUser, sentDms };
}

describe('Profile Watcher Cloud Worker & Snapshot Diffing', () => {
  it('creates initial baseline snapshot on first check without sending alerts', async () => {
    const repo = new MockProfileWatcherRepo();
    const { client, sentDms } = makeMockDiscordClient({
      id: '100000000000000001',
      username: 'InitialUsername',
      globalName: 'InitialDisplay'
    });

    const service = new ProfileWatcherService(client, repo as any, TEST_CONFIG);
    const result = await service.runCheck();

    expect(result.checkedCount).toBe(1);
    expect(result.diffsDetected).toBe(0);
    expect(repo.snapshots.length).toBe(1);
    expect(repo.snapshots[0]!.globalUsername).toBe('InitialUsername');
    expect(sentDms.length).toBe(0);
  });

  it('detects no diffs on subsequent unchanged check (idempotent no-op)', async () => {
    const repo = new MockProfileWatcherRepo();
    const { client, sentDms } = makeMockDiscordClient({
      id: '100000000000000001',
      username: 'SameUser',
      globalName: 'SameDisplay'
    });

    const service = new ProfileWatcherService(client, repo as any, TEST_CONFIG);

    await service.runCheck();
    expect(repo.snapshots.length).toBe(1);

    const secondResult = await service.runCheck();
    expect(secondResult.checkedCount).toBe(1);
    expect(secondResult.diffsDetected).toBe(0);
    expect(repo.snapshots.length).toBe(1);
    expect(sentDms.length).toBe(0);
  });

  it('detects username/display name/nickname changes and sends owner DM alert', async () => {
    const repo = new MockProfileWatcherRepo();
    const { client } = makeMockDiscordClient({
      id: '100000000000000001',
      username: 'OldUsername',
      globalName: 'OldDisplay',
      nickname: 'OldNick'
    });

    const service = new ProfileWatcherService(client, repo as any, TEST_CONFIG);

    await service.runCheck();
    expect(repo.snapshots.length).toBe(1);

    const updatedClientData = makeMockDiscordClient({
      id: '100000000000000001',
      username: 'NewUsername',
      globalName: 'NewDisplay',
      nickname: 'NewNick'
    });

    const updatedService = new ProfileWatcherService(
      updatedClientData.client,
      repo as any,
      TEST_CONFIG
    );

    const result = await updatedService.runCheck();
    expect(result.checkedCount).toBe(1);
    expect(result.diffsDetected).toBe(1);
    expect(repo.snapshots.length).toBe(2);
    expect(updatedClientData.sentDms.length).toBe(1);

    const embed = updatedClientData.sentDms[0].embeds[0].data;
    expect(embed.title).toContain('Profile Watcher Alert');
    expect(embed.description).toContain('100000000000000001');
  });

  it('recovers safely after service restart using stored snapshot history', async () => {
    const repo = new MockProfileWatcherRepo();
    repo.snapshots.push({
      id: 1,
      userId: '100000000000000001',
      globalUsername: 'PreRestartUser',
      displayName: 'PreRestartDisplay',
      avatarUrl: 'https://cdn.discordapp.com/avatars/target.png',
      serverNickname: 'PreRestartNick',
      serverAvatarUrl: null,
      capturedAt: new Date(Date.now() - 3600000).toISOString()
    });

    const { client, sentDms } = makeMockDiscordClient({
      id: '100000000000000001',
      username: 'PreRestartUser',
      globalName: 'PreRestartDisplay',
      nickname: 'PreRestartNick'
    });

    const service = new ProfileWatcherService(client, repo as any, TEST_CONFIG);
    const result = await service.runCheck();

    expect(result.checkedCount).toBe(1);
    expect(result.diffsDetected).toBe(0);
    expect(sentDms.length).toBe(0);
  });
});
