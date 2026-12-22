export interface StickyMessageHandle {
  id: string;
  channelId: string;
  edit(payload: unknown): Promise<unknown>;
  delete(): Promise<unknown>;
}

export interface StickyPanelBuildResult {
  content?: string | null;
  embeds: unknown[];
  components: unknown[];
  files?: unknown[];
}

export interface StickyControllerOptions {
  debounceMs?: number;
  cooldownMs?: number;
  logWarn?: (msg: string) => void;
}

interface GuildStickyState {
  channelId: string | null;
  activeMessage: StickyMessageHandle | null;
  activePanelKey: string | null;
  ignoreMessageId: string | null;
  supersededIds: string[];
  supersededSet: Set<string>;
  lastRepostAtMs: number;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  inFlight: Promise<void>;
  permissionBlocked: boolean;
  sessionEpoch: number;
}

const MAX_SUPERSEDED_PER_GUILD = 40;

function isMissingPermissionError(error: unknown): boolean {
  const err = error as { code?: number | string; status?: number; message?: string };
  return (
    err?.code === 50013 ||
    err?.code === 50001 ||
    err?.status === 403 ||
    /Missing Permissions|Missing Access/i.test(String(err?.message ?? ''))
  );
}

/**
 * Maintains at most one active Now Playing control panel per guild at the bottom of the
 * active music channel by debouncing human messages and safely deleting/reposting the panel.
 * Never spawns an interval timer and falls back gracefully on missing Discord permissions.
 */
export class StickyNowPlayingController {
  private readonly guilds = new Map<string, GuildStickyState>();
  private readonly debounceMs: number;
  private readonly cooldownMs: number;
  private readonly logWarn: (msg: string) => void;

  constructor(options: StickyControllerOptions = {}) {
    this.debounceMs = Math.max(0, options.debounceMs ?? 1500);
    this.cooldownMs = Math.max(0, options.cooldownMs ?? 4000);
    this.logWarn = options.logWarn ?? ((msg) => console.warn(`[Teaa~ STICKY] ${msg}`));
  }

  private getOrCreateState(guildId: string): GuildStickyState {
    let state = this.guilds.get(guildId);
    if (!state) {
      state = {
        channelId: null,
        activeMessage: null,
        activePanelKey: null,
        ignoreMessageId: null,
        supersededIds: [],
        supersededSet: new Set<string>(),
        lastRepostAtMs: 0,
        debounceTimer: null,
        inFlight: Promise.resolve(),
        permissionBlocked: false,
        sessionEpoch: 0
      };
      this.guilds.set(guildId, state);
    }
    return state;
  }

  private markSuperseded(state: GuildStickyState, messageId: string): void {
    if (state.supersededSet.has(messageId)) return;
    state.supersededSet.add(messageId);
    state.supersededIds.push(messageId);
    while (state.supersededIds.length > MAX_SUPERSEDED_PER_GUILD) {
      const oldest = state.supersededIds.shift();
      if (oldest) state.supersededSet.delete(oldest);
    }
  }

  private cancelTimer(state: GuildStickyState): void {
    if (state.debounceTimer) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
    }
  }

  private enqueue(guildId: string, fn: (state: GuildStickyState) => Promise<void>): Promise<void> {
    const state = this.getOrCreateState(guildId);
    const run = state.inFlight.then(
      () => fn(state),
      () => fn(state)
    );
    state.inFlight = run.catch(() => undefined);
    return run;
  }

  getActiveMessage(guildId: string): StickyMessageHandle | null {
    return this.guilds.get(guildId)?.activeMessage ?? null;
  }

  getTrackedChannelId(guildId: string): string | null {
    return this.guilds.get(guildId)?.channelId ?? null;
  }

  isMessageSuperseded(guildId: string, messageId: string): boolean {
    const state = this.guilds.get(guildId);
    if (!state) return false;
    if (state.activeMessage?.id === messageId) return false;
    return state.supersededSet.has(messageId);
  }

  /**
   * Records a freshly posted Now Playing panel (for example from `/play`, `$p`, or `$np`),
   * deleting any earlier active panel in that guild so only one control panel exists.
   */
  async registerPostedPanel(params: {
    guildId: string;
    channelId: string;
    message: StickyMessageHandle;
    epoch: number;
    panelKey?: string | null;
    triggerMessageId?: string | null;
  }): Promise<void> {
    await this.enqueue(params.guildId, async (state) => {
      this.cancelTimer(state);
      const previous = state.activeMessage;
      state.channelId = params.channelId;
      state.sessionEpoch = params.epoch;
      state.activeMessage = params.message;
      state.activePanelKey = params.panelKey ?? null;
      state.ignoreMessageId = params.triggerMessageId ?? null;
      state.lastRepostAtMs = Date.now();
      state.permissionBlocked = false;

      if (previous && previous.id !== params.message.id) {
        this.markSuperseded(state, previous.id);
        await previous.delete().catch(() => undefined);
      }
    });
  }

  /**
   * Publishes a fresh Now Playing panel at the bottom when playback advances to a new track
   * (or edits in place when sticky mode is disabled or permissions block reposting).
   */
  async handleTrackStarted(params: {
    guildId: string;
    channelId: string | null | undefined;
    epoch: number;
    panelKey: string | null;
    stickyEnabled: boolean;
    buildPayload: () => Promise<StickyPanelBuildResult | null> | StickyPanelBuildResult | null;
    sendToChannel: (channelId: string, payload: StickyPanelBuildResult) => Promise<StickyMessageHandle | null>;
  }): Promise<void> {
    if (!params.channelId) return;
    await this.enqueue(params.guildId, async (state) => {
      this.cancelTimer(state);
      if (params.epoch < state.sessionEpoch) return;
      state.sessionEpoch = params.epoch;
      state.channelId = params.channelId ?? state.channelId;

      const current = state.activeMessage;
      // If `$p` just posted the initial card for this exact queued track item, edit in place once
      // rather than deleting and immediately reposting its own fresh reply.
      const sameFreshTrackCard =
        Boolean(current) &&
        Boolean(params.panelKey) &&
        state.activePanelKey === params.panelKey &&
        current!.channelId === params.channelId;

      const payload = await params.buildPayload();
      if (!payload) return;

      if (!params.stickyEnabled || state.permissionBlocked || sameFreshTrackCard) {
        if (current) {
          state.activePanelKey = params.panelKey;
          await current.edit(payload).catch(() => undefined);
        } else if (params.stickyEnabled && !state.permissionBlocked && params.channelId) {
          await this.postFreshLocked(state, params.guildId, params.channelId, params.panelKey, payload, params.sendToChannel);
        }
        return;
      }

      if (params.channelId) {
        await this.postFreshLocked(state, params.guildId, params.channelId, params.panelKey, payload, params.sendToChannel);
      }
    });
  }

  /**
   * Refreshes the existing active panel in place (used for pause/resume/volume/shuffle updates).
   */
  async refreshInPlace(params: {
    guildId: string;
    epoch: number;
    buildPayload: () => Promise<StickyPanelBuildResult | null> | StickyPanelBuildResult | null;
  }): Promise<void> {
    await this.enqueue(params.guildId, async (state) => {
      if (params.epoch < state.sessionEpoch) return;
      const current = state.activeMessage;
      if (!current) return;
      const payload = await params.buildPayload();
      if (!payload) return;
      await current.edit(payload).catch((err) => {
        if ((err as { code?: number })?.code === 10008) {
          state.activeMessage = null;
        }
      });
    });
  }

  /**
   * Debounces human chat activity in the tracked music channel and repositions the Now Playing
   * controls to the bottom once the burst settles and cooldown allows.
   */
  scheduleRepostForHumanMessage(params: {
    guildId: string;
    channelId: string;
    messageId: string;
    isBotOrWebhook: boolean;
    stickyEnabled: boolean;
    epoch: number;
    panelKey: string | null;
    canRepostNow: () => boolean;
    buildPayload: () => Promise<StickyPanelBuildResult | null> | StickyPanelBuildResult | null;
    sendToChannel: (channelId: string, payload: StickyPanelBuildResult) => Promise<StickyMessageHandle | null>;
  }): void {
    if (params.isBotOrWebhook || !params.stickyEnabled) return;
    const state = this.guilds.get(params.guildId);
    if (!state || !state.channelId || state.permissionBlocked) return;
    if (state.channelId !== params.channelId) return;
    if (state.ignoreMessageId === params.messageId) {
      state.ignoreMessageId = null;
      return;
    }
    if (!state.activeMessage) return;
    if (!params.canRepostNow()) return;

    this.cancelTimer(state);
    const elapsedSinceRepost = Date.now() - state.lastRepostAtMs;
    const remainingCooldown = Math.max(0, this.cooldownMs - elapsedSinceRepost);
    const delayMs = Math.max(this.debounceMs, remainingCooldown);

    state.debounceTimer = setTimeout(() => {
      state.debounceTimer = null;
      void this.enqueue(params.guildId, async (latestState) => {
        if (latestState.permissionBlocked || latestState.channelId !== params.channelId) return;
        if (params.epoch !== latestState.sessionEpoch) return;
        if (!params.canRepostNow()) return;

        const payload = await params.buildPayload();
        if (!payload) return;

        await this.postFreshLocked(
          latestState,
          params.guildId,
          params.channelId,
          params.panelKey,
          payload,
          params.sendToChannel
        );
      });
    }, delayMs);
    state.debounceTimer.unref?.();
  }

  /**
   * Stops pending timers, disables controls on the active panel cleanly, and releases the active message.
   */
  async clearOnStopOrDisconnect(params: {
    guildId: string;
    clearChannel?: boolean;
    buildIdlePayload: () => Promise<StickyPanelBuildResult | null> | StickyPanelBuildResult | null;
  }): Promise<void> {
    await this.enqueue(params.guildId, async (state) => {
      this.cancelTimer(state);
      const current = state.activeMessage;
      state.activeMessage = null;
      state.activePanelKey = null;
      state.ignoreMessageId = null;
      state.sessionEpoch += 1;
      if (params.clearChannel) {
        state.channelId = null;
      }
      if (!current) return;
      this.markSuperseded(state, current.id);
      const idlePayload = await params.buildIdlePayload();
      if (idlePayload) {
        await current.edit(idlePayload).catch(() => undefined);
      }
    });
  }

  shutdown(): void {
    for (const state of this.guilds.values()) {
      this.cancelTimer(state);
    }
    this.guilds.clear();
  }

  private async postFreshLocked(
    state: GuildStickyState,
    guildId: string,
    channelId: string,
    panelKey: string | null,
    payload: StickyPanelBuildResult,
    sendToChannel: (channelId: string, payload: StickyPanelBuildResult) => Promise<StickyMessageHandle | null>
  ): Promise<void> {
    const previous = state.activeMessage;
    try {
      const sent = await sendToChannel(channelId, payload);
      if (!sent) return;

      state.activeMessage = sent;
      state.activePanelKey = panelKey;
      state.channelId = sent.channelId || channelId;
      state.lastRepostAtMs = Date.now();
      state.permissionBlocked = false;

      if (previous && previous.id !== sent.id) {
        this.markSuperseded(state, previous.id);
        await previous.delete().catch(() => undefined);
      }
    } catch (error) {
      if (isMissingPermissionError(error)) {
        state.permissionBlocked = true;
        this.logWarn(
          `Disabling sticky Now Playing reposts in guild ${guildId}: missing channel SendMessages/ManageMessages permissions. Retaining in-place Now Playing updates.`
        );
        if (previous) {
          await previous.edit(payload).catch(() => undefined);
        }
        return;
      }
      this.logWarn(
        `Could not repost sticky Now Playing card in guild ${guildId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
}
