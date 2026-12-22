import type { PlaybackSessionState } from '@sonora/shared';

export interface ManagedLavalinkPlayer {
  guildId: string;
  voiceChannelId: string | null;
  textChannelId?: string | null;
  connected?: boolean;
  playing?: boolean;
  paused?: boolean;
  volume?: number;
  lavalinkVolume?: number;
  voice?: {
    sessionId?: string | null;
  };
  queue?: {
    current?: unknown;
    tracks?: unknown[];
  };
  connect(): Promise<unknown>;
  play(options: Record<string, unknown>): Promise<unknown>;
  pause(): Promise<unknown>;
  resume(): Promise<unknown>;
  seek(positionMs: number): Promise<unknown>;
  setVolume(volume: number): Promise<unknown>;
  stopPlaying(clearQueue?: boolean, executeAutoplay?: boolean): Promise<unknown>;
  destroy(reason?: string, disconnect?: boolean): Promise<unknown>;
}

export interface VoiceRecoveryParams {
  guildId: string;
  reason: string;
  code?: number;
  byRemote?: boolean;
  isVoiceChannelStillJoined: () => boolean;
  getPlayer: () => ManagedLavalinkPlayer | undefined;
  getSession: () => PlaybackSessionState | undefined;
  reconnectVoice: (player: ManagedLavalinkPlayer) => Promise<void>;
  resumeTrack: (player: ManagedLavalinkPlayer, session: PlaybackSessionState, targetVolume: number) => Promise<void>;
  onPermanentDisconnect: (reason: string) => Promise<void>;
  logInfo: (msg: string) => void;
  logWarn: (msg: string) => void;
  retryDelaysMs?: readonly number[];
}

/**
 * Coordinates per-guild Lavalink player lifecycle, serialized disconnect cleanup,
 * monotonic playback epochs (so stale async callbacks never start old audio),
 * intentional-pause tracking, bounded voice gateway recovery,
 * and authoritative volume restoration across voice reconnects and skips.
 */
export class GuildAudioCoordinator {
  private readonly epochs = new Map<string, number>();
  private readonly refreshGenerations = new Map<string, number>();
  private readonly volumeCache = new Map<string, number>();
  private readonly desiredPaused = new Map<string, boolean>();
  private readonly lastPauseReasons = new Map<string, string>();
  private readonly pendingDisconnections = new Map<string, Promise<void>>();
  private readonly pendingRecoveries = new Map<string, Promise<boolean>>();
  private readonly refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

  setDesiredPaused(guildId: string, paused: boolean, reason: string): void {
    this.desiredPaused.set(guildId, paused);
    this.lastPauseReasons.set(guildId, reason);
  }

  isDesiredPaused(guildId: string): boolean {
    return this.desiredPaused.get(guildId) === true;
  }

  getLastPauseReason(guildId: string): string | null {
    return this.lastPauseReasons.get(guildId) ?? null;
  }

  getEpoch(guildId: string): number {
    return this.epochs.get(guildId) ?? 0;
  }

  bumpEpoch(guildId: string): number {
    const next = this.getEpoch(guildId) + 1;
    this.epochs.set(guildId, next);
    this.bumpRefreshGeneration(guildId);
    return next;
  }

  getRefreshGeneration(guildId: string): number {
    return this.refreshGenerations.get(guildId) ?? 0;
  }

  private bumpRefreshGeneration(guildId: string): number {
    const next = this.getRefreshGeneration(guildId) + 1;
    this.refreshGenerations.set(guildId, next);
    return next;
  }

  syncSessionVolume(guildId: string, volume: number): void {
    if (!Number.isFinite(volume)) return;
    const clamped = Math.max(0, Math.min(150, Math.round(volume)));
    this.volumeCache.set(guildId, clamped);
  }

  getVolume(guildId: string, fallbackSession?: PlaybackSessionState): number {
    const cached = this.volumeCache.get(guildId);
    if (typeof cached === 'number' && Number.isFinite(cached)) {
      return cached;
    }
    const sessionVol = fallbackSession?.volume;
    if (typeof sessionVol === 'number' && Number.isFinite(sessionVol)) {
      return Math.max(0, Math.min(150, Math.round(sessionVol)));
    }
    return 80;
  }

  scheduleRefresh(guildId: string, delayMs: number, fn: (generation: number) => void): number {
    const generation = this.clearRefreshTimer(guildId);
    if (delayMs <= 0) {
      fn(generation);
      return generation;
    }
    const timer = setTimeout(() => {
      this.refreshTimers.delete(guildId);
      fn(generation);
    }, delayMs);
    timer.unref?.();
    this.refreshTimers.set(guildId, timer);
    return generation;
  }

  clearRefreshTimer(guildId: string): number {
    const existing = this.refreshTimers.get(guildId);
    if (existing) {
      clearTimeout(existing);
      this.refreshTimers.delete(guildId);
    }
    return this.bumpRefreshGeneration(guildId);
  }

  clearAllRefreshTimers(): void {
    for (const [guildId, timer] of this.refreshTimers.entries()) {
      clearTimeout(timer);
      this.bumpRefreshGeneration(guildId);
    }
    this.refreshTimers.clear();
  }

  /**
   * Clears any residual queue state inside a lavalink-client player object so
   * rejoining a voice channel can never resurrect a previous track.
   */
  clearPlayerQueue(player: ManagedLavalinkPlayer | null | undefined): void {
    if (!player?.queue) return;
    player.queue.current = null;
    if (Array.isArray(player.queue.tracks)) {
      player.queue.tracks.splice(0, player.queue.tracks.length);
    }
  }

  /**
   * Calculates clean, unclipped volume for Lavalink audio player (0-150%).
   * Scales nominal 100% volume to 82% effective Lavaplayer gain (-1.7 dBFS headroom)
   * to eliminate inter-sample peak clipping during 44.1kHz -> 48kHz resampling.
   */
  computeCleanVolume(targetVolume: number): number {
    const clamped = Math.max(0, Math.min(150, Math.round(targetVolume)));
    const scaled = Math.round(clamped * 0.82);
    return Math.max(0, Math.min(130, scaled));
  }

  /**
   * Ensures a player's volume matches the authoritative stored session volume
   * asynchronously before audio frames begin or resume.
   */
  async applyVolumeToPlayer(
    player: ManagedLavalinkPlayer,
    targetVolume: number
  ): Promise<void> {
    this.syncSessionVolume(player.guildId, targetVolume);
    const cleanVol = this.computeCleanVolume(targetVolume);
    if (typeof player.volume === 'number' && player.volume !== cleanVol) {
      await player.setVolume(cleanVol);
    }
  }

  /**
   * Idempotently serializes stopping, queue clearing, and player destruction so
   * rapid disconnects or duplicate Discord events never leave orphaned players.
   */
  async destroyPlayerSafely(params: {
    guildId: string;
    getPlayer: () => ManagedLavalinkPlayer | undefined;
    reason?: string;
    afterCleanup?: () => void;
  }): Promise<void> {
    const existingFlight = this.pendingDisconnections.get(params.guildId);
    if (existingFlight) {
      await existingFlight;
      return;
    }

      const work = (async () => {
      this.bumpEpoch(params.guildId);
      this.clearRefreshTimer(params.guildId);
      this.desiredPaused.delete(params.guildId);
      this.lastPauseReasons.delete(params.guildId);

      const player = params.getPlayer();
      if (player) {
        this.clearPlayerQueue(player);
        try {
          if (player.playing || player.paused) {
            await player.stopPlaying(true, false).catch(() => undefined);
          }
          await player.destroy(params.reason ?? 'Session disconnected', true).catch(() => undefined);
        } catch {
          // Ensure local state cleanup completes even if Lavalink node already dropped
        }
      }
      params.afterCleanup?.();
    })();

    this.pendingDisconnections.set(params.guildId, work);
    try {
      await work;
    } finally {
      this.pendingDisconnections.delete(params.guildId);
    }
  }

  async waitForPendingDisconnect(guildId: string): Promise<void> {
    const inFlight = this.pendingDisconnections.get(guildId);
    if (inFlight) {
      await inFlight;
    }
  }

  /**
   * Handles transient Discord voice WebSocket closures (4006, 4009, 4015, 1006, region moves)
   * with bounded retries & exponential backoff without fighting explicit user pauses or stops.
   */
  async recoverVoicePlayback(params: VoiceRecoveryParams): Promise<boolean> {
    const existing = this.pendingRecoveries.get(params.guildId);
    if (existing) {
      return existing;
    }

    const work = (async (): Promise<boolean> => {
      if (this.pendingDisconnections.has(params.guildId)) {
        return false;
      }

      const epochAtStart = this.getEpoch(params.guildId);
      const delays = params.retryDelaysMs ?? [600, 1500, 3000];

      // Close code 4014 means Discord kicked/disconnected the bot from the voice channel.
      // Give Discord gateway a short moment to clarify if it was a channel move vs true disconnect.
      if (params.code === 4014 && !params.isVoiceChannelStillJoined()) {
        params.logWarn(
          `[Teaa~ VOICE] Permanent disconnect in guild ${params.guildId} (code=4014, reason=${params.reason}).`
        );
        await params.onPermanentDisconnect(`Discord voice disconnected (${params.reason || 'code 4014'})`);
        return false;
      }

      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (this.getEpoch(params.guildId) !== epochAtStart) {
          params.logInfo(
            `[Teaa~ VOICE] Aborting recovery in guild ${params.guildId}: playback session was intentionally stopped or replaced.`
          );
          return false;
        }

        const delayMs = delays[attempt] ?? 1000;
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }

        if (this.getEpoch(params.guildId) !== epochAtStart) {
          return false;
        }

        const player = params.getPlayer();
        const session = params.getSession();
        if (!player || !player.voiceChannelId) {
          await params.onPermanentDisconnect(`Voice channel reference cleared (${params.reason})`);
          return false;
        }

        try {
          params.logWarn(
            `[Teaa~ VOICE] Recovery attempt ${attempt + 1}/${delays.length} in guild ${params.guildId} (code=${params.code ?? 'n/a'}, reason=${params.reason}).`
          );
          await params.reconnectVoice(player);
          const targetVol = this.getVolume(params.guildId, session);
          await this.applyVolumeToPlayer(player, targetVol).catch(() => undefined);

          if (
            this.getEpoch(params.guildId) === epochAtStart &&
            session?.currentTrack &&
            !this.isDesiredPaused(params.guildId)
          ) {
            await params.resumeTrack(player, session, targetVol);
            params.logInfo(
              `[Teaa~ VOICE] Recovered active playback in guild ${params.guildId} at vol=${targetVol}%.`
            );
          } else if (this.isDesiredPaused(params.guildId)) {
            params.logInfo(
              `[Teaa~ VOICE] Reconnected voice in guild ${params.guildId}; preserving intentional user pause.`
            );
          }
          return true;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          params.logWarn(
            `[Teaa~ VOICE] Recovery attempt ${attempt + 1} failed in guild ${params.guildId}: ${msg}`
          );
        }
      }

      if (this.getEpoch(params.guildId) === epochAtStart) {
        await params.onPermanentDisconnect(
          `Voice connection recovery exhausted after ${delays.length} attempts (${params.reason})`
        );
      }
      return false;
    })();

    this.pendingRecoveries.set(params.guildId, work);
    try {
      return await work;
    } finally {
      this.pendingRecoveries.delete(params.guildId);
    }
  }
}
