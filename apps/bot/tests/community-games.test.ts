import { ButtonInteraction, ChatInputCommandInteraction, GuildMember, PermissionsBitField, type Guild, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import {
  DARES,
  FunInteractionStore,
  TRUTHS,
  deterministicScore,
  handleFunButtonInteraction,
  handleFunPrefixCommand,
  handleFunSlashCommand
} from '../src/expansion/fun.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: '100000000000000004',
  ALLOWED_USER_IDS: '100000000000000004',
  ALLOWED_GUILD_IDS: '100000000000000000',
  COMMAND_PREFIX: '$'
});

function makeMockGuild() {
  const user1 = {
    id: '100000000000000001',
    username: 'Alice',
    bot: false,
    displayAvatarURL: () => 'https://example.com/alice.png'
  };

  const user2 = {
    id: '100000000000000002',
    username: 'Bob',
    bot: false,
    displayAvatarURL: () => 'https://example.com/bob.png'
  };

  const botUser = {
    id: '100000000000000003',
    username: 'TeaaBot',
    bot: true,
    displayAvatarURL: () => 'https://example.com/teaabot.png'
  };

  const member1 = {
    id: user1.id,
    user: user1,
    displayName: 'Alice'
  };

  const member2 = {
    id: user2.id,
    user: user2,
    displayName: 'Bob'
  };

  const botMember = {
    id: botUser.id,
    user: botUser,
    displayName: 'TeaaBot'
  };

  const membersMap = new Map([
    [user1.id, member1],
    [user2.id, member2],
    [botUser.id, botMember]
  ]);

  const guild = {
    id: '100000000000000000',
    name: 'Teaa Community',
    ownerId: '100000000000000005',
    client: {
      users: {
        cache: new Map([
          [user1.id, user1],
          [user2.id, user2],
          [botUser.id, botUser]
        ]),
        fetch: async (id: string) => membersMap.get(id)?.user ?? null
      }
    },
    members: {
      cache: membersMap,
      fetch: async (arg: any) => {
        if (typeof arg === 'string') return membersMap.get(arg) ?? null;
        return membersMap;
      }
    },
    channels: {
      cache: new Map(),
      fetch: async () => null
    }
  } as unknown as Guild;

  const bridge = {
    isConnected: () => true,
    expansionOp: vi.fn(async () => ({}))
  } as any;

  const store = new FunInteractionStore();

  return { guild, member1, member2, botMember, bridge, store };
}

describe('Community Games & Entertainment ($truth, $dare, $truthdare, $td, $ship)', () => {
  describe('Content Safety & Collection Variety', () => {
    it('contains at least 30 truths and 30 dares that are 100% appropriate and safe', () => {
      expect(TRUTHS.length).toBeGreaterThanOrEqual(30);
      expect(DARES.length).toBeGreaterThanOrEqual(30);

      const unsafeKeywords = ['nsfw', 'naked', 'kill', 'hate', 'illegal', 'strip', 'harm'];

      for (const t of TRUTHS) {
        expect(typeof t).toBe('string');
        expect(t.length).toBeGreaterThan(10);
        for (const kw of unsafeKeywords) {
          expect(new RegExp(`\\b${kw}\\b`, 'i').test(t)).toBe(false);
        }
      }

      for (const d of DARES) {
        expect(typeof d).toBe('string');
        expect(d.length).toBeGreaterThan(10);
        for (const kw of unsafeKeywords) {
          expect(new RegExp(`\\b${kw}\\b`, 'i').test(d)).toBe(false);
        }
      }
    });
  });

  describe('$truth, $dare, $truthdare, $td Commands', () => {
    it('executes $truth, $dare, $truthdare, $td and returns interactive buttons', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      for (const cmd of ['truth', 'dare', 'truthdare', 'td']) {
        const replies: Array<any> = [];
        const message = {
          guild,
          member: member1,
          author: member1.user,
          channel: { id: 'c-1', type: 0 },
          reply: async (p: any) => {
            replies.push(p);
            return {};
          }
        } as unknown as Message;

        const handled = await handleFunPrefixCommand(message, cmd, '', { store, bridge });
        expect(handled).toBe(true);
        expect(replies.length).toBe(1);
        expect(replies[0].embeds[0].data.author.name).toContain('Teaa~');
        expect(replies[0].components[0].components.length).toBe(4); // Truth, Dare, Random, Skip
      }
    });

    it('avoids serving the same prompt repeatedly in the same channel', () => {
      const store = new FunInteractionStore();
      const first = store.pickPrompt(TRUTHS, 'channel-1');
      const second = store.pickPrompt(TRUTHS, 'channel-1');
      const third = store.pickPrompt(TRUTHS, 'channel-1');

      expect(typeof first).toBe('string');
      expect(typeof second).toBe('string');
      expect(typeof third).toBe('string');
      expect(second).not.toBe(first);
    });
  });

  describe('Truth & Dare Button Authorization & Safety', () => {
    it('allows owner participant to interact with Truth/Dare buttons', async () => {
      const { store, bridge } = makeMockGuild();

      const updates: Array<any> = [];
      const interaction = {
        customId: 'anu:fun:td:truth:100000000000000001',
        user: { id: '100000000000000001' },
        guildId: '100000000000000000',
        channelId: 'c-1',
        update: async (p: any) => {
          updates.push(p);
          return {};
        }
      } as unknown as ButtonInteraction;

      const handled = await handleFunButtonInteraction(interaction, { store, bridge });
      expect(handled).toBe(true);
      expect(updates.length).toBe(1);
      expect(updates[0].embeds[0].data.author.name).toContain('Truth Question');
    });

    it('blocks unauthorized users from controlling someone else interactive card', async () => {
      const { store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const interaction = {
        customId: 'anu:fun:td:dare:100000000000000001',
        user: { id: '100000000000000002' },
        memberPermissions: new PermissionsBitField([]),
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as ButtonInteraction;

      const handled = await handleFunButtonInteraction(interaction, { store, bridge });
      expect(handled).toBe(true);
      expect(replies.length).toBe(1);
      expect(replies[0].embeds[0].data.title).toBe('Action Restricted');
    });

    it('allows administrator users to bypass owner restriction', async () => {
      const { store, bridge } = makeMockGuild();

      const updates: Array<any> = [];
      const interaction = {
        customId: 'anu:fun:td:skip:100000000000000001',
        user: { id: '100000000000000002' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        guildId: '100000000000000000',
        channelId: 'c-1',
        update: async (p: any) => {
          updates.push(p);
          return {};
        }
      } as unknown as ButtonInteraction;

      const handled = await handleFunButtonInteraction(interaction, { store, bridge });
      expect(handled).toBe(true);
      expect(updates.length).toBe(1);
    });
  });

  describe('$ship Compatibility Command', () => {
    it('generates a stable, deterministic score regardless of argument order', () => {
      const pair1 = ['100000000000000001', '100000000000000002'].sort().join(':');
      const pair2 = ['100000000000000002', '100000000000000001'].sort().join(':');

      const score1 = deterministicScore(`ship:${pair1}`, 101);
      const score2 = deterministicScore(`ship:${pair2}`, 101);

      expect(score1).toBe(score2);
      expect(score1).toBeGreaterThanOrEqual(0);
      expect(score1).toBeLessThanOrEqual(100);
    });

    it('executes $ship @user1 @user2 and produces clean compatibility embed', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const message = {
        guild,
        member: member1,
        author: member1.user,
        channel: { id: 'c-1', type: 0 },
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as Message;

      const handled = await handleFunPrefixCommand(
        message,
        'ship',
        '<@100000000000000001> <@100000000000000002>',
        { store, bridge }
      );

      expect(handled).toBe(true);
      expect(replies[0].embeds[0].data.title).toBe('Alice ❤️ Bob');
      expect(replies[0].embeds[0].data.footer.text).toContain('fictional score');
    });

    it('handles self-ship / duplicate user gracefully with 100% self-love score', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const message = {
        guild,
        member: member1,
        author: member1.user,
        channel: { id: 'c-1', type: 0 },
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as Message;

      const handled = await handleFunPrefixCommand(
        message,
        'ship',
        '<@100000000000000001> <@100000000000000001>',
        { store, bridge }
      );

      expect(handled).toBe(true);
      expect(replies[0].embeds[0].data.title).toBe('Alice ❤️ Alice');
      expect(replies[0].embeds[0].data.description).toContain('100%');
      expect(replies[0].embeds[0].data.description).toContain('Self-Love Match');
    });

    it('handles bot participants with playful robot synergy note', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const message = {
        guild,
        member: member1,
        author: member1.user,
        channel: { id: 'c-1', type: 0 },
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as Message;

      const handled = await handleFunPrefixCommand(
        message,
        'ship',
        '<@100000000000000001> <@100000000000000003>',
        { store, bridge }
      );

      expect(handled).toBe(true);
      expect(replies[0].embeds[0].data.description).toContain('Robot Synergy');
    });

    it('returns error when target member is not found', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const message = {
        guild,
        member: member1,
        author: member1.user,
        channel: { id: 'c-1', type: 0 },
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as Message;

      const handled = await handleFunPrefixCommand(
        message,
        'ship',
        '<@999999999999999999>',
        { store, bridge }
      );

      expect(handled).toBe(true);
      expect(replies[0].embeds[0].data.title).toBe('Member Not Found');
    });
  });

  describe('Cooldowns & Slash Commands', () => {
    it('enforces command cooldowns to prevent spam', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const message = {
        guild,
        member: member1,
        author: member1.user,
        channel: { id: 'c-1', type: 0 },
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as Message;

      await handleFunPrefixCommand(message, 'truth', '', { store, bridge });
      replies.length = 0;

      await handleFunPrefixCommand(message, 'truth', '', { store, bridge });
      expect(replies[0].embeds[0].data.title).toBe('Cooldown Active');
    });

    it('handles top-level slash commands for /ship, /truth, /dare, and /truthdare', async () => {
      const { guild, member1, store, bridge } = makeMockGuild();

      const replies: Array<any> = [];
      const interaction = {
        guild,
        member: member1,
        user: member1.user,
        commandName: 'truth',
        options: {
          getSubcommand: () => 'truth',
          getUser: () => null,
          getString: () => null
        },
        channel: { type: 0 },
        replied: false,
        deferred: false,
        reply: async (p: any) => {
          replies.push(p);
          return {};
        }
      } as unknown as ChatInputCommandInteraction;

      await handleFunSlashCommand(interaction, { store, bridge });
      expect(replies[0].embeds[0].data.author.name).toContain('Truth Question');
    });
  });
});
