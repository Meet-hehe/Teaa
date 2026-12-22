import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import { BRAND_NAME, parseConfig, type NoPrefixGrant, type Track } from '@sonora/shared';
import {
  handleNoPrefixPrefixCommand,
  handleNoPrefixSlashCommand,
  type PrefixNoPrefixStore
} from '../src/access-and-prefix.js';
import { ApiBridgeClient } from '../src/bridge-client.js';
import { GuildAudioCoordinator, type ManagedLavalinkPlayer } from '../src/audio-coordinator.js';
import {
  parseTextCommand,
  processTextCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext
} from '../src/prefix-commands.js';
import {
  StickyNowPlayingController,
  type StickyMessageHandle
} from '../src/sticky-now-playing.js';

function createConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '100000000000000001',
    ALLOWED_USER_IDS: '100000000000000001,200000000000000002,300000000000000003',
    ALLOWED_GUILD_IDS: '900000000000000001',
    COMMAND_PREFIX: '$'
  });
}

function makeTrack(index: number): Track {
  return {
    id: `yt-${index}`,
    queueItemId: `q-${index}`,
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    durationMs: 180_000,
    provider: 'youtube',
    sourceUrl: `https://music.youtube.com/watch?v=vid${index}`,
    streamUri: `https://music.youtube.com/watch?v=vid${index}`,
    isStream: false,
    requesterId: '200000000000000002',
    requesterName: 'Friend'
  };
}

describe('Teaa~ No-Prefix Fix, Access Revocation, Pause Stability & Sticky Controls', () => {
  it('parses and dispatches both music and non-music commands without a prefix for granted users while ignoring casual chat & bots', async () => {
    const longUrl = `https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?${'a=b&'.repeat(65)}`;
    expect(longUrl.length).toBeGreaterThan(220);

    const validNoPrefixInputs: Array<[string, string]> = [
      ['play after hours', 'play'],
      [`p ${longUrl}`, 'play'],
      ['np', 'nowplaying'],
      ['skip', 'skip'],
      ['volume 70', 'volume'],
      ['help', 'help'],
      ['ping', 'ping'],
      ['av', 'avatar'],
      ['av <@200000000000000002>', 'avatar'],
      ['ui 200000000000000002', 'userinfo'],
      ['wallet', 'wallet'],
      ['daily', 'daily'],
      ['rank', 'rank'],
      ['rank <@200000000000000002>', 'rank'],
      ['top', 'top'],
      ['rep <@200000000000000002> great playlist', 'rep'],
      ['game rps', 'game'],
      ['history', 'history'],
      ['afk', 'afk'],
      ['snipe', 'snipe'],
      ['8ball Will the music keep playing?', '8ball']
    ];

    for (const [text, expected] of validNoPrefixInputs) {
      const parsed = parseTextCommand(text, '$', true);
      expect(parsed?.mode, `Expected "${text}" to parse as no_prefix`).toBe('no_prefix');
      expect(parsed?.canonicalCommand).toBe(expected);
    }

    const casualSentences = [
      'help me understand what happened',
      'av is a cool nickname',
      'rank up quickly in ranked',
      'vc is pretty empty tonight',
      'game night starts at 9',
      'ban him please',
      'noprefix grant @user',
      'settings prefix set !',
      'vc info later maybe',
      'game tictactoe would be fun',
      'noprefix access is nice',
      'rep feels random'
    ];
    for (const chat of casualSentences) {
      expect(parseTextCommand(chat, '$', true), `Expected "${chat}" to be ignored`).toBeNull();
    }

    const config = createConfig();
    const manager = new PlaybackManager({ audioBridge: { isConnected: () => true } });
    manager.updateVoiceState('900000000000000001', 'Tea Room', {
      connected: true,
      guildId: '900000000000000001',
      guildName: 'Tea Room',
      channelId: 'vc-1',
      channelName: 'Lo-Fi',
      listenerCount: 2
    });

    const grants = new Set<string>(['200000000000000002']);
    const diagnostics: string[] = [];
    const playSpy = vi.fn(async () => ({ session: manager.getSession('900000000000000001'), mode: 'started' as const }));
    const generalSpy = vi.fn(async () => undefined);
    const tokenSpy = vi.fn(async () => undefined);
    const levelingSpy = vi.fn(async () => undefined);

    const backend: PrefixCommandBackend = {
      getSession: async (gId) => manager.getSession(gId),
      sendCommand: async (command, actor) => manager.execute({ ...command, guildId: actor.guildId }),
      joinVoice: async () => ({ channelId: 'vc-1', channelName: 'Lo-Fi' }),
      playFromQuery: playSpy,
      handleExtendedGeneral: generalSpy,
      handleToken: tokenSpy,
      handleLeveling: levelingSpy,
      hasNoPrefixAccess: (_gId, uId) => grants.has(uId),
      onNoPrefixDiagnostic: (d) => diagnostics.push(`${d.outcome}:${d.command}`),
      getTelemetry: () => ({
        wsPingMs: 25,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'teaa-1',
        lavalinkPingMs: 12
      })
    };

    const makeCtx = (content: string, authorBot = false, userId = '200000000000000002'): PrefixCommandContext => ({
      content,
      authorBot,
      userId,
      username: 'Friend',
      avatarUrl: null,
      guildId: '900000000000000001',
      guildName: 'Tea Room',
      userRoleIds: [],
      userVoiceChannelId: 'vc-1',
      botVoiceChannelId: 'vc-1',
      reply: vi.fn(async () => ({ id: 'r1' }))
    });

    // Granted user executes music + non-music no-prefix commands cleanly
    expect(await processTextCommand(makeCtx('play after hours'), backend, config)).toBe(true);
    expect(playSpy).toHaveBeenCalledWith(expect.anything(), 'after hours');
    expect(await processTextCommand(makeCtx('av'), backend, config)).toBe(true);
    expect(generalSpy).toHaveBeenCalledWith(expect.anything(), 'avatar', '');
    expect(await processTextCommand(makeCtx('wallet'), backend, config)).toBe(true);
    expect(tokenSpy).toHaveBeenCalledWith(expect.anything(), 'wallet', '', '$');
    expect(await processTextCommand(makeCtx('rank'), backend, config)).toBe(true);
    expect(levelingSpy).toHaveBeenCalledWith(expect.anything(), 'rank', '');

    // Bot message is always ignored even if text matches command
    expect(await processTextCommand(makeCtx('play after hours', true), backend, config)).toBe(false);

    // Non-granted user is ignored with clear diagnostic record
    expect(await processTextCommand(makeCtx('play after hours', false, '300000000000000003'), backend, config)).toBe(false);
    expect(diagnostics).toContain('executed:play');
    expect(diagnostics).toContain('denied_grant:play');
  });

  it('supports owner-only $noprefix add/remove/list and protects configured owners from accidental removal', async () => {
    const config = createConfig();
    const storeRows: NoPrefixGrant[] = [
      {
        id: 1,
        guildId: '900000000000000001',
        userId: '100000000000000001',
        username: 'Owner',
        grantedBy: '100000000000000001',
        note: 'Owner',
        durationKey: 'permanent',
        expiresAt: null,
        source: 'owner_grant',
        createdAt: new Date().toISOString()
      }
    ];

    const store: PrefixNoPrefixStore = {
      getGuildPrefix: () => '$',
      prefixOp: async () => ({ prefix: '$' }),
      noprefixOp: async (payload) => {
        if (payload.action === 'grant') {
          const idx = storeRows.findIndex((r) => r.guildId === payload.guildId && r.userId === payload.userId);
          const next: NoPrefixGrant = {
            id: storeRows.length + 1,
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
          if (idx >= 0) storeRows[idx] = next;
          else storeRows.push(next);
          return { hasAccess: true, grant: next, grants: [...storeRows] };
        }
        if (payload.action === 'revoke') {
          const before = storeRows.length;
          const remaining = storeRows.filter(
            (r) => !(r.guildId === payload.guildId && r.userId === payload.userId)
          );
          storeRows.splice(0, storeRows.length, ...remaining);
          return { removed: remaining.length < before, grants: [...storeRows] };
        }
        if (payload.action === 'list') {
          return { grants: storeRows.filter((r) => r.guildId === payload.guildId || r.guildId === '*') };
        }
        const match = storeRows.find((r) => r.userId === payload.userId && (r.guildId === payload.guildId || r.guildId === '*')) ?? null;
        return { hasAccess: Boolean(match), grant: match, grants: [...storeRows] };
      }
    };

    const ownerUser = {
      id: '100000000000000001',
      username: 'Owner',
      bot: false,
      displayAvatarURL: () => 'https://cdn.example.com/o.png'
    };
    const friendA = {
      id: '200000000000000002',
      username: 'FriendA',
      bot: false,
      displayAvatarURL: () => 'https://cdn.example.com/a.png'
    };
    const friendB = {
      id: '300000000000000003',
      username: 'FriendB',
      bot: false,
      displayAvatarURL: () => 'https://cdn.example.com/b.png'
    };

    const guild = {
      id: '900000000000000001',
      name: 'Teaa Lounge',
      members: {
        cache: new Map([
          [ownerUser.id, { id: ownerUser.id, user: ownerUser, roles: { cache: new Map() } }],
          [friendA.id, { id: friendA.id, user: friendA, roles: { cache: new Map() } }],
          [friendB.id, { id: friendB.id, user: friendB, roles: { cache: new Map() } }]
        ]),
        fetch: vi.fn(async (id: string) => guild.members.cache.get(id) ?? null)
      }
    };

    const replies: Array<{
      embeds: Array<{
        data: {
          title?: string;
          description?: string;
          fields?: Array<{ name: string; value: string }>;
        };
      }>;
    }> = [];
    const sendCmd = async (userId: string, rawArgs: string) => {
      replies.length = 0;
      await handleNoPrefixPrefixCommand(
        {
          guild,
          author: { id: userId, username: userId },
          member: guild.members.cache.get(userId),
          reply: vi.fn(async (p) => {
            replies.push(p as never);
            return p;
          })
        } as never,
        rawArgs,
        '$',
        { config, store }
      );
    };

    // Initial state: owner has NOT granted themselves or anyone else in SQLite (only storeRows has owner or even empty SQLite!)
    storeRows.length = 0;
    // Configured owner automatically has global no-prefix access via BridgeClient & processTextCommand without self-grant
    const client = new ApiBridgeClient(config, () => undefined, () => undefined, () => undefined);
    expect(client.hasNoPrefixAccess('900000000000000001', ownerUser.id)).toBe(true);
    expect(client.hasNoPrefixAccess('888000000000000002', ownerUser.id)).toBe(true);
    expect(client.hasNoPrefixAccess('900000000000000001', friendA.id)).toBe(false);

    // Owner executes bare `noprefix list` without prefix even with zero SQLite grants
    expect(parseTextCommand('noprefix list', '$', true)?.canonicalCommand).toBe('noprefix');
    const noprefixDispatchSpy = vi.fn(async (_ctx, rawArgs, prefix) => {
      await handleNoPrefixPrefixCommand(
        {
          guild,
          author: { id: ownerUser.id, username: ownerUser.username },
          member: guild.members.cache.get(ownerUser.id),
          reply: vi.fn(async (p) => {
            replies.push(p as never);
            return p;
          })
        } as never,
        rawArgs,
        prefix,
        { config, store }
      );
    });
    const noPrefixOwnerHandled = await processTextCommand(
      {
        content: 'noprefix list',
        authorBot: false,
        userId: ownerUser.id,
        username: ownerUser.username,
        avatarUrl: null,
        guildId: guild.id,
        guildName: guild.name,
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: vi.fn(async () => undefined)
      },
      {
        getSession: vi.fn(),
        sendCommand: vi.fn(),
        joinVoice: vi.fn(),
        playFromQuery: vi.fn(),
        handleNoPrefix: noprefixDispatchSpy,
        hasNoPrefixAccess: () => false, // empty cache! Owner must still succeed automatically
        getTelemetry: () => ({
          wsPingMs: 20,
          bridgeConnected: true,
          lavalinkConnected: true,
          lavalinkNodeId: 'n1',
          lavalinkPingMs: 10
        })
      },
      config
    );
    expect(noPrefixOwnerHandled).toBe(true);
    expect(noprefixDispatchSpy).toHaveBeenCalledTimes(1);
    const emptyEmbed = replies[0]?.embeds[0]?.data;
    expect(emptyEmbed?.title).toBe('Teaa~ No-Prefix Access');
    expect(emptyEmbed?.description).toContain('1 authorized user');
    expect(emptyEmbed?.fields?.find((f) => f.name === 'Owner Access')?.value).toContain(
      `<@${ownerUser.id}> · Global · Always Enabled`
    );
    expect(emptyEmbed?.fields?.find((f) => f.name === 'Authorized Users')?.value).toBe(
      'No additional users have been granted no-prefix access yet.'
    );

    // Ordinary user cannot view or modify no-prefix access via prefix or slash `/noprefix list`
    await sendCmd(friendB.id, 'list');
    expect(replies[0]?.embeds[0]?.data.title).toBe('Owner Only');
    await sendCmd(friendB.id, `add <@${friendB.id}>`);
    expect(replies[0]?.embeds[0]?.data.title).toBe('Owner Only');

    const slashDeniedReplies: Array<{ embeds: Array<{ data: { title?: string } }> }> = [];
    await handleNoPrefixSlashCommand(
      {
        guild,
        guildId: guild.id,
        user: friendB,
        options: { getSubcommand: () => 'list' },
        reply: vi.fn(async (p) => {
          slashDeniedReplies.push(p as never);
        })
      } as never,
      { config, store }
    );
    expect(slashDeniedReplies[0]?.embeds[0]?.data.title).toBe('Owner Only');

    // Owner grants FriendA (global) & FriendB (server) via `$noprefix add`
    await sendCmd(ownerUser.id, `add <@${friendA.id}> global`);
    expect(replies[0]?.embeds[0]?.data.title).toBe('No-Prefix Access Granted');
    await sendCmd(ownerUser.id, `add <@${friendB.id}>`);
    expect(storeRows.some((g) => g.userId === friendA.id && g.guildId === '*')).toBe(true);
    expect(storeRows.some((g) => g.userId === friendB.id && g.guildId === guild.id)).toBe(true);

    // `/noprefix list` parity displays Owner Access + Authorized Users + Global Grants & Server Grants separately
    const slashReplies: Array<{
      embeds: Array<{
        data: {
          title?: string;
          description?: string;
          fields?: Array<{ name: string; value: string }>;
        };
      }>;
    }> = [];
    await handleNoPrefixSlashCommand(
      {
        guild,
        guildId: guild.id,
        user: ownerUser,
        options: { getSubcommand: () => 'list' },
        reply: vi.fn(async (p) => {
          slashReplies.push(p as never);
        })
      } as never,
      { config, store }
    );
    const fullEmbed = slashReplies[0]?.embeds[0]?.data;
    expect(fullEmbed?.title).toBe('Teaa~ No-Prefix Access');
    expect(fullEmbed?.description).toContain('3 authorized users');
    expect(fullEmbed?.fields?.find((f) => f.name === 'Owner Access')?.value).toContain(
      `<@${ownerUser.id}> · Global · Always Enabled`
    );
    expect(fullEmbed?.fields?.find((f) => f.name === 'Authorized Users')?.value).toContain(
      `<@${friendA.id}>`
    );
    expect(fullEmbed?.fields?.find((f) => f.name === 'Global Grants')?.value).toContain(
      `<@${friendA.id}>`
    );
    expect(fullEmbed?.fields?.find((f) => f.name === `Server Grants (${guild.name})`)?.value).toContain(
      `<@${friendB.id}>`
    );

    // Owner cannot accidentally revoke their own protected access
    await sendCmd(ownerUser.id, `remove <@${ownerUser.id}>`);
    expect(replies[0]?.embeds[0]?.data.title).toBe('Protected Owner Access');

    // Owner removes FriendA global grant without disturbing FriendB, and list immediately updates live from store
    await sendCmd(ownerUser.id, `remove <@${friendA.id}> global`);
    expect(replies[0]?.embeds[0]?.data.title).toBe('No-Prefix Access Revoked');
    expect(storeRows.some((g) => g.userId === friendA.id)).toBe(false);
    expect(storeRows.some((g) => g.userId === friendB.id)).toBe(true);

    await sendCmd(ownerUser.id, 'list');
    const afterRevokeEmbed = replies[0]?.embeds[0]?.data;
    expect(afterRevokeEmbed?.title).toBe('Teaa~ No-Prefix Access');
    expect(afterRevokeEmbed?.description).toContain('2 authorized users');
    expect(afterRevokeEmbed?.fields?.find((f) => f.name === 'Global Grants')?.value).toBe(
      '_No additional global grants._'
    );
    expect(
      afterRevokeEmbed?.fields?.find((f) => f.name === `Server Grants (${guild.name})`)?.value
    ).toContain(`<@${friendB.id}>`);

    // Simulate direct SQLite removal underneath: calling list reads fresh store state rather than stale cache
    storeRows.length = 0;
    await sendCmd(ownerUser.id, 'list');
    expect(replies[0]?.embeds[0]?.data.description).toContain('1 authorized user');
    expect(
      replies[0]?.embeds[0]?.data.fields?.find((f) => f.name === 'Authorized Users')?.value
    ).toBe('No additional users have been granted no-prefix access yet.');
  });

  it('prevents unexpected pauses on bridge blips, recovers transient voice drops, and honors user pause & stop', async () => {
    let bridgeAlive = true;
    const pauseDirectives: boolean[] = [];
    const manager = new PlaybackManager({
      audioBridge: {
        isConnected: () => bridgeAlive,
        onPauseChanged: async (_gId, paused) => {
          pauseDirectives.push(paused);
        },
        findAutoplayTrack: async (_gId, seed) => makeTrack(Number(seed.id.split('-')[1] ?? 1) + 1)
      }
    });
    manager.updateVoiceState('g1', 'Teaa Stage', {
      connected: true,
      guildId: 'g1',
      guildName: 'Teaa Stage',
      channelId: 'vc-1',
      channelName: 'Music',
      listenerCount: 2
    });

    // 1. Start track cleanly
    const t1 = makeTrack(1);
    const s1 = await manager.execute({ action: 'enqueue', guildId: 'g1', track: t1 });
    expect(s1.status).toBe('playing');

    // Bridge hiccup (attachAudioBridge undefined -> reconnect) MUST NOT pause active playback!
    manager.attachAudioBridge(undefined);
    expect(manager.getSession('g1').status).toBe('playing');
    bridgeAlive = false;
    manager.attachAudioBridge(undefined);
    expect(manager.getSession('g1').status).toBe('playing');
    bridgeAlive = true;
    manager.attachAudioBridge({
      isConnected: () => true,
      onPauseChanged: async (_gId, paused) => {
        pauseDirectives.push(paused);
      },
      findAutoplayTrack: async (_gId, seed) => makeTrack(Number(seed.id.split('-')[1] ?? 1) + 1)
    });
    expect(manager.getSession('g1').status).toBe('playing');

    // 2 & 6. Explicit pause and resume (Dashboard / user sync)
    const pausedState = await manager.execute({ action: 'pause', guildId: 'g1' });
    expect(pausedState.status).toBe('paused');
    const resumedState = await manager.execute({ action: 'resume', guildId: 'g1' });
    expect(resumedState.status).toBe('playing');
    expect(pauseDirectives).toEqual([true, false]);

    // 3 & 4. Voice gateway transient interruption recovery vs intentional user pause
    const coordinator = new GuildAudioCoordinator();
    coordinator.syncSessionVolume('g1', 75);
    const mockPlayer: ManagedLavalinkPlayer = {
      guildId: 'g1',
      voiceChannelId: 'vc-1',
      connected: false,
      playing: false,
      paused: false,
      volume: 100,
      lavalinkVolume: 100,
      connect: vi.fn(async () => {
        mockPlayer.connected = true;
      }),
      play: vi.fn(async () => {
        mockPlayer.playing = true;
      }),
      pause: vi.fn(async () => {
        mockPlayer.paused = true;
        mockPlayer.playing = false;
      }),
      resume: vi.fn(async () => {
        mockPlayer.paused = false;
        mockPlayer.playing = true;
      }),
      seek: vi.fn(async () => undefined),
      setVolume: vi.fn(async (vol) => {
        mockPlayer.volume = vol;
        mockPlayer.lavalinkVolume = vol;
      }),
      stopPlaying: vi.fn(async () => undefined),
      destroy: vi.fn(async () => undefined)
    };

    const resumeTrackSpy = vi.fn(async () => undefined);
    const permDiscSpy = vi.fn(async () => undefined);

    // Active playing session recovers after transient code 4006
    coordinator.setDesiredPaused('g1', false, 'track_start');
    const recovered = await coordinator.recoverVoicePlayback({
      guildId: 'g1',
      reason: 'Session invalidated',
      code: 4006,
      isVoiceChannelStillJoined: () => true,
      getPlayer: () => mockPlayer,
      getSession: () => manager.getSession('g1'),
      reconnectVoice: async (p) => {
        await p.connect();
      },
      resumeTrack: resumeTrackSpy,
      onPermanentDisconnect: permDiscSpy,
      logInfo: () => undefined,
      logWarn: () => undefined,
      retryDelaysMs: [0]
    });
    expect(recovered).toBe(true);
    expect(mockPlayer.volume).toBe(coordinator.computeCleanVolume(75));
    expect(resumeTrackSpy).toHaveBeenCalledTimes(1);
    expect(permDiscSpy).not.toHaveBeenCalled();

    // When user intentionally paused, recovery reconnects voice cleanly WITHOUT unpausing!
    resumeTrackSpy.mockClear();
    coordinator.setDesiredPaused('g1', true, 'user_pause');
    const recoveredWhilePaused = await coordinator.recoverVoicePlayback({
      guildId: 'g1',
      reason: 'Voice server crash',
      code: 4015,
      isVoiceChannelStillJoined: () => true,
      getPlayer: () => mockPlayer,
      getSession: () => ({ ...manager.getSession('g1'), status: 'paused' }),
      reconnectVoice: async (p) => {
        await p.connect();
      },
      resumeTrack: resumeTrackSpy,
      onPermanentDisconnect: permDiscSpy,
      logInfo: () => undefined,
      logWarn: () => undefined,
      retryDelaysMs: [0]
    });
    expect(recoveredWhilePaused).toBe(true);
    expect(resumeTrackSpy).not.toHaveBeenCalled();

    // 5. Intentional stop bumps epoch so stale callbacks never replay track
    coordinator.setDesiredPaused('g1', false, 'resume');
    await coordinator.destroyPlayerSafely({ guildId: 'g1', getPlayer: () => mockPlayer, reason: 'User stop' });
    await manager.execute({ action: 'stop', guildId: 'g1' });
    expect(manager.getSession('g1').currentTrack).toBeNull();
    expect(manager.getSession('g1').status).toBe('idle');

    // 7. Queue transition + Autoplay continuity without unexpected pauses
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(10) });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(11) });
    const afterSkip = await manager.handleExternalTrackEnded('g1', 'finished');
    expect(afterSkip.currentTrack?.id).toBe('yt-11');
    expect(afterSkip.status).toBe('playing');
    const afterAutoplay = await manager.handleExternalTrackEnded('g1', 'finished');
    expect(afterAutoplay.currentTrack?.id).toBe('yt-12');
    expect(afterAutoplay.status).toBe('playing');
  });

  it('maintains a single sticky Now Playing panel, debounces chat reposts, and retires old buttons safely', async () => {
    vi.useFakeTimers();
    try {
      expect(BRAND_NAME).toBe('Teaa~');
      const sticky = new StickyNowPlayingController({
        debounceMs: 200,
        cooldownMs: 400,
        logWarn: () => undefined
      });

      const deletedIds: string[] = [];
      const sentPanels: Array<{ id: string; channelId: string }> = [];
      let nextMsgId = 100;

      const makeHandle = (id: string, channelId = 'ch-music'): StickyMessageHandle => ({
        id,
        channelId,
        edit: vi.fn(async () => undefined),
        delete: vi.fn(async () => {
          deletedIds.push(id);
        })
      });

      const sendToChannel = vi.fn(async (channelId: string) => {
        nextMsgId += 1;
        const h = makeHandle(`panel-${nextMsgId}`, channelId);
        sentPanels.push({ id: h.id, channelId });
        return h;
      });

      // Register initial Now Playing card from `$p`
      const initialPanel = makeHandle('panel-100', 'ch-music');
      await sticky.registerPostedPanel({
        guildId: 'g1',
        channelId: 'ch-music',
        message: initialPanel,
        epoch: 1,
        panelKey: 'q-1',
        triggerMessageId: 'cmd-1'
      });

      // Command trigger message itself does NOT cause extra repost
      sticky.scheduleRepostForHumanMessage({
        guildId: 'g1',
        channelId: 'ch-music',
        messageId: 'cmd-1',
        isBotOrWebhook: false,
        stickyEnabled: true,
        epoch: 1,
        panelKey: 'q-1',
        canRepostNow: () => true,
        buildPayload: () => ({ embeds: [], components: [] }),
        sendToChannel
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(sendToChannel).not.toHaveBeenCalled();

      // Bot / webhook messages and unrelated channels are ignored
      sticky.scheduleRepostForHumanMessage({
        guildId: 'g1',
        channelId: 'ch-music',
        messageId: 'bot-msg-1',
        isBotOrWebhook: true,
        stickyEnabled: true,
        epoch: 1,
        panelKey: 'q-1',
        canRepostNow: () => true,
        buildPayload: () => ({ embeds: [], components: [] }),
        sendToChannel
      });
      sticky.scheduleRepostForHumanMessage({
        guildId: 'g1',
        channelId: 'ch-other',
        messageId: 'human-other',
        isBotOrWebhook: false,
        stickyEnabled: true,
        epoch: 1,
        panelKey: 'q-1',
        canRepostNow: () => true,
        buildPayload: () => ({ embeds: [], components: [] }),
        sendToChannel
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(sendToChannel).not.toHaveBeenCalled();

      // Rapid burst of 3 human messages produces ONE debounced delete + repost
      for (const id of ['h-1', 'h-2', 'h-3']) {
        sticky.scheduleRepostForHumanMessage({
          guildId: 'g1',
          channelId: 'ch-music',
          messageId: id,
          isBotOrWebhook: false,
          stickyEnabled: true,
          epoch: 1,
          panelKey: 'q-1',
          canRepostNow: () => true,
          buildPayload: () => ({ embeds: [{ title: 'Now Playing' }], components: [] }),
          sendToChannel
        });
      }
      await vi.advanceTimersByTimeAsync(600);
      expect(sendToChannel).toHaveBeenCalledTimes(1);
      expect(deletedIds).toEqual(['panel-100']);
      expect(sticky.getActiveMessage('g1')?.id).toBe('panel-101');
      expect(sticky.isMessageSuperseded('g1', 'panel-100')).toBe(true);
      expect(sticky.isMessageSuperseded('g1', 'panel-101')).toBe(false);

      // Next track starts -> publishes fresh panel at bottom and retires panel-101
      await sticky.handleTrackStarted({
        guildId: 'g1',
        channelId: 'ch-music',
        epoch: 1,
        panelKey: 'q-2',
        stickyEnabled: true,
        buildPayload: () => ({ embeds: [{ title: 'Track 2' }], components: [] }),
        sendToChannel
      });
      expect(sendToChannel).toHaveBeenCalledTimes(2);
      expect(deletedIds).toEqual(['panel-100', 'panel-101']);
      expect(sticky.getActiveMessage('g1')?.id).toBe('panel-102');
      expect(sticky.isMessageSuperseded('g1', 'panel-101')).toBe(true);

      // Disabling sticky prevents further reposts cleanly
      sticky.scheduleRepostForHumanMessage({
        guildId: 'g1',
        channelId: 'ch-music',
        messageId: 'h-4',
        isBotOrWebhook: false,
        stickyEnabled: false,
        epoch: 1,
        panelKey: 'q-2',
        canRepostNow: () => true,
        buildPayload: () => ({ embeds: [], components: [] }),
        sendToChannel
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(sendToChannel).toHaveBeenCalledTimes(2);
      sticky.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });
});
