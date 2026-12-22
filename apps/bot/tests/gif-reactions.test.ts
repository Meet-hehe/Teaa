import { describe, expect, it, vi } from 'vitest';
import type { SonoraConfig } from '@sonora/shared';
import {
  buildGifReactionEmbed,
  resolveReactionGifUrl,
  GIF_REACTION_COMMANDS,
  TARGET_REQUIRED_COMMANDS
} from '../src/community/gif-reactions.js';
import { processTextCommand, type PrefixCommandBackend } from '../src/prefix-commands.js';

const TEST_CONFIG = {
  discord: {
    ownerIds: ['owner-1'],
    allowedUserIds: [],
    allowedGuildIds: ['g-1'],
    bannerUrl: ''
  }
} as unknown as SonoraConfig;

describe('Animated GIF Reaction Commands (30 Commands)', () => {
  it('resolves valid HTTPS GIF URLs for all reaction commands', async () => {
    for (const cmd of GIF_REACTION_COMMANDS) {
      const url = await resolveReactionGifUrl(cmd);
      expect(url).toMatch(/^https:\/\/.+\.gif$/i);
    }
  }, 25000);

  it('builds target and solo reaction embeds correctly for cry and kiss', async () => {
    const crySolo = await buildGifReactionEmbed({
      command: 'cry',
      actorName: 'Sniper'
    });
    expect(crySolo.toJSON().description).toContain('crying');

    const kissTarget = await buildGifReactionEmbed({
      command: 'kiss',
      actorName: 'Sniper',
      targetName: 'Teaa~'
    });
    expect(kissTarget.toJSON().description).toContain('kiss');
    expect(kissTarget.toJSON().description).toContain('Teaa~');
  });

  it('handles target-required validation when no target is mentioned', async () => {
    const hugNoTarget = await buildGifReactionEmbed({
      command: 'hug',
      actorName: 'Sniper'
    });
    expect(hugNoTarget.toJSON().description).toContain('needs to mention a user');
  });

  it('dispatches all 30 reaction commands through processTextCommand', async () => {
    const backend = {
      isBotReady: () => true,
      getGuildPrefix: () => '$'
    } as unknown as PrefixCommandBackend;

    for (const cmd of GIF_REACTION_COMMANDS) {
      const isTargetReq = TARGET_REQUIRED_COMMANDS.has(cmd);
      const content = isTargetReq ? `$${cmd} @friend` : `$${cmd}`;
      const reply = vi.fn(async () => ({}));
      const handled = await processTextCommand(
        {
          guildId: 'g-1',
          guildName: 'Studio',
          channelId: 'c-1',
          userId: 'owner-1',
          username: 'Sniper',
          userRoleIds: [],
          isServerAdmin: true,
          userVoiceChannelId: null,
          botVoiceChannelId: null,
          content,
          reply
        },
        backend,
        TEST_CONFIG
      );
      expect(handled).toBe(true);
      expect(reply).toHaveBeenCalledTimes(1);
    }
  }, 25000);
});
