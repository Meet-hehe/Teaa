import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TOKEN_SHOP_CONFIG, parseConfig } from '@sonora/shared';
import { buildPingEmbed } from '../src/embeds.js';
import {
  DmCooldownTracker,
  PollRegistry,
  buildAboutEmbed,
  buildBotInfoEmbed,
  buildSupportEmbed,
  handleGeneralPrefixCommand
} from '../src/general-commands.js';
import { parseTextCommand } from '../src/prefix-commands.js';
import {
  executeTokenCommand,
  handleTokenComponentInteraction,
  type TokenBridgeClient
} from '../src/token-commands.js';

function makeMockUser(params: {
  id: string;
  username: string;
  globalName?: string | null;
  avatar?: string | null;
  bot?: boolean;
}) {
  const sendSpy = vi.fn(async () => undefined);
  return {
    id: params.id,
    username: params.username,
    discriminator: '0',
    tag: params.username,
    globalName: params.globalName ?? params.username,
    avatar: params.avatar ?? null,
    bot: Boolean(params.bot),
    createdTimestamp: Date.parse('2021-05-01T00:00:00.000Z'),
    displayAvatarURL: vi.fn((opts?: { extension?: string; size?: number }) => {
      if (!params.avatar) {
        return 'https://cdn.discordapp.com/embed/avatars/2.png';
      }
      const ext = params.avatar.startsWith('a_') ? (opts?.extension ?? 'gif') : 'png';
      return `https://cdn.discordapp.com/avatars/${params.id}/${params.avatar}.${ext}?size=${opts?.size ?? 4096}`;
    }),
    send: sendSpy,
    _sendSpy: sendSpy
  };
}

function makeMockGuild(params: {
  id?: string;
  name?: string;
  usersMap: Map<string, ReturnType<typeof makeMockUser>>;
  membersMap: Map<string, Record<string, unknown>>;
  channelSendSpy?: ReturnType<typeof vi.fn>;
}) {
  const guildId = params.id ?? 'guild-1';
  const defaultSend = params.channelSendSpy ?? vi.fn(async () => undefined);
  const channelsCache = new Map<string, unknown>([
    [
      'chan-1',
      {
        id: 'chan-1',
        send: defaultSend,
        permissionsFor: () => ({ has: () => true })
      }
    ]
  ]);
  const clientUsersCache = new Map(params.usersMap);
  const client = {
    users: {
      cache: clientUsersCache,
      fetch: vi.fn(async (id: string) => {
        const hit = params.usersMap.get(id);
        if (!hit) throw new Error('Unknown User');
        return hit;
      })
    }
  };
  const membersCache = new Map(params.membersMap);

  return {
    id: guildId,
    name: params.name ?? 'ANU Lounge',
    roles: {
      cache: new Map(),
      // Note: purposefully omit .everyone to prove userinfo handles missing guild.roles.everyone without crashing
      everyone: undefined
    },
    channels: { cache: channelsCache },
    emojis: { cache: new Map() },
    members: {
      cache: membersCache,
      me: null,
      fetch: vi.fn(async (arg: string | { query: string }) => {
        if (typeof arg === 'string') {
          const hit = params.membersMap.get(arg);
          if (!hit) throw new Error('Unknown Member');
          return hit;
        }
        return new Map();
      })
    },
    client
  };
}

function makeDeps(config: ReturnType<typeof parseConfig>, dmRateLimiter?: DmCooldownTracker) {
  return {
    config,
    polls: new PollRegistry(),
    reminderBridge: {
      isConnected: () => true,
      reminderOp: vi.fn(async () => ({ reminders: [] }))
    },
    dmRateLimiter,
    getTelemetry: () => ({
      wsPingMs: 18,
      bridgeConnected: true,
      lavalinkConnected: true,
      lavalinkNodeId: 'secret-internal-node-id',
      lavalinkPingMs: 12,
      activeGameSessions: 1,
      startedAtMs: Date.now() - 125_000,
      guildCount: 3,
      musicSummary: 'Playing · After Hours'
    })
  };
}

describe('ANU Bug Fixes, Say/DM Commands, Owner-Only Lifetime & Botinfo Privacy', () => {
  it('resolves $av and $avatar automatically for the author, mentions, external IDs, and unavailable users', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'owner-1',
      ALLOWED_USER_IDS: 'owner-1,user-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });

    const author = makeMockUser({ id: 'user-1', username: 'XO', globalName: 'AuthorXO', avatar: null });
    const friend = makeMockUser({
      id: '111222333444555666',
      username: 'FriendAnim',
      avatar: 'a_animhash'
    });
    const external = makeMockUser({
      id: '999888777666555444',
      username: 'Outsider',
      avatar: 'ext_hash'
    });

    const usersMap = new Map([
      [author.id, author],
      [friend.id, friend],
      [external.id, external]
    ]);
    const membersMap = new Map<string, Record<string, unknown>>([
      [author.id, { user: author, displayName: 'XO Host', avatar: null }],
      [
        friend.id,
        {
          user: friend,
          displayName: 'Friend Nick',
          avatar: 'srv_hash',
          avatarURL: vi.fn(
            () => 'https://cdn.discordapp.com/guilds/guild-1/users/111222333444555666/avatars/srv_hash.png?size=4096'
          ),
          displayAvatarURL: vi.fn(
            () => 'https://cdn.discordapp.com/guilds/guild-1/users/111222333444555666/avatars/srv_hash.png?size=4096'
          )
        }
      ]
    ]);
    const guild = makeMockGuild({ usersMap, membersMap });
    const deps = makeDeps(config);

    // 1. $av with NO argument automatically shows the command author's avatar
    expect(parseTextCommand('$av', '$')?.canonicalCommand).toBe('avatar');
    const selfReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: membersMap.get(author.id),
        reply: vi.fn(async (p) => {
          selfReplies.push(p);
        })
      } as never,
      'avatar',
      '',
      deps
    );
    expect(selfReplies).toHaveLength(1);
    const selfEmbedJson = (selfReplies[0]!.embeds as Array<{ toJSON: () => Record<string, unknown> }>)[0]!.toJSON();
    expect(JSON.stringify(selfEmbedJson)).toContain('user-1');
    expect(JSON.stringify(selfEmbedJson)).toContain('embed/avatars/2.png');

    // 2. $avatar @friend displays Server + Global buttons, Open Full Size link, Copy Image Link
    const friendReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: membersMap.get(author.id),
        reply: vi.fn(async (p) => {
          friendReplies.push(p);
        })
      } as never,
      'avatar',
      `<@${friend.id}>`,
      deps
    );
    const row = (friendReplies[0]!.components as Array<{ toJSON: () => { components: Array<{ label?: string }> } }>)[0]!.toJSON();
    expect(row.components.map((c) => c.label)).toEqual([
      'Main',
      'Server',
      'Open Full Size',
      'Copy Image Link'
    ]);

    // 3. $av EXTERNAL_USER_ID works cleanly without being a server member
    const extReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: membersMap.get(author.id),
        reply: vi.fn(async (p) => {
          extReplies.push(p);
        })
      } as never,
      'avatar',
      external.id,
      deps
    );
    expect(JSON.stringify((extReplies[0]!.embeds as Array<{ toJSON: () => unknown }>)[0]!.toJSON())).toContain(
      external.id
    );

    // 4. Invalid/deleted user ID fails gracefully
    const badReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: membersMap.get(author.id),
        reply: vi.fn(async (p) => {
          badReplies.push(p);
        })
      } as never,
      'avatar',
      '123000000000000000',
      deps
    );
    expect((badReplies[0]!.embeds as Array<{ data: { title?: string } }>)[0]!.data.title).toBe('User Unavailable');
  });

  it('fixes $userinfo and $ui for author, guild members, missing roles.everyone, and non-members', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      ALLOWED_USER_IDS: 'user-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });
    const author = makeMockUser({ id: 'user-1', username: 'XO', globalName: 'DisplayXO', avatar: 'av1' });
    const outsider = makeMockUser({ id: '777666555444333222', username: 'GuestUser', globalName: 'Guest' });

    const roleA = { id: 'role-dj', position: 5 };
    const everyoneRole = { id: 'guild-1', position: 0 };
    const rolesCache = new Map([
      [roleA.id, roleA],
      [everyoneRole.id, everyoneRole]
    ]);
    const authorMember = {
      user: author,
      displayName: 'NickXO',
      displayColor: 0xb9a1d6,
      avatar: null,
      joinedTimestamp: Date.parse('2023-03-10T00:00:00.000Z'),
      roles: { cache: rolesCache }
    };

    const guild = makeMockGuild({
      usersMap: new Map([
        [author.id, author],
        [outsider.id, outsider]
      ]),
      membersMap: new Map([[author.id, authorMember]])
    });
    const deps = makeDeps(config);

    // Self $ui without mention works even when guild.roles.everyone is undefined
    expect(parseTextCommand('$ui', '$')?.canonicalCommand).toBe('userinfo');
    const selfReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: authorMember,
        reply: vi.fn(async (p) => {
          selfReplies.push(p);
        })
      } as never,
      'userinfo',
      '',
      deps
    );
    const selfFields = JSON.stringify((selfReplies[0]!.embeds as Array<{ toJSON: () => unknown }>)[0]!.toJSON());
    expect(selfFields).toContain('Member of **ANU Lounge**');
    expect(selfFields).toContain('<@&role-dj>');
    expect(selfFields).toContain('NickXO');
    expect(selfFields).toContain('user-1');

    // Non-member ID clearly reports non-member status without fabricating roles or join date
    const nonMemberReplies: Array<Record<string, unknown>> = [];
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author,
        member: authorMember,
        reply: vi.fn(async (p) => {
          nonMemberReplies.push(p);
        })
      } as never,
      'userinfo',
      outsider.id,
      deps
    );
    const outsiderText = JSON.stringify((nonMemberReplies[0]!.embeds as Array<{ toJSON: () => unknown }>)[0]!.toJSON());
    expect(outsiderText).toContain('Not a member of **ANU Lounge**');
    expect(outsiderText).not.toContain('Joined Server');
  });

  it('implements $say and $dm preserving custom emojis & formatting, disabling mass mentions, and hiding DM content from logs/confirmations', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      ALLOWED_USER_IDS: 'user-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });
    const sender = makeMockUser({ id: 'user-1', username: 'Sender' });
    const recipient = makeMockUser({ id: '222333444555666777', username: 'Friend' });
    const blockedRecipient = makeMockUser({ id: '333444555666777888', username: 'ClosedDM' });
    blockedRecipient._sendSpy.mockRejectedValueOnce({ code: 50007, message: 'Cannot send messages to this user' });
    const botUser = makeMockUser({ id: '444555666777888999', username: 'Bot', bot: true });

    const channelSendSpy = vi.fn(async () => undefined);
    const guild = makeMockGuild({
      usersMap: new Map([
        [sender.id, sender],
        [recipient.id, recipient],
        [blockedRecipient.id, blockedRecipient],
        [botUser.id, botUser]
      ]),
      membersMap: new Map([[sender.id, { user: sender, roles: { cache: new Map() } }]]),
      channelSendSpy
    });
    const limiter = new DmCooldownTracker(10_000, 15_000, 15);
    const deps = makeDeps(config, limiter);

    // $say preserves text & custom emojis verbatim with zero embeds and no mass mentions
    expect(parseTextCommand('$say hi', '$')?.canonicalCommand).toBe('say');
    const sayReply = vi.fn(async () => undefined);
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author: sender,
        member: { user: sender, roles: { cache: new Map() } },
        channel: guild.channels.cache.get('chan-1'),
        reply: sayReply
      } as never,
      'say',
      'hello **world** ✨ <:anu:123456789012345678> <a:pulse:223456789012345678> @everyone',
      deps
    );
    expect(channelSendSpy).toHaveBeenCalledWith({
      content: 'hello **world** ✨ <:anu:123456789012345678> <a:pulse:223456789012345678> @everyone',
      allowedMentions: { parse: ['users'], repliedUser: false }
    });
    expect(sayReply).not.toHaveBeenCalled();

    // $dm delivers exact multi-line message + emojis with zero mass mentions and zero content leaked in confirmation
    const dmReplySpy = vi.fn(async () => undefined);
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author: sender,
        member: { user: sender, roles: { cache: new Map() } },
        reply: dmReplySpy
      } as never,
      'dm',
      `<@${recipient.id}> secret line 1\nline 2 <a:wave:999888777666555444>`,
      deps
    );
    expect(recipient._sendSpy).toHaveBeenCalledWith({
      content: 'secret line 1\nline 2 <a:wave:999888777666555444>',
      allowedMentions: { parse: [] }
    });
    const confirmSerialized = JSON.stringify(dmReplySpy.mock.calls[0]?.[0]);
    expect(confirmSerialized).toContain('Direct Message Delivered');
    expect(confirmSerialized).not.toContain('secret line 1');

    // Immediate second DM blocked by cooldown
    const cooldownReply = vi.fn(async () => undefined);
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author: sender,
        member: { user: sender, roles: { cache: new Map() } },
        reply: cooldownReply
      } as never,
      'dm',
      `${recipient.id} another`,
      deps
    );
    expect(JSON.stringify(cooldownReply.mock.calls[0]?.[0])).toContain('Cooldown');

    // Separate cooldown tracker for 50007 closed DM handling and bot rejection
    const cleanDeps = makeDeps(config, new DmCooldownTracker(0, 0, 15));
    const blockedReply = vi.fn(async () => undefined);
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author: sender,
        member: { user: sender, roles: { cache: new Map() } },
        reply: blockedReply
      } as never,
      'dm',
      `${blockedRecipient.id} hi`,
      cleanDeps
    );
    expect(JSON.stringify(blockedReply.mock.calls[0]?.[0])).toContain('direct messages disabled');

    const botReply = vi.fn(async () => undefined);
    await handleGeneralPrefixCommand(
      {
        guild,
        channelId: 'chan-1',
        author: sender,
        member: { user: sender, roles: { cache: new Map() } },
        reply: botReply
      } as never,
      'dm',
      `${botUser.id} hi`,
      cleanDeps
    );
    expect(JSON.stringify(botReply.mock.calls[0]?.[0])).toContain('bot accounts');
  });

  it('removes lifetime from $token shop, blocks $claim lifetime, and allows manual $token grant @user lifetime strictly for owners', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'owner-1',
      ALLOWED_USER_IDS: 'owner-1,user-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });
    const ownerUser = makeMockUser({ id: '990000000000000001', username: 'Owner' });
    const regularUser = makeMockUser({ id: '990000000000000002', username: 'Friend' });
    const ownerConfig = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: ownerUser.id,
      ALLOWED_USER_IDS: `${ownerUser.id},${regularUser.id}`,
      ALLOWED_GUILD_IDS: 'guild-1'
    });
    const guild = makeMockGuild({
      usersMap: new Map([
        [ownerUser.id, ownerUser],
        [regularUser.id, regularUser]
      ]),
      membersMap: new Map([
        [ownerUser.id, { user: ownerUser, roles: { cache: new Map() } }],
        [regularUser.id, { user: regularUser, roles: { cache: new Map() } }]
      ])
    });

    const tokenBridge: TokenBridgeClient = {
      isConnected: () => true,
      tokenOp: vi.fn(async (payload) => {
        if (payload.action === 'shop_info') {
          return {
            ok: true,
            wallet: {
              userId: String(payload.userId),
              username: 'Friend',
              balance: 99_999,
              totalEarned: 99_999,
              totalSpent: 0,
              lastDailyClaimAt: null,
              dailyStreak: 0,
              lastListeningRewardAt: null,
              listeningDailyEarned: 0
            },
            shopConfig: DEFAULT_TOKEN_SHOP_CONFIG,
            activeGrant: null
          };
        }
        if (payload.action === 'admin_grant_lifetime') {
          return { ok: true, grants: [] };
        }
        return { ok: false, error: 'Blocked' };
      })
    };

    // 1. $token shop shows ONLY 1m, 3m, 5m buttons (no lifetime button)
    const shopReplies: Array<{ components?: Array<{ toJSON: () => { components: Array<{ custom_id?: string }> } }> }> = [];
    await executeTokenCommand(
      { guild: guild as never, callerUser: regularUser as never, roleIds: [], commandName: 'token', rawArgs: 'shop', prefix: '$' },
      { config: ownerConfig, tokenBridge },
      { send: async (p) => { shopReplies.push(p as never); } }
    );
    const tierIds = shopReplies[0]!.components![0]!.toJSON().components.map((b) => b.custom_id ?? '');
    expect(tierIds.some((id) => id.includes(':lifetime:'))).toBe(false);
    expect(tierIds).toHaveLength(3);

    // 2. $claim lifetime rejected immediately
    const claimReplies: Array<{ embeds: Array<{ data: { title?: string } }> }> = [];
    await executeTokenCommand(
      { guild: guild as never, callerUser: regularUser as never, roleIds: [], commandName: 'claim', rawArgs: 'lifetime', prefix: '$' },
      { config: ownerConfig, tokenBridge },
      { send: async (p) => { claimReplies.push(p as never); } }
    );
    expect(claimReplies[0]!.embeds[0]!.data.title).toBe('Owner-Only Entitlement');

    // 3. Forged button interaction for lifetime rejected
    const forgedUpdate = vi.fn();
    await handleTokenComponentInteraction(
      {
        customId: `sonora:tok:confirm:deadbeef:lifetime:guild:${regularUser.id}`,
        guildId: 'guild-1',
        guild,
        user: regularUser,
        reply: vi.fn(),
        update: forgedUpdate
      } as never,
      { config: ownerConfig, tokenBridge }
    );
    expect(tokenBridge.tokenOp).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'purchase_subscription' })
    );

    // 4. Non-owner blocked from $token grant @user lifetime
    const nonOwnerGrantReplies: Array<{ embeds: Array<{ data: { title?: string } }> }> = [];
    await executeTokenCommand(
      { guild: guild as never, callerUser: regularUser as never, roleIds: [], commandName: 'token', rawArgs: 'grant @Friend lifetime', prefix: '$' },
      { config: ownerConfig, tokenBridge },
      { send: async (p) => { nonOwnerGrantReplies.push(p as never); } }
    );
    expect(nonOwnerGrantReplies[0]!.embeds[0]!.data.title).toBe('Owner Only');

    // 5. Configured owner succeeds with $token grant @Friend lifetime
    const ownerGrantReplies: Array<{ embeds: Array<{ data: { title?: string } }> }> = [];
    await executeTokenCommand(
      { guild: guild as never, callerUser: ownerUser as never, roleIds: [], commandName: 'token', rawArgs: `grant <@${regularUser.id}> lifetime`, prefix: '$' },
      { config: ownerConfig, tokenBridge },
      { send: async (p) => { ownerGrantReplies.push(p as never); } }
    );
    expect(ownerGrantReplies[0]!.embeds[0]!.data.title).toBe('Lifetime Access Granted');
    expect(tokenBridge.tokenOp).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_grant_lifetime',
        actorId: ownerUser.id,
        targetUserId: regularUser.id
      })
    );
  });

  it('strips host identities, Node versions, memory RSS, and local paths from public botinfo/ping/about/support embeds', () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      HOST_ID: 'secret-windows-pc-01',
      HOST_NAME: 'Private Secret Host Box',
      DISCORD_OWNER_IDS: 'owner-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });
    const telemetry = makeDeps(config).getTelemetry();

    const botInfoJson = JSON.stringify(buildBotInfoEmbed(config, telemetry).toJSON());
    const pingJson = JSON.stringify(
      buildPingEmbed({
        wsPingMs: 20,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'secret-internal-node-id',
        config
      }).toJSON()
    );
    const aboutJson = JSON.stringify(buildAboutEmbed(config).toJSON());
    const supportJson = JSON.stringify(buildSupportEmbed(config).toJSON());

    expect(botInfoJson).toContain('Teaa~');
    expect(botInfoJson).toContain('Where Your Community Comes Alive.');
    expect(botInfoJson).toContain('Playing · After Hours');

    for (const payload of [botInfoJson, pingJson, aboutJson, supportJson]) {
      expect(payload).not.toContain('secret-windows-pc-01');
      expect(payload).not.toContain('Private Secret Host Box');
      expect(payload).not.toContain('secret-internal-node-id');
      expect(payload).not.toContain(process.version);
      expect(payload).not.toContain('Memory');
      expect(payload).not.toContain('lavalink.ps1');
      expect(payload).not.toContain('dev.ps1');
    }
  });
});
