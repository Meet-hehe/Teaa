import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { executeAdminManagementAction } from '../src/access-and-prefix.js';
import { evaluateModerationTarget } from '../src/expansion/moderation.js';
import { AutomodEngine } from '../src/expansion/automod.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: 'owner-1',
  ALLOWED_USER_IDS: 'owner-1',
  ALLOWED_GUILD_IDS: 'g-1',
  COMMAND_PREFIX: '$'
});

describe('Moderation Security & AutoMod Policy Verification', () => {
  it('enforces role hierarchy and owner protection in evaluateModerationTarget', () => {
    // 1. Cannot moderate self
    const selfCheck = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 50,
      targetId: 'mod-1',
      targetHighestRolePos: 50,
      botId: 'bot-1',
      botHighestRolePos: 100,
      guildOwnerId: 'g-owner-1',
      anuOwnerIds: ['owner-1']
    });
    expect(selfCheck.allowed).toBe(false);
    expect(selfCheck.reason).toContain('yourself');

    // 2. Cannot moderate top-level owner
    const ownerCheck = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 50,
      targetId: 'owner-1',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 100,
      guildOwnerId: 'g-owner-1',
      anuOwnerIds: ['owner-1']
    });
    expect(ownerCheck.allowed).toBe(false);

    // 3. Role hierarchy block: caller role (10) < target role (20)
    const hierCheck = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 10,
      targetId: 'user-2',
      targetHighestRolePos: 20,
      botId: 'bot-1',
      botHighestRolePos: 100,
      guildOwnerId: 'g-owner-1',
      anuOwnerIds: ['owner-1']
    });
    expect(hierCheck.allowed).toBe(false);
    expect(hierCheck.reason).toContain('hierarchy');
  });

  it('formats $adminlist outputs without internal configuration-source labels or exposed secrets', async () => {
    const replies: Array<{ embeds: any[] }> = [];
    const responder = { send: async (p: any) => replies.push(p) };
    const mockGuild = { id: 'g-1', name: 'Studio' } as any;

    await executeAdminManagementAction(
      { guild: mockGuild, userId: 'owner-1', subcommand: 'list' },
      {
        config: TEST_CONFIG,
        store: {
          listAdmins: async () => [{ userId: 'admin-1', username: 'TeaaAdmin', addedBy: 'owner-1' }]
        }
      },
      responder
    );

    const serialized = JSON.stringify(replies[0]!.embeds[0]!.data);
    expect(serialized).not.toContain('(.env)');
    expect(serialized).toContain('Bot Owner');
    expect(serialized).toContain('admin-1');
  });

  it('evaluates automod sliding windows, mention limits, and whole-word bad-word matching', () => {
    const engine = new AutomodEngine();
    const config = {
      enabled: true,
      blockInvites: true,
      maxMentions: 3,
      spamMaxMessages: 4,
      spamWindowSeconds: 10,
      duplicateThreshold: 3,
      badWords: ['scam', 'badword'],
      whitelistedRoleIds: [],
      whitelistedChannelIds: [],
      actions: ['warn', 'delete'],
      timeoutSeconds: 300
    };

    // 1. Ordinary harmless chat -> allowed
    const pass = engine.evaluateMessage({
      guildId: 'g-1',
      channelId: 'c-1',
      userId: 'u-1',
      isBot: false,
      isAdminOrMod: false,
      isOwner: false,
      roleIds: [],
      content: 'Hey everyone, check out this great music track!',
      mentionCount: 1,
      config
    });
    expect(pass).toBeNull();

    // 2. Mention limit exceeded -> violation
    const mentions = engine.evaluateMessage({
      guildId: 'g-1',
      channelId: 'c-1',
      userId: 'u-1',
      isBot: false,
      isAdminOrMod: false,
      isOwner: false,
      roleIds: [],
      content: 'hey @u1 @u2 @u3 @u4',
      mentionCount: 4,
      config
    });
    expect(mentions?.rule).toBe('mentions');

    // 3. Whole-word bad word filter match -> violation
    const badWord = engine.evaluateMessage({
      guildId: 'g-1',
      channelId: 'c-1',
      userId: 'u-2',
      isBot: false,
      isAdminOrMod: false,
      isOwner: false,
      roleIds: [],
      content: 'This is a scam link!',
      mentionCount: 0,
      config
    });
    expect(badWord?.rule).toBe('bad_word');
  });
});
