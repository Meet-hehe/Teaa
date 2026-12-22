import { describe, expect, it, vi } from 'vitest';
import type { ChatInputCommandInteraction, Guild, Message, User } from 'discord.js';
import { evaluateAdminPermission, evaluatePlaybackPermission } from '@sonora/music-core';
import {
  parseConfig,
  type ApprovedUser,
  type NoPrefixGrant,
  type PlaybackSessionState
} from '@sonora/shared';
import {
  canManageApprovedUsers,
  handleAccessPrefixCommand,
  handleAccessSlashCommand,
  handleNoPrefixPrefixCommand,
  type PrefixNoPrefixStore,
  type UserAccessStore
} from '../src/access-and-prefix.js';
import { findMissingSlashToPrefixMappings } from '../src/command-registry.js';
import { buildSlashCommandPayloads } from '../src/commands.js';
import { processControlButtonInteraction } from '../src/controls.js';
import { GameSessionManager } from '../src/games/session-manager.js';
import {
  buildHelpCenterPayload,
  extractHelpComponentCustomIds
} from '../src/help-center.js';
import {
  parseTextCommand,
  processTextCommand,
  type PrefixCommandBackend
} from '../src/prefix-commands.js';

function createConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '100000000000000001',
    ALLOWED_USER_IDS: '100000000000000001',
    ALLOWED_GUILD_IDS: '900000000000000001,900000000000000002',
    COMMAND_PREFIX: '$'
  });
}

function makeFakeUser(id: string, username: string, bot = false): User {
  return {
    id,
    username,
    tag: `${username}#0001`,
    bot,
    displayAvatarURL: () => `https://cdn.example.com/avatars/${id}.png`
  } as unknown as User;
}

function makeFakeGuild(guildId: string, name: string, users: Array<{ id: string; username: string; roleIds?: string[]; bot?: boolean }>): Guild {
  const memberEntries = users.map((u) => {
    const user = makeFakeUser(u.id, u.username, u.bot);
    return [
      u.id,
      {
        id: u.id,
        user,
        displayName: u.username,
        roles: {
          cache: new Map((u.roleIds ?? []).map((r) => [r, { id: r, name: r }]))
        }
      }
    ] as const;
  });
  const membersMap = new Map(memberEntries);

  return {
    id: guildId,
    name,
    members: {
      cache: membersMap,
      fetch: vi.fn(async (id: string) => membersMap.get(id) ?? null)
    },
    client: {
      users: {
        fetch: vi.fn(async (id: string) => membersMap.get(id)?.user ?? null)
      }
    }
  } as unknown as Guild;
}

function createMemoryAccessAndNoPrefixStore(config: ReturnType<typeof createConfig>) {
  let approved: ApprovedUser[] = [];
  let noPrefix: NoPrefixGrant[] = [];
  let nextId = 1;

  const store: UserAccessStore & PrefixNoPrefixStore = {
    getGuildPrefix: () => '$',
    getEffectiveAllowedUserIds: (guildId?: string | null) => {
      const dynamicIds = approved
        .filter((e) => e.guildId === '*' || (guildId ? e.guildId === guildId : false))
        .map((e) => e.userId);
      return Array.from(new Set([...config.discord.allowedUserIds, ...dynamicIds]));
    },
    prefixOp: vi.fn(async () => ({ guildId: '900000000000000001', prefix: '$' })),
    accessOp: vi.fn(async (payload) => {
      if (payload.action === 'add') {
        if (config.discord.ownerIds.includes(payload.userId)) {
          throw new Error('Configured owner already has permanent access.');
        }
        const now = new Date().toISOString();
        const existingIdx = approved.findIndex(
          (e) => e.guildId === payload.guildId && e.userId === payload.userId
        );
        const entry: ApprovedUser = {
          id: existingIdx >= 0 ? approved[existingIdx]!.id : nextId++,
          guildId: payload.guildId,
          userId: payload.userId,
          username: payload.username,
          addedBy: payload.addedBy,
          note: payload.note,
          createdAt: now,
          updatedAt: now
        };
        if (existingIdx >= 0) approved[existingIdx] = entry;
        else approved.unshift(entry);
        return { hasAccess: true, approval: entry, approvedUsers: [...approved] };
      }
      if (payload.action === 'remove') {
        if (config.discord.ownerIds.includes(payload.userId)) {
          throw new Error('Configured Teaa~ owners have protected access that cannot be removed.');
        }
        const before = approved.length;
        approved = approved.filter(
          (e) => !(e.guildId === payload.guildId && e.userId === payload.userId)
        );
        return {
          removed: approved.length < before,
          approvedUsers: [...approved]
        };
      }
      if (payload.action === 'list') {
        const list = payload.guildId
          ? approved.filter((e) => e.guildId === payload.guildId || e.guildId === '*')
          : approved;
        return { approvedUsers: [...list] };
      }
      const approval =
        approved.find((e) => e.userId === payload.userId && e.guildId === '*') ??
        approved.find((e) => e.userId === payload.userId && e.guildId === payload.guildId) ??
        null;
      return {
        hasAccess:
          Boolean(approval) ||
          config.discord.ownerIds.includes(payload.userId) ||
          config.discord.allowedUserIds.includes(payload.userId),
        approval,
        approvedUsers: []
      };
    }),
    noprefixOp: vi.fn(async (payload) => {
      if (payload.action === 'grant') {
        const now = new Date().toISOString();
        const entry: NoPrefixGrant = {
          id: nextId++,
          guildId: payload.guildId,
          userId: payload.userId,
          username: payload.username,
          grantedBy: payload.grantedBy,
          note: payload.note,
          durationKey: 'permanent',
          expiresAt: null,
          source: 'owner_grant',
          createdAt: now
        };
        noPrefix = noPrefix.filter(
          (g) => !(g.guildId === payload.guildId && g.userId === payload.userId)
        );
        noPrefix.unshift(entry);
        return { hasAccess: true, grant: entry, grants: [...noPrefix] };
      }
      if (payload.action === 'revoke') {
        const before = noPrefix.length;
        noPrefix = noPrefix.filter(
          (g) => !(g.guildId === payload.guildId && g.userId === payload.userId)
        );
        return { removed: noPrefix.length < before, grants: [...noPrefix] };
      }
      if (payload.action === 'list') {
        const list = payload.guildId
          ? noPrefix.filter((g) => g.guildId === payload.guildId || g.guildId === '*')
          : noPrefix;
        return { grants: [...list] };
      }
      const grant =
        noPrefix.find((g) => g.userId === payload.userId && (g.guildId === payload.guildId || g.guildId === '*')) ??
        null;
      return { hasAccess: Boolean(grant), grant, grants: [] };
    })
  };

  const hasNoPrefix = (guildId: string, userId: string) =>
    config.discord.ownerIds.includes(userId) ||
    noPrefix.some((g) => g.userId === userId && (g.guildId === guildId || g.guildId === '*'));

  return { store, hasNoPrefix };
}

function makeMessage(guild: Guild, user: User, content: string, roleIds: string[] = []): Message {
  const replies: Array<Record<string, unknown>> = [];
  return {
    guild,
    guildId: guild.id,
    channelId: 'chan-1',
    author: user,
    content,
    member: {
      id: user.id,
      user,
      roles: {
        cache: new Map(roleIds.map((r) => [r, { id: r, name: r }]))
      }
    },
    reply: vi.fn(async (payload: Record<string, unknown>) => {
      replies.push(payload);
      return payload;
    }),
    _replies: replies
  } as unknown as Message & { _replies: Array<Record<string, unknown>> };
}

describe('Teaa~ Approved User Access Management', () => {
  it('includes /access <-> $access parity and Help Center entries without custom_id collisions', () => {
    const missing = findMissingSlashToPrefixMappings(buildSlashCommandPayloads(), (ex, p) =>
      parseTextCommand(ex, p, false)
    );
    expect(missing).toEqual([]);

    const help = buildHelpCenterPayload({
      page: 'access',
      prefix: '$',
      callerAccess: { isOwner: true }
    });
    const ids = extractHelpComponentCustomIds(help.components);
    expect(new Set(ids).size).toBe(ids.length);
    const jsonFields = help.embeds[0]!.toJSON().fields ?? [];
    const fieldText = jsonFields.map((f) => f.value).join('\n');
    expect(fieldText).toContain('access list');
    expect(fieldText).toContain('access add');
  });

  it('allows ordinary second account immediately under Public-by-Default, keeps no-prefix and DJ separate, and keeps $access owner-only', async () => {
    const config = createConfig();
    const ownerId = '100000000000000001';
    const secondId = '200000000000000002';
    const djUserId = '300000000000000003';
    const djRoleId = '800000000000000001';
    const guildId = '900000000000000001';

    const ownerUser = makeFakeUser(ownerId, 'OwnerMain');
    const secondUser = makeFakeUser(secondId, 'OwnerAlt');
    const djUser = makeFakeUser(djUserId, 'ServerDJ');
    const guild = makeFakeGuild(guildId, 'Teaa Lounge', [
      { id: ownerId, username: 'OwnerMain' },
      { id: secondId, username: 'OwnerAlt' },
      { id: djUserId, username: 'ServerDJ', roleIds: [djRoleId] }
    ]);

    const { store, hasNoPrefix } = createMemoryAccessAndNoPrefixStore(config);
    const session: PlaybackSessionState = {
      guildId,
      guildName: guild.name,
      status: 'playing',
      currentTrack: {
        id: 'ytm:1',
        title: 'After Hours',
        artist: 'The Weeknd',
        durationMs: 240_000,
        provider: 'youtube',
        isStream: false
      },
      queue: [],
      history: [],
      positionMs: 1000,
      volume: 80,
      repeatMode: 'off',
      autoplay: false,
      voice: { connected: true, channelId: 'vc-1', channelName: 'Music', listenerCount: 2 },
      activeProvider: 'youtube',
      lastError: null,
      updatedAt: new Date().toISOString()
    };

    const games = new GameSessionManager(
      config,
      () => undefined,
      () => djRoleId,
      undefined,
      (gId) => store.getEffectiveAllowedUserIds!(gId)
    );

    const playFromQuery = vi.fn(async () => ({
      mode: 'started' as const,
      session,
      track: session.currentTrack!
    }));
    const getExtendedGeneral = vi.fn(async () => undefined);

    const makeBackend = (): PrefixCommandBackend => ({
      getSession: vi.fn(async () => session),
      sendCommand: vi.fn(async () => session),
      joinVoice: vi.fn(async () => ({ channelId: 'vc-1', channelName: 'Music', session })),
      playFromQuery,
      handleAccess: async (ctx, rawArgs, prefix) => {
        const msg = makeMessage(guild, ctx.userId === ownerId ? ownerUser : secondUser, ctx.content, ctx.userRoleIds);
        await handleAccessPrefixCommand(msg, rawArgs, prefix, { config, store, getDjRoleId: () => djRoleId });
        await ctx.reply((msg as unknown as { _replies: Array<Record<string, unknown>> })._replies[0] ?? {});
      },
      handleNoPrefix: async (ctx, rawArgs, prefix) => {
        const msg = makeMessage(guild, ctx.userId === ownerId ? ownerUser : secondUser, ctx.content, ctx.userRoleIds);
        await handleNoPrefixPrefixCommand(msg, rawArgs, prefix, { config, store, getDjRoleId: () => djRoleId });
        await ctx.reply((msg as unknown as { _replies: Array<Record<string, unknown>> })._replies[0] ?? {});
      },
      handleGame: async (ctx, rawArgs, activePrefix) => {
        const msg = makeMessage(guild, ctx.userId === ownerId ? ownerUser : secondUser, ctx.content, ctx.userRoleIds);
        await games.handlePrefixCommand(msg, rawArgs, activePrefix);
        await ctx.reply((msg as unknown as { _replies: Array<Record<string, unknown>> })._replies[0] ?? {});
      },
      handleExtendedGeneral: getExtendedGeneral,
      getServerPrefix: () => '$',
      getAllowedUserIds: (gId) => store.getEffectiveAllowedUserIds!(gId),
      getDjRoleId: () => djRoleId,
      hasNoPrefixAccess: (gId, uId) => hasNoPrefix(gId, uId),
      getTelemetry: () => ({
        wsPingMs: 25,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'local',
        lavalinkPingMs: 12
      })
    });

    const backend = makeBackend();

    // 1. Even without individual approval, second account can run public commands ($ping)
    const initialPingReplies: Array<{ embeds?: Array<{ toJSON(): { title?: string } }> }> = [];
    await processTextCommand(
      {
        messageId: 'm1',
        content: '$ping',
        userId: secondId,
        username: 'OwnerAlt',
        authorBot: false,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        reply: async (p) => {
          initialPingReplies.push(p as typeof initialPingReplies[number]);
        }
      },
      backend,
      config
    );
    expect(initialPingReplies[0]?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');

    // 2. Second account (or unprivileged member) cannot run owner-only $access add/remove/list/check
    const blockedMsg = makeMessage(guild, secondUser, `$access add <@${secondId}>`);
    await handleAccessPrefixCommand(blockedMsg, `add <@${secondId}>`, '$', {
      config,
      store,
      getDjRoleId: () => djRoleId
    });
    const blockedReply = (blockedMsg as unknown as { _replies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> })._replies[0]!;
    expect(blockedReply.embeds[0]!.toJSON().title).toBe('Owner Only');

    // 3. Owner authorizes second account using $access add @second
    const addMsg = makeMessage(guild, ownerUser, `$access add <@${secondId}>`);
    await handleAccessPrefixCommand(addMsg, `add <@${secondId}>`, '$', {
      config,
      store,
      getDjRoleId: () => djRoleId
    });
    const addReply = (addMsg as unknown as { _replies: Array<{ embeds: Array<{ toJSON(): { title?: string; description?: string } }> }> })._replies[0]!;
    expect(addReply.embeds[0]!.toJSON().title).toBe('Approved User Added');
    expect(addReply.embeds[0]!.toJSON().description).toContain(`<@${secondId}>`);

    // 4. Second account can now run music ($p), games ($game rps), utilities ($ping), and playback buttons
    await processTextCommand(
      {
        messageId: 'm2',
        content: '$p after hours',
        userId: secondId,
        username: 'OwnerAlt',
        authorBot: false,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        reply: vi.fn()
      },
      backend,
      config
    );
    expect(playFromQuery).toHaveBeenCalledTimes(1);

    const pingReplies: Array<{ embeds?: Array<{ toJSON(): { title?: string } }> }> = [];
    await processTextCommand(
      {
        messageId: 'm3',
        content: '$ping',
        userId: secondId,
        username: 'OwnerAlt',
        authorBot: false,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        reply: async (p) => {
          pingReplies.push(p as typeof pingReplies[number]);
        }
      },
      backend,
      config
    );
    expect(pingReplies[0]?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');

    const gameReplies: Array<{ embeds?: Array<{ toJSON(): { title?: string } }> }> = [];
    await processTextCommand(
      {
        messageId: 'm4',
        content: '$game rps rock',
        userId: secondId,
        username: 'OwnerAlt',
        authorBot: false,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: 'vc-1',
        reply: async (p) => {
          gameReplies.push(p as typeof gameReplies[number]);
        }
      },
      backend,
      config
    );
    expect(gameReplies[0]?.embeds?.[0]?.toJSON().title).not.toBe('Access Denied');

    const btnUpdate = vi.fn();
    const btnHandled = await processControlButtonInteraction(
      {
        customId: 'sonora:np:toggle',
        userId: secondId,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        replied: false,
        deferred: false,
        update: btnUpdate,
        reply: vi.fn(),
        followUp: vi.fn()
      },
      {
        getSession: async () => session,
        sendCommand: async () => ({ ...session, status: 'paused' }),
        getDjRoleId: () => djRoleId
      },
      {
        ownerIds: config.discord.ownerIds,
        allowedUserIds: store.getEffectiveAllowedUserIds!(guildId),
        allowedGuildIds: config.discord.allowedGuildIds
      }
    );
    expect(btnHandled).toBe(true);
    expect(btnUpdate).toHaveBeenCalledTimes(1);

    // 5. Approved second account still does NOT have owner privileges ($access / $noprefix / admin)
    expect(
      evaluateAdminPermission({
        userId: secondId,
        guildId,
        ownerIds: config.discord.ownerIds,
        allowedUserIds: store.getEffectiveAllowedUserIds!(guildId),
        allowedGuildIds: config.discord.allowedGuildIds
      }).allowed
    ).toBe(false);
    expect(
      canManageApprovedUsers({
        config,
        userId: secondId,
        guildId,
        userRoleIds: [],
        allowedUserIds: store.getEffectiveAllowedUserIds!(guildId)
      }).allowed
    ).toBe(false);

    // 6. No-prefix stays separate: second account CANNOT run `ping` without `$` until granted via $noprefix
    const noPrefixRejected = await processTextCommand(
      {
        messageId: 'm5',
        content: 'ping',
        userId: secondId,
        username: 'OwnerAlt',
        authorBot: false,
        guildId,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: 'vc-1',
        reply: vi.fn()
      },
      backend,
      config,
      undefined,
      { allowNoPrefix: true }
    );
    expect(noPrefixRejected).toBe(false);

    // Owner CAN run bare commands without grant, and separate DJ role user keeps 'dj' role
    const djPerm = evaluatePlaybackPermission({
      userId: djUserId,
      guildId,
      userRoleIds: [djRoleId],
      ownerIds: config.discord.ownerIds,
      allowedUserIds: store.getEffectiveAllowedUserIds!(guildId),
      allowedGuildIds: config.discord.allowedGuildIds,
      djRoleId
    });
    expect(djPerm.role).toBe('dj');

    // 7. $access list & $access check show Public-by-Default policy overview + DJ/no-prefix separation
    const listMsg = makeMessage(guild, ownerUser, '$access list');
    await handleAccessPrefixCommand(listMsg, 'list', '$', {
      config,
      store,
      getDjRoleId: () => djRoleId
    });
    const listJson = (listMsg as unknown as { _replies: Array<{ embeds: Array<{ toJSON(): { title?: string; fields?: Array<{ name: string; value: string }> } }> }> })._replies[0]!.embeds[0]!.toJSON();
    expect(listJson.title).toBe('Teaa~ Public-by-Default Permissions');
    const policyField = listJson.fields?.find((f) => f.name.includes('4-Tier'));
    expect(policyField?.value).toContain('PUBLIC');
    expect(policyField?.value).toContain(`<@&${djRoleId}>`);

    const checkMsg = makeMessage(guild, ownerUser, `$access check <@${secondId}>`);
    await handleAccessPrefixCommand(checkMsg, `check <@${secondId}>`, '$', {
      config,
      store,
      getDjRoleId: () => djRoleId
    });
    const checkJson = (checkMsg as unknown as { _replies: Array<{ embeds: Array<{ toJSON(): { fields?: Array<{ name: string; value: string }> } }> }> })._replies[0]!.embeds[0]!.toJSON();
    expect(checkJson.fields?.find((f) => f.name === 'Access Tier')?.value).toContain('Approved (SQLite)');
    expect(checkJson.fields?.find((f) => f.name === 'No-Prefix Access')?.value).toContain('Not Granted');

    // 8. Owner protection: $access remove @owner is rejected
    const rmOwnerMsg = makeMessage(guild, ownerUser, `$access remove <@${ownerId}>`);
    await handleAccessPrefixCommand(rmOwnerMsg, `remove <@${ownerId}>`, '$', {
      config,
      store,
      getDjRoleId: () => djRoleId
    });
    const rmOwnerJson = (rmOwnerMsg as unknown as { _replies: Array<{ embeds: Array<{ toJSON(): { title?: string } }> }> })._replies[0]!.embeds[0]!.toJSON();
    expect(rmOwnerJson.title).toBe('Protected Owner Access');

    // 9. Removing legacy entry removes legacy record while public access stays open to second account
    const slashReplies: Array<Record<string, unknown>> = [];
    const fakeSlash = {
      guild,
      guildId,
      user: ownerUser,
      options: {
        getSubcommand: () => 'remove',
        getUser: () => secondUser,
        getString: () => 'guild'
      },
      reply: vi.fn(async (payload: Record<string, unknown>) => {
        slashReplies.push(payload);
      })
    } as unknown as ChatInputCommandInteraction;

    await handleAccessSlashCommand(fakeSlash, { config, store, getDjRoleId: () => djRoleId });
    expect((slashReplies[0] as { embeds: Array<{ toJSON(): { title?: string } }> }).embeds[0]!.toJSON().title).toBe(
      'Approved User Removed'
    );

    const stillAllowed = evaluatePlaybackPermission({
      userId: secondId,
      guildId,
      ownerIds: config.discord.ownerIds,
      allowedGuildIds: config.discord.allowedGuildIds
    });
    expect(stillAllowed.allowed).toBe(true);
    expect(stillAllowed.role).toBe('public');
  });
});
