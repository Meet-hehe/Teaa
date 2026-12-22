import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import { parseConfig, type Track } from '@sonora/shared';
import {
  parsePrefixCommand,
  processPrefixCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext,
  type PrefixMessagePayload
} from '../src/prefix-commands.js';

function makeTrack(index: number, overrides: Partial<Track> = {}): Track {
  return {
    id: `youtube:t-${index}`,
    title: index === 1 ? 'After Hours' : `Track ${index}`,
    artist: index === 1 ? 'The Weeknd' : `Artist ${index}`,
    durationMs: 220_000,
    provider: 'youtube',
    sourceUrl: `https://www.youtube.com/watch?v=WxYgXmZ9xh${index}`,
    streamUri: `https://www.youtube.com/watch?v=WxYgXmZ9xh${index}`,
    isStream: false,
    requesterId: 'owner-1',
    requesterName: 'snipe',
    ...overrides
  };
}

function createPrefixCtx(
  content: string,
  overrides: Partial<PrefixCommandContext> = {}
) {
  const replies: PrefixMessagePayload[] = [];
  const ctx: PrefixCommandContext = {
    content,
    authorBot: false,
    userId: 'owner-1',
    username: 'snipe',
    avatarUrl: 'https://cdn.discordapp.com/avatars/owner-1/av.png',
    guildId: 'guild-1',
    guildName: 'Bot srv',
    userRoleIds: [],
    userVoiceChannelId: 'vc-1',
    botVoiceChannelId: 'vc-1',
    reply: vi.fn(async (payload) => {
      replies.push(payload);
      return { id: `msg-${replies.length}` };
    }),
    ...overrides
  };
  return { ctx, replies };
}

describe('SONORA $ prefix commands', () => {
  const config = parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: 'owner-1',
    ALLOWED_USER_IDS: 'friend-1',
    ALLOWED_GUILD_IDS: 'guild-1'
  });

  it('parses all supported $ prefix commands cleanly and ignores plain chat', () => {
    expect(parsePrefixCommand('$p after hours by the weeknd')).toEqual({
      command: 'p',
      rawArgs: 'after hours by the weeknd',
      args: ['after', 'hours', 'by', 'the', 'weeknd']
    });
    expect(parsePrefixCommand('$play blinding lights')).toEqual({
      command: 'play',
      rawArgs: 'blinding lights',
      args: ['blinding', 'lights']
    });
    expect(parsePrefixCommand('$volume 95')).toEqual({
      command: 'volume',
      rawArgs: '95',
      args: ['95']
    });
    expect(parsePrefixCommand('$remove 2')).toEqual({
      command: 'remove',
      rawArgs: '2',
      args: ['2']
    });
    expect(parsePrefixCommand('$100 dollars')).toBeNull();
    expect(parsePrefixCommand('hello everyone')).toBeNull();
  });

  it('executes $p, playback controls, queue remove/clear, modes, $help, and $ping against PlaybackManager', async () => {
    const manager = new PlaybackManager({
      audioBridge: { isConnected: () => true }
    });
    manager.updateVoiceState('guild-1', 'Bot srv', {
      connected: true,
      guildId: 'guild-1',
      guildName: 'Bot srv',
      channelId: 'vc-1',
      channelName: 'Listening Lounge',
      listenerCount: 2
    });

    let trackCounter = 0;
    const playQueries: string[] = [];

    const backend: PrefixCommandBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: async (command, actor) =>
        manager.execute({ ...command, guildId: actor.guildId }),
      joinVoice: async (ctx) => ({
        channelId: ctx.userVoiceChannelId || 'vc-1',
        channelName: 'Listening Lounge'
      }),
      playFromQuery: async (ctx, rawQuery) => {
        playQueries.push(rawQuery);
        trackCounter += 1;
        const session = await manager.execute({
          action: 'enqueue',
          guildId: ctx.guildId!,
          track: makeTrack(trackCounter, {
            title: trackCounter === 1 ? 'After Hours' : `Song ${trackCounter}`,
            requesterId: ctx.userId,
            requesterName: ctx.username,
            requesterAvatarUrl: ctx.avatarUrl ?? undefined
          })
        });
        return { session };
      },
      getTelemetry: () => ({
        wsPingMs: 28,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 14
      })
    };

    const brand = { botAvatarUrl: 'https://cdn.discordapp.com/avatars/bot/sonora.png' };

    // 1. $p after hours by the weeknd -> searches & shows Now Playing embed + 3 button rows
    const playCall = createPrefixCtx('$p after hours by the weeknd');
    expect(await processPrefixCommand(playCall.ctx, backend, config, brand)).toBe(true);
    expect(playQueries).toEqual(['after hours by the weeknd']);
    expect(playCall.replies[0]?.embeds[0]?.toJSON().title).toBe('After Hours');
    expect(playCall.replies[0]?.components).toHaveLength(3);

    // 2. Enqueue 2 more via $play alias
    await processPrefixCommand(createPrefixCtx('$play song two').ctx, backend, config, brand);
    await processPrefixCommand(createPrefixCtx('$play song three').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').queue).toHaveLength(2);

    // 3. $pause & $resume
    await processPrefixCommand(createPrefixCtx('$pause').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').status).toBe('paused');
    await processPrefixCommand(createPrefixCtx('$resume').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').status).toBe('playing');

    // 4. $volume validation & update
    const badVol = createPrefixCtx('$volume 999');
    await processPrefixCommand(badVol.ctx, backend, config, brand);
    expect(badVol.replies[0]?.embeds[0]?.toJSON().title).toBe('Invalid Volume');

    await processPrefixCommand(createPrefixCtx('$volume 110').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').volume).toBe(110);

    // 5. $loop, $shuffle, $autoplay
    await processPrefixCommand(createPrefixCtx('$loop').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').repeatMode).toBe('queue');

    await processPrefixCommand(createPrefixCtx('$shuffle').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').shuffle).toBe(true);

    await processPrefixCommand(createPrefixCtx('$autoplay').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').autoplay).toBe(true);

    // 6. $remove & $clear
    const rmCall = createPrefixCtx('$remove 1');
    await processPrefixCommand(rmCall.ctx, backend, config, brand);
    expect(manager.getSession('guild-1').queue).toHaveLength(1);

    await processPrefixCommand(createPrefixCtx('$clear').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').queue).toHaveLength(0);

    // 7. $queue, $nowplaying, $help, $ping
    const qCall = createPrefixCtx('$queue');
    await processPrefixCommand(qCall.ctx, backend, config, brand);
    expect(qCall.replies[0]?.components).toHaveLength(1);

    const npCall = createPrefixCtx('$nowplaying');
    await processPrefixCommand(npCall.ctx, backend, config, brand);
    expect(npCall.replies[0]?.embeds[0]?.toJSON().title).toBe('After Hours');

    const helpCall = createPrefixCtx('$help');
    await processPrefixCommand(helpCall.ctx, backend, config, brand);
    expect(helpCall.replies[0]?.embeds[0]?.toJSON().title).toBe('Command Guide');
    const helpFieldsJson = JSON.stringify(helpCall.replies[0]?.embeds[0]?.toJSON().fields);
    expect(helpFieldsJson).toContain('$join');
    expect(helpFieldsJson).toContain('$p <song');
    expect(helpFieldsJson).toContain('$leave');
    expect(helpFieldsJson).toContain('$stop');
    expect(helpFieldsJson).toContain('$autoplay');

    const pingCall = createPrefixCtx('$ping');
    await processPrefixCommand(pingCall.ctx, backend, config, brand);
    expect(pingCall.replies[0]?.embeds[0]?.toJSON().title).toBe('Connection Health & Latency');
    expect(JSON.stringify(pingCall.replies[0]?.embeds[0]?.toJSON().fields)).toContain('28 ms');

    // 8. $skip, $previous, $stop (stays connected!)
    await processPrefixCommand(createPrefixCtx('$play another track').ctx, backend, config, brand);
    await processPrefixCommand(createPrefixCtx('$skip').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').history).toHaveLength(1);

    await processPrefixCommand(createPrefixCtx('$previous').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').currentTrack?.title).toBe('After Hours');

    await processPrefixCommand(createPrefixCtx('$stop').ctx, backend, config, brand);
    expect(manager.getSession('guild-1').currentTrack).toBeNull();
    expect(manager.getSession('guild-1').voice.connected).toBe(true);
  });

  it('enforces manual $join (silent, no autoplay), $p requested-only playback, $stop stay connected, and $leave/$disconnect aliases', async () => {
    let disconnectCount = 0;
    const manager = new PlaybackManager({
      audioBridge: {
        isConnected: () => true,
        onDisconnect: async () => {
          disconnectCount += 1;
        }
      }
    });

    const joinSpy = vi.fn(async (ctx: PrefixCommandContext) => {
      const updated = manager.updateVoiceState(ctx.guildId!, ctx.guildName, {
        connected: true,
        guildId: ctx.guildId!,
        guildName: ctx.guildName,
        channelId: ctx.userVoiceChannelId!,
        channelName: 'Listening Lounge',
        listenerCount: 1
      });
      return {
        channelId: ctx.userVoiceChannelId!,
        channelName: 'Listening Lounge',
        session: updated
      };
    });

    const playQueries: string[] = [];
    const playSpy = vi.fn(async (ctx: PrefixCommandContext, rawQuery: string) => {
      playQueries.push(rawQuery);
      const session = await manager.execute({
        action: 'enqueue',
        guildId: ctx.guildId!,
        track: makeTrack(1, { title: 'After Hours', artist: 'The Weeknd' })
      });
      return { session };
    });

    const sendCommandSpy = vi.fn(async (command, actor) =>
      manager.execute({ ...command, guildId: actor.guildId })
    );

    const backend: PrefixCommandBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: sendCommandSpy,
      joinVoice: joinSpy,
      playFromQuery: playSpy,
      getTelemetry: () => ({
        wsPingMs: 18,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 9
      })
    };

    // 1. $join while disconnected from user VC -> asks user to join VC
    const noVcJoin = createPrefixCtx('$join', {
      userVoiceChannelId: null,
      botVoiceChannelId: null
    });
    await processPrefixCommand(noVcJoin.ctx, backend, config);
    expect(joinSpy).not.toHaveBeenCalled();
    expect(noVcJoin.replies[0]?.embeds[0]?.toJSON().title).toBe('Join Voice First');

    // 2. $join in VC -> connects ONLY, never plays music, never searches, never enables autoplay
    const joinCall = createPrefixCtx('$join', {
      userVoiceChannelId: 'vc-lounge',
      botVoiceChannelId: null
    });
    await processPrefixCommand(joinCall.ctx, backend, config);
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(playSpy).not.toHaveBeenCalled();
    expect(sendCommandSpy).not.toHaveBeenCalled();
    expect(joinCall.replies[0]?.embeds[0]?.toJSON().description).toBe(
      'Connected to **Listening Lounge**. Waiting for your music.'
    );
    const joinedSession = manager.getSession('guild-1');
    expect(joinedSession.voice.connected).toBe(true);
    expect(joinedSession.voice.channelId).toBe('vc-lounge');
    expect(joinedSession.currentTrack).toBeNull();
    expect(joinedSession.status).toBe('idle');
    expect(joinedSession.autoplay).toBe(false);

    // 3. $p starts ONLY the explicitly requested track in that voice channel
    const playCall = createPrefixCtx('$p after hours by the weeknd', {
      userVoiceChannelId: 'vc-lounge',
      botVoiceChannelId: 'vc-lounge'
    });
    await processPrefixCommand(playCall.ctx, backend, config);
    expect(playQueries).toEqual(['after hours by the weeknd']);
    expect(manager.getSession('guild-1').currentTrack?.title).toBe('After Hours');
    expect(manager.getSession('guild-1').autoplay).toBe(false);

    // 4. $stop clears playback/queue but keeps SONORA connected in voice
    const stopCall = createPrefixCtx('$stop', {
      userVoiceChannelId: 'vc-lounge',
      botVoiceChannelId: 'vc-lounge'
    });
    await processPrefixCommand(stopCall.ctx, backend, config);
    expect(manager.getSession('guild-1').currentTrack).toBeNull();
    expect(manager.getSession('guild-1').status).toBe('idle');
    expect(manager.getSession('guild-1').voice.connected).toBe(true);
    expect(disconnectCount).toBe(0);

    // 5. $leave disconnects SONORA from the voice channel
    const leaveCall = createPrefixCtx('$leave', {
      userVoiceChannelId: 'vc-lounge',
      botVoiceChannelId: 'vc-lounge'
    });
    await processPrefixCommand(leaveCall.ctx, backend, config);
    expect(manager.getSession('guild-1').voice.connected).toBe(false);
    expect(disconnectCount).toBe(1);

    // 6. $disconnect is an alias for $leave
    await processPrefixCommand(
      createPrefixCtx('$join', { userVoiceChannelId: 'vc-lounge', botVoiceChannelId: null }).ctx,
      backend,
      config
    );
    expect(manager.getSession('guild-1').voice.connected).toBe(true);

    const discCall = createPrefixCtx('$disconnect', {
      userVoiceChannelId: 'vc-lounge',
      botVoiceChannelId: 'vc-lounge'
    });
    await processPrefixCommand(discCall.ctx, backend, config);
    expect(manager.getSession('guild-1').voice.connected).toBe(false);
    expect(disconnectCount).toBe(2);
  });

  it('rejects unapproved guilds, non-DJ members in DJ-only mode, and wrong voice channels for $ commands', async () => {
    const manager = new PlaybackManager({ audioBridge: { isConnected: () => true } });
    manager.updateVoiceState('guild-1', 'Bot srv', {
      connected: true,
      guildId: 'guild-1',
      guildName: 'Bot srv',
      channelId: 'vc-1',
      listenerCount: 1
    });

    const backend: PrefixCommandBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: async (command, actor) =>
        manager.execute({ ...command, guildId: actor.guildId }),
      joinVoice: async () => {
        throw new Error('Should not run when denied');
      },
      playFromQuery: async () => {
        throw new Error('Should not run when denied');
      },
      getDjRoleId: () => 'role-dj',
      isGuildDjOnlyPlayback: () => true,
      getTelemetry: () => ({
        wsPingMs: 20,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        lavalinkPingMs: 10
      })
    };

    const nonDj = createPrefixCtx('$p after hours', { userId: 'stranger-99' });
    await processPrefixCommand(nonDj.ctx, backend, config);
    expect(nonDj.replies[0]?.embeds[0]?.toJSON().title).toBe('Access Denied');
    expect(nonDj.replies[0]?.embeds[0]?.toJSON().description).toBe(
      'This action requires the configured DJ role.'
    );

    const outsiderGuild = createPrefixCtx('$p after hours', {
      userId: 'owner-1',
      guildId: 'guild-other'
    });
    await processPrefixCommand(outsiderGuild.ctx, backend, config);
    expect(outsiderGuild.replies[0]?.embeds[0]?.toJSON().title).toBe('Access Denied');

    const wrongVc = createPrefixCtx('$pause', {
      userId: 'friend-1',
      userRoleIds: ['role-dj'],
      userVoiceChannelId: 'vc-other'
    });
    await processPrefixCommand(wrongVc.ctx, backend, config);
    expect(wrongVc.replies[0]?.embeds[0]?.toJSON().title).toBe('Access Denied');
    expect(wrongVc.replies[0]?.embeds[0]?.toJSON().description).toContain('same voice channel');
  });
});
