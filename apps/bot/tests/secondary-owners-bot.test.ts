import { describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { processTextCommand, type PrefixCommandContext } from '../src/prefix-commands.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: '100000000000000004', // Primary Owner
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
    userId: '100000000000000005', // Secondary Owner ID
    username: 'SecondaryOwner',
    userTag: 'SecondaryOwner#0002',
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

describe('Secondary Owner Bot Command Parity & Authorization', () => {
  it('allows secondary owners to execute owner-only commands ($restart, $botprofile)', async () => {
    let restartRequested = false;

    const mockBackend = {
      getSession: async () => ({} as any),
      sendCommand: async () => ({} as any),
      joinVoice: async () => ({} as any),
      playFromQuery: async () => ({} as any),
      isEffectiveOwner: (userId: string) => userId === '100000000000000004' || userId === '100000000000000005',
      isRestarting: () => false,
      requestRestart: async () => {
        restartRequested = true;
      }
    };

    // 1. $restart execution by Secondary Owner
    const { ctx: ctxRestart, replies: repliesRestart } = makeMockCtx({
      content: '$restart',
      userId: '100000000000000005'
    });

    const handledRestart = await processTextCommand(ctxRestart, mockBackend as any, TEST_CONFIG);
    expect(handledRestart).toBe(true);
    expect(repliesRestart[0].content).toBe('Restarting Teaa~ bot…');
    expect(restartRequested).toBe(true);

    // 2. $botprofile execution by Secondary Owner
    const { ctx: ctxProfile, replies: repliesProfile } = makeMockCtx({
      content: '$botprofile banner',
      userId: '100000000000000005'
    });

    const handledProfile = await processTextCommand(ctxProfile, mockBackend as any, TEST_CONFIG);
    expect(handledProfile).toBe(true);
    expect(repliesProfile[0].content).toContain('Discord does not expose');
  });

  it('rejects non-owner server admins from executing owner-only commands', async () => {
    const mockBackend = {
      getSession: async () => ({} as any),
      sendCommand: async () => ({} as any),
      joinVoice: async () => ({} as any),
      playFromQuery: async () => ({} as any),
      isEffectiveOwner: (userId: string) => userId === '100000000000000004' || userId === '100000000000000005'
    };

    const { ctx: ctxAdmin, replies: repliesAdmin } = makeMockCtx({
      content: '$restart',
      userId: '100000000000000088', // Ordinary server admin (not owner)
      isServerAdmin: true
    });

    const handled = await processTextCommand(ctxAdmin, mockBackend as any, TEST_CONFIG);
    expect(handled).toBe(true);
    expect(repliesAdmin[0].content).toBe('Only configured Teaa~ bot owners may execute $restart.');
  });
});
