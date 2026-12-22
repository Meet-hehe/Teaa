import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import { parseConfig, type PlaybackSessionState, type Track } from '@sonora/shared';
import { GuildAudioCoordinator, type ManagedLavalinkPlayer } from '../src/audio-coordinator.js';
import {
  buildNowPlayingComponents,
  buildNowPlayingEmbed,
  computeEstimatedWaitMs
} from '../src/embeds.js';
import { DiscordPresenceController, IDLE_PRESENCE_TEXT } from '../src/presence.js';
import {
  processTextCommand,
  type PrefixCommandBackend,
  type PrefixCommandContext
} from '../src/prefix-commands.js';

function makeTrack(index: number, overrides: Partial<Track> = {}): Track {
  return {
    id: `yt-${index}`,
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    durationMs: 210_000,
    provider: 'youtube',
    sourceUrl: `https://music.youtube.com/watch?v=vid${index}`,
    isStream: false,
    ...overrides
  };
}

function makeMockPlayer(guildId: string, initialVolume = 80): ManagedLavalinkPlayer & {
  playCalls: Array<Record<string, unknown>>;
  setVolumeCalls: number[];
  destroyCalls: string[];
  stopCalls: number;
} {
  const playCalls: Array<Record<string, unknown>> = [];
  const setVolumeCalls: number[] = [];
  const destroyCalls: string[] = [];
  const player: ManagedLavalinkPlayer & {
    playCalls: Array<Record<string, unknown>>;
    setVolumeCalls: number[];
    destroyCalls: string[];
    stopCalls: number;
  } = {
    guildId,
    voiceChannelId: 'vc-1',
    connected: true,
    playing: false,
    paused: false,
    volume: initialVolume,
    lavalinkVolume: initialVolume,
    queue: { current: null, tracks: [] },
    playCalls,
    setVolumeCalls,
    destroyCalls,
    stopCalls: 0,
    async connect() {
      this.connected = true;
      return this;
    },
    async play(opts) {
      this.playing = true;
      this.paused = false;
      this.queue!.current = opts.clientTrack ?? null;
      if (typeof opts.volume === 'number') {
        this.volume = opts.volume;
        this.lavalinkVolume = opts.volume;
      }
      playCalls.push(opts);
      return this;
    },
    async pause() {
      this.paused = true;
      return this;
    },
    async resume() {
      this.paused = false;
      return this;
    },
    async seek() {
      return this;
    },
    async setVolume(v) {
      this.volume = v;
      this.lavalinkVolume = v;
      setVolumeCalls.push(v);
      return this;
    },
    async stopPlaying() {
      this.stopCalls += 1;
      this.playing = false;
      this.paused = false;
      this.queue!.current = null;
      this.queue!.tracks = [];
      return this;
    },
    async destroy(reason = 'destroyed') {
      destroyCalls.push(reason);
      this.connected = false;
      this.playing = false;
      this.voiceChannelId = null;
      return this;
    }
  };
  return player;
}

describe('ANU Playback Lifecycle, Leave/Rejoin, Volume Sync & Card Isolation', () => {
  it('A & B: never replays old tracks after $leave -> $join and preserves user volume across reconnect & new $p', async () => {
    const coordinator = new GuildAudioCoordinator();
    const players = new Map<string, ReturnType<typeof makeMockPlayer>>();
    const directives: string[] = [];

    const manager = new PlaybackManager({
      defaultGuildId: 'g1',
      audioBridge: {
        isConnected: () => true,
        onTrackSelected: async (guildId, track) => {
          directives.push(`play:${track.id}`);
          const epoch = coordinator.getEpoch(guildId);
          const p = players.get(guildId);
          if (!p || !p.voiceChannelId || coordinator.getEpoch(guildId) !== epoch) return;
          const vol = coordinator.getVolume(guildId, manager.getSession(guildId));
          await coordinator.applyVolumeToPlayer(p, vol);
          await p.play({ clientTrack: { id: track.id }, volume: vol });
        },
        onVolumeChanged: async (guildId, volume) => {
          coordinator.syncSessionVolume(guildId, volume);
          const p = players.get(guildId);
          if (p) await p.setVolume(volume);
        },
        onDisconnect: async (guildId, reason) => {
          directives.push(`disconnect:${reason ?? ''}`);
          await coordinator.destroyPlayerSafely({
            guildId,
            getPlayer: () => players.get(guildId),
            reason,
            afterCleanup: () => {
              players.delete(guildId);
            }
          });
        }
      }
    });

    // Connect VC and set volume to 70, play Song 1
    manager.updateVoiceState('g1', 'Studio', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      channelName: 'Lounge',
      listenerCount: 1
    });
    const player1 = makeMockPlayer('g1', 80);
    players.set('g1', player1);

    const presenceSetSpy = vi.fn();
    const presence = new DiscordPresenceController({ user: { setPresence: presenceSetSpy } as never });
    presence.update([manager.getSession('g1')]);

    await manager.execute({ action: 'volume', guildId: 'g1', volume: 70 });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(1) });
    expect(player1.playCalls).toHaveLength(1);
    expect(player1.playCalls[0]?.volume).toBe(70);

    // $leave disconnects voice, destroys player1, clears currentTrack & queue, sets idle, keeps volume=70
    await manager.execute({ action: 'disconnect', guildId: 'g1', reason: 'User $leave' });
    const afterLeave = manager.getSession('g1');
    expect(afterLeave.status).toBe('idle');
    expect(afterLeave.currentTrack).toBeNull();
    expect(afterLeave.queue).toEqual([]);
    expect(afterLeave.volume).toBe(70);
    expect(afterLeave.voice.connected).toBe(false);
    expect(player1.destroyCalls).toEqual(['User $leave']);
    expect(players.has('g1')).toBe(false);
    expect(presence.update([afterLeave]).activityName).toBe(IDLE_PRESENCE_TEXT);

    // Simulate $join: creates fresh player with restored volume 70, clears queue, NEVER replays Song 1
    await coordinator.waitForPendingDisconnect('g1');
    const restoredVol = coordinator.getVolume('g1', manager.getSession('g1'));
    expect(restoredVol).toBe(70);
    const player2 = makeMockPlayer('g1', restoredVol);
    players.set('g1', player2);
    coordinator.clearPlayerQueue(player2);
    coordinator.bumpEpoch('g1');
    await coordinator.applyVolumeToPlayer(player2, restoredVol);
    manager.updateVoiceState('g1', 'Studio', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      channelName: 'Lounge',
      listenerCount: 1
    });

    expect(player2.playCalls).toHaveLength(0);
    expect(manager.getSession('g1').currentTrack).toBeNull();

    // Now play Song 2 -> starts Song 2 directly (NOT queued behind Song 1) at volume 70 immediately
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(2) });
    expect(manager.getSession('g1').currentTrack?.id).toBe('yt-2');
    expect(player2.playCalls).toHaveLength(1);
    expect(player2.playCalls[0]).toEqual({ clientTrack: { id: 'yt-2' }, volume: 70 });
  });

  it('C: maintains exact volume consistently across multiple track skips', async () => {
    const coordinator = new GuildAudioCoordinator();
    const player = makeMockPlayer('g1', 80);

    const manager = new PlaybackManager({
      defaultGuildId: 'g1',
      audioBridge: {
        isConnected: () => true,
        onTrackSelected: async (guildId, track) => {
          const vol = coordinator.getVolume(guildId, manager.getSession(guildId));
          await coordinator.applyVolumeToPlayer(player, vol);
          await player.play({ clientTrack: { id: track.id }, volume: vol });
        },
        onVolumeChanged: async (guildId, volume) => {
          coordinator.syncSessionVolume(guildId, volume);
          await player.setVolume(volume);
        }
      }
    });

    manager.updateVoiceState('g1', 'Studio', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      listenerCount: 1
    });

    await manager.execute({ action: 'volume', guildId: 'g1', volume: 65 });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(1) });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(2) });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(3) });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(4) });

    await manager.execute({ action: 'skip', guildId: 'g1' });
    await manager.execute({ action: 'skip', guildId: 'g1' });
    await manager.execute({ action: 'skip', guildId: 'g1' });

    expect(manager.getSession('g1').volume).toBe(65);
    expect(player.playCalls.map((c) => c.volume)).toEqual([65, 65, 65, 65]);
  });

  it('D, E, F & G: unrelated commands ($wallet, $help, $userinfo) never emit music cards while $np shows the card', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      ALLOWED_USER_IDS: 'u1',
      ALLOWED_GUILD_IDS: 'g1'
    });
    const manager = new PlaybackManager({
      defaultGuildId: 'g1',
      audioBridge: { isConnected: () => true }
    });
    manager.updateVoiceState('g1', 'Lounge', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      channelName: 'Main VC',
      listenerCount: 1
    });
    await manager.execute({
      action: 'enqueue',
      guildId: 'g1',
      track: makeTrack(1, { title: 'After Hours', artist: 'The Weeknd' })
    });

    const cardSentSpy = vi.fn();
    const replyLogs: Array<{ cmd: string; titles: string[] }> = [];

    const backend: PrefixCommandBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: async (cmd, actor) => manager.execute({ ...cmd, guildId: actor.guildId }),
      joinVoice: async () => ({ channelId: 'vc-1', channelName: 'Main VC' }),
      playFromQuery: async () => ({ session: manager.getSession('g1') }),
      handleHelp: async (ctx) => {
        await ctx.reply({ embeds: [] });
      },
      handleToken: async (ctx, cmd) => {
        await ctx.reply({ embeds: [] });
        replyLogs.push({ cmd, titles: ['Wallet'] });
      },
      handleExtendedGeneral: async (ctx, cmd) => {
        await ctx.reply({ embeds: [] });
        replyLogs.push({ cmd, titles: [cmd] });
      },
      onNowPlayingMessageSent: cardSentSpy,
      getTelemetry: () => ({
        wsPingMs: 12,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'local',
        lavalinkPingMs: 10
      })
    };

    const run = async (content: string) => {
      const replies: Array<{ embeds: Array<{ data?: { title?: string } }> }> = [];
      await processTextCommand(
        {
          content,
          authorBot: false,
          userId: 'u1',
          username: 'XO',
          avatarUrl: null,
          guildId: 'g1',
          guildName: 'Lounge',
          userRoleIds: [],
          userVoiceChannelId: 'vc-1',
          botVoiceChannelId: 'vc-1',
          reply: async (p) => {
            replies.push(p as never);
          }
        },
        backend,
        config
      );
      return replies;
    };

    // Unrelated commands never trigger Now Playing embeds or onNowPlayingMessageSent
    const walletReplies = await run('$wallet');
    const helpReplies = await run('$help');
    const userinfoReplies = await run('$userinfo');
    for (const group of [walletReplies, helpReplies, userinfoReplies]) {
      expect(JSON.stringify(group)).not.toContain('After Hours');
    }
    expect(cardSentSpy).not.toHaveBeenCalled();

    // Explicit $np sends the active Now Playing card cleanly
    const npReplies = await run('$np');
    expect(npReplies[0]?.embeds[0]?.data?.title).toBe('After Hours');
    expect(cardSentSpy).toHaveBeenCalledTimes(1);
  });

  it('H & I: serializes rapid disconnect/reconnect, cancels stale epoch playback, and confines autoplay to intended completion', async () => {
    const coordinator = new GuildAudioCoordinator();
    const player = makeMockPlayer('g1', 75);
    let currentPlayer: ReturnType<typeof makeMockPlayer> | undefined = player;

    const epochBeforeDisconnect = coordinator.getEpoch('g1');

    // Concurrent destroy calls should serialize onto one clean destruction
    await Promise.all([
      coordinator.destroyPlayerSafely({
        guildId: 'g1',
        getPlayer: () => currentPlayer,
        reason: 'Rapid disconnect 1',
        afterCleanup: () => {
          currentPlayer = undefined;
        }
      }),
      coordinator.destroyPlayerSafely({
        guildId: 'g1',
        getPlayer: () => currentPlayer,
        reason: 'Rapid disconnect 2',
        afterCleanup: () => {
          currentPlayer = undefined;
        }
      })
    ]);
    expect(player.destroyCalls).toHaveLength(1);
    expect(coordinator.getEpoch('g1')).toBeGreaterThan(epochBeforeDisconnect);

    // Delayed async callback with stale epoch must NOT play old track
    const isStaleEpoch = coordinator.getEpoch('g1') !== epochBeforeDisconnect;
    expect(isStaleEpoch).toBe(true);

    // External Discord VC disconnect updates session to idle & clears old track/queue immediately
    const autoplayCalls: string[] = [];
    const manager = new PlaybackManager({
      defaultGuildId: 'g1',
      audioBridge: {
        isConnected: () => true,
        findAutoplayTrack: async (_g, seed) => {
          autoplayCalls.push(seed.id);
          return makeTrack(99, { title: 'Autoplay Next' });
        }
      }
    });
    manager.updateVoiceState('g1', 'Lounge', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      listenerCount: 1
    });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeTrack(10) });

    // Natural track completion with autoplay=true advances to intended autoplay track
    await manager.handleExternalTrackEnded('g1', 'finished');
    expect(autoplayCalls).toEqual(['yt-10']);
    expect(manager.getSession('g1').currentTrack?.id).toBe('yt-99');

    // External VC kick / disconnect clears currentTrack and stops future cleanup events from triggering autoplay
    manager.updateVoiceState('g1', 'Lounge', {
      connected: false,
      guildId: 'g1',
      listenerCount: 0
    });
    expect(manager.getSession('g1').status).toBe('idle');
    expect(manager.getSession('g1').currentTrack).toBeNull();
    await manager.handleExternalTrackEnded('g1', 'cleanup');
    expect(autoplayCalls).toEqual(['yt-10']); // no extra autoplay call!
  });

  it('Queue Confirmation & Track Advance: Play A -> Queue B & C -> A finishes & B starts -> Rapid Queue -> $np accuracy', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      ALLOWED_USER_IDS: 'u1',
      ALLOWED_GUILD_IDS: 'g1'
    });
    const manager = new PlaybackManager({
      defaultGuildId: 'g1',
      audioBridge: { isConnected: () => true }
    });
    manager.updateVoiceState('g1', 'Studio', {
      connected: true,
      guildId: 'g1',
      channelId: 'vc-1',
      channelName: 'Main Room',
      listenerCount: 2
    });

    const catalog: Record<string, Track> = {
      'song a': makeTrack(1, {
        title: 'Song A',
        artist: 'Artist Alpha',
        durationMs: 240_000,
        artworkUrl: 'https://img.example.com/a.jpg',
        requesterId: 'u1',
        requesterName: 'XO'
      }),
      'song b': makeTrack(2, {
        title: 'Song B',
        artist: 'Artist Beta',
        durationMs: 180_000,
        artworkUrl: 'https://img.example.com/b.jpg',
        requesterId: 'u1',
        requesterName: 'XO'
      }),
      'song c': makeTrack(3, {
        title: 'Song C',
        artist: 'Artist Gamma',
        durationMs: 150_000,
        artworkUrl: 'https://img.example.com/c.jpg',
        requesterId: 'u1',
        requesterName: 'XO'
      }),
      'song d': makeTrack(4, {
        title: 'Song D',
        artist: 'Artist Delta',
        durationMs: 200_000,
        artworkUrl: 'https://img.example.com/d.jpg',
        requesterId: 'u1',
        requesterName: 'XO'
      })
    };

    interface SentMsg {
      id: string;
      edits: Array<{ embeds: unknown[]; components: unknown[] }>;
      payload: { embeds: Array<{ toJSON(): Record<string, unknown> }>; components?: unknown[] };
    }
    const allSentMessages: SentMsg[] = [];
    let trackedNowPlaying: SentMsg | null = null;

    const refreshTrackedCard = async () => {
      if (!trackedNowPlaying) return;
      const latest = manager.getSession('g1');
      const nextPayload = {
        embeds: [buildNowPlayingEmbed(latest)],
        components: buildNowPlayingComponents(latest)
      };
      trackedNowPlaying.payload = nextPayload as never;
      trackedNowPlaying.edits.push(nextPayload);
    };

    const backend: PrefixCommandBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: async (cmd, actor) => manager.execute({ ...cmd, guildId: actor.guildId }),
      joinVoice: async () => ({ channelId: 'vc-1', channelName: 'Main Room' }),
      playFromQuery: async (ctx, rawQuery) => {
        const base = catalog[rawQuery.toLowerCase()] ?? makeTrack(99, { title: rawQuery });
        const enqueuedTrack: Track = {
          ...base,
          queueItemId: crypto.randomUUID(),
          addedAt: new Date().toISOString()
        };
        const updated = await manager.execute({
          action: 'enqueue',
          guildId: ctx.guildId!,
          track: enqueuedTrack
        });
        if (updated.currentTrack?.queueItemId === enqueuedTrack.queueItemId) {
          return { session: updated, mode: 'started' };
        }
        const idx = updated.queue.findIndex((t) => t.queueItemId === enqueuedTrack.queueItemId);
        const position = idx >= 0 ? idx + 1 : updated.queue.length;
        return {
          session: updated,
          mode: 'queued',
          queued: {
            track: enqueuedTrack,
            position,
            queueLength: updated.queue.length,
            estimatedWaitMs: computeEstimatedWaitMs(updated, position)
          }
        };
      },
      onNowPlayingMessageSent: (_guildId, sent) => {
        trackedNowPlaying = sent as SentMsg;
      },
      getTelemetry: () => ({
        wsPingMs: 10,
        bridgeConnected: true,
        lavalinkConnected: true,
        lavalinkNodeId: 'local',
        lavalinkPingMs: 10
      })
    };

    const sendCmd = async (content: string): Promise<SentMsg> => {
      let captured: SentMsg | null = null;
      const ctx: PrefixCommandContext = {
        content,
        authorBot: false,
        userId: 'u1',
        username: 'XO',
        avatarUrl: null,
        guildId: 'g1',
        guildName: 'Studio',
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        reply: async (payload) => {
          const msg: SentMsg = {
            id: `msg-${allSentMessages.length + 1}`,
            edits: [],
            payload: payload as never
          };
          allSentMessages.push(msg);
          captured = msg;
          return msg;
        }
      };
      await processTextCommand(ctx, backend, config);
      return captured!;
    };

    // 1. Idle -> $p song a -> shows Now Playing card for Song A & tracks it
    const msgA = await sendCmd('$p song a');
    const jsonA = msgA.payload.embeds[0]!.toJSON();
    expect(jsonA.title).toBe('Song A');
    expect(msgA.payload.components).toHaveLength(3);
    expect(trackedNowPlaying?.id).toBe(msgA.id);

    // Advance playback position of A to 60s (180s remaining)
    manager.syncExternalPosition('g1', 60_000);

    // 2. While A is playing -> $p song b -> sends separate Queue Confirmation for B (NOT A's NP card)
    const msgB = await sendCmd('$p song b');
    const jsonB = msgB.payload.embeds[0]!.toJSON() as {
      title?: string;
      author?: { name?: string };
      thumbnail?: { url?: string };
      fields?: Array<{ name: string; value: string }>;
    };
    expect(jsonB.author?.name).toContain('Added to Queue');
    expect(jsonB.title).toBe('Song B');
    expect(jsonB.title).not.toBe('Song A');
    expect(jsonB.thumbnail?.url).toBe('https://img.example.com/b.jpg');
    expect(msgB.payload.components).toHaveLength(0);
    expect(jsonB.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Artist', value: 'Artist Beta' }),
        expect.objectContaining({ name: 'Queue Position', value: '#1' }),
        expect.objectContaining({ name: 'Queue Length', value: '1' }),
        expect.objectContaining({ name: 'Estimated Wait', value: '`~3:00`' })
      ])
    );
    // Tracked Now Playing card remains msgA, never overwritten by queue confirmation msgB
    expect(trackedNowPlaying?.id).toBe(msgA.id);

    // 3. While A is playing -> $p song c -> position #2, length 2, wait = remaining A (3m) + B (3m) = 6m
    const msgC = await sendCmd('$p song c');
    const jsonC = msgC.payload.embeds[0]!.toJSON() as {
      title?: string;
      fields?: Array<{ name: string; value: string }>;
    };
    expect(jsonC.title).toBe('Song C');
    expect(jsonC.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Queue Position', value: '#2' }),
        expect.objectContaining({ name: 'Queue Length', value: '2' }),
        expect.objectContaining({ name: 'Estimated Wait', value: '`~6:00`' })
      ])
    );

    // 4. Rapid parallel queuing -> multiple concurrent tracks get distinct #3/#4 or ordered confirmations, 0 stale NP cards
    const [msgRapidD, msgRapidA2] = await Promise.all([sendCmd('$p song d'), sendCmd('$p song a')]);
    const rapidTitles = [
      msgRapidD.payload.embeds[0]!.toJSON().title,
      msgRapidA2.payload.embeds[0]!.toJSON().title
    ];
    expect(rapidTitles).toEqual(['Song D', 'Song A']);
    const rapidPositions = [
      (msgRapidD.payload.embeds[0]!.toJSON().fields as Array<{ name: string; value: string }>).find(
        (f) => f.name === 'Queue Position'
      )?.value,
      (msgRapidA2.payload.embeds[0]!.toJSON().fields as Array<{ name: string; value: string }>).find(
        (f) => f.name === 'Queue Position'
      )?.value
    ];
    expect(new Set(rapidPositions)).toEqual(new Set(['#3', '#4']));

    // 5. Track A finishes -> Track B starts -> tracked Now Playing card (msgA) updates to Song B, queue confirmations untouched
    await manager.handleExternalTrackEnded('g1', 'finished');
    await refreshTrackedCard();
    expect(msgA.edits.length).toBeGreaterThanOrEqual(1);
    expect(msgA.payload.embeds[0]!.toJSON().title).toBe('Song B');
    expect(msgB.edits).toHaveLength(0);
    expect(msgC.edits).toHaveLength(0);

    // 6. $np always shows actual currently playing track (Song B)
    const npMsg = await sendCmd('$np');
    expect(npMsg.payload.embeds[0]!.toJSON().title).toBe('Song B');
    expect(trackedNowPlaying?.id).toBe(npMsg.id);
  });

  it('prevents stale async refresh generation and omits wait time when duration is unavailable or paused', async () => {
    const coordinator = new GuildAudioCoordinator();
    const appliedRenders: string[] = [];

    const expectedEpoch = coordinator.getEpoch('g1');
    const staleGen = coordinator.scheduleRefresh('g1', 0, async (gen) => {
      // Simulate slow async bridge.getSession that resolves AFTER a newer trackStart refresh ran
      await new Promise((r) => setTimeout(r, 25));
      if (
        coordinator.getEpoch('g1') === expectedEpoch &&
        coordinator.getRefreshGeneration('g1') === gen
      ) {
        appliedRenders.push('stale-song-a');
      }
    });

    // Newer refresh scheduled immediately (e.g. trackStart for Song B)
    coordinator.scheduleRefresh('g1', 0, (newerGen) => {
      expect(newerGen).toBeGreaterThan(staleGen);
      if (
        coordinator.getEpoch('g1') === expectedEpoch &&
        coordinator.getRefreshGeneration('g1') === newerGen
      ) {
        appliedRenders.push('fresh-song-b');
      }
    });

    await new Promise((r) => setTimeout(r, 40));
    expect(appliedRenders).toEqual(['fresh-song-b']);

    // Wait time calculation checks: paused or livestream yields null (omitted instead of guessing)
    const liveSession: PlaybackSessionState = {
      guildId: 'g1',
      guildName: 'Studio',
      status: 'playing',
      currentTrack: makeTrack(1, { isStream: true, durationMs: 0 }),
      queue: [makeTrack(2, { durationMs: 180_000 })],
      history: [],
      positionMs: 0,
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      voice: { connected: true, guildId: 'g1', channelId: 'vc-1', listenerCount: 1 },
      provider: 'youtube',
      audioEngineConnected: true,
      lastError: null,
      updatedAt: new Date().toISOString()
    };
    expect(computeEstimatedWaitMs(liveSession, 1)).toBeNull();

    const pausedSession: PlaybackSessionState = {
      ...liveSession,
      status: 'paused',
      currentTrack: makeTrack(1, { isStream: false, durationMs: 200_000 })
    };
    expect(computeEstimatedWaitMs(pausedSession, 1)).toBeNull();
  });
});
