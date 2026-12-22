import {
  normalizeTrackSignature,
  type PlaybackCommand,
  type PlaybackSessionState,
  type RepeatMode,
  type Track,
  type VoiceConnectionState
} from '@sonora/shared';

export interface PlaybackPersistence {
  loadSessions(): PlaybackSessionState[];
  saveSession(session: PlaybackSessionState): void;
  recordTrackPlay?(guildId: string, track: Track): void;
}

export type PlaybackEventListener = (session: PlaybackSessionState) => void;

export interface AutoplayLookupContext {
  excludedIds: string[];
  excludedSignatures: string[];
}

export interface AudioBridge {
  isConnected(): boolean;
  onTrackSelected?(guildId: string, track: Track): Promise<void>;
  onPauseChanged?(guildId: string, paused: boolean): Promise<void>;
  onSeek?(guildId: string, positionMs: number): Promise<void>;
  onVolumeChanged?(guildId: string, volume: number): Promise<void>;
  onEqChanged?(guildId: string, preset: 'studio' | 'bass' | 'vocal' | 'treble' | 'flat'): Promise<void>;
  onStopped?(guildId: string): Promise<void>;
  onDisconnect?(guildId: string, reason?: string): Promise<void>;
  findAutoplayTrack?(
    guildId: string,
    seedTrack: Track,
    context: AutoplayLookupContext
  ): Promise<Track | null>;
}

const MAX_HISTORY_LENGTH = 100;

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const current = copy[i];
    const swap = copy[j];
    if (current !== undefined && swap !== undefined) {
      copy[i] = swap;
      copy[j] = current;
    }
  }
  return copy;
}

function createInitialSession(guildId: string, guildName: string, audioConnected: boolean): PlaybackSessionState {
  return {
    guildId,
    guildName,
    status: 'idle',
    currentTrack: null,
    queue: [],
    history: [],
    positionMs: 0,
    volume: 80,
    repeatMode: 'off',
    shuffle: false,
    autoplay: false,
    eqPreset: 'studio',
    voice: {
      connected: false,
      guildId,
      guildName,
      listenerCount: 0
    },
    provider: null,
    audioEngineConnected: audioConnected,
    lastError: null,
    updatedAt: new Date().toISOString()
  };
}

/**
 * Centralized shared playback state and queue manager.
 * Owned by the backend API so Discord commands and the web dashboard always operate on one session.
 */
export class PlaybackManager {
  private readonly sessions = new Map<string, PlaybackSessionState>();
  private readonly listeners = new Set<PlaybackEventListener>();
  private readonly persistence?: PlaybackPersistence;
  private audioBridge?: AudioBridge;
  private readonly defaultGuildId: string;
  private readonly defaultGuildName: string;

  constructor(options?: {
    persistence?: PlaybackPersistence;
    audioBridge?: AudioBridge;
    defaultGuildId?: string;
    defaultGuildName?: string;
  }) {
    this.persistence = options?.persistence;
    this.audioBridge = options?.audioBridge;
    this.defaultGuildId = options?.defaultGuildId || 'local-preview';
    this.defaultGuildName = options?.defaultGuildName || 'Teaa~ Private Session';

    if (this.persistence) {
      for (const saved of this.persistence.loadSessions()) {
        const wasLiveSession = Boolean(saved.voice?.connected);
        this.sessions.set(saved.guildId, {
          ...saved,
          // Never resume stale voice playback automatically after process restart
          status: wasLiveSession ? 'idle' : saved.status === 'playing' ? 'paused' : saved.status,
          currentTrack: wasLiveSession ? null : saved.currentTrack,
          queue: wasLiveSession ? [] : saved.queue,
          positionMs: wasLiveSession ? 0 : saved.positionMs,
          provider: wasLiveSession ? null : saved.provider,
          voice: {
            connected: false,
            guildId: saved.guildId,
            guildName: saved.guildName,
            listenerCount: 0
          },
          audioEngineConnected: this.isAudioConnected()
        });
      }
    }

    if (!this.sessions.has(this.defaultGuildId)) {
      const initial = createInitialSession(
        this.defaultGuildId,
        this.defaultGuildName,
        this.isAudioConnected()
      );
      this.sessions.set(this.defaultGuildId, initial);
    }
  }

  attachAudioBridge(bridge: AudioBridge | undefined): void {
    this.audioBridge = bridge;
    const connected = Boolean(bridge?.isConnected());
    for (const [guildId, session] of this.sessions.entries()) {
      // Never convert an active 'playing' session into a phantom 'paused' state on transient
      // bridge reconnects or Lavalink heartbeat blips; only update engine connectivity telemetry.
      const updated: PlaybackSessionState = {
        ...session,
        audioEngineConnected: connected,
        updatedAt: new Date().toISOString()
      };
      this.sessions.set(guildId, updated);
      this.emit(updated);
    }
  }

  /**
   * Updates positionMs from real Lavalink playerUpdate telemetry (never simulated).
   */
  syncExternalPosition(guildId: string, positionMs: number): PlaybackSessionState {
    const session = this.getSession(guildId);
    if (!session.currentTrack) return session;
    const clamped = Math.max(0, Math.floor(positionMs));
    if (Math.abs(session.positionMs - clamped) < 250) {
      return session;
    }
    const updated: PlaybackSessionState = {
      ...session,
      positionMs: clamped,
      updatedAt: nowIso()
    };
    this.sessions.set(guildId, updated);
    this.emit(updated);
    return updated;
  }

  private readonly advancingGuilds = new Set<string>();

  /**
   * Advances or finishes the session when Lavalink emits a real trackEnd event.
   */
  async handleExternalTrackEnded(guildId: string, reason: string): Promise<PlaybackSessionState> {
    if (reason === 'replaced' || reason === 'stopped' || reason === 'cleanup') {
      return this.getSession(guildId);
    }
    const current = this.getSession(guildId);
    if (!current.currentTrack) {
      return current;
    }

    const advanceKey = `${guildId}:${current.currentTrack.id}`;
    if (this.advancingGuilds.has(advanceKey)) {
      return current;
    }

    this.advancingGuilds.add(advanceKey);
    try {
      if (reason === 'loadFailed') {
        if (current.status === 'error') {
          return current.currentTrack
            ? this.commit({
                ...current,
                currentTrack: null,
                positionMs: 0,
                updatedAt: nowIso()
              })
            : current;
        }
        return await this.skipTrack(current, this.isAudioConnected(), false);
      }
      return await this.skipTrack(current, this.isAudioConnected(), reason === 'finished');
    } finally {
      this.advancingGuilds.delete(advanceKey);
    }
  }

  /**
   * Records a real playback error reported by Lavalink and advances if queued.
   */
  async handleExternalTrackError(
    guildId: string,
    errorMessage: string
  ): Promise<PlaybackSessionState> {
    const current = this.getSession(guildId);
    if (current.queue.length > 0) {
      const advanced = await this.skipTrack(current, this.isAudioConnected(), false);
      return this.commit({
        ...advanced,
        lastError: errorMessage,
        updatedAt: nowIso()
      });
    }

    return this.commit({
      ...current,
      status: 'error',
      lastError: errorMessage,
      updatedAt: nowIso()
    });
  }

  subscribe(listener: PlaybackEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getDefaultGuildId(): string {
    return this.defaultGuildId;
  }

  getSession(guildId?: string): PlaybackSessionState {
    const targetId = guildId || this.defaultGuildId;
    const existing = this.sessions.get(targetId);
    if (existing) {
      return existing;
    }

    const created = createInitialSession(targetId, targetId, this.isAudioConnected());
    this.sessions.set(targetId, created);
    return created;
  }

  listSessions(): PlaybackSessionState[] {
    return Array.from(this.sessions.values());
  }

  updateVoiceState(guildId: string, guildName: string, voice: VoiceConnectionState): PlaybackSessionState {
    const session = this.getSession(guildId);
    const lostActiveVoice =
      !voice.connected && (session.voice.connected || session.status === 'playing');
    const updated: PlaybackSessionState = lostActiveVoice
      ? {
          ...session,
          guildName,
          status: 'idle',
          currentTrack: null,
          queue: [],
          positionMs: 0,
          provider: null,
          lastError: null,
          voice: {
            connected: false,
            guildId,
            guildName,
            listenerCount: 0
          },
          audioEngineConnected: this.isAudioConnected(),
          updatedAt: new Date().toISOString()
        }
      : {
          ...session,
          guildName,
          voice,
          audioEngineConnected: this.isAudioConnected(),
          updatedAt: new Date().toISOString()
        };
    return this.commit(updated);
  }

  async execute(command: PlaybackCommand): Promise<PlaybackSessionState> {
    const guildId = command.guildId || this.defaultGuildId;
    const current = this.getSession(guildId);
    const audioConnected = this.isAudioConnected();

    switch (command.action) {
      case 'enqueue':
        return this.enqueueTrack(current, command.track, false, audioConnected);
      case 'play_next':
        return this.enqueueTrack(current, command.track, true, audioConnected);
      case 'pause':
        if (!current.currentTrack) return current;
        await this.audioBridge?.onPauseChanged?.(guildId, true);
        return this.commit({ ...current, status: 'paused', updatedAt: nowIso() });
      case 'resume':
        if (!current.currentTrack) {
          throw new Error('Cannot resume playback: no track is loaded in the session.');
        }
        if (!audioConnected) {
          return this.commit({
            ...current,
            status: 'paused',
            lastError:
              'Live Discord audio playback requires Lavalink and an active bot connection (Milestone 2). Queue changes remain saved.',
            updatedAt: nowIso()
          });
        }
        await this.audioBridge?.onPauseChanged?.(guildId, false);
        return this.commit({ ...current, status: 'playing', lastError: null, updatedAt: nowIso() });
      case 'toggle_pause':
        if (!current.currentTrack) return current;
        if (current.status === 'playing') {
          return this.execute({ action: 'pause', guildId });
        }
        return this.execute({ action: 'resume', guildId });
      case 'skip':
        return this.skipTrack(current, audioConnected);
      case 'previous':
        return this.previousTrack(current, audioConnected);
      case 'replay':
        if (!current.currentTrack) {
          throw new Error('No active track to replay.');
        }
        await this.audioBridge?.onSeek?.(guildId, 0);
        return this.commit({ ...current, positionMs: 0, updatedAt: nowIso() });
      case 'stop':
        await this.audioBridge?.onStopped?.(guildId);
        return this.commit({
          ...current,
          status: 'idle',
          currentTrack: null,
          queue: [],
          positionMs: 0,
          provider: null,
          lastError: null,
          updatedAt: nowIso()
        });
      case 'seek':
        if (!current.currentTrack) {
          throw new Error('Cannot seek when no track is loaded.');
        }
        return this.seekTrack(current, command.positionMs);
      case 'volume':
        await this.audioBridge?.onVolumeChanged?.(guildId, command.volume);
        return this.commit({ ...current, volume: command.volume, updatedAt: nowIso() });
      case 'eq':
        await this.audioBridge?.onEqChanged?.(guildId, command.preset);
        return this.commit({ ...current, eqPreset: command.preset, updatedAt: nowIso() });
      case 'repeat':
        return this.commit({ ...current, repeatMode: command.mode, updatedAt: nowIso() });
      case 'shuffle':
        return this.toggleShuffle(current, command.enabled);
      case 'autoplay':
        return this.commit({ ...current, autoplay: command.enabled, updatedAt: nowIso() });
      case 'remove':
        return this.removeAt(current, command.index);
      case 'move':
        return this.moveTrack(current, command.fromIndex, command.toIndex);
      case 'jump':
        return this.jumpTo(current, command.index, audioConnected);
      case 'clear':
        return this.commit({ ...current, queue: [], updatedAt: nowIso() });
      case 'disconnect':
        await this.audioBridge?.onDisconnect?.(guildId, command.reason);
        return this.commit({
          ...current,
          status: 'idle',
          currentTrack: null,
          queue: [],
          positionMs: 0,
          provider: null,
          lastError: null,
          voice: {
            connected: false,
            guildId,
            guildName: current.guildName,
            listenerCount: 0
          },
          updatedAt: nowIso()
        });
    }
  }

  private async enqueueTrack(
    session: PlaybackSessionState,
    track: Track,
    front: boolean,
    audioConnected: boolean
  ): Promise<PlaybackSessionState> {
    const stampedTrack: Track = {
      ...track,
      addedAt: track.addedAt ?? nowIso()
    };

    if (!session.currentTrack) {
      this.persistence?.recordTrackPlay?.(session.guildId, stampedTrack);
      await this.audioBridge?.onTrackSelected?.(session.guildId, stampedTrack);
      return this.commit({
        ...session,
        currentTrack: stampedTrack,
        provider: stampedTrack.provider,
        positionMs: 0,
        status: audioConnected ? 'playing' : 'paused',
        audioEngineConnected: audioConnected,
        lastError: null,
        updatedAt: nowIso()
      });
    }

    const nextQueue = front
      ? [stampedTrack, ...session.queue]
      : [...session.queue, stampedTrack];

    return this.commit({
      ...session,
      queue: nextQueue,
      audioEngineConnected: audioConnected,
      updatedAt: nowIso()
    });
  }

  private async skipTrack(
    session: PlaybackSessionState,
    audioConnected: boolean,
    allowAutoplay = true
  ): Promise<PlaybackSessionState> {
    if (!session.currentTrack && session.queue.length === 0) {
      return session;
    }

    const nextHistory = session.currentTrack
      ? [session.currentTrack, ...session.history].slice(0, MAX_HISTORY_LENGTH)
      : session.history;

    if (session.repeatMode === 'track' && session.currentTrack) {
      await this.audioBridge?.onTrackSelected?.(session.guildId, session.currentTrack);
      return this.commit({
        ...session,
        positionMs: 0,
        status: audioConnected ? 'playing' : 'paused',
        updatedAt: nowIso()
      });
    }

    const workingQueue = [...session.queue];
    if (session.repeatMode === 'queue' && session.currentTrack) {
      workingQueue.push(session.currentTrack);
    }

    const nextTrack = workingQueue.shift() ?? null;
    if (!nextTrack) {
      if (
        allowAutoplay &&
        session.autoplay &&
        audioConnected &&
        session.currentTrack &&
        this.audioBridge?.findAutoplayTrack
      ) {
        const recentTracks = [session.currentTrack, ...session.history.slice(0, 30)];
        const excludedIds = Array.from(
          new Set(
            recentTracks.flatMap((item) =>
              [item.id, item.sourceUrl, item.streamUri].filter((val): val is string => Boolean(val))
            )
          )
        );
        const excludedSignatures = Array.from(
          new Set(recentTracks.map((item) => normalizeTrackSignature(item.title, item.artist)))
        );

        let autoplayTrack: Track | null = null;
        try {
          autoplayTrack = await this.audioBridge.findAutoplayTrack(
            session.guildId,
            session.currentTrack,
            { excludedIds, excludedSignatures }
          );
        } catch {
          autoplayTrack = null;
        }

        if (
          autoplayTrack &&
          !excludedIds.includes(autoplayTrack.id) &&
          !excludedSignatures.includes(
            normalizeTrackSignature(autoplayTrack.title, autoplayTrack.artist)
          )
        ) {
          const stamped: Track = {
            ...autoplayTrack,
            requesterName: autoplayTrack.requesterName || 'Autoplay (YouTube Music)',
            addedAt: autoplayTrack.addedAt ?? nowIso()
          };
          this.persistence?.recordTrackPlay?.(session.guildId, stamped);
          await this.audioBridge?.onTrackSelected?.(session.guildId, stamped);
          return this.commit({
            ...session,
            currentTrack: stamped,
            queue: [],
            history: nextHistory,
            positionMs: 0,
            provider: stamped.provider,
            status: 'playing',
            lastError: null,
            updatedAt: nowIso()
          });
        }
      }

      await this.audioBridge?.onStopped?.(session.guildId);
      return this.commit({
        ...session,
        status: 'idle',
        currentTrack: null,
        queue: [],
        history: nextHistory,
        positionMs: 0,
        provider: null,
        updatedAt: nowIso()
      });
    }

    this.persistence?.recordTrackPlay?.(session.guildId, nextTrack);
    await this.audioBridge?.onTrackSelected?.(session.guildId, nextTrack);
    return this.commit({
      ...session,
      currentTrack: nextTrack,
      queue: workingQueue,
      history: nextHistory,
      positionMs: 0,
      provider: nextTrack.provider,
      status: audioConnected ? 'playing' : 'paused',
      updatedAt: nowIso()
    });
  }

  private async previousTrack(
    session: PlaybackSessionState,
    audioConnected: boolean
  ): Promise<PlaybackSessionState> {
    if (session.history.length === 0) {
      if (!session.currentTrack) return session;
      await this.audioBridge?.onSeek?.(session.guildId, 0);
      return this.commit({ ...session, positionMs: 0, updatedAt: nowIso() });
    }

    const [prevTrack, ...remainingHistory] = session.history;
    if (!prevTrack) return session;

    const updatedQueue = session.currentTrack
      ? [session.currentTrack, ...session.queue]
      : session.queue;

    this.persistence?.recordTrackPlay?.(session.guildId, prevTrack);
    await this.audioBridge?.onTrackSelected?.(session.guildId, prevTrack);
    return this.commit({
      ...session,
      currentTrack: prevTrack,
      queue: updatedQueue,
      history: remainingHistory,
      positionMs: 0,
      provider: prevTrack.provider,
      status: audioConnected ? 'playing' : 'paused',
      updatedAt: nowIso()
    });
  }

  private async seekTrack(
    session: PlaybackSessionState,
    positionMs: number
  ): Promise<PlaybackSessionState> {
    const track = session.currentTrack;
    if (!track) return session;

    const maxDuration = track.durationMs > 0 ? track.durationMs : positionMs;
    const clamped = Math.max(0, Math.min(positionMs, maxDuration));
    await this.audioBridge?.onSeek?.(session.guildId, clamped);

    return this.commit({
      ...session,
      positionMs: clamped,
      updatedAt: nowIso()
    });
  }

  private toggleShuffle(
    session: PlaybackSessionState,
    explicitState?: boolean
  ): PlaybackSessionState {
    const enabled = explicitState ?? !session.shuffle;
    const nextQueue = enabled ? shuffleArray(session.queue) : session.queue;
    return this.commit({
      ...session,
      shuffle: enabled,
      queue: nextQueue,
      updatedAt: nowIso()
    });
  }

  private removeAt(session: PlaybackSessionState, index: number): PlaybackSessionState {
    if (index < 0 || index >= session.queue.length) {
      throw new Error(`Queue index ${index} is out of range.`);
    }
    const nextQueue = session.queue.filter((_, idx) => idx !== index);
    return this.commit({
      ...session,
      queue: nextQueue,
      updatedAt: nowIso()
    });
  }

  private moveTrack(
    session: PlaybackSessionState,
    fromIndex: number,
    toIndex: number
  ): PlaybackSessionState {
    if (
      fromIndex < 0 ||
      fromIndex >= session.queue.length ||
      toIndex < 0 ||
      toIndex >= session.queue.length
    ) {
      throw new Error(`Invalid queue move indices: ${fromIndex} -> ${toIndex}.`);
    }

    if (fromIndex === toIndex) return session;

    const nextQueue = [...session.queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    if (!moved) return session;
    nextQueue.splice(toIndex, 0, moved);

    return this.commit({
      ...session,
      queue: nextQueue,
      updatedAt: nowIso()
    });
  }

  private async jumpTo(
    session: PlaybackSessionState,
    index: number,
    audioConnected: boolean
  ): Promise<PlaybackSessionState> {
    if (index < 0 || index >= session.queue.length) {
      throw new Error(`Queue index ${index} is out of range.`);
    }

    const skippedTracks = session.queue.slice(0, index);
    const targetTrack = session.queue[index];
    if (!targetTrack) {
      throw new Error(`Queue index ${index} does not exist.`);
    }

    const addedToHistory = [
      ...skippedTracks.reverse(),
      ...(session.currentTrack ? [session.currentTrack] : [])
    ];
    const nextHistory = [...addedToHistory, ...session.history].slice(0, MAX_HISTORY_LENGTH);
    const remainingQueue = session.queue.slice(index + 1);

    this.persistence?.recordTrackPlay?.(session.guildId, targetTrack);
    await this.audioBridge?.onTrackSelected?.(session.guildId, targetTrack);

    return this.commit({
      ...session,
      currentTrack: targetTrack,
      queue: remainingQueue,
      history: nextHistory,
      positionMs: 0,
      provider: targetTrack.provider,
      status: audioConnected ? 'playing' : 'paused',
      updatedAt: nowIso()
    });
  }

  private isAudioConnected(): boolean {
    return Boolean(this.audioBridge?.isConnected());
  }

  private commit(session: PlaybackSessionState): PlaybackSessionState {
    this.sessions.set(session.guildId, session);
    this.persistence?.saveSession(session);
    this.emit(session);
    return session;
  }

  private emit(session: PlaybackSessionState): void {
    for (const listener of this.listeners) {
      listener(session);
    }
  }
}

export function nextRepeatMode(mode: RepeatMode): RepeatMode {
  if (mode === 'off') return 'queue';
  if (mode === 'queue') return 'track';
  return 'off';
}

function nowIso(): string {
  return new Date().toISOString();
}
