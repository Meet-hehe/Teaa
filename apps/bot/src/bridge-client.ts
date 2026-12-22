import crypto from 'node:crypto';
import WebSocket from 'ws';
import {
  BotBridgeOutboundSchema,
  DEFAULT_COMMAND_PREFIX,
  type ApprovedUser,
  type BotBridgeInbound,
  type BotBridgeOutbound,
  type BotStatusSnapshot,
  type CustomAlias,
  type DmNotificationRecord,
  type ListeningHistoryItem,
  type NoPrefixGrant,
  type PlaybackCommand,
  type PlaybackSessionState,
  type Playlist,
  type PlaylistWithTracks,
  type ProviderId,
  type Reminder,
  type ServerExpansionSettings,
  type SonoraConfig,
  type SubscriptionPurchase,
  type TokenEconomyStats,
  type TokenLeaderboardEntry,
  type TokenShopConfig,
  type TokenTransaction,
  type TokenWallet,
  type Track,
  type VoiceBan,
  type VoiceConnectionState,
  sanitizeErrorMessage
} from '@sonora/shared';

function computeBridgeAuthToken(sessionSecret: string): string {
  return crypto
    .createHmac('sha256', sessionSecret)
    .update('sonora:internal:bot-bridge:v1')
    .digest('hex');
}

export type AudioDirectiveHandler = (
  directive: Extract<BotBridgeOutbound, { type: 'audio_directive' }>['payload']
) => Promise<void>;

export type SearchRequestHandler = (payload: {
  query: string;
  provider?: ProviderId;
  limit: number;
}) => Promise<Track[]>;

export type AutoplayRequestHandler = (payload: {
  guildId: string;
  seedTrack: Track;
  excludedIds: string[];
  excludedSignatures: string[];
}) => Promise<Track | null>;

/**
 * WebSocket client connecting apps/bot to apps/api's shared PlaybackManager.
 * Enforces single-instance bridge exclusivity and reconnects cleanly if the API restarts.
 */
export class ApiBridgeClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private latestStatus: BotStatusSnapshot = {
    discordConnected: false,
    discordTag: null,
    lavalinkConnected: false,
    lavalinkNodeId: null,
    enabledSources: [],
    guilds: []
  };
  private directiveHandler?: AudioDirectiveHandler;
  private searchHandler?: SearchRequestHandler;
  private autoplayHandler?: AutoplayRequestHandler;
  private dmDispatchHandler?: (notification: DmNotificationRecord) => void;
  private connectedHandler?: () => void;
  private reconnectedHandler?: () => void;
  private hasConnectedOnce = false;
  private readonly pendingCommands = new Map<
    string,
    {
      resolve: (session: PlaybackSessionState) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingVoiceBans = new Map<
    string,
    {
      resolve: (res: { bans: VoiceBan[]; removed?: boolean }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingReminders = new Map<
    string,
    {
      resolve: (res: { reminder?: Reminder | null; reminders: Reminder[] }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingPrefixes = new Map<
    string,
    {
      resolve: (res: { guildId?: string; prefix?: string; prefixes: Record<string, string> }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingNoPrefix = new Map<
    string,
    {
      resolve: (res: {
        hasAccess?: boolean;
        removed?: boolean;
        grant?: NoPrefixGrant | null;
        grants: NoPrefixGrant[];
      }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingAccess = new Map<
    string,
    {
      resolve: (res: {
        ok?: boolean;
        hasAccess?: boolean;
        removed?: boolean;
        approval?: ApprovedUser | null;
        approvedUsers?: ApprovedUser[];
        admin?: { userId: string; username: string | null };
        admins?: Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>;
        error?: string;
      }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingTokens = new Map<
    string,
    {
      resolve: (res: Extract<BotBridgeOutbound, { type: 'bot_token_result' }>['payload']) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingLibrary = new Map<
    string,
    {
      resolve: (res: Extract<BotBridgeOutbound, { type: 'bot_library_result' }>['payload']) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingExpansion = new Map<
    string,
    {
      resolve: (res: Extract<BotBridgeOutbound, { type: 'bot_expansion_result' }>['payload']) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pendingNotifications = new Map<
    string,
    {
      resolve: (res: Extract<BotBridgeOutbound, { type: 'bot_notification_result' }>['payload']) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly guildPrefixCache = new Map<string, string>();
  private noPrefixGrantsCache: NoPrefixGrant[] = [];
  private approvedUsersCache: ApprovedUser[] = [];
  private secondaryOwnerIdsCache = new Set<string>();
  private readonly guildDjRoleCache = new Map<string, string | null>();
  private readonly guildDjOnlyPlaybackCache = new Map<string, boolean>();
  private serverLogsSetupHandler:
    | ((guildId: string, existingMappings?: Record<string, string>) => Promise<any>)
    | null = null;

  setServerLogsSetupHandler(
    fn: (guildId: string, existingMappings?: Record<string, string>) => Promise<any>
  ): void {
    this.serverLogsSetupHandler = fn;
  }
  private readonly expansionSettingsCache = new Map<string, ServerExpansionSettings>();
  private readonly guildAliasesCache = new Map<string, CustomAlias[]>();
  private welcomeWaiter: (() => void) | null = null;

  constructor(
    private readonly config: SonoraConfig,
    private readonly onExclusiveConflict: (reason: string) => void,
    private readonly logInfo: (msg: string) => void,
    private readonly logWarn: (msg: string) => void
  ) {}

  onDirective(handler: AudioDirectiveHandler): void {
    this.directiveHandler = handler;
  }

  onSearchRequest(handler: SearchRequestHandler): void {
    this.searchHandler = handler;
  }

  onAutoplayRequest(handler: AutoplayRequestHandler): void {
    this.autoplayHandler = handler;
  }

  onConnected(handler: () => void): void {
    this.connectedHandler = handler;
  }

  onReconnected(handler: () => void): void {
    this.reconnectedHandler = handler;
  }

  private ownerProtectionCache: { enabled: boolean; overrides: Record<string, boolean> } = {
    enabled: true,
    overrides: {}
  };

  getOwnerProtectionSettings(): { enabled: boolean; overrides: Record<string, boolean> } {
    return this.ownerProtectionCache;
  }

  onDmDispatch(handler: (notification: DmNotificationRecord) => void): void {
    this.dmDispatchHandler = handler;
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  async connectInitial(maxWaitMs = 20_000, retryIntervalMs = 1000): Promise<void> {
    const deadline = Date.now() + maxWaitMs;
    let lastErr: Error | undefined;

    while (!this.closed) {
      try {
        await this.attemptSingleConnect(Math.min(4000, Math.max(1000, deadline - Date.now())));
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (lastErr.message.startsWith('Bridge rejected:')) {
          throw lastErr;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `Timed out connecting to SONORA API bridge at ws://${this.config.apiHost}:${this.config.apiPort}/internal/bot-bridge (${lastErr.message}). Ensure apps/api is running.`
          );
        }
        await new Promise((r) => setTimeout(r, retryIntervalMs));
      }
    }
  }

  private attemptSingleConnect(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let welcomeFallbackTimer: ReturnType<typeof setTimeout> | undefined;
      const finishSuccess = () => {
        if (settled) return;
        settled = true;
        this.welcomeWaiter = null;
        clearTimeout(timer);
        if (welcomeFallbackTimer) clearTimeout(welcomeFallbackTimer);
        resolve();
      };
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.welcomeWaiter = null;
          if (welcomeFallbackTimer) clearTimeout(welcomeFallbackTimer);
          reject(new Error('Connection attempt timed out'));
        }
      }, timeoutMs);

      this.welcomeWaiter = finishSuccess;
      this.openSocket(
        {
          onConnected: () => {
            if (!settled) {
              // Wait briefly for bridge_welcome to hydrate prefixes and no-prefix grants before bot login
              welcomeFallbackTimer = setTimeout(finishSuccess, 250);
              welcomeFallbackTimer.unref?.();
            }
          },
          onErrorOrCloseBeforeConnect: (err) => {
            if (!settled) {
              settled = true;
              this.welcomeWaiter = null;
              clearTimeout(timer);
              if (welcomeFallbackTimer) clearTimeout(welcomeFallbackTimer);
              reject(err);
            }
          }
        },
        false
      );
    });
  }

  updateStatus(status: BotStatusSnapshot): void {
    this.latestStatus = status;
    this.send({ type: 'bot_status', payload: status });
  }

  sendVoiceUpdate(guildId: string, guildName: string, voice: VoiceConnectionState): void {
    this.send({
      type: 'bot_voice_update',
      payload: { guildId, guildName, voice }
    });
  }

  sendPositionUpdate(guildId: string, positionMs: number): void {
    this.send({
      type: 'bot_position_update',
      payload: { guildId, positionMs: Math.max(0, Math.floor(positionMs)) }
    });
  }

  sendTrackEnded(guildId: string, reason: string): void {
    this.send({
      type: 'bot_track_ended',
      payload: { guildId, reason }
    });
  }

  sendTrackError(guildId: string, message: string): void {
    this.send({
      type: 'bot_track_error',
      payload: { guildId, message }
    });
  }

  async getSession(guildId: string, guildName?: string): Promise<PlaybackSessionState> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<PlaybackSessionState>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(requestId);
        reject(new Error('Session fetch timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingCommands.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_get_session',
        requestId,
        payload: { guildId, guildName }
      });
    });
  }

  async sendCommand(params: {
    userId: string;
    guildId: string;
    guildName?: string;
    userRoleIds?: string[];
    isServerAdmin?: boolean;
    command: PlaybackCommand;
  }): Promise<PlaybackSessionState> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<PlaybackSessionState>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(requestId);
        reject(new Error('Playback command timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingCommands.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_command',
        requestId,
        payload: {
          userId: params.userId,
          guildId: params.guildId,
          guildName: params.guildName,
          userRoleIds: params.userRoleIds ?? [],
          isServerAdmin: Boolean(params.isServerAdmin),
          command: params.command
        }
      });
    });
  }

  async voiceBanOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_voice_ban_op' }>['payload']
  ): Promise<{ bans: VoiceBan[]; removed?: boolean }> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<{ bans: VoiceBan[]; removed?: boolean }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingVoiceBans.delete(requestId);
        reject(new Error('Voice ban operation timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingVoiceBans.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_voice_ban_op',
        requestId,
        payload
      });
    });
  }

  async reminderOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_reminder_op' }>['payload']
  ): Promise<{ reminder?: Reminder | null; reminders: Reminder[] }> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<{ reminder?: Reminder | null; reminders: Reminder[] }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingReminders.delete(requestId);
        reject(new Error('Reminder operation timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingReminders.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_reminder_op',
        requestId,
        payload
      });
    });
  }

  getGuildPrefix(guildId: string | null | undefined): string {
    if (!guildId) {
      return this.config.discord.commandPrefix || DEFAULT_COMMAND_PREFIX;
    }
    return (
      this.guildPrefixCache.get(guildId) ??
      this.config.discord.commandPrefix ??
      DEFAULT_COMMAND_PREFIX
    );
  }

  getGuildDjRoleId(guildId: string | null | undefined): string | null {
    if (!guildId) return null;
    return this.guildDjRoleCache.get(guildId) ?? null;
  }

  isGuildDjOnlyPlayback(guildId: string | null | undefined): boolean {
    if (!guildId) return false;
    return this.guildDjOnlyPlaybackCache.get(guildId) ?? false;
  }

  getEffectiveAllowedUserIds(guildId?: string | null): string[] {
    const dynamicIds = this.approvedUsersCache
      .filter((entry) => entry.guildId === '*' || (guildId ? entry.guildId === guildId : false))
      .map((entry) => entry.userId);
    return Array.from(new Set([...this.config.discord.allowedUserIds, ...dynamicIds]));
  }

  isEffectiveOwner(userId: string): boolean {
    if (this.config.discord.ownerIds.includes(userId) || userId === 'local-owner') {
      return true;
    }
    return this.secondaryOwnerIdsCache.has(userId);
  }

  getEffectiveOwnerIds(): string[] {
    return Array.from(new Set([...this.config.discord.ownerIds, ...this.secondaryOwnerIdsCache]));
  }

  hasNoPrefixAccess(guildId: string | null | undefined, userId: string): boolean {
    if (!guildId) return false;
    if (this.isEffectiveOwner(userId)) {
      return true;
    }
    const nowMs = Date.now();
    return this.noPrefixGrantsCache.some((g) => {
      if (g.userId !== userId || (g.guildId !== guildId && g.guildId !== '*')) return false;
      if (!g.expiresAt) return true;
      const expMs = Date.parse(g.expiresAt);
      return Number.isFinite(expMs) && expMs > nowMs;
    });
  }

  getCachedGrant(guildId: string | null | undefined, userId: string): NoPrefixGrant | null {
    if (!guildId) return null;
    const nowMs = Date.now();
    const matches = this.noPrefixGrantsCache.filter((g) => {
      if (g.userId !== userId || (g.guildId !== guildId && g.guildId !== '*')) return false;
      if (!g.expiresAt) return true;
      const expMs = Date.parse(g.expiresAt);
      return Number.isFinite(expMs) && expMs > nowMs;
    });
    return (
      matches.find((m) => !m.expiresAt) ??
      matches.sort((a, b) => Date.parse(b.expiresAt || '0') - Date.parse(a.expiresAt || '0'))[0] ??
      null
    );
  }

  async tokenOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_token_op' }>['payload']
  ): Promise<{
    ok: boolean;
    error?: string;
    claimedAmount?: number;
    nextClaimAt?: string | null;
    wallet?: TokenWallet | null;
    shopConfig?: TokenShopConfig | null;
    activeGrant?: NoPrefixGrant | null;
    grants?: NoPrefixGrant[];
    purchase?: SubscriptionPurchase | null;
    transactions?: TokenTransaction[];
    purchases?: SubscriptionPurchase[];
    leaderboard?: TokenLeaderboardEntry[];
    stats?: TokenEconomyStats | null;
    reason?: string;
  }> {
    if (!this.isConnected()) {
      throw new Error('ANU API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingTokens.delete(requestId);
        reject(new Error('Token operation timed out waiting for ANU API.'));
      }, 6000);

      this.pendingTokens.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_token_op',
        requestId,
        payload
      });
    });
  }

  async libraryOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_library_op' }>['payload']
  ): Promise<{
    ok: boolean;
    error?: string;
    added?: boolean;
    deleted?: boolean;
    loadedCount?: number;
    playlist?: PlaylistWithTracks | null;
    playlists?: Playlist[];
    favourites?: Track[];
    history?: ListeningHistoryItem[];
    session?: PlaybackSessionState | null;
  }> {
    if (!this.isConnected()) {
      throw new Error('ANU API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLibrary.delete(requestId);
        reject(new Error('Library operation timed out waiting for ANU API.'));
      }, 8000);

      this.pendingLibrary.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_library_op',
        requestId,
        payload
      });
    });
  }

  async prefixOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_prefix_op' }>['payload']
  ): Promise<{ guildId?: string; prefix?: string; prefixes: Record<string, string> }> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrefixes.delete(requestId);
        reject(new Error('Prefix operation timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingPrefixes.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_prefix_op',
        requestId,
        payload
      });
    });
  }

  async noprefixOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_noprefix_op' }>['payload']
  ): Promise<{
    hasAccess?: boolean;
    removed?: boolean;
    grant?: NoPrefixGrant | null;
    grants: NoPrefixGrant[];
  }> {
    if (!this.isConnected()) {
      throw new Error('SONORA API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingNoPrefix.delete(requestId);
        reject(new Error('No-prefix operation timed out waiting for SONORA API.'));
      }, 6000);

      this.pendingNoPrefix.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_noprefix_op',
        requestId,
        payload
      });
    });
  }

  async addAdmin(userId: string, username?: string, addedBy?: string, note?: string): Promise<{ userId: string; username: string | null }> {
    if (this.isConnected()) {
      this.logInfo(`[AddAdmin] Dispatching admin_add for target user ${userId} via WebSocket bridge...`);
      const res = await this.accessOp({
        action: 'admin_add',
        userId,
        username: username ?? null,
        addedBy: addedBy || this.config.discord.ownerIds[0] || 'owner',
        note: note ?? null
      });
      if (res.ok === false) {
        throw new Error(res.error || 'Failed to add bot administrator.');
      }
      this.logInfo(`[AddAdmin] Successfully registered bot administrator ${userId}.`);
      return res.admin ?? { userId, username: username ?? null };
    }

    this.logInfo(`[AddAdmin] WebSocket bridge offline. Falling back to HTTP endpoint...`);
    const url = `http://${this.config.apiHost}:${this.config.apiPort}/api/security/admins/add`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-sonora-bridge-auth': computeBridgeAuthToken(this.config.dashboard.sessionSecret),
        'x-sonora-actor-id': addedBy || this.config.discord.ownerIds[0] || 'owner'
      },
      body: JSON.stringify({ userId, username, note })
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      this.logWarn(`[AddAdmin] HTTP fallback failed with status ${res.status}: ${data.error || 'Unknown error'}`);
      throw new Error(data.error || `HTTP ${res.status} failed to add admin.`);
    }
    const data = (await res.json()) as { admin: { userId: string; username: string | null } };
    return data.admin;
  }

  async removeAdmin(userId: string, removedBy?: string): Promise<boolean> {
    if (this.isConnected()) {
      this.logInfo(`[RemoveAdmin] Dispatching admin_remove for target user ${userId} via WebSocket bridge...`);
      const res = await this.accessOp({
        action: 'admin_remove',
        userId,
        removedBy: removedBy || this.config.discord.ownerIds[0] || 'owner'
      });
      if (res.ok === false) {
        throw new Error(res.error || 'Failed to remove bot administrator.');
      }
      this.logInfo(`[RemoveAdmin] Successfully removed bot administrator ${userId}.`);
      return Boolean(res.removed);
    }

    this.logInfo(`[RemoveAdmin] WebSocket bridge offline. Falling back to HTTP endpoint...`);
    const url = `http://${this.config.apiHost}:${this.config.apiPort}/api/security/admins/${encodeURIComponent(userId)}`;
    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        'x-sonora-bridge-auth': computeBridgeAuthToken(this.config.dashboard.sessionSecret),
        'x-sonora-actor-id': removedBy || this.config.discord.ownerIds[0] || 'owner'
      }
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `HTTP ${res.status} failed to remove admin.`);
    }
    const data = (await res.json()) as { removed: boolean };
    return data.removed;
  }

  async listAdmins(): Promise<Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>> {
    if (this.isConnected()) {
      const res = await this.accessOp({
        action: 'admin_list'
      });
      return res.admins ?? [];
    }

    const url = `http://${this.config.apiHost}:${this.config.apiPort}/api/security/admins`;
    const res = await fetch(url, {
      headers: {
        'x-sonora-bridge-auth': computeBridgeAuthToken(this.config.dashboard.sessionSecret)
      }
    });
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as { admins: Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }> };
    return data.admins ?? [];
  }

  async getWarnMessage(guildId: string): Promise<string> {
    const url = `http://${this.config.apiHost}:${this.config.apiPort}/api/community/warn/settings?guildId=${encodeURIComponent(guildId)}`;
    const res = await fetch(url, {
      headers: {
        'x-sonora-bridge-auth': computeBridgeAuthToken(this.config.dashboard.sessionSecret)
      }
    });
    if (!res.ok) {
      return 'OFFICIAL WARNING\n\nYour recent behaviour has violated the server rules and is not acceptable. Consider this a formal warning.\n\nAny further violations may result in stricter disciplinary action, including timeout, kick, or permanent ban, depending on the severity of the offence.\n\nYou are expected to correct your behaviour immediately. Please do not repeat this.';
    }
    const data = (await res.json()) as { defaultMessage?: string };
    return data.defaultMessage || 'OFFICIAL WARNING\n\nYour recent behaviour has violated the server rules and is not acceptable. Consider this a formal warning.\n\nAny further violations may result in stricter disciplinary action, including timeout, kick, or permanent ban, depending on the severity of the offence.\n\nYou are expected to correct your behaviour immediately. Please do not repeat this.';
  }

  async accessOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_access_op' }>['payload']
  ): Promise<{
    ok?: boolean;
    hasAccess?: boolean;
    removed?: boolean;
    approval?: ApprovedUser | null;
    approvedUsers?: ApprovedUser[];
    admin?: { userId: string; username: string | null };
    admins?: Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>;
    error?: string;
  }> {
    if (!this.isConnected()) {
      throw new Error('Teaa~ API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAccess.delete(requestId);
        reject(new Error('Access management operation timed out waiting for Teaa~ API.'));
      }, 6000);

      this.pendingAccess.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_access_op',
        requestId,
        payload
      });
    });
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    for (const [id, entry] of this.pendingExpansion.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingExpansion.delete(id);
    }
    for (const [id, entry] of this.pendingCommands.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingCommands.delete(id);
    }
    for (const [id, entry] of this.pendingVoiceBans.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingVoiceBans.delete(id);
    }
    for (const [id, entry] of this.pendingReminders.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingReminders.delete(id);
    }
    for (const [id, entry] of this.pendingPrefixes.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingPrefixes.delete(id);
    }
    for (const [id, entry] of this.pendingNoPrefix.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingNoPrefix.delete(id);
    }
    for (const [id, entry] of this.pendingAccess.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingAccess.delete(id);
    }
    for (const [id, entry] of this.pendingTokens.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingTokens.delete(id);
    }
    for (const [id, entry] of this.pendingLibrary.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Bot shutting down.'));
      this.pendingLibrary.delete(id);
    }
    this.ws?.close(1000, 'Bot shutdown');
    this.ws = null;
  }

  private openSocket(
    hooks?: {
      onConnected?: () => void;
      onErrorOrCloseBeforeConnect?: (err: Error) => void;
    },
    autoReconnectOnClose = true
  ): void {
    const url = `ws://${this.config.apiHost}:${this.config.apiPort}/internal/bot-bridge`;
    const ws = new WebSocket(url, {
      headers: {
        'x-sonora-bridge-auth': computeBridgeAuthToken(this.config.dashboard.sessionSecret)
      }
    });
    this.ws = ws;
    let opened = false;

    ws.on('open', () => {
      opened = true;
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.logInfo(`Connected to Teaa~ API bridge (${url})`);
      this.connectedHandler?.();
      this.send({ type: 'bot_status', payload: this.latestStatus });
      if (isReconnect) {
        this.reconnectedHandler?.();
      }
      hooks?.onConnected?.();
    });

    ws.on('message', (data) => {
      void this.handleInbound(String(data));
    });

    ws.on('error', (err) => {
      if (!opened) {
        hooks?.onErrorOrCloseBeforeConnect?.(err instanceof Error ? err : new Error(String(err)));
      }
    });

    ws.on('close', (code, reasonBuf) => {
      const reason = reasonBuf.toString() || `code ${code}`;
      if (code === 4009 || code === 4003) {
        hooks?.onErrorOrCloseBeforeConnect?.(new Error(`Bridge rejected: ${reason}`));
        this.onExclusiveConflict(reason);
        return;
      }

      if (!opened && !autoReconnectOnClose) {
        hooks?.onErrorOrCloseBeforeConnect?.(new Error(`Closed before open (${reason})`));
        return;
      }

      if (!this.closed && (opened || autoReconnectOnClose)) {
        this.logWarn(`SONORA API bridge disconnected (${reason}); reconnecting in 1.5s...`);
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          if (!this.closed) this.openSocket();
        }, 1500);
      }
    });
  }

  private async handleInbound(raw: string): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }

    const parsed = BotBridgeOutboundSchema.safeParse(json);
    if (!parsed.success) return;

    const msg = parsed.data;
    switch (msg.type) {
      case 'bridge_welcome':
        this.guildPrefixCache.clear();
        for (const [gId, prefix] of Object.entries(msg.payload.guildPrefixes)) {
          this.guildPrefixCache.set(gId, prefix);
        }
        this.noPrefixGrantsCache = msg.payload.noPrefixGrants;
        this.approvedUsersCache = msg.payload.approvedUsers ?? [];
        this.guildDjRoleCache.clear();
        for (const [gId, djRoleId] of Object.entries(msg.payload.guildDjRoles ?? {})) {
          this.guildDjRoleCache.set(gId, djRoleId ?? null);
        }
        this.guildDjOnlyPlaybackCache.clear();
        for (const [gId, djOnly] of Object.entries(msg.payload.guildDjOnlyPlayback ?? {})) {
          this.guildDjOnlyPlaybackCache.set(gId, Boolean(djOnly));
        }
        this.expansionSettingsCache.clear();
        for (const [gId, settings] of Object.entries(msg.payload.expansionSettings ?? {})) {
          this.expansionSettingsCache.set(gId, settings);
        }
        this.guildAliasesCache.clear();
        for (const [gId, aliases] of Object.entries(msg.payload.guildAliases ?? {})) {
          this.guildAliasesCache.set(gId, aliases);
        }
        if ((msg.payload as any).ownerProtection) {
          this.ownerProtectionCache = (msg.payload as any).ownerProtection;
        }
        this.logInfo(
          `Bridge handshake complete (host=${msg.payload.hostId}, noPrefixGrants=${this.noPrefixGrantsCache.length}, approvedUsers=${this.approvedUsersCache.length})`
        );
        this.welcomeWaiter?.();
        break;

      case 'bot_command_result': {
        const pending = this.pendingCommands.get(msg.requestId);
        if (!pending) return;
        this.pendingCommands.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok && msg.payload.session) {
          pending.resolve(msg.payload.session);
        } else {
          pending.reject(new Error(msg.payload.error || 'Command failed.'));
        }
        break;
      }

      case 'audio_directive': {
        if (this.directiveHandler) {
          try {
            await this.directiveHandler(msg.payload);
          } catch (err) {
            this.logWarn(
              `Directive "${msg.payload.directive}" failed: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
        break;
      }

      case 'search_request': {
        if (!this.searchHandler) {
          this.send({
            type: 'bot_search_response',
            requestId: msg.requestId,
            payload: { ok: false, tracks: [], message: 'Search handler unavailable.' }
          });
          return;
        }
        try {
          const tracks = await this.searchHandler(msg.payload);
          this.send({
            type: 'bot_search_response',
            requestId: msg.requestId,
            payload: { ok: true, tracks }
          });
        } catch (err) {
          this.send({
            type: 'bot_search_response',
            requestId: msg.requestId,
            payload: {
              ok: false,
              tracks: [],
              message: err instanceof Error ? err.message : 'Lavalink search failed.'
            }
          });
        }
        break;
      }

      case 'autoplay_request': {
        if (!this.autoplayHandler) {
          this.send({
            type: 'bot_autoplay_response',
            requestId: msg.requestId,
            payload: { ok: false, track: null, message: 'Autoplay handler unavailable.' }
          });
          return;
        }
        try {
          const track = await this.autoplayHandler(msg.payload);
          this.send({
            type: 'bot_autoplay_response',
            requestId: msg.requestId,
            payload: { ok: true, track }
          });
        } catch (err) {
          this.send({
            type: 'bot_autoplay_response',
            requestId: msg.requestId,
            payload: {
              ok: false,
              track: null,
              message: err instanceof Error ? err.message : 'Autoplay lookup failed.'
            }
          });
        }
        break;
      }

      case 'bot_voice_ban_result': {
        const pending = this.pendingVoiceBans.get(msg.requestId);
        if (!pending) return;
        this.pendingVoiceBans.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          pending.resolve({ bans: msg.payload.bans, removed: msg.payload.removed });
        } else {
          pending.reject(new Error(msg.payload.error || 'Voice ban operation failed.'));
        }
        break;
      }

      case 'bot_reminder_result': {
        const pending = this.pendingReminders.get(msg.requestId);
        if (!pending) return;
        this.pendingReminders.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          pending.resolve({ reminder: msg.payload.reminder, reminders: msg.payload.reminders });
        } else {
          pending.reject(new Error(msg.payload.error || 'Reminder operation failed.'));
        }
        break;
      }

      case 'bot_prefix_result': {
        if (msg.payload.ok) {
          for (const [gId, prefix] of Object.entries(msg.payload.prefixes)) {
            this.guildPrefixCache.set(gId, prefix);
          }
          if (msg.payload.guildId && msg.payload.prefix) {
            this.guildPrefixCache.set(msg.payload.guildId, msg.payload.prefix);
          }
        }
        const pending = this.pendingPrefixes.get(msg.requestId);
        if (!pending) return;
        this.pendingPrefixes.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          pending.resolve({
            guildId: msg.payload.guildId,
            prefix: msg.payload.prefix,
            prefixes: msg.payload.prefixes
          });
        } else {
          pending.reject(new Error(msg.payload.error || 'Prefix operation failed.'));
        }
        break;
      }

      case 'bot_noprefix_result': {
        if (msg.payload.ok && Array.isArray(msg.payload.grants) && msg.payload.grants.length >= 0) {
          // Only overwrite full cache on mutating grant/revoke or global list
          if (
            typeof msg.payload.removed === 'boolean' ||
            (msg.payload.grant && msg.payload.hasAccess === true)
          ) {
            this.noPrefixGrantsCache = msg.payload.grants;
          }
        }
        const pending = this.pendingNoPrefix.get(msg.requestId);
        if (!pending) return;
        this.pendingNoPrefix.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          pending.resolve({
            hasAccess: msg.payload.hasAccess,
            removed: msg.payload.removed,
            grant: msg.payload.grant,
            grants: msg.payload.grants
          });
        } else {
          pending.reject(new Error(msg.payload.error || 'No-prefix operation failed.'));
        }
        break;
      }

      case 'guild_prefix_sync': {
        this.guildPrefixCache.set(msg.payload.guildId, msg.payload.prefix);
        break;
      }

      case 'no_prefix_grants_sync': {
        this.noPrefixGrantsCache = msg.payload.grants;
        this.logInfo(`Synced ${msg.payload.grants.length} active no-prefix grant(s) from API`);
        break;
      }

      case 'bot_access_result': {
        if (
          msg.payload.ok &&
          Array.isArray(msg.payload.approvedUsers) &&
          (typeof msg.payload.removed === 'boolean' || (msg.payload.approval && msg.payload.hasAccess === true))
        ) {
          this.approvedUsersCache = msg.payload.approvedUsers;
        }
        const pending = this.pendingAccess.get(msg.requestId);
        if (!pending) return;
        this.pendingAccess.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          this.logInfo(`[AccessOp] Request ${msg.requestId} succeeded (ok=true)`);
          pending.resolve({
            ok: true,
            hasAccess: msg.payload.hasAccess,
            removed: msg.payload.removed,
            approval: msg.payload.approval,
            approvedUsers: msg.payload.approvedUsers ?? [],
            admin: msg.payload.admin,
            admins: msg.payload.admins ?? []
          });
        } else {
          this.logWarn(`[AccessOp] Request ${msg.requestId} failed server-side: ${msg.payload.error || 'Unknown error'}`);
          pending.reject(new Error(msg.payload.error || 'Access operation failed.'));
        }
        break;
      }

      case 'approved_users_sync': {
        this.approvedUsersCache = msg.payload.approvedUsers;
        this.logInfo(`Synced ${msg.payload.approvedUsers.length} approved user(s) from API`);
        break;
      }

      case 'secondary_owners_sync': {
        if (Array.isArray(msg.payload.ownerIds)) {
          this.secondaryOwnerIdsCache = new Set(msg.payload.ownerIds);
          this.logInfo(`Synced ${msg.payload.ownerIds.length} effective owner(s) from API bridge`);
        }
        break;
      }

      case 'bot_moderation_action': {
        const p = msg.payload;
        try {
          this.send({
            type: 'bot_moderation_result',
            requestId: msg.requestId,
            payload: { ok: true, action: p.action, targetUserId: p.targetUserId }
          });
        } catch (err) {
          this.send({
            type: 'bot_moderation_result',
            requestId: msg.requestId,
            payload: { ok: false, action: p.action, targetUserId: p.targetUserId, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_expansion_op': {
        const p = msg.payload;
        if (p.action === 'server_logs_setup') {
          try {
            const setupResult = await this.serverLogsSetupHandler?.(p.guildId, p.existingMappings);
            this.send({
              type: 'bot_expansion_result',
              requestId: msg.requestId,
              payload: { ok: Boolean(setupResult?.ok), setup: setupResult }
            });
          } catch (err) {
            this.send({
              type: 'bot_expansion_result',
              requestId: msg.requestId,
              payload: { ok: false, error: sanitizeErrorMessage(err) }
            });
          }
        }
        break;
      }

      case 'guild_dj_role_sync': {
        this.guildDjRoleCache.set(msg.payload.guildId, msg.payload.djRoleId ?? null);
        if (typeof msg.payload.djOnlyPlayback === 'boolean') {
          this.guildDjOnlyPlaybackCache.set(msg.payload.guildId, msg.payload.djOnlyPlayback);
        }
        break;
      }

      case 'bot_token_result': {
        if (msg.payload.ok && Array.isArray(msg.payload.grants)) {
          this.noPrefixGrantsCache = msg.payload.grants;
        }
        const pending = this.pendingTokens.get(msg.requestId);
        if (!pending) return;
        this.pendingTokens.delete(msg.requestId);
        clearTimeout(pending.timer);
        pending.resolve(msg.payload);
        break;
      }

      case 'bot_library_result': {
        const pending = this.pendingLibrary.get(msg.requestId);
        if (!pending) return;
        this.pendingLibrary.delete(msg.requestId);
        clearTimeout(pending.timer);
        pending.resolve(msg.payload);
        break;
      }

      case 'expansion_settings_sync': {
        this.expansionSettingsCache.set(msg.payload.guildId, msg.payload.settings);
        break;
      }

      case 'guild_aliases_sync': {
        this.guildAliasesCache.set(msg.payload.guildId, msg.payload.aliases);
        break;
      }

      case 'bot_expansion_result': {
        const pending = this.pendingExpansion.get(msg.requestId);
        if (!pending) return;
        this.pendingExpansion.delete(msg.requestId);
        clearTimeout(pending.timer);
        pending.resolve(msg.payload);
        break;
      }

      case 'bot_notification_result': {
        const pending = this.pendingNotifications.get(msg.requestId);
        if (!pending) return;
        this.pendingNotifications.delete(msg.requestId);
        clearTimeout(pending.timer);
        pending.resolve(msg.payload);
        break;
      }

      case 'dm_notification_dispatch': {
        this.dmDispatchHandler?.(msg.payload.notification);
        break;
      }
    }
  }

  getGuildExpansionSettings(guildId: string): ServerExpansionSettings | null {
    return this.expansionSettingsCache.get(guildId) ?? null;
  }

  getGuildAliases(guildId: string): CustomAlias[] {
    return this.guildAliasesCache.get(guildId) ?? [];
  }

  async expansionOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_expansion_op' }>['payload']
  ): Promise<Extract<BotBridgeOutbound, { type: 'bot_expansion_result' }>['payload']> {
    if (!this.isConnected()) {
      throw new Error('ANU API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    const res = await new Promise<
      Extract<BotBridgeOutbound, { type: 'bot_expansion_result' }>['payload']
    >((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingExpansion.delete(requestId);
        reject(new Error('Expansion operation timed out waiting for ANU API.'));
      }, 6000);

      this.pendingExpansion.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_expansion_op',
        requestId,
        payload
      });
    });

    if (res.settings) {
      this.expansionSettingsCache.set(res.settings.guildId, res.settings);
    }
    if ('guildId' in payload && payload.guildId && Array.isArray(res.aliases)) {
      this.guildAliasesCache.set(payload.guildId, res.aliases);
    }
    return res;
  }

  async notificationOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_notification_op' }>['payload']
  ): Promise<Extract<BotBridgeOutbound, { type: 'bot_notification_result' }>['payload']> {
    if (!this.isConnected()) {
      throw new Error('Teaa~ API backend is currently offline. Please wait for reconnection.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<Extract<BotBridgeOutbound, { type: 'bot_notification_result' }>['payload']>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingNotifications.delete(requestId);
          reject(new Error('Notification operation timed out waiting for Teaa~ API.'));
        }, 6000);

        this.pendingNotifications.set(requestId, { resolve, reject, timer });
        this.send({
          type: 'bot_notification_op',
          requestId,
          payload
        });
      }
    );
  }

  private send(msg: BotBridgeInbound): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}
