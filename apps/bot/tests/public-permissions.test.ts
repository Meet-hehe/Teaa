import { describe, expect, it, vi } from 'vitest';
import {
  ChannelType,
  MessageFlags,
  PermissionsBitField,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type TextChannel,
  type User
} from 'discord.js';
import {
  PERMISSION_ERRORS,
  evaluateAdminPermission,
  evaluateDjPermission,
  evaluatePermission,
  evaluatePlaybackPermission,
  evaluateServerAdminPermission
} from '@sonora/music-core';
import { parseConfig, type NoPrefixGrant, type PlaybackSessionState } from '@sonora/shared';
import {
  executeSettingsPrefix,
  handleNoPrefixPrefixCommand,
  handleNoPrefixSlashCommand,
  type PrefixNoPrefixStore
} from '../src/access-and-prefix.js';
import { processControlButtonInteraction } from '../src/controls.js';
import { executeConfigCommand } from '../src/expansion/server-config.js';
import { executeModerationCommand } from '../src/expansion/moderation.js';
import { GameSessionManager } from '../src/games/session-manager.js';
import { PollRegistry, executeGeneralCommand } from '../src/general-commands.js';
import { buildHelpCenterPayload, handleHelpComponentInteraction } from '../src/help-center.js';
import { executeLibraryCommand } from '../src/library-commands.js';
import {
  processTextCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext
} from '../src/prefix-commands.js';
import { executeTokenCommand } from '../src/token-commands.js';

function createPublicConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '100000000000000001',
    ALLOWED_USER_IDS: '',
    ALLOWED_GUILD_IDS: '900000000000000001',
    COMMAND_PREFIX: '$'
  });
}

function makeFakeUser(id: string, username: string): User {
  return {
    id,
    username,
    tag: `${username}#0001`,
    bot: false,
    createdTimestamp: 1700000000000,
    displayAvatarURL: () => `https://cdn.example.com/avatars/${id}.png`,
    bannerURL: () => null,
    fetch: vi.fn(async () => ({
      id,
      username,
      bannerURL: () => null
    }))
  } as unknown as User;
}

function makeMember(params: {
  id: string;
  username: string;
  guild: Guild;
  perms?: bigint[];
  roleIds?: string[];
  highestPos?: number;
}): GuildMember {
  const user = makeFakeUser(params.id, params.username);
  return {
    id: params.id,
    user,
    guild: params.guild,
    displayName: params.username,
    joinedTimestamp: 1700000500000,
    permissions: new PermissionsBitField(params.perms ?? []),
    roles: {
      highest: { position: params.highestPos ?? 1 },
      cache: new Map((params.roleIds ?? []).map((r) => [r, { id: r, name: r }]))
    },
    kickable: true,
    bannable: true,
    moderatable: true,
    kick: vi.fn(async () => undefined),
    displayAvatarURL: () => `https://cdn.example.com/avatars/${params.id}.png`
  } as unknown as GuildMember;
}

describe('Teaa~ Public-by-Default 4-Tier Permission Policy', () => {
  const config = createPublicConfig();
  const ownerId = '100000000000000001';
  const adminId = '200000000000000002';
  const djId = '300000000000000003';
  const ordinaryId = '400000000000000004';
  const ordinary2Id = '500000000000000005';
  const djRoleId = '800000000000000001';
  const guildId = '900000000000000001';

  const guild = {
    id: guildId,
    name: 'Public Lounge',
    ownerId,
    memberCount: 25,
    maximumBitrate: 96000,
    premiumTier: 0,
    createdTimestamp: 1690000000000,
    iconURL: () => null,
    roles: { cache: new Map() },
    channels: { cache: new Map() },
    members: {
      cache: new Map(),
      ban: vi.fn(async () => undefined),
      fetch: vi.fn(async (id: string) => membersById.get(id) ?? null)
    },
    client: {
      users: {
        fetch: vi.fn(async (id: string) => membersById.get(id)?.user ?? null)
      }
    }
  } as unknown as Guild;

  const ownerMember = makeMember({
    id: ownerId,
    username: 'BotOwner',
    guild,
    perms: [PermissionFlagsBits.Administrator],
    highestPos: 50
  });
  const serverAdminMember = makeMember({
    id: adminId,
    username: 'ServerAdmin',
    guild,
    perms: [
      PermissionFlagsBits.Administrator,
      PermissionFlagsBits.ManageGuild,
      PermissionFlagsBits.BanMembers,
      PermissionFlagsBits.KickMembers
    ],
    highestPos: 30
  });
  const djMember = makeMember({
    id: djId,
    username: 'ClubDJ',
    guild,
    roleIds: [djRoleId],
    highestPos: 10
  });
  const ordinaryMember = makeMember({
    id: ordinaryId,
    username: 'OrdinaryMember',
    guild,
    perms: [],
    highestPos: 1
  });
  const ordinaryMember2 = makeMember({
    id: ordinary2Id,
    username: 'SecondMember',
    guild,
    perms: [],
    highestPos: 1
  });
  const botMember = makeMember({
    id: '999000000000000999',
    username: 'Teaa~',
    guild,
    perms: [PermissionFlagsBits.Administrator],
    highestPos: 40
  });

  const membersById = new Map<string, GuildMember>([
    [ownerId, ownerMember],
    [adminId, serverAdminMember],
    [djId, djMember],
    [ordinaryId, ordinaryMember],
    [ordinary2Id, ordinaryMember2]
  ]);

  function makeSession(): PlaybackSessionState {
    return {
      guildId,
      guildName: guild.name,
      status: 'playing',
      currentTrack: {
        id: 'ytm:1',
        title: 'Starlight',
        artist: 'Muse',
        durationMs: 200_000,
        provider: 'youtube',
        isStream: false
      },
      queue: [
        {
          id: 'ytm:2',
          queueItemId: 'q-2',
          title: 'Knight',
          artist: 'Muse',
          durationMs: 210_000,
          provider: 'youtube',
          isStream: false,
          requestedBy: ordinaryId
        }
      ],
      history: [],
      positionMs: 1000,
      volume: 80,
      repeatMode: 'off',
      autoplay: false,
      voice: { connected: true, channelId: 'vc-1', channelName: 'Music', listenerCount: 3 },
      activeProvider: 'youtube',
      lastError: null,
      updatedAt: new Date().toISOString()
    };
  }

  it('1-5: allows any ordinary server member (not in ALLOWED_USER_IDS) to use help, ping, games, profiles, utilities, music, slash flows, and buttons', async () => {
    const session = makeSession();
    let djOnlyPlayback = false;
    const executedMusic: string[] = [];
    const helpCalls: string[] = [];
    const gameManager = new GameSessionManager(config, () => undefined, () => djRoleId);

    const backend: PrefixCommandBackend = {
      getSession: vi.fn(async () => session),
      sendCommand: vi.fn(async (cmd) => {
        executedMusic.push(cmd.action);
        return session;
      }),
      joinVoice: vi.fn(async () => ({ channelId: 'vc-1', channelName: 'Music', session })),
      playFromQuery: vi.fn(async () => {
        executedMusic.push('play');
        return { mode: 'started' as const, session, track: session.currentTrack! };
      }),
      handleHelp: vi.fn(async (_ctx, raw) => {
        helpCalls.push(raw ?? '');
      }),
      handleGame: async (ctx, rawArgs, activePrefix) => {
        const fakeMsg = {
          guild,
          guildId,
          channelId: 'ch-1',
          author: ordinaryMember.user,
          member: ordinaryMember,
          reply: async (p: unknown) => {
            await ctx.reply(p as never);
            return fakeMsg;
          }
        } as never;
        await gameManager.handlePrefixCommand(fakeMsg, rawArgs, activePrefix);
      },
      handleExtendedGeneral: async (ctx, cmdName, rawArgs) => {
        await executeGeneralCommand(
          {
            command: cmdName,
            guild,
            channelId: 'ch-1',
            callerUser: ordinaryMember.user,
            roleIds: [],
            targetUser: ordinaryMember.user,
            rawArg: rawArgs,
            isSlash: false
          },
          {
            config,
            polls: new PollRegistry(),
            reminderBridge: { isConnected: () => true, reminderOp: vi.fn(async () => ({ reminders: [] })) },
            getDjRoleId: () => djRoleId,
            getTelemetry: () => ({
              wsPingMs: 20,
              bridgeConnected: true,
              lavalinkConnected: true,
              lavalinkNodeId: 'local',
              lavalinkPingMs: 12
            })
          },
          { send: (p) => ctx.reply(p as never) }
        );
      },
      getDjRoleId: () => djRoleId,
      isGuildDjOnlyPlayback: () => djOnlyPlayback,
      hasNoPrefixAccess: () => false,
      getTelemetry: () => ({
        wsPingMs: 20,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'local',
        lavalinkPingMs: 12
      })
    };

    const runAsOrdinary = async (content: string) => {
      const replies: Array<{ embeds?: Array<{ toJSON(): { title?: string; description?: string } }> }> = [];
      const ctx: PrefixCommandContext = {
        content,
        authorBot: false,
        userId: ordinaryId,
        username: 'OrdinaryMember',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        reply: async (p) => {
          replies.push(p as typeof replies[number]);
        }
      };
      await processTextCommand(ctx, backend, config);
      return replies[0];
    };

    // 1. Ordinary member runs $help & navigates Help Center
    await runAsOrdinary('$help');
    expect(helpCalls).toHaveLength(1);
    const helpUpdates: unknown[] = [];
    const helpNav = await handleHelpComponentInteraction(
      {
        customId: 'sonora:help:cat:music:home',
        guildId,
        user: { id: ordinaryId },
        member: { roles: [] },
        replied: false,
        deferred: false,
        isStringSelectMenu: () => false,
        update: vi.fn(async (p) => {
          helpUpdates.push(p);
        }),
        reply: vi.fn()
      } as never,
      config
    );
    expect(helpNav).toBe(true);
    expect(helpUpdates).toHaveLength(1);
    const homeHelp = buildHelpCenterPayload({ page: 'home', prefix: '$' });
    expect(homeHelp.embeds[0]?.toJSON().title).toBe('Teaa~');

    // 2. Ordinary member runs $ping, $game rps, $av, $userinfo, $serverinfo, $calculator
    const pingReply = await runAsOrdinary('$ping');
    expect(pingReply?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');
    const gameReply = await runAsOrdinary('$game rps rock');
    expect(JSON.stringify(gameReply?.embeds?.[0]?.toJSON())).toContain('Paper');
    const avReply = await runAsOrdinary('$av');
    expect(avReply?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');
    const uiReply = await runAsOrdinary('$userinfo');
    expect(uiReply?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');
    const calcReply = await runAsOrdinary('$calculator 2 + 2');
    expect(JSON.stringify(calcReply?.embeds?.[0]?.toJSON())).toContain('4');

    // 3. Ordinary member uses music commands without individual approval
    await runAsOrdinary('$p starlight');
    await runAsOrdinary('$pause');
    await runAsOrdinary('$skip');
    await runAsOrdinary('$shuffle');
    await runAsOrdinary('$queue');
    expect(executedMusic).toEqual(expect.arrayContaining(['play', 'pause', 'skip', 'shuffle']));

    // 4. Ordinary member uses slash-equivalent executors for public features (general, library, personal tokens)
    const slashGeneralReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeGeneralCommand(
      {
        command: '8ball',
        guild,
        channelId: 'ch-1',
        callerUser: ordinaryMember.user,
        roleIds: [],
        rawArg: 'Will music play?',
        isSlash: true
      },
      {
        config,
        polls: new PollRegistry(),
        reminderBridge: { isConnected: () => true, reminderOp: vi.fn(async () => ({ reminders: [] })) },
        getTelemetry: () => ({
          wsPingMs: 20,
          bridgeConnected: true,
          lavalinkConnected: true,
          lavalinkNodeId: 'local',
          lavalinkPingMs: 12
        })
      },
      { send: async (p) => { slashGeneralReplies.push(p as typeof slashGeneralReplies[number]); } }
    );
    expect(slashGeneralReplies[0]?.embeds[0]?.toJSON().title).not.toBe('Access Denied');

    const libReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeLibraryCommand(
      {
        guild,
        callerUser: ordinaryMember.user,
        roleIds: [],
        commandName: 'history',
        rawArgs: '',
        prefix: '$'
      },
      {
        config,
        bridge: {
          isConnected: () => true,
          getSession: async () => session,
          libraryOp: vi.fn(async () => ({ ok: true, history: [] }))
        }
      },
      { send: async (p) => { libReplies.push(p as typeof libReplies[number]); } }
    );
    expect(libReplies[0]?.embeds[0]?.toJSON().title).not.toBe('Access Denied');

    const tokReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeTokenCommand(
      {
        guild,
        callerUser: ordinaryMember.user,
        roleIds: [],
        commandName: 'daily',
        rawArgs: '',
        prefix: '$'
      },
      {
        config,
        tokenBridge: {
          isConnected: () => true,
          tokenOp: vi.fn(async () => ({
            ok: true,
            claimedAmount: 100,
            wallet: {
              userId: ordinaryId,
              username: 'OrdinaryMember',
              balance: 100,
              totalEarned: 100,
              totalSpent: 0,
              lastDailyClaimAt: new Date().toISOString(),
              dailyStreak: 1,
              lastListeningRewardAt: null,
              listeningDayKey: null,
              listeningDailyEarned: 0,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }
          }))
        }
      },
      { send: async (p) => { tokReplies.push(p as typeof tokReplies[number]); } }
    );
    expect(tokReplies[0]?.embeds[0]?.toJSON().title).not.toBe('Access Denied');

    // 5. Ordinary member clicks public playback buttons
    const btnUpdates: unknown[] = [];
    const btnHandled = await processControlButtonInteraction(
      {
        customId: 'sonora:np:toggle',
        userId: ordinaryId,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        replied: false,
        deferred: false,
        update: vi.fn(async (p) => {
          btnUpdates.push(p);
        }),
        reply: vi.fn(),
        followUp: vi.fn()
      },
      {
        getSession: async () => session,
        sendCommand: async () => ({ ...session, status: 'paused' }),
        getDjRoleId: () => djRoleId,
        isGuildDjOnlyPlayback: () => djOnlyPlayback
      },
      {
        ownerIds: config.discord.ownerIds,
        allowedGuildIds: config.discord.allowedGuildIds
      }
    );
    expect(btnHandled).toBe(true);
    expect(btnUpdates).toHaveLength(1);

    // Optional DJ-Only mode restricts mutating music actions to DJ Role / Server Admin / Bot Owner
    djOnlyPlayback = true;
    const djBlockedReply = await runAsOrdinary('$skip');
    expect(djBlockedReply?.embeds?.[0]?.toJSON().description).toBe(PERMISSION_ERRORS.djRequired);

    const djPermitted = evaluatePlaybackPermission({
      userId: djId,
      guildId,
      userRoleIds: [djRoleId],
      ownerIds: config.discord.ownerIds,
      allowedGuildIds: config.discord.allowedGuildIds,
      djRoleId,
      djOnlyPlayback: true
    });
    expect(djPermitted.allowed).toBe(true);
    expect(djPermitted.role).toBe('dj');
  });

  it('6-10: separates PUBLIC, SERVER_ADMIN, and BOT_OWNER strictly (no privilege escalation)', async () => {
    const channel = { id: 'ch-1', type: ChannelType.GuildText } as unknown as TextChannel;

    // 6. Ordinary member CANNOT kick or ban other members
    const ordinaryModReplies: Array<{ embeds: Array<{ toJSON(): { title?: string; description?: string } }> }> = [];
    await executeModerationCommand(
      'ban',
      [ordinary2Id, 'reason'],
      `${ordinary2Id} reason`,
      { guild, caller: ordinaryMember, botMember, channel, config, bridge: { isConnected: () => true, expansionOp: vi.fn() } as never },
      { send: async (p) => { ordinaryModReplies.push(p as typeof ordinaryModReplies[number]); } }
    );
    expect(ordinaryModReplies[0]?.embeds[0]?.toJSON().title).toBe('Missing Permission');

    await executeModerationCommand(
      'kick',
      [ordinary2Id],
      ordinary2Id,
      { guild, caller: ordinaryMember, botMember, channel, config, bridge: { isConnected: () => true, expansionOp: vi.fn() } as never },
      { send: async (p) => { ordinaryModReplies.push(p as typeof ordinaryModReplies[number]); } }
    );
    expect(ordinaryModReplies[1]?.embeds[0]?.toJSON().title).toBe('Missing Permission');

    // 7. Ordinary member CANNOT modify server-wide settings or configuration
    const prefixStore: PrefixNoPrefixStore = {
      getGuildPrefix: () => '$',
      prefixOp: vi.fn(async () => ({ guildId, prefix: '!' })),
      noprefixOp: vi.fn(async () => ({ grants: [] }))
    };
    const ordinarySettingsReplies: Array<{ embeds: Array<{ toJSON(): { description?: string } }> }> = [];
    await executeSettingsPrefix(
      {
        guild,
        userId: ordinaryId,
        roleIds: [],
        hasManageGuild: false,
        subcommand: 'set',
        prefixValue: '!'
      },
      { config, store: prefixStore },
      { send: async (p) => { ordinarySettingsReplies.push(p as typeof ordinarySettingsReplies[number]); } }
    );
    expect(ordinarySettingsReplies[0]?.embeds[0]?.toJSON().description).toBe(
      PERMISSION_ERRORS.serverAdminRequired
    );

    const ordinaryConfigReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeConfigCommand(
      'logs',
      ['<#123>'],
      {
        guild,
        caller: ordinaryMember,
        channel,
        prefix: '$',
        bridge: { isConnected: () => true, expansionOp: vi.fn() } as never
      },
      { send: async (p) => { ordinaryConfigReplies.push(p as typeof ordinaryConfigReplies[number]); } }
    );
    expect(ordinaryConfigReplies[0]?.embeds[0]?.toJSON().title).toBe('Missing Permission');

    // 8. Server administrator CAN execute server-management actions (prefix set, kick/ban, server config)
    const adminPrefixReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeSettingsPrefix(
      {
        guild,
        userId: adminId,
        roleIds: [],
        hasManageGuild: true,
        subcommand: 'set',
        prefixValue: '!'
      },
      { config, store: prefixStore },
      { send: async (p) => { adminPrefixReplies.push(p as typeof adminPrefixReplies[number]); } }
    );
    expect(adminPrefixReplies[0]?.embeds[0]?.toJSON().title).toBe('Server Prefix Updated');

    const adminModReplies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> = [];
    await executeModerationCommand(
      'kick',
      [ordinary2Id, 'clean'],
      `${ordinary2Id} clean`,
      {
        guild,
        caller: serverAdminMember,
        botMember,
        channel,
        config,
        bridge: {
          isConnected: () => true,
          expansionOp: vi.fn(async () => ({ ok: true, modCase: { caseNumber: 1 } }))
        } as never
      },
      { send: async (p) => { adminModReplies.push(p as typeof adminModReplies[number]); } }
    );
    expect(adminModReplies[0]?.embeds[0]?.toJSON().title).toBe('Member Kicked');

    // 9. Server administrator CANNOT execute Teaa~ BOT_OWNER operations (no-prefix admin, token admin, invite, API admin)
    expect(
      evaluateAdminPermission({
        userId: adminId,
        guildId,
        ownerIds: config.discord.ownerIds,
        allowedGuildIds: config.discord.allowedGuildIds,
        isServerAdmin: true
      })
    ).toMatchObject({ allowed: false, reason: PERMISSION_ERRORS.botOwnerRequired });

    const adminTokenReplies: Array<{ embeds: Array<{ toJSON(): { description?: string } }> }> = [];
    await executeTokenCommand(
      {
        guild,
        callerUser: serverAdminMember.user,
        roleIds: [],
        commandName: 'token',
        rawArgs: `grant <@${ordinaryId}> 100`,
        prefix: '$'
      },
      { config, tokenBridge: { isConnected: () => true, tokenOp: vi.fn() } as never },
      { send: async (p) => { adminTokenReplies.push(p as typeof adminTokenReplies[number]); } }
    );
    expect(adminTokenReplies[0]?.embeds[0]?.toJSON().description).toContain('Teaa~ owner');

    const adminNoPrefixReplies: Array<{ embeds: Array<{ toJSON(): { description?: string } }> }> = [];
    await handleNoPrefixPrefixCommand(
      {
        guild,
        author: serverAdminMember.user,
        member: serverAdminMember,
        reply: async (p: unknown) => {
          adminNoPrefixReplies.push(p as typeof adminNoPrefixReplies[number]);
          return p;
        }
      } as never,
      `grant <@${ordinaryId}>`,
      '$',
      { config, store: prefixStore }
    );
    expect(adminNoPrefixReplies[0]?.embeds[0]?.toJSON().description).toBe(
      PERMISSION_ERRORS.botOwnerRequired
    );

    // 10. ONLY DISCORD_OWNER_IDS can execute BOT_OWNER operations
    expect(
      evaluateAdminPermission({
        userId: ownerId,
        guildId,
        ownerIds: config.discord.ownerIds,
        allowedGuildIds: config.discord.allowedGuildIds
      }).allowed
    ).toBe(true);
    expect(evaluateDjPermission({ userId: ownerId, guildId, ownerIds: config.discord.ownerIds, allowedGuildIds: config.discord.allowedGuildIds }).allowed).toBe(true);
    expect(evaluateServerAdminPermission({ userId: ownerId, guildId, ownerIds: config.discord.ownerIds, allowedGuildIds: config.discord.allowedGuildIds }).allowed).toBe(true);
    expect(evaluatePermission({ userId: ordinaryId, guildId, ownerIds: config.discord.ownerIds, allowedGuildIds: config.discord.allowedGuildIds }, 'BOT_OWNER').allowed).toBe(false);
  });

  it('11-12: keeps no-prefix access independently controlled and enforces identical rules across prefix, slash, and no-prefix', async () => {
    const grants: NoPrefixGrant[] = [];
    const store: PrefixNoPrefixStore = {
      getGuildPrefix: () => '$',
      prefixOp: vi.fn(async () => ({ guildId, prefix: '$' })),
      noprefixOp: vi.fn(async (payload) => {
        if (payload.action === 'grant') {
          const entry: NoPrefixGrant = {
            id: 1,
            guildId: payload.guildId,
            userId: payload.userId,
            username: payload.username,
            grantedBy: payload.grantedBy,
            note: payload.note,
            durationKey: 'permanent',
            expiresAt: null,
            source: 'owner_grant',
            createdAt: new Date().toISOString()
          };
          grants.push(entry);
          return { hasAccess: true, grant: entry, grants: [...grants] };
        }
        return { grants: [...grants] };
      })
    };

    const pingReplies: string[] = [];
    const backend: PrefixCommandBackend = {
      getSession: vi.fn(async () => makeSession()),
      sendCommand: vi.fn(async () => makeSession()),
      joinVoice: vi.fn(async () => ({ channelId: 'vc-1', channelName: 'Music' })),
      playFromQuery: vi.fn(async () => ({ mode: 'started' as const, session: makeSession(), track: makeSession().currentTrack! })),
      handleNoPrefix: async (ctx, rawArgs, prefix) => {
        await handleNoPrefixPrefixCommand(
          {
            guild,
            author: ctx.userId === adminId ? serverAdminMember.user : ordinaryMember.user,
            member: ctx.userId === adminId ? serverAdminMember : ordinaryMember,
            reply: async (p: unknown) => {
              await ctx.reply(p as never);
              return p;
            }
          } as never,
          rawArgs,
          prefix,
          { config, store }
        );
      },
      hasNoPrefixAccess: (gId, uId) =>
        grants.some((g) => g.userId === uId && (g.guildId === gId || g.guildId === '*')),
      getTelemetry: () => ({
        wsPingMs: 20,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'local',
        lavalinkPingMs: 10
      })
    };

    // 11. Ordinary member CAN run "$ping" with prefix, CANNOT run bare "ping" without a no-prefix grant
    const withPrefix = await processTextCommand(
      {
        content: '$ping',
        authorBot: false,
        userId: ordinaryId,
        username: 'OrdinaryMember',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async () => {
          pingReplies.push('ok');
        }
      },
      backend,
      config,
      undefined,
      { allowNoPrefix: true }
    );
    expect(withPrefix).toBe(true);
    expect(pingReplies).toHaveLength(1);

    const withoutPrefixBefore = await processTextCommand(
      {
        content: 'ping',
        authorBot: false,
        userId: ordinaryId,
        username: 'OrdinaryMember',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async () => {
          pingReplies.push('unexpected');
        }
      },
      backend,
      config,
      undefined,
      { allowNoPrefix: true }
    );
    expect(withoutPrefixBefore).toBe(false);
    expect(pingReplies).toHaveLength(1);

    // Owner grants individual no-prefix access -> now "ping" executes cleanly
    await store.noprefixOp({
      action: 'grant',
      guildId,
      userId: ordinaryId,
      username: 'OrdinaryMember',
      grantedBy: ownerId,
      note: null
    });

    const withoutPrefixAfter = await processTextCommand(
      {
        content: 'ping',
        authorBot: false,
        userId: ordinaryId,
        username: 'OrdinaryMember',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async () => {
          pingReplies.push('ok-noprefix');
        }
      },
      backend,
      config,
      undefined,
      { allowNoPrefix: true }
    );
    expect(withoutPrefixAfter).toBe(true);
    expect(pingReplies).toEqual(['ok', 'ok-noprefix']);

    // 12. Even WITH a no-prefix grant, prefix, slash, and no-prefix enforce the same security rules:
    // server admin with ManageGuild CANNOT use no-prefix `noprefix list`, `$noprefix list`, or `/noprefix list`
    await store.noprefixOp({
      action: 'grant',
      guildId,
      userId: adminId,
      username: 'ServerAdmin',
      grantedBy: ownerId,
      note: null
    });

    const npModeReplies: Array<{ embeds?: Array<{ toJSON(): { description?: string } }> }> = [];
    await processTextCommand(
      {
        content: 'noprefix list',
        authorBot: false,
        userId: adminId,
        username: 'ServerAdmin',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        isServerAdmin: true,
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async (p) => {
          npModeReplies.push(p as typeof npModeReplies[number]);
        }
      },
      backend,
      config,
      undefined,
      { allowNoPrefix: true }
    );
    expect(npModeReplies[0]?.embeds?.[0]?.toJSON().description).toBe(
      PERMISSION_ERRORS.botOwnerRequired
    );

    const prefixModeReplies: Array<{ embeds?: Array<{ toJSON(): { description?: string } }> }> = [];
    await processTextCommand(
      {
        content: '$noprefix list',
        authorBot: false,
        userId: adminId,
        username: 'ServerAdmin',
        avatarUrl: null,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        isServerAdmin: true,
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async (p) => {
          prefixModeReplies.push(p as typeof prefixModeReplies[number]);
        }
      },
      backend,
      config
    );
    expect(prefixModeReplies[0]?.embeds?.[0]?.toJSON().description).toBe(
      PERMISSION_ERRORS.botOwnerRequired
    );

    const slashReplies: Array<{ embeds?: Array<{ toJSON(): { description?: string } }>; flags?: number }> = [];
    await handleNoPrefixSlashCommand(
      {
        guild,
        guildId,
        user: serverAdminMember.user,
        options: {
          getSubcommand: () => 'list',
          getUser: () => null,
          getString: () => null
        },
        reply: vi.fn(async (p) => {
          slashReplies.push(p as typeof slashReplies[number]);
        })
      } as never,
      { config, store }
    );
    expect(slashReplies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(slashReplies[0]?.embeds?.[0]?.toJSON().description).toBe(
      PERMISSION_ERRORS.botOwnerRequired
    );
  });
});
