import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import { parseConfig } from '@sonora/shared';
import {
  parseTextCommand,
  processTextCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext,
  type PrefixMessagePayload
} from '../src/prefix-commands.js';

function createTestConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: 'owner-1',
    ALLOWED_USER_IDS: 'owner-1,friend-1',
    ALLOWED_GUILD_IDS: 'guild-1,guild-2',
    COMMAND_PREFIX: '$'
  });
}

describe('Three-Mode Text Command Parser, Server Prefixes & No-Prefix Grants', () => {
  it('parses custom server prefixes and keeps default $ working cleanly', () => {
    expect(parseTextCommand('   $p   after hours by the weeknd  ', '$', true)).toEqual({
      mode: 'prefix',
      command: 'p',
      canonicalCommand: 'play',
      rawArgs: 'after hours by the weeknd',
      args: ['after', 'hours', 'by', 'the', 'weeknd']
    });

    expect(parseTextCommand('!play after hours', '!', true)?.canonicalCommand).toBe('play');
    expect(parseTextCommand('s!help', 's!', true)?.canonicalCommand).toBe('help');
    expect(parseTextCommand('music!queue 2', 'music!', true)?.canonicalCommand).toBe('queue');
    // Unconfigured prefix for that guild is ignored when another custom prefix is configured
    expect(parseTextCommand('$stop', '!', false)).toBeNull();
  });

  it('recognizes explicit no-prefix commands while ignoring ordinary chat messages', () => {
    expect(parseTextCommand('p after hours', '$', true)).toMatchObject({
      mode: 'no_prefix',
      canonicalCommand: 'play',
      rawArgs: 'after hours'
    });
    expect(parseTextCommand('  play midnight city  ', '!', true)).toMatchObject({
      mode: 'no_prefix',
      canonicalCommand: 'play',
      rawArgs: 'midnight city'
    });
    expect(parseTextCommand('join', '!', true)).toMatchObject({
      mode: 'no_prefix',
      canonicalCommand: 'join'
    });

    const conversationSamples = [
      'hey everyone how is it going',
      'stop talking about that movie please',
      'join us for dinner when you finish',
      'leave it on the desk for later',
      'help me understand why the build failed',
      'skip the intro when you watch it',
      'queue at the coffee shop was huge today',
      'volume on this monitor is way too high',
      'remove that item from your shopping list',
      'loop around the block twice',
      'after hours by the weeknd',
      'play'
    ];

    for (const msg of conversationSamples) {
      expect(parseTextCommand(msg, '$', true), `Expected "${msg}" to be ignored`).toBeNull();
    }
  });

  it('isolates server prefixes and enforces explicit no-prefix grants & revocations', async () => {
    const config = createTestConfig();
    const session = new PlaybackManager({
      defaultGuildId: 'guild-1',
      defaultGuildName: 'Lounge'
    }).getSession('guild-1');
    session.voice.connected = true;
    session.voice.channelId = 'vc-1';

    const prefixes = new Map<string, string>([
      ['guild-1', '!'],
      ['guild-2', '?']
    ]);
    const noPrefixUsers = new Map<string, Set<string>>([['guild-1', new Set(['friend-1'])]]);

    const replies: PrefixMessagePayload[] = [];
    const playSpy = vi.fn(async () => ({ session }));

    const backend: PrefixCommandBackend = {
      getSession: vi.fn(async () => session),
      sendCommand: vi.fn(async () => session),
      joinVoice: vi.fn(async () => ({ channelId: 'vc-1', channelName: 'Music', session })),
      playFromQuery: playSpy,
      getServerPrefix: (gId) => prefixes.get(gId) ?? '$',
      hasNoPrefixAccess: (gId, uId) => noPrefixUsers.get(gId)?.has(uId) ?? false,
      getTelemetry: () => ({
        wsPingMs: 22,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 14
      })
    };

    const makeCtx = (overrides: Partial<PrefixCommandContext>): PrefixCommandContext => ({
      content: 'stop',
      authorBot: false,
      userId: 'friend-1',
      username: 'Friend',
      avatarUrl: null,
      guildId: 'guild-1',
      guildName: 'Lounge',
      userRoleIds: [],
      userVoiceChannelId: 'vc-1',
      botVoiceChannelId: 'vc-1',
      reply: async (payload) => {
        replies.push(payload);
        return payload;
      },
      ...overrides
    });

    // Server 1 responds to `!play` and ignores `?play`
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-1', content: '!play after hours' }), backend, config)
    ).toBe(true);
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-1', content: '?play after hours' }), backend, config)
    ).toBe(false);

    // Server 2 responds to `?play` independently
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-2', content: '?play after hours' }), backend, config)
    ).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(2);

    // Friend-1 has no-prefix grant in guild-1, NOT in guild-2
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-1', content: 'p after hours' }), backend, config)
    ).toBe(true);
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-2', content: 'p after hours' }), backend, config)
    ).toBe(false);

    // Revoking no-prefix in guild-1 takes effect immediately
    noPrefixUsers.get('guild-1')?.delete('friend-1');
    expect(
      await processTextCommand(makeCtx({ guildId: 'guild-1', content: 'p after hours' }), backend, config)
    ).toBe(false);
    expect(playSpy).toHaveBeenCalledTimes(3);

    // Stranger silently ignored in no-prefix mode
    expect(
      await processTextCommand(makeCtx({ userId: 'stranger-9', content: 'p after hours' }), backend, config)
    ).toBe(false);
    expect(
      await processTextCommand(makeCtx({ authorBot: true, content: '!skip' }), backend, config)
    ).toBe(false);
  });
});
