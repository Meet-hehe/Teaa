import { describe, expect, it, vi } from 'vitest';
import { ChannelType, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { parseConfig } from '@sonora/shared';
import { handleNoPrefixPrefixCommand, handleSettingsPrefixCommand, type PrefixNoPrefixStore } from '../src/access-and-prefix.js';
import {
  normalizeBitrateKbps,
  parseChannelMentionOrId,
  parsePollArguments,
  parseUserMentionOrId,
  tokenizeCommandArgs
} from '../src/arg-parser.js';
import {
  findMissingSlashToPrefixMappings,
  listRegisteredSlashOperations
} from '../src/command-registry.js';
import { buildSlashCommandPayloads } from '../src/commands.js';
import { GameSessionManager } from '../src/games/session-manager.js';
import {
  PollRegistry,
  handleGeneralPrefixCommand,
  type ReminderBridgeClient
} from '../src/general-commands.js';
import {
  parseTextCommand,
  processTextCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext
} from '../src/prefix-commands.js';
import { handleVoiceUtilityPrefixCommand, type VoiceBanStoreClient } from '../src/voice-utils.js';

function createConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '100000000000000001',
    ALLOWED_USER_IDS: '100000000000000001,200000000000000002,300000000000000003',
    ALLOWED_GUILD_IDS: '900000000000000001,900000000000000002',
    COMMAND_PREFIX: '$'
  });
}

function makeFakeUser(id: string, username: string, bot = false) {
  return {
    id,
    username,
    tag: `${username}#0001`,
    bot,
    createdTimestamp: 1700000000000,
    displayAvatarURL: () => `https://cdn.example.com/avatars/${id}.png`,
    bannerURL: () => null,
    fetch: vi.fn(async () => ({
      id,
      username,
      bannerURL: () => null
    }))
  };
}

function makeFakeMember(
  id: string,
  username: string,
  options: {
    bot?: boolean;
    manageGuild?: boolean;
    voicePerms?: bigint[];
    voiceChannel?: unknown;
    roleIds?: string[];
  } = {}
) {
  const user = makeFakeUser(id, username, options.bot);
  const perms = new PermissionsBitField([
    ...(options.manageGuild ? [PermissionFlagsBits.ManageGuild] : []),
    ...(options.voicePerms ?? [])
  ]);
  const voiceState = {
    channelId: options.voiceChannel ? (options.voiceChannel as { id: string }).id : null,
    channel: options.voiceChannel ?? null,
    serverMute: false,
    serverDeaf: false,
    selfMute: false,
    selfDeaf: false,
    disconnect: vi.fn(async () => undefined),
    setChannel: vi.fn(async () => undefined),
    setMute: vi.fn(async () => undefined),
    setDeaf: vi.fn(async () => undefined)
  };
  return {
    id,
    user,
    displayName: username,
    joinedTimestamp: 1700000500000,
    permissions: perms,
    voice: voiceState,
    roles: {
      highest: { position: options.bot ? 20 : options.voicePerms?.length ? 10 : 1 },
      cache: new Map((options.roleIds ?? []).map((r) => [r, { id: r, name: r }]))
    },
    displayAvatarURL: () => `https://cdn.example.com/avatars/${id}.png`
  };
}

function makeFakeVoiceChannel(id: string, name: string, membersList: ReturnType<typeof makeFakeMember>[] = []) {
  const membersMap = new Map(membersList.map((m) => [m.id, m]));
  return {
    id,
    name,
    type: ChannelType.GuildVoice,
    isVoiceBased: () => true,
    userLimit: 0,
    bitrate: 64000,
    rtcRegion: null,
    members: membersMap,
    permissionsFor: vi.fn(
      (member: ReturnType<typeof makeFakeMember>) =>
        new PermissionsBitField([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect,
          ...member.permissions.toArray()
        ])
    ),
    setUserLimit: vi.fn(async function (this: { userLimit: number }, v: number) {
      this.userLimit = v;
    }),
    setBitrate: vi.fn(async function (this: { bitrate: number }, v: number) {
      this.bitrate = v;
    }),
    setName: vi.fn(async function (this: { name: string }, v: string) {
      this.name = v;
    }),
    permissionOverwrites: {
      cache: new Map<string, unknown>(),
      edit: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined)
    }
  };
}

function makeFakeGuildAndMessage(params: {
  guildId?: string;
  author: ReturnType<typeof makeFakeMember>;
  otherMembers?: ReturnType<typeof makeFakeMember>[];
  voiceChannel?: ReturnType<typeof makeFakeVoiceChannel>;
  content?: string;
}) {
  const replies: unknown[] = [];
  const allMembers = [params.author, ...(params.otherMembers ?? [])];
  const memberCache = new Map(allMembers.map((m) => [m.id, m]));
  const botMember = makeFakeMember('999000000000000999', 'SONORA', {
    bot: true,
    voicePerms: [
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.MuteMembers,
      PermissionFlagsBits.DeafenMembers
    ]
  });
  memberCache.set(botMember.id, botMember);

  const voiceChannel = params.voiceChannel ?? makeFakeVoiceChannel('500000000000000001', 'Lounge VC', allMembers);
  const channelsCache = new Map<string, unknown>([[voiceChannel.id, voiceChannel]]);

  const guild = {
    id: params.guildId ?? '900000000000000001',
    name: 'Private Studio',
    memberCount: allMembers.length,
    maximumBitrate: 96000,
    premiumTier: 0,
    ownerId: '100000000000000001',
    createdTimestamp: 1690000000000,
    iconURL: () => null,
    roles: { everyone: { id: 'everyone-role' }, cache: new Map() },
    members: {
      me: botMember,
      cache: memberCache,
      fetch: vi.fn(async (id: string) => {
        const m = memberCache.get(id);
        if (!m) throw new Error('Unknown Member');
        return m;
      })
    },
    channels: {
      cache: channelsCache,
      fetch: vi.fn(async (id: string) => channelsCache.get(id) ?? null)
    },
    client: {
      users: {
        fetch: vi.fn(async (id: string) => {
          const m = memberCache.get(id);
          if (!m) throw new Error('Unknown User');
          return m.user;
        })
      }
    }
  };

  (voiceChannel as unknown as { guild: unknown }).guild = guild;

  const message = {
    id: 'msg-1',
    guildId: guild.id,
    guild,
    channelId: 'ch-text-1',
    content: params.content ?? '',
    author: params.author.user,
    member: params.author,
    reply: vi.fn(async (payload: unknown) => {
      replies.push(payload);
      return { id: `sent-${replies.length}` };
    })
  };

  return { guild, message, voiceChannel, replies, botMember };
}

describe('Complete Slash-to-Prefix Command Parity & Execution', () => {
  it('maps 100% of registered slash commands and subcommands to valid prefix commands (zero missing)', () => {
    const slashPayloads = buildSlashCommandPayloads();
    const allOps = listRegisteredSlashOperations(slashPayloads, '$');
    expect(allOps.length).toBeGreaterThanOrEqual(60);

    const missing = findMissingSlashToPrefixMappings(slashPayloads, (example, prefix) =>
      parseTextCommand(example, prefix, false)
    );
    expect(missing).toEqual([]);
  });

  it('parses quoted arguments, Discord mentions, bitrate units, poll delimiters, and bot mention prefixes', () => {
    expect(tokenizeCommandArgs('rename "Late Night Lounge"')).toEqual(['rename', 'Late Night Lounge']);
    expect(tokenizeCommandArgs("grant <@!200000000000000002> global 'Trusted host'")).toEqual([
      'grant',
      '<@!200000000000000002>',
      'global',
      'Trusted host'
    ]);

    expect(parseUserMentionOrId('<@200000000000000002>')).toBe('200000000000000002');
    expect(parseUserMentionOrId('<@!200000000000000002>')).toBe('200000000000000002');
    expect(parseUserMentionOrId('200000000000000002')).toBe('200000000000000002');
    expect(parseUserMentionOrId('@notanid')).toBeNull();

    expect(parseChannelMentionOrId('<#500000000000000001>')).toBe('500000000000000001');
    expect(parseChannelMentionOrId('500000000000000001')).toBe('500000000000000001');

    expect(normalizeBitrateKbps(96)).toBe(96);
    expect(normalizeBitrateKbps(96000)).toBe(96);
    expect(normalizeBitrateKbps('128000')).toBe(128);
    expect(normalizeBitrateKbps('not-a-number')).toBeNaN();

    expect(parsePollArguments('Best track? | After Hours | Faith | Blinding Lights')).toEqual({
      question: 'Best track?',
      options: ['After Hours', 'Faith', 'Blinding Lights']
    });
    expect(parsePollArguments('"Best track?" "After Hours" "Dawn FM"')).toEqual({
      question: 'Best track?',
      options: ['After Hours', 'Dawn FM']
    });

    // Bot mention prefix parses cleanly alongside custom guild prefixes
    expect(
      parseTextCommand('<@999000000000000999> mod warn <@200000000000000002>', '!', true, {
        botUserId: '999000000000000999'
      })
    ).toMatchObject({
      mode: 'prefix',
      canonicalCommand: 'mod',
      rawArgs: 'warn <@200000000000000002>'
    });
    expect(
      parseTextCommand('<@!999000000000000999> play midnight city', '!', true, {
        botUserId: '999000000000000999'
      })
    ).toMatchObject({
      mode: 'prefix',
      canonicalCommand: 'play',
      rawArgs: 'midnight city'
    });
    // Bot mention followed by casual words is ignored
    expect(
      parseTextCommand('<@999000000000000999> hello friend', '!', true, {
        botUserId: '999000000000000999'
      })
    ).toBeNull();

    // Non-prefixed structured command names never trigger from casual chat
    for (const casual of [
      'vc info later maybe',
      'game tictactoe would be fun',
      'settings prefix set !',
      'noprefix grant @user',
      'poll results look interesting',
      'remindme tomorrow about the call',
      'invite everyone to dinner'
    ]) {
      expect(parseTextCommand(casual, '$', true), `Expected "${casual}" ignored`).toBeNull();
    }
  });

  it('routes every new command family through processTextCommand with custom prefix & guild isolation', async () => {
    const config = createConfig();
    const called: string[] = [];

    const backend: PrefixCommandBackend = {
      getSession: vi.fn(async () => ({
        guildId: '900000000000000001',
        guildName: 'Studio',
        currentTrack: null,
        queue: [],
        history: [],
        paused: false,
        playing: false,
        positionMs: 0,
        volume: 100,
        repeatMode: 'off',
        shuffle: false,
        autoplay: false,
        voice: { connected: false, channelId: null, channelName: null, selfDeaf: true, selfMute: false },
        activeProvider: 'youtube_music',
        lastError: null,
        updatedAt: new Date().toISOString()
      })),
      sendCommand: vi.fn(async () => {
        throw new Error('unused');
      }),
      joinVoice: vi.fn(async () => ({ channelId: 'vc-1', channelName: 'Lounge' })),
      playFromQuery: vi.fn(async () => {
        throw new Error('unused');
      }),
      handleVc: async (_ctx, rawArgs) => {
        called.push(`vc:${rawArgs}`);
      },
      handleGame: async (_ctx, rawArgs) => {
        called.push(`game:${rawArgs}`);
      },
      handleSettings: async (_ctx, rawArgs) => {
        called.push(`settings:${rawArgs}`);
      },
      handleNoPrefix: async (_ctx, rawArgs) => {
        called.push(`noprefix:${rawArgs}`);
      },
      handleExtendedGeneral: async (_ctx, command, rawArgs) => {
        called.push(`gen:${command}:${rawArgs}`);
      },
      getServerPrefix: (gId) => (gId === '900000000000000001' ? '!' : '?'),
      hasNoPrefixAccess: () => true,
      getTelemetry: () => ({
        wsPingMs: 20,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 12
      })
    };

    const run = (content: string, guildId = '900000000000000001') => {
      const ctx: PrefixCommandContext = {
        content,
        authorBot: false,
        userId: '100000000000000001',
        username: 'Owner',
        avatarUrl: null,
        guildId,
        guildName: 'Studio',
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: async () => undefined
      };
      return processTextCommand(ctx, backend, config, undefined, {
        allowNoPrefix: true,
        botUserId: '999000000000000999'
      });
    };

    expect(await run('!game trivia')).toBe(true);
    expect(await run('!settings prefix set s!')).toBe(true);
    expect(await run('!noprefix list')).toBe(true);
    expect(await run('!invite')).toBe(true);
    expect(await run('!poll Vibe? | Synth | Lo-fi')).toBe(true);
    expect(await run('!remindme 10m Take a break')).toBe(true);
    expect(await run('!ui <@200000000000000002>')).toBe(true);
    // Unconfigured `$` prefix ignored when guild uses `!`
    expect(await run('$vc info', '900000000000000001')).toBe(false);
    // Guild 2 uses `?`
    expect(await run('?game dice 2d6', '900000000000000002')).toBe(true);

    expect(called).toEqual([
      'game:trivia',
      'settings:prefix set s!',
      'noprefix:list',
      'gen:invite:',
      'gen:poll:Vibe? | Synth | Lo-fi',
      'gen:remindme:10m Take a break',
      'gen:userinfo:<@200000000000000002>',
      'game:dice 2d6'
    ]);
  });

  it('executes Voice prefix subcommands through the shared handler & enforces permissions', async () => {
    const config = createConfig();
    const mod = makeFakeMember('100000000000000001', 'Owner', {
      voicePerms: [
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.DeafenMembers
      ]
    });
    const friend = makeFakeMember('200000000000000002', 'Friend');
    const vc = makeFakeVoiceChannel('500000000000000001', 'Studio VC', [mod, friend]);
    mod.voice.channelId = vc.id;
    mod.voice.channel = vc;
    friend.voice.channelId = vc.id;
    friend.voice.channel = vc;

    const bans = new Map<string, Set<string>>();
    const banStore: VoiceBanStoreClient = {
      isConnected: () => true,
      voiceBanOp: async (op) => {
        const key = `${op.guildId}:${op.channelId}`;
        if (!bans.has(key)) bans.set(key, new Set());
        let removed = false;
        if (op.action === 'ban' && op.userId) {
          bans.get(key)!.add(op.userId);
        } else if (op.action === 'unban' && op.userId) {
          removed = bans.get(key)!.delete(op.userId);
        }
        return {
          removed,
          bans: [...bans.get(key)!].map((u) => ({
            guildId: op.guildId,
            channelId: op.channelId,
            userId: u,
            moderatorId: op.moderatorId ?? '100000000000000001',
            reason: op.reason ?? null,
            createdAt: new Date().toISOString()
          }))
        };
      }
    };

    const { message, replies } = makeFakeGuildAndMessage({
      author: mod,
      otherMembers: [friend],
      voiceChannel: vc
    });

    await handleVoiceUtilityPrefixCommand(message as never, 'limit 10', '$', {});
    expect(vc.userLimit).toBe(10);

    (message.guild as unknown as { maximumBitrate: number }).maximumBitrate = 96000;
    await handleVoiceUtilityPrefixCommand(message as never, 'bitrate 96000', '$', {});
    expect(vc.bitrate).toBe(96000);

    await handleVoiceUtilityPrefixCommand(message as never, 'rename Music Room', '$', {});
    expect(vc.name).toBe('Music Room');

    await handleVoiceUtilityPrefixCommand(message as never, `ban <@${friend.id}>`, '$', {});
    expect(vc.permissionOverwrites.edit).toHaveBeenCalled();
    expect(friend.voice.disconnect).toHaveBeenCalled();

    await handleVoiceUtilityPrefixCommand(message as never, `unban <@${friend.id}>`, '$', {});
    expect(vc.permissionOverwrites.edit).toHaveBeenCalledTimes(2);

    // Ordinary approved user without ManageChannels cannot execute `$vc limit`
    const unprivFriend = makeFakeMember('200000000000000002', 'Friend', { voiceChannel: vc });
    const unprivEnv = makeFakeGuildAndMessage({
      author: unprivFriend,
      otherMembers: [mod],
      voiceChannel: vc
    });
    await handleVoiceUtilityPrefixCommand(unprivEnv.message as never, 'limit 5', '$', {});
    const deniedEmbed = (unprivEnv.replies[0] as { embeds: { data: { title?: string } }[] }).embeds[0]!;
    expect(deniedEmbed.data.title).toBe('Access Denied');
    expect(replies.length).toBe(5);
  });

  it('starts all 9 interactive games via `$game` prefix commands using shared GameSessionManager', async () => {
    const config = createConfig();
    const mgr = new GameSessionManager(config, () => ({ botName: 'SONORA' }));
    const p1 = makeFakeMember('100000000000000001', 'Owner');
    const p2 = makeFakeMember('200000000000000002', 'Friend');

    const startPrefix = async (args: string) => {
      const env = makeFakeGuildAndMessage({ author: p1, otherMembers: [p2] });
      await mgr.handlePrefixCommand(env.message as never, args, '$');
      return env.replies;
    };

    expect((await startPrefix(`tictactoe <@${p2.id}>`)).length).toBe(1);
    expect((await startPrefix('rps')).length).toBe(1);
    expect((await startPrefix(`connect4 <@${p2.id}>`)).length).toBe(1);
    expect((await startPrefix('guess hard')).length).toBe(1);
    expect((await startPrefix('trivia 3 easy')).length).toBe(1);
    expect((await startPrefix('hangman')).length).toBe(1);
    expect((await startPrefix('wordchain melody')).length).toBe(1);
    expect((await startPrefix('coinflip heads')).length).toBe(1);
    expect((await startPrefix('dice 2d6')).length).toBe(1);

    // All 9 games create active interactive sessions cleanly
    expect(mgr.getActiveSessionCount()).toBe(9);
  });

  it('executes Settings Prefix, No-Prefix Management, and General commands via shared handlers with identical security', async () => {
    const config = createConfig();
    const owner = makeFakeMember('100000000000000001', 'Owner', { manageGuild: false });
    const serverAdmin = makeFakeMember('200000000000000002', 'AdminFriend', { manageGuild: true });
    const regularMember = makeFakeMember('300000000000000003', 'RegularFriend', { manageGuild: false });

    const prefixes = new Map<string, string>();
    const grants: Array<{ guildId: string; userId: string }> = [];

    const store: PrefixNoPrefixStore = {
      getGuildPrefix: (gId) => prefixes.get(gId) ?? '$',
      prefixOp: async (op) => {
        if (op.action === 'set' && op.prefix) prefixes.set(op.guildId, op.prefix);
        if (op.action === 'reset') prefixes.delete(op.guildId);
        return { prefix: prefixes.get(op.guildId) ?? '$' };
      },
      noprefixOp: async (op) => {
        if (op.action === 'grant') {
          grants.push({
            guildId: op.guildId,
            userId: op.userId
          });
          return {
            grants: grants.map((g, idx) => ({
              id: idx + 1,
              guildId: g.guildId,
              userId: g.userId,
              username: null,
              grantedBy: '100000000000000001',
              note: null,
              createdAt: new Date().toISOString()
            }))
          };
        }
        if (op.action === 'revoke') {
          let removed = false;
          for (let i = grants.length - 1; i >= 0; i--) {
            if (grants[i]!.userId === op.userId && grants[i]!.guildId === op.guildId) {
              grants.splice(i, 1);
              removed = true;
            }
          }
          return { removed };
        }
        return {
          allowed: grants.some((g) => g.userId === op.userId),
          grants: grants.map((g, idx) => ({
            id: idx + 1,
            guildId: g.guildId,
            userId: g.userId,
            username: null,
            grantedBy: '100000000000000001',
            note: null,
            createdAt: new Date().toISOString()
          }))
        };
      }
    };

    // Regular member blocked from `$settings prefix set`
    const regEnv = makeFakeGuildAndMessage({ author: regularMember });
    await handleSettingsPrefixCommand(regEnv.message as never, 'prefix set !', '$', { config, store });
    expect((regEnv.replies[0] as { embeds: { data: { title?: string } }[] }).embeds[0]!.data.title).toBe(
      'Permission Required'
    );

    // Owner updates prefix to `!` and resets to `$`, rejects whitespace
    const ownerEnv = makeFakeGuildAndMessage({
      author: owner,
      otherMembers: [serverAdmin, regularMember]
    });
    await handleSettingsPrefixCommand(ownerEnv.message as never, 'prefix set !', '$', { config, store });
    expect(prefixes.get('900000000000000001')).toBe('!');

    await handleSettingsPrefixCommand(ownerEnv.message as never, 'prefix set "bad prefix"', '!', {
      config,
      store
    });
    expect(prefixes.get('900000000000000001')).toBe('!');

    await handleSettingsPrefixCommand(ownerEnv.message as never, 'prefix reset', '!', { config, store });
    expect(prefixes.has('900000000000000001')).toBe(false);

    // Server admin blocked from `$noprefix grant @user global`
    const adminEnv = makeFakeGuildAndMessage({
      author: serverAdmin,
      otherMembers: [regularMember]
    });
    await handleNoPrefixPrefixCommand(
      adminEnv.message as never,
      `grant <@${regularMember.id}> global`,
      '$',
      { config, store }
    );
    expect((adminEnv.replies[0] as { embeds: { data: { title?: string } }[] }).embeds[0]!.data.title).toBe(
      'Owner Only'
    );
    expect(grants).toHaveLength(0);

    // SONORA owner grants & revokes cleanly
    await handleNoPrefixPrefixCommand(
      ownerEnv.message as never,
      `grant <@${regularMember.id}> global`,
      '$',
      { config, store }
    );
    expect(grants).toEqual([{ guildId: '*', userId: regularMember.id }]);
    await handleNoPrefixPrefixCommand(
      ownerEnv.message as never,
      `revoke <@${regularMember.id}> global`,
      '$',
      { config, store }
    );
    expect(grants).toHaveLength(0);

    // General prefix utilities: poll, remindme, invite (owner-only)
    const reminderCreated = vi.fn(async () => ({ reminders: [] }));
    const reminderBridge: ReminderBridgeClient = {
      isConnected: () => true,
      reminderOp: reminderCreated
    };
    const polls = new PollRegistry();
    const generalDeps = {
      config,
      brand: { botName: 'SONORA' },
      polls,
      reminderBridge,
      getTelemetry: () => ({
        wsPingMs: 25,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 11,
        activeGameSessions: 0,
        startedAtMs: Date.now() - 60_000
      })
    };

    expect(
      await handleGeneralPrefixCommand(
        ownerEnv.message as never,
        'poll',
        'Best Track? | After Hours | Dawn FM',
        generalDeps
      )
    ).toBe(true);
    expect(
      await handleGeneralPrefixCommand(
        ownerEnv.message as never,
        'remindme',
        '10m Take a break',
        generalDeps
      )
    ).toBe(true);
    expect(reminderCreated).toHaveBeenCalledTimes(1);

    // Regular approved user blocked from `$invite` (Owner only)
    const inviteDeniedEnv = makeFakeGuildAndMessage({ author: regularMember });
    await handleGeneralPrefixCommand(inviteDeniedEnv.message as never, 'invite', '', generalDeps);
    expect(
      (inviteDeniedEnv.replies[0] as { embeds: { data: { title?: string } }[] }).embeds[0]!.data.title
    ).toBe('Owner Only');
  });
});
