import { describe, expect, it, vi } from 'vitest';
import { ActivityType } from 'discord.js';
import { parseConfig, type PlaybackSessionState } from '@sonora/shared';
import { processTextCommand, type PrefixCommandContext } from '../src/prefix-commands.js';
import {
  DiscordPresenceController,
  IDLE_PRESENCE_TEXT,
  selectGlobalPresenceState,
  truncateActivity
} from '../src/presence.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: '100000000000000004',
  ALLOWED_USER_IDS: '100000000000000004',
  ALLOWED_GUILD_IDS: '100000000000000000',
  COMMAND_PREFIX: '$'
});

function makeMockCtx(overrides: Partial<PrefixCommandContext> = {}): {
  ctx: PrefixCommandContext;
  replies: any[];
} {
  const replies: any[] = [];
  const ctx: PrefixCommandContext = {
    content: '$restart',
    authorBot: false,
    userId: '100000000000000004', // Configured Owner ID
    username: 'OwnerUser',
    userTag: 'OwnerUser#0001',
    channelId: 'ch-1',
    guildId: '100000000000000000',
    guildName: 'Teaa Server',
    userRoleIds: [],
    isServerAdmin: false,
    userVoiceChannelId: 'vc-1',
    botVoiceChannelId: 'vc-1',
    reply: async (payload) => {
      replies.push(payload);
      return {};
    },
    ...overrides
  };
  return { ctx, replies };
}

describe('Owner-Only $restart Command & Supervisor Delegation', () => {
  it('allows configured top-level bot owner to execute $restart, $reboot, and $botrestart', async () => {
    let restartRequested = false;
    let isRestarting = false;

    const mockBackend = {
      getSession: async () => ({} as any),
      sendCommand: async () => ({} as any),
      joinVoice: async () => ({} as any),
      playFromQuery: async () => ({} as any),
      isRestarting: () => isRestarting,
      requestRestart: async () => {
        restartRequested = true;
        isRestarting = true;
      }
    };

    for (const cmd of ['$restart', '$reboot', '$botrestart']) {
      restartRequested = false;
      isRestarting = false;
      const { ctx, replies } = makeMockCtx({ content: cmd, userId: '100000000000000004' });

      const handled = await processTextCommand(ctx, mockBackend as any, TEST_CONFIG);
      expect(handled).toBe(true);
      expect(replies.length).toBe(1);
      expect(replies[0].content).toBe('Restarting Teaa~ bot…');
      expect(restartRequested).toBe(true);
    }
  });

  it('rejects $restart from ordinary users and server administrators', async () => {
    let restartRequested = false;

    const mockBackend = {
      getSession: async () => ({} as any),
      sendCommand: async () => ({} as any),
      joinVoice: async () => ({} as any),
      playFromQuery: async () => ({} as any),
      isRestarting: () => false,
      requestRestart: async () => {
        restartRequested = true;
      }
    };

    // 1. Ordinary Member
    const { ctx: ctxUser, replies: repliesUser } = makeMockCtx({
      content: '$restart',
      userId: '100000000000000099', // Ordinary user
      isServerAdmin: false
    });

    const handledUser = await processTextCommand(ctxUser, mockBackend as any, TEST_CONFIG);
    expect(handledUser).toBe(true);
    expect(repliesUser[0].content).toBe('Only configured Teaa~ bot owners may execute $restart.');
    expect(restartRequested).toBe(false);

    // 2. Server Administrator (Not in ownerIds)
    const { ctx: ctxAdmin, replies: repliesAdmin } = makeMockCtx({
      content: '$restart',
      userId: '100000000000000088', // Admin user
      isServerAdmin: true
    });

    const handledAdmin = await processTextCommand(ctxAdmin, mockBackend as any, TEST_CONFIG);
    expect(handledAdmin).toBe(true);
    expect(repliesAdmin[0].content).toBe('Only configured Teaa~ bot owners may execute $restart.');
    expect(restartRequested).toBe(false);
  });

  it('safely rejects duplicate $restart requests when restart is already in progress', async () => {
    let restartCallCount = 0;

    const mockBackend = {
      getSession: async () => ({} as any),
      sendCommand: async () => ({} as any),
      joinVoice: async () => ({} as any),
      playFromQuery: async () => ({} as any),
      isRestarting: () => true, // Already restarting
      requestRestart: async () => {
        restartCallCount++;
      }
    };

    const { ctx, replies } = makeMockCtx({ content: '$restart', userId: '100000000000000004' });
    const handled = await processTextCommand(ctx, mockBackend as any, TEST_CONFIG);

    expect(handled).toBe(true);
    expect(replies[0].content).toBe('A bot restart is already in progress. Please wait…');
    expect(restartCallCount).toBe(0);
  });
});

describe('Dynamic Discord Music Activity Presence', () => {
  it('displays default idle activity "your favourite songs" when no music is playing', () => {
    const presence = selectGlobalPresenceState([]);
    expect(presence.status).toBe('online');
    expect(presence.activityName).toBe('your favourite songs');
    expect(presence.activityType).toBe(ActivityType.Listening);
  });

  it('displays active track title & artist when music is playing', () => {
    const session: PlaybackSessionState = {
      guildId: 'g-1',
      status: 'playing',
      currentTrack: {
        id: 't-1',
        title: 'Despacito',
        artist: 'Luis Fonsi',
        durationMs: 220000,
        url: 'https://example.com/despacito',
        requesterId: 'u-1',
        requesterName: 'User'
      },
      queue: [],
      voice: { connected: true, channelId: 'vc-1', memberCount: 2, channelName: 'Music VC' },
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      updatedAt: new Date().toISOString()
    };

    const presence = selectGlobalPresenceState([session]);
    expect(presence.status).toBe('online');
    expect(presence.activityName).toBe('Despacito — Luis Fonsi');
    expect(presence.activityType).toBe(ActivityType.Listening);
  });

  it('handles long track titles gracefully using truncation at 128 characters', () => {
    const longTitle = 'A'.repeat(150);
    const session: PlaybackSessionState = {
      guildId: 'g-1',
      status: 'playing',
      currentTrack: {
        id: 't-1',
        title: longTitle,
        artist: 'Artist',
        durationMs: 220000,
        url: 'https://example.com/long',
        requesterId: 'u-1',
        requesterName: 'User'
      },
      queue: [],
      voice: { connected: true, channelId: 'vc-1', memberCount: 2, channelName: 'Music VC' },
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      updatedAt: new Date().toISOString()
    };

    const presence = selectGlobalPresenceState([session]);
    expect(presence.activityName.length).toBeLessThanOrEqual(128);
    expect(presence.activityName.endsWith('…')).toBe(true);
  });

  it('deterministically selects active playing session across multiple guilds based on status, updatedAt, and guildId', () => {
    const sessionA: PlaybackSessionState = {
      guildId: 'g-100',
      status: 'paused',
      currentTrack: { id: 't-1', title: 'Paused Track', artist: 'Artist A', durationMs: 100000, url: 'u1', requesterId: 'u' },
      queue: [],
      voice: { connected: true, channelId: 'vc1', memberCount: 1 },
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      updatedAt: new Date(Date.now() - 1000).toISOString()
    };

    const sessionB: PlaybackSessionState = {
      guildId: 'g-200',
      status: 'playing',
      currentTrack: { id: 't-2', title: 'Playing Track B', artist: 'Artist B', durationMs: 100000, url: 'u2', requesterId: 'u' },
      queue: [],
      voice: { connected: true, channelId: 'vc2', memberCount: 2 },
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      updatedAt: new Date().toISOString()
    };

    const presence = selectGlobalPresenceState([sessionA, sessionB]);
    expect(presence.status).toBe('online');
    expect(presence.activityName).toBe('Playing Track B — Artist B');
  });

  it('restores idle presence when playback stops, queue empties, or player disconnects', () => {
    const controller = new DiscordPresenceController({
      user: {
        setPresence: vi.fn()
      } as any
    });

    // 1. Initial playing state
    const sessionPlaying: PlaybackSessionState = {
      guildId: 'g-1',
      status: 'playing',
      currentTrack: { id: 't-1', title: 'Song 1', artist: 'Artist 1', durationMs: 100000, url: 'u1', requesterId: 'u' },
      queue: [],
      voice: { connected: true, channelId: 'vc1', memberCount: 1 },
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      updatedAt: new Date().toISOString()
    };

    const p1 = controller.update([sessionPlaying]);
    expect(p1.activityName).toBe('Song 1 — Artist 1');

    // 2. Queue empty / stopped -> Idle state
    const p2 = controller.update([]);
    expect(p2.activityName).toBe('your favourite songs');
  });
});
