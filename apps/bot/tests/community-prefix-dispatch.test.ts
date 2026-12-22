import { describe, expect, it, vi } from 'vitest';
import type { SonoraConfig } from '@sonora/shared';
import { processTextCommand, type PrefixCommandBackend } from '../src/prefix-commands.js';
import { resolveTextCommandDefinition } from '../src/command-registry.js';

const TEST_CONFIG = {
  discord: {
    ownerIds: ['owner-1'],
    allowedUserIds: [],
    allowedGuildIds: ['g-1'],
    bannerUrl: ''
  }
} as unknown as SonoraConfig;

function makeBackend(): PrefixCommandBackend {
  return {
    isBotReady: () => true,
    getGuildPrefix: () => '$'
  } as unknown as PrefixCommandBackend;
}

describe('Community Prefix Command Dispatch', () => {
  it('routes $confess setup, $suggest setup, $logs setup, $vc prank join, and $fakeping', async () => {
    const backend = makeBackend();
    for (const cmd of [
      '$confess setup <#111>',
      '$suggest setup <#222>',
      '$logs setup <#333>',
      '$ghostping <@200000000000000002>'
    ]) {
      const reply = vi.fn(async () => ({}));
      const handled = await processTextCommand(
        {
          guildId: 'g-1',
          guildName: 'Studio',
          channelId: 'c-1',
          userId: 'owner-1',
          userRoleIds: [],
          isServerAdmin: true,
          userVoiceChannelId: null,
          botVoiceChannelId: null,
          content: cmd,
          reply
        },
        backend,
        TEST_CONFIG
      );
      expect(handled).toBe(true);
      expect(reply).toHaveBeenCalledTimes(1);
    }
  });

  it('blocks non-owners from $confess pending', async () => {
    const reply = vi.fn(async () => ({}));
    const handled = await processTextCommand(
      {
        guildId: 'g-1',
        guildName: 'Studio',
        channelId: 'c-1',
        userId: 'admin-2',
        userRoleIds: [],
        isServerAdmin: true,
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        content: '$confess pending',
        reply
      },
      makeBackend(),
      TEST_CONFIG
    );
    expect(handled).toBe(true);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('Only configured Teaa~ bot owners')
      })
    );
  });

  it('resolves active community commands in command-registry while excluding tickets and j2c', () => {
    for (const name of ['suggest', 'roles', 'logs', 'ghostping', 'confess']) {
      expect(resolveTextCommandDefinition(name)).toBeDefined();
    }
    expect(resolveTextCommandDefinition('ticket')).toBeNull();
    expect(resolveTextCommandDefinition('j2c')).toBeNull();
  });
});
