import { describe, expect, it, vi } from 'vitest';
import { ChannelType, PermissionsBitField } from 'discord.js';
import { DEFAULT_AUTOMOD_CONFIG, parseConfig } from '@sonora/shared';
import { AutomodEngine } from '../src/expansion/automod.js';
import {
  FunInteractionStore,
  executeFunCommand,
  handleFunButtonInteraction
} from '../src/expansion/fun.js';
import { buildRankCardEmbed } from '../src/expansion/leveling.js';
import {
  evaluateModerationTarget,
  evaluateRoleAssignmentHierarchy
} from '../src/expansion/moderation.js';
import {
  buildReactionPanelComponents,
  handleReactionRoleButtonInteraction
} from '../src/expansion/reaction-roles.js';
import { expandGuildCustomAlias } from '../src/expansion/server-config.js';
import { TempVoiceManager } from '../src/expansion/temp-vc.js';
import {
  GiveawayScheduler,
  SnipeStore,
  sanitizeSnipeContent
} from '../src/expansion/utilities.js';
import { formatWelcomeTemplate } from '../src/expansion/welcome.js';
import {
  buildHelpCenterPayload,
  buildHelpSearchPayload,
  extractHelpComponentCustomIds,
  isCommandAccessibleToCaller,
  searchHelpCommands,
  type HelpPageId
} from '../src/help-center.js';

describe('ANU All-in-One Expansion Subsystems', () => {
  it('enforces moderation target hierarchy, ANU owner protection, and role assignment bounds', () => {
    const ownerProtected = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 50,
      targetId: 'anu-owner',
      targetHighestRolePos: 1,
      botId: 'bot-1',
      botHighestRolePos: 100,
      guildOwnerId: 'guild-owner',
      anuOwnerIds: ['anu-owner']
    });
    expect(ownerProtected.allowed).toBe(false);

    const equalRoleBlocked = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 10,
      targetId: 'user-2',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 20,
      guildOwnerId: 'guild-owner',
      anuOwnerIds: []
    });
    expect(equalRoleBlocked.allowed).toBe(false);

    const allowed = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 15,
      targetId: 'user-2',
      targetHighestRolePos: 5,
      botId: 'bot-1',
      botHighestRolePos: 20,
      guildOwnerId: 'guild-owner',
      anuOwnerIds: []
    });
    expect(allowed.allowed).toBe(true);

    expect(
      evaluateRoleAssignmentHierarchy({
        actorId: 'mod-1',
        actorHighestRolePos: 10,
        botHighestRolePos: 15,
        guildOwnerId: 'guild-owner',
        rolePosition: 10,
        roleManaged: false,
        isEveryone: false
      }).allowed
    ).toBe(false);

    expect(
      evaluateRoleAssignmentHierarchy({
        actorId: 'mod-1',
        actorHighestRolePos: 20,
        botHighestRolePos: 15,
        guildOwnerId: 'guild-owner',
        rolePosition: 8,
        roleManaged: true,
        isEveryone: false
      }).allowed
    ).toBe(false);
  });

  it('bounds snipe retention to 10 entries / 15m TTL and redacts secrets & webhooks', () => {
    let nowMs = 1_700_000_000_000;
    const store = new SnipeStore(() => nowMs);

    const sanitized = sanitizeSnipeContent(
      'leak token=supersecret123 and https://discord.com/api/webhooks/123456/abcdef_ghijk'
    );
    expect(sanitized).not.toContain('supersecret123');
    expect(sanitized).toContain('[REDACTED_SECRET]');
    expect(sanitized).toContain('[REDACTED_WEBHOOK]');

    for (let i = 1; i <= 12; i += 1) {
      store.recordDeleted({
        channelId: 'ch-1',
        guildId: 'g-1',
        authorId: `u-${i}`,
        authorName: `user${i}`,
        authorAvatarUrl: null,
        content: `message ${i}`,
        attachmentCount: 0
      });
    }
    expect(store.getDeleted('ch-1', 0)?.content).toBe('message 12');
    expect(store.getDeleted('ch-1', 9)?.content).toBe('message 3');
    expect(store.getDeleted('ch-1', 10)).toBeNull();

    // Advance past 15-minute TTL
    nowMs += 16 * 60_000;
    expect(store.getDeleted('ch-1', 0)).toBeNull();
  });

  it('prevents AutoMod false positives on casual words, whitelists, admins, and substring matches', () => {
    const engine = new AutomodEngine();
    const config = {
      ...DEFAULT_AUTOMOD_CONFIG,
      enabled: true,
      blockInvites: true,
      badWords: ['badword'],
      maxMentions: 4,
      spamMaxMessages: 4,
      spamWindowSeconds: 6,
      duplicateThreshold: 3,
      whitelistedRoleIds: ['vip-role'],
      whitelistedChannelIds: ['trusted-ch']
    };

    // Substring non-match (whole-word safety)
    expect(
      engine.evaluateMessage({
        guildId: 'g1',
        channelId: 'c1',
        userId: 'u1',
        isBot: false,
        isAdminOrMod: false,
        isOwner: false,
        roleIds: [],
        content: 'this superbadwordprefix should not trigger false positive',
        mentionCount: 0,
        config,
        nowMs: 1000
      })
    ).toBeNull();

    // Exact bad word triggers
    expect(
      engine.evaluateMessage({
        guildId: 'g1',
        channelId: 'c1',
        userId: 'u1',
        isBot: false,
        isAdminOrMod: false,
        isOwner: false,
        roleIds: [],
        content: 'hello badword world',
        mentionCount: 0,
        config,
        nowMs: 2000
      })?.rule
    ).toBe('bad_word');

    // Invite link triggers for regular user, skipped for whitelisted channel or admin
    expect(
      engine.evaluateMessage({
        guildId: 'g1',
        channelId: 'c1',
        userId: 'u2',
        isBot: false,
        isAdminOrMod: false,
        isOwner: false,
        roleIds: [],
        content: 'join https://discord.gg/abc1234',
        mentionCount: 0,
        config,
        nowMs: 3000
      })?.rule
    ).toBe('invite');

    expect(
      engine.evaluateMessage({
        guildId: 'g1',
        channelId: 'trusted-ch',
        userId: 'u2',
        isBot: false,
        isAdminOrMod: false,
        isOwner: false,
        roleIds: [],
        content: 'join https://discord.gg/abc1234',
        mentionCount: 0,
        config,
        nowMs: 3000
      })
    ).toBeNull();

    // Whitelisted role exempts user
    expect(
      engine.evaluateMessage({
        guildId: 'g1',
        channelId: 'c1',
        userId: 'u3',
        isBot: false,
        isAdminOrMod: false,
        isOwner: false,
        roleIds: ['vip-role'],
        content: 'badword',
        mentionCount: 10,
        config,
        nowMs: 4000
      })
    ).toBeNull();

    // Short casual acknowledgments ("ok") do not false-trigger duplicate threshold
    for (let i = 0; i < 3; i += 1) {
      expect(
        engine.evaluateMessage({
          guildId: 'g1',
          channelId: 'c1',
          userId: 'u4',
          isBot: false,
          isAdminOrMod: false,
          isOwner: false,
          roleIds: [],
          content: 'ok',
          mentionCount: 0,
          config: { ...config, spamMaxMessages: 10 },
          nowMs: 5000 + i * 500
        })
      ).toBeNull();
    }
  });

  it('protects permanent channels in TempVoiceManager and cleans only registered empty temp VCs', async () => {
    const unregistered = vi.fn();
    const manager = new TempVoiceManager({
      isConnected: () => true,
      expansionOp: vi.fn(async (payload) => {
        if (payload.action === 'temp_vc_list') {
          return {
            ok: true,
            tempVcs: [
              {
                channelId: 'temp-1',
                guildId: 'g1',
                ownerId: 'u1',
                lobbyChannelId: 'lobby-1',
                createdAt: '2026-12-01T00:00:00.000Z'
              }
            ]
          };
        }
        if (payload.action === 'temp_vc_unregister') {
          unregistered(payload.channelId);
          return { ok: true, removed: true };
        }
        return { ok: true };
      })
    });

    const permanentChannelDeleteSpy = vi.fn(async () => undefined);
    const permanentChannel = {
      id: 'perm-vc',
      guild: { id: 'g1' },
      members: new Map(),
      delete: permanentChannelDeleteSpy
    };
    expect(await manager.deleteTempChannelSafely(permanentChannel as never, 'test')).toBe(false);
    expect(permanentChannelDeleteSpy).not.toHaveBeenCalled();

    const tempDeleteSpy = vi.fn(async () => undefined);
    const emptyTempChannel = {
      id: 'temp-1',
      type: ChannelType.GuildVoice,
      guild: { id: 'g1' },
      members: new Map(),
      delete: tempDeleteSpy
    };
    const cleaned = await manager.reconcileOnStartup({
      guilds: {
        cache: new Map([
          [
            'g1',
            {
              channels: { fetch: async () => emptyTempChannel }
            }
          ]
        ])
      }
    } as never);
    expect(cleaned).toBe(1);
    expect(tempDeleteSpy).toHaveBeenCalledTimes(1);
    expect(unregistered).toHaveBeenCalledWith('temp-1');
  });

  it('recovers and finalizes due giveaways cleanly across restarts via GiveawayScheduler', async () => {
    const finalized: string[] = [];
    const scheduler = new GiveawayScheduler(
      {
        isConnected: () => true,
        expansionOp: vi.fn(async (payload) => {
          if (payload.action === 'giveaway_list_due') {
            return {
              ok: true,
              giveaways: [
                {
                  id: 'gw-1',
                  guildId: 'g1',
                  channelId: 'c1',
                  messageId: 'm1',
                  prize: 'ANU Merch',
                  description: null,
                  winnerCount: 1,
                  hostId: 'u1',
                  endsAt: '2026-12-01T00:00:00.000Z',
                  endedAt: null,
                  status: 'active',
                  winners: [],
                  entryCount: 3,
                  createdAt: '2026-11-30T00:00:00.000Z'
                }
              ]
            };
          }
          if (payload.action === 'giveaway_end') {
            return {
              ok: true,
              giveaway: {
                id: 'gw-1',
                guildId: 'g1',
                channelId: 'c1',
                messageId: 'm1',
                prize: 'ANU Merch',
                description: null,
                winnerCount: 1,
                hostId: 'u1',
                endsAt: '2026-12-01T00:00:00.000Z',
                endedAt: '2026-12-01T00:00:05.000Z',
                status: 'ended',
                winners: ['u2'],
                entryCount: 3,
                createdAt: '2026-11-30T00:00:00.000Z'
              }
            };
          }
          return { ok: true };
        })
      },
      async (gw) => {
        finalized.push(`${gw.id}:${gw.winners.join(',')}`);
      }
    );

    const count = await scheduler.tick();
    expect(count).toBe(1);
    expect(finalized).toEqual(['gw-1:u2']);
  });

  it('renders Welcome templates, Level Rank cards, Fun WYR votes, Reaction Role permission blocks & Custom Aliases', async () => {
    expect(
      formatWelcomeTemplate('Hi {user} in {server}, member #{memberCount}', {
        userId: '123',
        username: 'Alex',
        tag: 'Alex#0001',
        serverName: 'Studio',
        memberCount: 42
      })
    ).toBe('Hi <@123> in Studio, member #42');

    const rankJson = buildRankCardEmbed({
      username: 'Alex',
      avatarUrl: null,
      guildName: 'Studio',
      memberLevel: {
        guildId: 'g1',
        userId: 'u1',
        username: 'Alex',
        xp: 260,
        level: 2,
        messageCount: 14,
        reputation: 3,
        lastXpAt: null,
        updatedAt: '2026-12-01T00:00:00.000Z'
      },
      rank: 1
    }).toJSON();
    expect(JSON.stringify(rankJson)).toContain('+3');
    expect(JSON.stringify(rankJson)).toContain('#1');

    // Custom alias expands without shadowing reserved moderation/config commands
    const expanded = expandGuildCustomAlias('$np2 extra', '$', [
      {
        guildId: 'g1',
        aliasName: 'np2',
        targetCommand: 'nowplaying',
        createdBy: 'u1',
        createdAt: '2026-12-01T00:00:00.000Z'
      },
      {
        guildId: 'g1',
        aliasName: 'ban',
        targetCommand: 'meme',
        createdBy: 'u1',
        createdAt: '2026-12-01T00:00:00.000Z'
      }
    ]);
    expect(expanded).toBe('$nowplaying extra');
    expect(
      expandGuildCustomAlias('$ban @someone', '$', [
        {
          guildId: 'g1',
          aliasName: 'ban',
          targetCommand: 'meme',
          createdBy: 'u1',
          createdAt: '2026-12-01T00:00:00.000Z'
        }
      ])
    ).toBe('$ban @someone');

    // Fun interactive WYR vote & safe confession without leaking author publicly
    const funStore = new FunInteractionStore();
    const sentPayloads: unknown[] = [];
    const confessionChannelSend = vi.fn(async () => ({ id: 'conf-msg-1' }));
    const deleteSpy = vi.fn(async () => undefined);
    await executeFunCommand(
      'confess',
      ['I', 'replay', 'this', 'album', 'daily'],
      'I replay this album daily',
      {
        guild: {
          id: 'g1',
          channels: {
            fetch: async () => ({
              id: 'conf-ch',
              type: ChannelType.GuildText,
              send: confessionChannelSend
            })
          }
        } as never,
        caller: { id: 'secret-user-99' } as never,
        channel: null,
        store: funStore,
        bridge: {
          isConnected: () => true,
          expansionOp: async (p) => {
            if (p.action === 'settings_get') {
              return {
                ok: true,
                settings: {
                  guildId: 'g1',
                  modLogChannelId: null,
                  confessionChannelId: 'conf-ch',
                  welcomeEnabled: false,
                  welcomeChannelId: null,
                  welcomeMessage: '',
                  welcomeGifUrl: null,
                  welcomeGifEnabled: true,
                  goodbyeEnabled: false,
                  goodbyeChannelId: null,
                  goodbyeMessage: '',
                  levelingEnabled: true,
                  levelUpChannelId: null,
                  xpPerMessageMin: 15,
                  xpPerMessageMax: 25,
                  xpCooldownSeconds: 45,
                  tempVcLobbyChannelId: null,
                  tempVcCategoryId: null,
                  tempVcDefaultName: '{user} Channel',
                  tempVcDefaultLimit: 0,
                  stickyNowPlaying: true,
                  banAppealUrl: null,
                  warnPolicyNote: null,
                  automod: DEFAULT_AUTOMOD_CONFIG,
                  updatedAt: ''
                }
              };
            }
            if (p.action === 'confession_create') {
              return {
                ok: true,
                confession: {
                  id: 1,
                  guildId: 'g1',
                  confessionNumber: 7,
                  channelId: 'conf-ch',
                  messageId: null,
                  content: p.content,
                  reportedCount: 0,
                  createdAt: '2026-12-01T00:00:00.000Z'
                }
              };
            }
            return { ok: true };
          }
        },
        sourceMessage: { deletable: true, delete: deleteSpy } as never
      },
      { send: async (payload) => sentPayloads.push(payload) }
    );
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    const postedJson = JSON.stringify(confessionChannelSend.mock.calls[0]);
    expect(postedJson).toContain('Confession #7');
    expect(postedJson).not.toContain('secret-user-99');

    // Would You Rather interactive button vote
    const wyr = funStore.createWyr({ a: 'Option Alpha', b: 'Option Beta' });
    const updateWyr = vi.fn(async () => undefined);
    expect(
      await handleFunButtonInteraction(
        {
          customId: `anu:fun:wyr:${wyr.id}:a`,
          user: { id: 'voter-1' },
          update: updateWyr,
          reply: vi.fn()
        } as never,
        { store: funStore, bridge: { isConnected: () => true, expansionOp: async () => ({ ok: true }) } }
      )
    ).toBe(true);
    expect(updateWyr).toHaveBeenCalledTimes(1);

    // Reaction role hierarchy rejection when target role >= bot highest role
    const rrReply = vi.fn(async () => undefined);
    const rrComponents = buildReactionPanelComponents({
      id: 'p1',
      guildId: 'g1',
      channelId: 'c1',
      messageId: 'm1',
      title: 'Colors',
      description: 'Pick',
      mode: 'buttons',
      createdBy: 'u1',
      createdAt: '2026-12-01T00:00:00.000Z',
      items: [{ id: 1, panelId: 'p1', roleId: 'high-role', roleName: 'Admin', label: 'Admin', emoji: null, style: 'secondary' }]
    });
    expect(rrComponents).toHaveLength(1);
    expect(
      await handleReactionRoleButtonInteraction(
        {
          customId: 'anu:rr:p1:high-role',
          guild: {
            id: 'g1',
            ownerId: 'owner-0',
            roles: { cache: new Map([['high-role', { id: 'high-role', position: 50, managed: false }]]) },
            members: {
              me: {
                permissions: new PermissionsBitField([PermissionsBitField.Flags.ManageRoles]),
                roles: { highest: { position: 20 } }
              }
            }
          },
          reply: rrReply
        } as never,
        {
          isConnected: () => true,
          expansionOp: async () => ({
            ok: true,
            reactionPanel: {
              id: 'p1',
              guildId: 'g1',
              channelId: 'c1',
              messageId: 'm1',
              title: 'Colors',
              description: 'Pick',
              mode: 'buttons',
              createdBy: 'u1',
              createdAt: '2026-12-01T00:00:00.000Z',
              items: [{ id: 1, panelId: 'p1', roleId: 'high-role', roleName: 'Admin', label: 'Admin', emoji: null, style: 'secondary' }]
            }
          })
        }
      )
    ).toBe(true);
    expect(JSON.stringify(rrReply.mock.calls[0])).toContain('Role Hierarchy Error');
  });

  it('supports 10 Help Center categories, search filtering, unique custom IDs & permission scoping', () => {
    const pages: HelpPageId[] = [
      'home',
      'music',
      'voice',
      'moderation',
      'utilities',
      'fun',
      'games',
      'leveling',
      'automation',
      'configuration',
      'access'
    ];
    for (const page of pages) {
      const payload = buildHelpCenterPayload({ page, previousPage: 'home', prefix: '!' });
      const ids = extractHelpComponentCustomIds(payload.components);
      expect(new Set(ids).size).toBe(ids.length);
    }

    const searchRes = searchHelpCommands('purge');
    expect(searchRes.some((c) => c.name === 'purge')).toBe(true);

    // Non-moderator does not see owner-only or moderator commands in permission-filtered search
    const regularUserResults = searchHelpCommands('purge', {
      isOwner: false,
      isAdmin: false,
      isMod: false
    });
    expect(regularUserResults.some((c) => c.name === 'purge')).toBe(false);

    const searchEmbed = buildHelpSearchPayload({
      query: 'afk',
      prefix: '!',
      callerAccess: { isOwner: false, isAdmin: false, isMod: false }
    });
    expect(JSON.stringify(searchEmbed.embeds[0]?.toJSON())).toContain('!afk');
    expect(isCommandAccessibleToCaller(searchRes[0]!, { isOwner: false, isMod: false })).toBe(false);
    expect(isCommandAccessibleToCaller(searchRes[0]!, { isOwner: true, isMod: true })).toBe(true);
  });
});
