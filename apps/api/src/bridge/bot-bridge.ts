import crypto from 'node:crypto';
import type { AudioBridge, PlaybackManager } from '@sonora/music-core';
import type { LavalinkSearchBridge, ProviderRegistry } from '@sonora/providers';
import {
  BotBridgeInboundSchema,
  DEFAULT_COMMAND_PREFIX,
  sanitizeErrorMessage,
  validateCustomPrefix,
  type BotBridgeInbound,
  type BotBridgeOutbound,
  type BotStatusSnapshot,
  type PermissionContext,
  type ProviderId,
  type SonoraConfig,
  type Track
} from '@sonora/shared';
import { evaluatePlaybackPermission } from '@sonora/music-core';
import type {
  AdminManagementRepository,
  ApprovedUserRepository,
  ExpansionRepository,
  LibraryRepository,
  NoPrefixRepository,
  NotificationRepository,
  ReminderRepository,
  SecurityRepository,
  ServerRepository,
  TokenEconomyRepository,
  VoiceBanRepository
} from '../db/repositories.js';
import { resolveWelcomeGifUrlForSave } from '../utils/welcome-gif-resolver.js';
import {
  enqueueNpExpiredNotifications,
  enqueueNpGrantedNotification,
  enqueueNpRevokedNotification,
  enqueueNpSubscriptionPurchasedOrRenewed
} from '../utils/np-notifications.js';

export interface BridgeSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message' | 'close', listener: (...args: unknown[]) => void): void;
}

const DEFAULT_BOT_STATUS: BotStatusSnapshot = {
  discordConnected: false,
  discordTag: null,
  lavalinkConnected: false,
  lavalinkNodeId: null,
  enabledSources: [],
  guilds: []
};

/**
 * Computes the deterministic HMAC authentication token for the local bot-to-API bridge.
 */
export function computeBridgeAuthToken(sessionSecret: string): string {
  return crypto
    .createHmac('sha256', sessionSecret)
    .update('sonora:internal:bot-bridge:v1')
    .digest('hex');
}

export function verifyBridgeAuthToken(provided: string | undefined, sessionSecret: string): boolean {
  if (!provided) return false;
  const expected = computeBridgeAuthToken(sessionSecret);
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Coordinates bidirectional real-time sync between apps/api's shared PlaybackManager
 * and apps/bot's Discord + Lavalink runtime over an authenticated local WebSocket.
 */
export class BotBridgeHub implements AudioBridge, LavalinkSearchBridge {
  private socket: BridgeSocket | null = null;
  private status: BotStatusSnapshot = { ...DEFAULT_BOT_STATUS };
  private readonly pendingSearches = new Map<
    string,
    { resolve: (tracks: Track[]) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly pendingAutoplays = new Map<
    string,
    { resolve: (track: Track | null) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly pendingModerations = new Map<
    string,
    { resolve: (res: { ok: boolean; action: string; targetUserId?: string; error?: string }) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly pendingExpansions = new Map<
    string,
    {
      resolve: (res: Extract<BotBridgeInbound, { type: 'bot_expansion_result' }>['payload']) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(
    private readonly config: SonoraConfig,
    private readonly playback: PlaybackManager,
    private readonly providers: ProviderRegistry,
    private readonly serverRepo: ServerRepository,
    private readonly voiceBanRepo: VoiceBanRepository,
    private readonly reminderRepo: ReminderRepository,
    private readonly securityRepo: SecurityRepository,
    private readonly noPrefixRepo: NoPrefixRepository,
    private readonly tokenRepo: TokenEconomyRepository,
    private readonly libraryRepo: LibraryRepository,
    private readonly expansionRepo: ExpansionRepository,
    private readonly approvedUserRepo: ApprovedUserRepository,
    private readonly notificationRepo: NotificationRepository,
    private readonly adminMgmtRepo: AdminManagementRepository,
    private readonly onHealthChanged: () => void,
    private readonly logError: (msg: string) => void
  ) {}

  private resolveGuildName(guildId?: string | null): string | null {
    if (!guildId || guildId === '*') return null;
    const live = this.status.guilds.find((g) => g.guildId === guildId)?.guildName;
    if (live) return live;
    return this.serverRepo.listServers().find((s) => s.guildId === guildId)?.guildName ?? null;
  }

  private expireAndNotifyNp(): void {
    const expired = this.noPrefixRepo.cleanupExpiredGrants();
    if (expired.length === 0) return;
    enqueueNpExpiredNotifications({
      notificationRepo: this.notificationRepo,
      expiredGrants: expired,
      resolveGuildName: (gid) => this.resolveGuildName(gid),
      onEnqueue: (record) => this.dispatchDmNotification(record)
    });
  }

  private getEffectiveAllowedUserIds(guildId?: string): string[] {
    const dynamicIds = this.approvedUserRepo.listEffectiveUserIds(guildId);
    return Array.from(new Set([...this.config.discord.allowedUserIds, ...dynamicIds]));
  }

  getStatus(): BotStatusSnapshot {
    return this.status;
  }

  isBridgeConnected(): boolean {
    return Boolean(this.socket && this.socket.readyState === 1);
  }

  // AudioBridge + LavalinkSearchBridge
  isConnected(): boolean {
    return this.isBridgeConnected() && this.status.lavalinkConnected;
  }

  getEnabledSources(): string[] {
    return this.status.enabledSources;
  }

  attachSocket(socket: BridgeSocket): boolean {
    if (this.socket && this.socket.readyState === 1) {
      socket.close(4009, 'Another bot bridge instance is already connected.');
      return false;
    }

    const expansionMap: Record<string, ReturnType<ExpansionRepository['getSettings']>> = {};
    for (const s of this.expansionRepo.listAllSettings()) {
      expansionMap[s.guildId] = s;
    }

    this.expireAndNotifyNp();
    this.socket = socket;
    this.send({
      type: 'bridge_welcome',
      payload: {
        hostId: this.config.hostId,
        sessions: this.playback.listSessions(),
        guildPrefixes: this.serverRepo.getPrefixMap(),
        noPrefixGrants: this.noPrefixRepo.listGrants(),
        approvedUsers: this.approvedUserRepo.listUsers(),
        guildDjRoles: this.serverRepo.getDjRoleMap(),
        guildDjOnlyPlayback: this.serverRepo.getDjPolicyMap(),
        expansionSettings: expansionMap,
        guildAliases: this.expansionRepo.listAllAliases(),
        ownerProtection: this.securityRepo.getOwnerProtectionSettings()
      }
    });

    socket.on('message', (raw) => {
      void this.handleMessage(String(raw));
    });

    socket.on('close', () => {
      if (this.socket === socket) {
        this.socket = null;
        this.status = { ...DEFAULT_BOT_STATUS };
        this.playback.attachAudioBridge(undefined);
        this.providers.setLavalinkBridge(undefined);
        this.rejectAllPendingSearches(new Error('Bot bridge disconnected.'));
        this.onHealthChanged();
      }
    });

    return true;
  }

  async onTrackSelected(guildId: string, track: Track): Promise<void> {
    this.sendDirective({ directive: 'play_track', guildId, track });
  }

  async onPauseChanged(guildId: string, paused: boolean): Promise<void> {
    this.sendDirective({ directive: 'set_paused', guildId, paused });
  }

  async onSeek(guildId: string, positionMs: number): Promise<void> {
    this.sendDirective({ directive: 'seek', guildId, positionMs });
  }

  async onVolumeChanged(guildId: string, volume: number): Promise<void> {
    this.sendDirective({ directive: 'set_volume', guildId, volume });
  }

  async onEqChanged(guildId: string, preset: 'studio' | 'bass' | 'vocal' | 'treble' | 'flat'): Promise<void> {
    this.sendDirective({ directive: 'set_eq', guildId, preset });
  }

  async onStopped(guildId: string): Promise<void> {
    this.sendDirective({ directive: 'stop', guildId });
  }

  async onDisconnect(guildId: string, reason?: string): Promise<void> {
    this.sendDirective({ directive: 'disconnect', guildId, reason });
  }

  async expansionOp(
    payload: Extract<BotBridgeOutbound, { type: 'bot_expansion_op' }>['payload']
  ): Promise<Extract<BotBridgeInbound, { type: 'bot_expansion_result' }>['payload']> {
    if (!this.isConnected()) {
      throw new Error('Discord bot gateway is offline. Ensure bot is running.');
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingExpansions.delete(requestId);
        reject(new Error('Expansion operation timed out waiting for Discord bot gateway.'));
      }, 8000);

      this.pendingExpansions.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'bot_expansion_op',
        requestId,
        payload
      });
    });
  }

  async searchTracks(query: string, provider: ProviderId, limit: number): Promise<Track[]> {
    if (!this.isConnected()) {
      throw new Error('Lavalink audio node is not connected.');
    }

    const requestId = crypto.randomUUID();
    return new Promise<Track[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSearches.delete(requestId);
        reject(new Error('Lavalink search timed out.'));
      }, 8000);

      this.pendingSearches.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'search_request',
        requestId,
        payload: { query, provider, limit }
      });
    });
  }

  async findAutoplayTrack(
    guildId: string,
    seedTrack: Track,
    context: { excludedIds: string[]; excludedSignatures: string[] }
  ): Promise<Track | null> {
    if (!this.isConnected()) {
      return null;
    }

    const requestId = crypto.randomUUID();
    return new Promise<Track | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAutoplays.delete(requestId);
        resolve(null);
      }, 8000);

      this.pendingAutoplays.set(requestId, { resolve, timer });
      this.send({
        type: 'autoplay_request',
        requestId,
        payload: {
          guildId,
          seedTrack,
          excludedIds: context.excludedIds,
          excludedSignatures: context.excludedSignatures
        }
      });
    });
  }

  close(): void {
    this.rejectAllPendingSearches(new Error('API server shutting down.'));
    if (this.socket && this.socket.readyState === 1) {
      this.socket.close(1000, 'Server shutting down');
    }
    this.socket = null;
  }

  private async handleMessage(raw: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.logError('Ignored malformed JSON message on bot bridge.');
      return;
    }

    const parsed = BotBridgeInboundSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.logError(`Invalid bot bridge message: ${parsed.error.message}`);
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case 'bot_status': {
        this.status = msg.payload;
        for (const guild of msg.payload.guilds) {
          this.serverRepo.ensureServer(guild.guildId, guild.guildName);
        }
        this.playback.attachAudioBridge(msg.payload.lavalinkConnected ? this : undefined);
        this.providers.setLavalinkBridge(msg.payload.lavalinkConnected ? this : undefined);
        this.onHealthChanged();
        break;
      }

      case 'bot_voice_update': {
        this.serverRepo.ensureServer(msg.payload.guildId, msg.payload.guildName);
        this.playback.updateVoiceState(
          msg.payload.guildId,
          msg.payload.guildName,
          msg.payload.voice
        );
        break;
      }

      case 'bot_position_update': {
        this.playback.syncExternalPosition(msg.payload.guildId, msg.payload.positionMs);
        break;
      }

      case 'bot_track_ended': {
        await this.playback.handleExternalTrackEnded(msg.payload.guildId, msg.payload.reason);
        break;
      }

      case 'bot_track_error': {
        await this.playback.handleExternalTrackError(msg.payload.guildId, msg.payload.message);
        break;
      }

      case 'bot_command': {
        const { userId, guildId, guildName, userRoleIds, isServerAdmin, command } = msg.payload;
        if (guildName) {
          this.serverRepo.ensureServer(guildId, guildName);
        }

        const settings = this.serverRepo.listServers().find((s) => s.guildId === guildId);
        const permCtx: PermissionContext = {
          userId,
          guildId,
          userRoleIds,
          ownerIds: this.config.discord.ownerIds,
          allowedGuildIds: this.config.discord.allowedGuildIds,
          djRoleId: settings?.djRoleId ?? null,
          djOnlyPlayback: settings?.djOnlyPlayback ?? false,
          isServerAdmin: Boolean(isServerAdmin)
        };
        const decision = evaluatePlaybackPermission(permCtx);
        if (!decision.allowed) {
          this.send({
            type: 'bot_command_result',
            requestId: msg.requestId,
            payload: { ok: false, error: decision.reason }
          });
          return;
        }

        try {
          const updated = await this.playback.execute({ ...command, guildId });
          this.send({
            type: 'bot_command_result',
            requestId: msg.requestId,
            payload: { ok: true, session: updated }
          });
        } catch (err) {
          this.send({
            type: 'bot_command_result',
            requestId: msg.requestId,
            payload: { ok: false, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_get_session': {
        if (msg.payload.guildName) {
          this.serverRepo.ensureServer(msg.payload.guildId, msg.payload.guildName);
        }
        const session = this.playback.getSession(msg.payload.guildId);
        this.send({
          type: 'bot_command_result',
          requestId: msg.requestId,
          payload: { ok: true, session }
        });
        break;
      }

      case 'bot_search_response': {
        const pending = this.pendingSearches.get(msg.requestId);
        if (!pending) return;
        this.pendingSearches.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.payload.ok) {
          pending.resolve(msg.payload.tracks);
        } else {
          pending.reject(new Error(msg.payload.message || 'Lavalink search failed.'));
        }
        break;
      }

      case 'bot_autoplay_response': {
        const pending = this.pendingAutoplays.get(msg.requestId);
        if (!pending) return;
        this.pendingAutoplays.delete(msg.requestId);
        clearTimeout(pending.timer);
        pending.resolve(msg.payload.ok ? msg.payload.track : null);
        break;
      }

      case 'bot_voice_ban_op': {
        const payload = msg.payload;
        try {
          if (payload.action === 'ban') {
            this.voiceBanRepo.banUser({
              guildId: payload.guildId,
              channelId: payload.channelId,
              userId: payload.userId,
              username: payload.username ?? null,
              moderatorId: payload.moderatorId,
              reason: payload.reason ?? null
            });
            this.securityRepo.recordAudit(
              payload.moderatorId,
              'voice_ban',
              `${payload.guildId}:${payload.channelId}:${payload.userId}`,
              payload.reason ?? undefined
            );
            const bans = this.voiceBanRepo.listChannelBans(payload.guildId, payload.channelId);
            this.send({
              type: 'bot_voice_ban_result',
              requestId: msg.requestId,
              payload: { ok: true, bans }
            });
          } else if (payload.action === 'unban') {
            const removed = this.voiceBanRepo.unbanUser(
              payload.guildId,
              payload.channelId,
              payload.userId
            );
            this.securityRepo.recordAudit(
              payload.moderatorId,
              'voice_unban',
              `${payload.guildId}:${payload.channelId}:${payload.userId}`,
              removed ? 'removed' : 'not_found'
            );
            const bans = this.voiceBanRepo.listChannelBans(payload.guildId, payload.channelId);
            this.send({
              type: 'bot_voice_ban_result',
              requestId: msg.requestId,
              payload: { ok: true, bans, removed }
            });
          } else {
            const bans = this.voiceBanRepo.listChannelBans(payload.guildId, payload.channelId);
            this.send({
              type: 'bot_voice_ban_result',
              requestId: msg.requestId,
              payload: { ok: true, bans }
            });
          }
        } catch (err) {
          this.send({
            type: 'bot_voice_ban_result',
            requestId: msg.requestId,
            payload: { ok: false, bans: [], error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_reminder_op': {
        const payload = msg.payload;
        try {
          if (payload.action === 'create') {
            const reminder = this.reminderRepo.createReminder({
              guildId: payload.guildId ?? null,
              channelId: payload.channelId,
              userId: payload.userId,
              message: payload.message,
              dueAt: payload.dueAt
            });
            this.send({
              type: 'bot_reminder_result',
              requestId: msg.requestId,
              payload: { ok: true, reminder, reminders: [reminder] }
            });
          } else if (payload.action === 'list_user') {
            const reminders = this.reminderRepo.listUserReminders(payload.userId);
            this.send({
              type: 'bot_reminder_result',
              requestId: msg.requestId,
              payload: { ok: true, reminders }
            });
          } else if (payload.action === 'poll_due') {
            const reminders = this.reminderRepo.listDueReminders(payload.nowIso, payload.limit);
            this.send({
              type: 'bot_reminder_result',
              requestId: msg.requestId,
              payload: { ok: true, reminders }
            });
          } else {
            this.reminderRepo.markDelivered(payload.reminderIds, payload.deliveredAt);
            this.send({
              type: 'bot_reminder_result',
              requestId: msg.requestId,
              payload: { ok: true, reminders: [] }
            });
          }
        } catch (err) {
          this.send({
            type: 'bot_reminder_result',
            requestId: msg.requestId,
            payload: { ok: false, reminders: [], error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_prefix_op': {
        const payload = msg.payload;
        try {
          if (payload.action === 'list_all') {
            this.send({
              type: 'bot_prefix_result',
              requestId: msg.requestId,
              payload: { ok: true, prefixes: this.serverRepo.getPrefixMap() }
            });
          } else if (payload.action === 'get') {
            if (payload.guildName) {
              this.serverRepo.ensureServer(payload.guildId, payload.guildName);
            }
            const prefix = this.serverRepo.getGuildPrefix(payload.guildId);
            this.send({
              type: 'bot_prefix_result',
              requestId: msg.requestId,
              payload: {
                ok: true,
                guildId: payload.guildId,
                prefix,
                prefixes: this.serverRepo.getPrefixMap()
              }
            });
          } else if (payload.action === 'set') {
            const validated = validateCustomPrefix(payload.prefix);
            if (!validated.ok) {
              this.send({
                type: 'bot_prefix_result',
                requestId: msg.requestId,
                payload: { ok: false, prefixes: {}, error: validated.reason }
              });
              return;
            }
            const updated = this.serverRepo.setGuildPrefix(
              payload.guildId,
              payload.guildName,
              validated.prefix
            );
            this.securityRepo.recordAudit(
              payload.actorId,
              'prefix_updated',
              payload.guildId,
              `Prefix set to ${updated.commandPrefix}`
            );
            this.send({
              type: 'bot_prefix_result',
              requestId: msg.requestId,
              payload: {
                ok: true,
                guildId: payload.guildId,
                prefix: updated.commandPrefix,
                prefixes: this.serverRepo.getPrefixMap()
              }
            });
          } else {
            const updated = this.serverRepo.setGuildPrefix(
              payload.guildId,
              payload.guildName,
              DEFAULT_COMMAND_PREFIX
            );
            this.securityRepo.recordAudit(
              payload.actorId,
              'prefix_reset',
              payload.guildId,
              `Prefix reset to ${DEFAULT_COMMAND_PREFIX}`
            );
            this.send({
              type: 'bot_prefix_result',
              requestId: msg.requestId,
              payload: {
                ok: true,
                guildId: payload.guildId,
                prefix: updated.commandPrefix,
                prefixes: this.serverRepo.getPrefixMap()
              }
            });
          }
        } catch (err) {
          this.send({
            type: 'bot_prefix_result',
            requestId: msg.requestId,
            payload: { ok: false, prefixes: {}, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_access_op': {
        const payload = msg.payload;
        try {
          if (payload.action === 'add') {
            if (this.config.discord.ownerIds.includes(payload.userId)) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: {
                  ok: false,
                  approvedUsers: this.approvedUserRepo.listUsers(),
                  error: 'That user is already a configured Teaa~ owner with permanent full access.'
                }
              });
              break;
            }
            const approval = this.approvedUserRepo.addUser({
              guildId: payload.guildId,
              userId: payload.userId,
              username: payload.username ?? null,
              addedBy: payload.addedBy,
              note: payload.note ?? null
            });
            this.securityRepo.recordAudit(
              payload.addedBy,
              'access_user_added',
              `${payload.guildId}:${payload.userId}`,
              payload.note ?? undefined
            );
            const approvedUsers = this.approvedUserRepo.listUsers();
            this.broadcastApprovedUsers();
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, hasAccess: true, approval, approvedUsers }
            });
          } else if (payload.action === 'remove') {
            if (this.config.discord.ownerIds.includes(payload.userId)) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: {
                  ok: false,
                  approvedUsers: this.approvedUserRepo.listUsers(),
                  error: 'Configured Teaa~ owners have protected access that cannot be removed.'
                }
              });
              break;
            }
            const removed = this.approvedUserRepo.removeUser(payload.guildId, payload.userId);
            this.securityRepo.recordAudit(
              payload.removedBy,
              'access_user_removed',
              `${payload.guildId}:${payload.userId}`,
              removed ? 'removed' : 'not_found'
            );
            const approvedUsers = this.approvedUserRepo.listUsers();
            this.broadcastApprovedUsers();
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, removed, approvedUsers }
            });
          } else if (payload.action === 'list') {
            const approvedUsers = this.approvedUserRepo.listUsers(payload.guildId);
            this.broadcastApprovedUsers();
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, approvedUsers }
            });
          } else if (payload.action === 'admin_add') {
            const effectiveOwners = this.getEffectiveOwnerIds();
            if (!effectiveOwners.includes(payload.addedBy)) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: { ok: false, error: 'Only configured Teaa~ bot owners can register bot administrators.' }
              });
              break;
            }
            if (!/^\d{15,22}$/.test(payload.userId.trim())) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: { ok: false, error: 'Valid Discord user ID (15-22 digits) is required.' }
              });
              break;
            }
            const adminRecord = this.adminMgmtRepo?.addAdmin({
              userId: payload.userId.trim(),
              username: payload.username?.trim() || null,
              addedBy: payload.addedBy,
              note: payload.note?.trim() || null
            });
            this.securityRepo.recordSecurityEvent({
              guildId: this.config.discord.defaultGuildId,
              actorId: payload.addedBy,
              action: 'bot_admin_added',
              target: payload.userId.trim(),
              details: `Added Discord user ${payload.userId.trim()} as bot administrator via WebSocket bridge.`
            });
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, admin: adminRecord, admins: this.adminMgmtRepo?.listAdmins() ?? [] }
            });
          } else if (payload.action === 'admin_remove') {
            const effectiveOwners = this.getEffectiveOwnerIds();
            if (!effectiveOwners.includes(payload.removedBy)) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: { ok: false, error: 'Only configured Teaa~ bot owners can remove bot administrators.' }
              });
              break;
            }
            if (this.config.discord.ownerIds.includes(payload.userId)) {
              this.send({
                type: 'bot_access_result',
                requestId: msg.requestId,
                payload: { ok: false, error: 'User is a configured top-level .env bot owner and cannot be removed.' }
              });
              break;
            }
            const removed = this.adminMgmtRepo?.removeAdmin(payload.userId) ?? false;
            this.securityRepo.recordSecurityEvent({
              guildId: this.config.discord.defaultGuildId,
              actorId: payload.removedBy,
              action: 'bot_admin_removed',
              target: payload.userId,
              details: `Removed Discord user ${payload.userId} from bot administrators via WebSocket bridge.`
            });
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, removed, admins: this.adminMgmtRepo?.listAdmins() ?? [] }
            });
          } else if (payload.action === 'admin_list') {
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, admins: this.adminMgmtRepo?.listAdmins() ?? [] }
            });
          } else {
            const approval = this.approvedUserRepo.getEffectiveApproval(payload.guildId, payload.userId);
            const hasAccess =
              Boolean(approval) ||
              this.config.discord.ownerIds.includes(payload.userId) ||
              this.config.discord.allowedUserIds.includes(payload.userId);
            this.send({
              type: 'bot_access_result',
              requestId: msg.requestId,
              payload: { ok: true, hasAccess, approval, approvedUsers: [] }
            });
          }
        } catch (err) {
          this.send({
            type: 'bot_access_result',
            requestId: msg.requestId,
            payload: { ok: false, approvedUsers: [], error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_noprefix_op': {
        const payload = msg.payload;
        try {
          this.expireAndNotifyNp();
          if (payload.action === 'grant') {
            const grant = this.noPrefixRepo.grantAccess({
              guildId: payload.guildId,
              userId: payload.userId,
              username: payload.username ?? null,
              grantedBy: payload.grantedBy,
              note: payload.note ?? null,
              durationKey: payload.durationKey,
              expiresAt: payload.expiresAt,
              source: payload.source
            });
            this.securityRepo.recordAudit(
              payload.grantedBy,
              'noprefix_granted',
              `${payload.guildId}:${payload.userId}`,
              payload.note ?? undefined
            );
            enqueueNpGrantedNotification({
              notificationRepo: this.notificationRepo,
              grant,
              guildName: this.resolveGuildName(payload.guildId),
              grantedBy: payload.grantedBy,
              onEnqueue: (record) => this.dispatchDmNotification(record)
            });
            const grants = this.noPrefixRepo.listGrants();
            this.broadcastNoPrefixGrants();
            this.send({
              type: 'bot_noprefix_result',
              requestId: msg.requestId,
              payload: { ok: true, hasAccess: true, grant, grants }
            });
          } else if (payload.action === 'revoke') {
            if (this.config.discord.ownerIds.includes(payload.userId)) {
              this.send({
                type: 'bot_noprefix_result',
                requestId: msg.requestId,
                payload: {
                  ok: false,
                  grants: this.noPrefixRepo.listGrants(),
                  error: 'Configured Teaa~ owners have protected no-prefix access that cannot be removed.'
                }
              });
              break;
            }
            const removed = this.noPrefixRepo.revokeAccess(payload.guildId, payload.userId);
            this.securityRepo.recordAudit(
              payload.revokedBy,
              'noprefix_revoked',
              `${payload.guildId}:${payload.userId}`,
              removed ? 'removed' : 'not_found'
            );
            if (removed) {
              enqueueNpRevokedNotification({
                notificationRepo: this.notificationRepo,
                guildId: payload.guildId,
                guildName: this.resolveGuildName(payload.guildId),
                userId: payload.userId,
                revokedBy: payload.revokedBy,
                onEnqueue: (record) => this.dispatchDmNotification(record)
              });
            }
            const grants = this.noPrefixRepo.listGrants();
            this.broadcastNoPrefixGrants();
            this.send({
              type: 'bot_noprefix_result',
              requestId: msg.requestId,
              payload: { ok: true, removed, grants }
            });
          } else if (payload.action === 'list') {
            const grants = this.noPrefixRepo.listGrants(payload.guildId);
            this.broadcastNoPrefixGrants();
            this.send({
              type: 'bot_noprefix_result',
              requestId: msg.requestId,
              payload: { ok: true, grants }
            });
          } else {
            const grant = this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.userId);
            const hasAccess = Boolean(grant) || this.config.discord.ownerIds.includes(payload.userId);
            this.send({
              type: 'bot_noprefix_result',
              requestId: msg.requestId,
              payload: { ok: true, hasAccess, grant, grants: [] }
            });
          }
        } catch (err) {
          this.send({
            type: 'bot_noprefix_result',
            requestId: msg.requestId,
            payload: { ok: false, grants: [], error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_token_op': {
        const payload = msg.payload;
        try {
          this.expireAndNotifyNp();
          switch (payload.action) {
            case 'wallet': {
              const wallet = this.tokenRepo.getWallet(payload.userId, payload.username);
              const activeGrant = this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.userId);
              const shopConfig = this.tokenRepo.getShopConfig();
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, wallet, activeGrant, shopConfig }
              });
              break;
            }
            case 'daily': {
              const res = this.tokenRepo.claimDailyReward({
                userId: payload.userId,
                guildId: payload.guildId,
                username: payload.username
              });
              const activeGrant = this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.userId);
              if (res.ok) {
                this.securityRepo.recordAudit(
                  payload.userId,
                  'token_daily_claim',
                  payload.guildId,
                  `+${res.claimedAmount} tokens`
                );
                const dailyDm = this.notificationRepo.enqueueOrSchedule({
                  dedupeKey: res.referenceId ? `dm:${res.referenceId}` : null,
                  userId: payload.userId,
                  guildId: payload.guildId,
                  category: 'economy',
                  eventType: 'economy_daily',
                  mandatory: false,
                  payload: {
                    guildName: this.resolveGuildName(payload.guildId),
                    amount: res.claimedAmount,
                    balanceAfter: res.wallet.balance,
                    streak: res.wallet.dailyStreak,
                    nextClaimAt: res.nextClaimAt,
                    referenceId: res.referenceId ?? null
                  }
                });
                if (dailyDm.inserted) {
                  this.dispatchDmNotification(dailyDm.record);
                }
              }
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: res.ok,
                  claimedAmount: res.claimedAmount,
                  nextClaimAt: res.nextClaimAt,
                  wallet: res.wallet,
                  activeGrant,
                  reason: res.reason
                }
              });
              break;
            }
            case 'listening_reward': {
              const res = this.tokenRepo.awardListeningReward({
                userId: payload.userId,
                guildId: payload.guildId,
                username: payload.username,
                trackId: payload.trackId,
                trackTitle: payload.trackTitle,
                trackDurationMs: payload.trackDurationMs,
                listenedMs: payload.listenedMs,
                sessionPlayKey: payload.sessionPlayKey
              });
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: res.ok,
                  claimedAmount: res.claimedAmount,
                  wallet: res.wallet ?? null,
                  reason: res.reason
                }
              });
              break;
            }
            case 'leaderboard': {
              const leaderboard = this.tokenRepo.getLeaderboard(payload.guildId, payload.limit);
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, leaderboard }
              });
              break;
            }
            case 'history': {
              const wallet = this.tokenRepo.getWallet(payload.userId);
              const transactions = this.tokenRepo.listTransactions(payload.userId, payload.limit);
              const purchases = this.tokenRepo.listPurchases(payload.userId, 10);
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, wallet, transactions, purchases }
              });
              break;
            }
            case 'shop_info': {
              const wallet = this.tokenRepo.getWallet(payload.userId, payload.username);
              const shopConfig = this.tokenRepo.getShopConfig();
              const activeGrant = this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.userId);
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, wallet, shopConfig, activeGrant }
              });
              break;
            }
            case 'purchase_subscription': {
              const isOwner = this.config.discord.ownerIds.includes(payload.userId) || payload.isOwnerActor;
              const result = this.tokenRepo.purchaseSubscription({
                purchaseUid: payload.purchaseUid,
                userId: payload.userId,
                guildId: payload.guildId,
                username: payload.username,
                durationKey: payload.durationKey,
                scope: payload.scope,
                isOwnerActor: isOwner
              });
              const shopConfig = this.tokenRepo.getShopConfig();
              const grants = this.noPrefixRepo.listGrants();
              if (result.ok) {
                this.securityRepo.recordAudit(
                  payload.userId,
                  'token_shop_purchase',
                  `${payload.scope}:${payload.durationKey}`,
                  `Spent ${result.purchase?.priceTokens ?? 0} tokens`
                );
                enqueueNpSubscriptionPurchasedOrRenewed({
                  notificationRepo: this.notificationRepo,
                  userId: payload.userId,
                  guildId: payload.guildId,
                  guildName: this.resolveGuildName(payload.guildId),
                  durationKey: payload.durationKey,
                  scope: payload.scope,
                  expiresAt: result.purchase?.expiresAt ?? null,
                  previousExpiresAt: result.previousExpiresAt ?? null,
                  renewed: result.renewed,
                  priceTokens: result.purchase?.priceTokens ?? 0,
                  balanceAfter: result.wallet.balance,
                  purchaseUid: result.purchase?.purchaseUid ?? payload.purchaseUid,
                  onEnqueue: (record) => this.dispatchDmNotification(record)
                });
                this.broadcastNoPrefixGrants();
              }
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: result.ok,
                  error: result.error,
                  wallet: result.wallet,
                  shopConfig,
                  activeGrant: result.grant ?? this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.userId),
                  grants,
                  purchase: result.purchase ?? null
                }
              });
              break;
            }
            case 'admin_grant':
            case 'admin_remove':
            case 'admin_set': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only configured Teaa~ owners may modify token balances.' }
                });
                break;
              }
              const actionMap = {
                admin_grant: 'grant',
                admin_remove: 'remove',
                admin_set: 'set'
              } as const;
              const wallet = this.tokenRepo.adminAdjustBalance({
                action: actionMap[payload.action],
                actorId: payload.actorId,
                guildId: payload.guildId,
                targetUserId: payload.targetUserId,
                targetUsername: payload.action === 'admin_remove' ? null : payload.targetUsername,
                amount: payload.amount,
                reason: payload.reason
              });
              this.securityRepo.recordAudit(
                payload.actorId,
                `token_${payload.action}`,
                payload.targetUserId,
                `Amount=${payload.amount}; BalanceAfter=${wallet.balance}`
              );
              const signedDelta =
                payload.action === 'admin_remove' ? -payload.amount : payload.amount;
              const adjDm = this.notificationRepo.enqueueOrSchedule({
                userId: payload.targetUserId,
                guildId: payload.guildId,
                category: 'economy',
                eventType: 'economy_admin_adjust',
                mandatory: false,
                payload: {
                  guildName: this.resolveGuildName(payload.guildId),
                  action: payload.action,
                  amount: signedDelta,
                  balanceAfter: wallet.balance,
                  actorId: payload.actorId,
                  reason: payload.reason ?? null
                }
              });
              if (adjDm.inserted) {
                this.dispatchDmNotification(adjDm.record);
              }
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, wallet }
              });
              break;
            }
            case 'admin_set_price': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only configured Teaa~ owners may change Token Shop prices.' }
                });
                break;
              }
              const patch =
                payload.durationKey === '1m'
                  ? { price1m: payload.price }
                  : payload.durationKey === '3m'
                    ? { price3m: payload.price }
                    : payload.durationKey === '5m'
                      ? { price5m: payload.price }
                      : { priceLifetime: payload.price };
              const shopConfig = this.tokenRepo.updateShopConfig(payload.actorId, patch);
              this.securityRepo.recordAudit(
                payload.actorId,
                'token_price_updated',
                payload.durationKey,
                `Price=${payload.price}`
              );
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, shopConfig }
              });
              break;
            }
            case 'admin_set_reward': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only configured Teaa~ owners may change reward settings.' }
                });
                break;
              }
              const shopConfig = this.tokenRepo.updateShopConfig(payload.actorId, {
                dailyRewardAmount: payload.dailyRewardAmount,
                dailyCooldownHours: payload.dailyCooldownHours,
                listeningRewardAmount: payload.listeningRewardAmount,
                listeningCooldownSeconds: payload.listeningCooldownSeconds,
                listeningDailyCap: payload.listeningDailyCap,
                globalShopEnabled: payload.globalShopEnabled
              });
              this.securityRepo.recordAudit(
                payload.actorId,
                'token_rewards_updated',
                'shop_config',
                JSON.stringify({
                  daily: shopConfig.dailyRewardAmount,
                  listening: shopConfig.listeningRewardAmount,
                  globalShop: shopConfig.globalShopEnabled
                })
              );
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, shopConfig }
              });
              break;
            }
            case 'admin_stats': {
              const stats = this.tokenRepo.getEconomyStats();
              const shopConfig = this.tokenRepo.getShopConfig();
              const purchases = this.tokenRepo.listPurchases(undefined, 15);
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, stats, shopConfig, purchases }
              });
              break;
            }
            case 'admin_revoke_sub': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only configured Teaa~ owners may revoke subscriptions.' }
                });
                break;
              }
              const r1 = this.noPrefixRepo.revokeAccess(payload.guildId, payload.targetUserId);
              const r2 = this.noPrefixRepo.revokeAccess('*', payload.targetUserId);
              const removed = r1 || r2;
              this.securityRepo.recordAudit(
                payload.actorId,
                'token_sub_revoked',
                `${payload.guildId}:${payload.targetUserId}`,
                removed ? 'revoked' : 'not_found'
              );
              if (r1) {
                enqueueNpRevokedNotification({
                  notificationRepo: this.notificationRepo,
                  guildId: payload.guildId,
                  guildName: this.resolveGuildName(payload.guildId),
                  userId: payload.targetUserId,
                  revokedBy: payload.actorId,
                  onEnqueue: (record) => this.dispatchDmNotification(record)
                });
              }
              if (r2) {
                enqueueNpRevokedNotification({
                  notificationRepo: this.notificationRepo,
                  guildId: '*',
                  guildName: null,
                  userId: payload.targetUserId,
                  revokedBy: payload.actorId,
                  onEnqueue: (record) => this.dispatchDmNotification(record)
                });
              }
              const grants = this.noPrefixRepo.listGrants();
              this.broadcastNoPrefixGrants();
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, grants, reason: removed ? 'revoked' : 'not_found' }
              });
              break;
            }
            case 'admin_inspect_user': {
              const wallet = this.tokenRepo.getWallet(payload.targetUserId);
              const activeGrant = this.noPrefixRepo.getEffectiveGrant(payload.guildId, payload.targetUserId);
              const transactions = this.tokenRepo.listTransactions(payload.targetUserId, 15);
              const purchases = this.tokenRepo.listPurchases(payload.targetUserId, 15);
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: { ok: true, wallet, activeGrant, transactions, purchases }
              });
              break;
            }
            case 'admin_grant_lifetime': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: {
                    ok: false,
                    error: 'Only configured Teaa~ owners (`DISCORD_OWNER_IDS`) may grant lifetime no-prefix access.'
                  }
                });
                break;
              }
              const res = this.tokenRepo.adminGrantLifetimeSubscription({
                actorId: payload.actorId,
                guildId: payload.guildId,
                targetUserId: payload.targetUserId,
                targetUsername: payload.targetUsername,
                scope: payload.scope,
                note: payload.note
              });
              this.securityRepo.recordAudit(
                payload.actorId,
                'owner_lifetime_granted',
                `${payload.scope}:${payload.targetUserId}`,
                `Granted permanent lifetime no-prefix access`
              );
              enqueueNpGrantedNotification({
                notificationRepo: this.notificationRepo,
                grant: res.grant,
                guildName: this.resolveGuildName(payload.guildId),
                grantedBy: payload.actorId,
                onEnqueue: (record) => this.dispatchDmNotification(record)
              });
              const grants = this.noPrefixRepo.listGrants();
              this.broadcastNoPrefixGrants();
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: true,
                  wallet: res.wallet,
                  activeGrant: res.grant,
                  grants
                }
              });
              break;
            }
            case 'send_transfer': {
              const transfer = this.tokenRepo.transferTokens({
                fromUserId: payload.fromUserId,
                fromUsername: payload.fromUsername,
                toUserId: payload.toUserId,
                toUsername: payload.toUsername,
                guildId: payload.guildId,
                amount: payload.amount,
                reason: payload.reason
              });
              if (transfer.ok && transfer.senderWallet && transfer.recipientWallet) {
                this.securityRepo.recordAudit(
                  payload.fromUserId,
                  'token_transfer',
                  payload.toUserId,
                  `Amount=${payload.amount}; Ref=${transfer.referenceId}`
                );
                const gName = payload.guildName || this.resolveGuildName(payload.guildId);
                const sentDm = this.notificationRepo.enqueueOrSchedule({
                  dedupeKey: `dm:${transfer.referenceId}:out`,
                  userId: payload.fromUserId,
                  guildId: payload.guildId,
                  category: 'economy',
                  eventType: 'economy_transfer_sent',
                  mandatory: false,
                  payload: {
                    guildName: gName,
                    amount: payload.amount,
                    balanceAfter: transfer.senderWallet.balance,
                    counterpartyId: payload.toUserId,
                    counterpartyName: payload.toUsername ?? null,
                    reason: payload.reason ?? null,
                    referenceId: transfer.referenceId ?? null
                  }
                });
                if (sentDm.inserted) this.dispatchDmNotification(sentDm.record);

                const recvDm = this.notificationRepo.enqueueOrSchedule({
                  dedupeKey: `dm:${transfer.referenceId}:in`,
                  userId: payload.toUserId,
                  guildId: payload.guildId,
                  category: 'economy',
                  eventType: 'economy_transfer_received',
                  mandatory: false,
                  payload: {
                    guildName: gName,
                    amount: payload.amount,
                    balanceAfter: transfer.recipientWallet.balance,
                    counterpartyId: payload.fromUserId,
                    counterpartyName: payload.fromUsername ?? null,
                    reason: payload.reason ?? null,
                    referenceId: transfer.referenceId ?? null
                  }
                });
                if (recvDm.inserted) this.dispatchDmNotification(recvDm.record);
              }
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: transfer.ok,
                  error: transfer.error,
                  wallet: transfer.senderWallet ?? null,
                  recipientWallet: transfer.recipientWallet ?? null,
                  referenceId: transfer.referenceId ?? null
                }
              });
              break;
            }
            case 'refund_tx': {
              if (!this.config.discord.ownerIds.includes(payload.actorId)) {
                this.send({
                  type: 'bot_token_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only configured Teaa~ owners may issue token refunds.' }
                });
                break;
              }
              const refunded = this.tokenRepo.refundTransaction({
                actorId: payload.actorId,
                targetUserId: payload.targetUserId,
                targetUsername: payload.targetUsername,
                guildId: payload.guildId,
                amount: payload.amount,
                referenceTxId: payload.referenceTxId,
                reason: payload.reason
              });
              if (refunded.ok && refunded.wallet) {
                this.securityRepo.recordAudit(
                  payload.actorId,
                  'token_refund',
                  payload.targetUserId,
                  `Amount=${payload.amount}; Ref=${refunded.referenceId}`
                );
                const refDm = this.notificationRepo.enqueueOrSchedule({
                  dedupeKey: `dm:${refunded.referenceId}`,
                  userId: payload.targetUserId,
                  guildId: payload.guildId,
                  category: 'economy',
                  eventType: 'economy_refund',
                  mandatory: false,
                  payload: {
                    guildName: this.resolveGuildName(payload.guildId),
                    amount: payload.amount,
                    balanceAfter: refunded.wallet.balance,
                    actorId: payload.actorId,
                    reason: payload.reason ?? 'Transaction refund / reversal',
                    referenceId: refunded.referenceId ?? null
                  }
                });
                if (refDm.inserted) this.dispatchDmNotification(refDm.record);
              }
              this.send({
                type: 'bot_token_result',
                requestId: msg.requestId,
                payload: {
                  ok: refunded.ok,
                  error: refunded.error,
                  wallet: refunded.wallet ?? null,
                  referenceId: refunded.referenceId ?? null
                }
              });
              break;
            }
          }
        } catch (err) {
          this.send({
            type: 'bot_token_result',
            requestId: msg.requestId,
            payload: { ok: false, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_moderation_result': {
        const pending = this.pendingModerations.get(msg.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingModerations.delete(msg.requestId);
        pending.resolve({
          ok: msg.payload.ok,
          action: msg.payload.action,
          targetUserId: msg.payload.targetUserId,
          error: msg.payload.error
        });
        break;
      }

      case 'bot_expansion_result': {
        const pending = this.pendingExpansions.get(msg.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingExpansions.delete(msg.requestId);
        pending.resolve(msg.payload);
        break;
      }

      case 'bot_library_op': {
        const payload = msg.payload;
        try {
          switch (payload.action) {
            case 'fav_toggle': {
              const existing = this.libraryRepo
                .listFavourites(payload.userId)
                .some((t) => t.id === payload.track.id);
              let favourites: Track[];
              if (existing) {
                this.libraryRepo.removeFavourite(payload.userId, payload.track.id);
                favourites = this.libraryRepo.listFavourites(payload.userId);
              } else {
                favourites = this.libraryRepo.addFavourite(payload.userId, payload.track);
              }
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, added: !existing, deleted: existing, favourites }
              });
              break;
            }
            case 'fav_list': {
              const favourites = this.libraryRepo.listFavourites(payload.userId);
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, favourites }
              });
              break;
            }
            case 'history_list': {
              const history = this.libraryRepo.listHistory(payload.limit);
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, history }
              });
              break;
            }
            case 'playlist_create': {
              const created = this.libraryRepo.createPlaylist(
                { name: payload.name, description: '', scope: payload.scope, guildId: payload.guildId },
                payload.userId
              );
              const full = this.libraryRepo.getPlaylist(created.id);
              this.securityRepo.recordAudit(payload.userId, 'playlist_create', created.id, created.name);
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, playlist: full }
              });
              break;
            }
            case 'playlist_list': {
              const playlists = this.libraryRepo.listPlaylists();
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, playlists }
              });
              break;
            }
            case 'playlist_view': {
              const match = this.findPlaylistByNameOrId(payload.nameOrId);
              if (!match) {
                this.send({
                  type: 'bot_library_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: `Playlist "${payload.nameOrId}" not found.` }
                });
                break;
              }
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, playlist: match }
              });
              break;
            }
            case 'playlist_save_queue': {
              const session = this.playback.getSession(payload.guildId);
              const allTracks = [
                ...(session.currentTrack ? [session.currentTrack] : []),
                ...session.queue
              ];
              if (allTracks.length === 0) {
                this.send({
                  type: 'bot_library_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Nothing is currently playing or queued to save.' }
                });
                break;
              }
              let target = this.findPlaylistByNameOrId(payload.nameOrId);
              if (!target) {
                const created = this.libraryRepo.createPlaylist(
                  {
                    name: payload.nameOrId.slice(0, 80),
                    description: 'Saved from active Teaa~ queue',
                    scope: 'personal',
                    guildId: payload.guildId
                  },
                  payload.userId
                );
                target = this.libraryRepo.getPlaylist(created.id)!;
              }
              for (const tr of allTracks) {
                target = this.libraryRepo.addTrackToPlaylist(target.id, tr) ?? target;
              }
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: true, loadedCount: allTracks.length, playlist: target }
              });
              break;
            }
            case 'playlist_load': {
              const match = this.findPlaylistByNameOrId(payload.nameOrId);
              if (!match) {
                this.send({
                  type: 'bot_library_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: `Playlist "${payload.nameOrId}" not found.` }
                });
                break;
              }
              let latest = this.playback.getSession(payload.guildId);
              for (const tr of match.tracks) {
                latest = await this.playback.execute({
                  action: 'enqueue',
                  guildId: payload.guildId,
                  track: { ...tr, requesterId: payload.userId }
                });
              }
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: {
                  ok: true,
                  loadedCount: match.tracks.length,
                  playlist: match,
                  session: latest
                }
              });
              break;
            }
            case 'playlist_delete': {
              const match = this.findPlaylistByNameOrId(payload.nameOrId);
              if (!match) {
                this.send({
                  type: 'bot_library_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: `Playlist "${payload.nameOrId}" not found.` }
                });
                break;
              }
              const deleted = this.libraryRepo.deletePlaylist(match.id);
              if (deleted) {
                this.securityRepo.recordAudit(payload.userId, 'playlist_delete', match.id, match.name);
              }
              this.send({
                type: 'bot_library_result',
                requestId: msg.requestId,
                payload: { ok: deleted, deleted }
              });
              break;
            }
          }
        } catch (err) {
          this.send({
            type: 'bot_library_result',
            requestId: msg.requestId,
            payload: { ok: false, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_expansion_op': {
        const payload = msg.payload;
        try {
          switch (payload.action) {
            case 'settings_get': {
              const settings = this.expansionRepo.getSettings(payload.guildId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, settings }
              });
              break;
            }
            case 'settings_update': {
              this.serverRepo.ensureServer(payload.guildId, payload.guildId);
              const patch = { ...payload.patch };
              if (typeof patch.welcomeGifUrl === 'string') {
                patch.welcomeGifUrl = await resolveWelcomeGifUrlForSave(patch.welcomeGifUrl);
              }
              const settings = this.expansionRepo.updateSettings(payload.guildId, patch);
              this.broadcastExpansionSettings(payload.guildId, settings);
              this.securityRepo.recordAudit(
                'discord',
                'expansion_settings_updated',
                payload.guildId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, settings }
              });
              break;
            }
            case 'mod_record': {
              const modCase = this.expansionRepo.recordModCase({
                guildId: payload.guildId,
                action: payload.modAction,
                targetId: payload.targetId,
                targetTag: payload.targetTag ?? null,
                moderatorId: payload.moderatorId,
                moderatorTag: payload.moderatorTag ?? null,
                reason: payload.reason ?? null,
                durationMs: payload.durationMs ?? null,
                channelId: payload.channelId ?? null
              });
              this.securityRepo.recordAudit(
                payload.moderatorId,
                `mod_${payload.modAction}`,
                `${payload.guildId}:${payload.targetId}`,
                payload.reason ?? undefined
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, modCase }
              });
              break;
            }
            case 'mod_warnings_list': {
              const modCases = this.expansionRepo.listWarnings(payload.guildId, payload.targetId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, modCases }
              });
              break;
            }
            case 'mod_warnings_clear': {
              const clearedCount = this.expansionRepo.clearWarnings(payload.guildId, payload.targetId);
              this.securityRepo.recordAudit(
                payload.moderatorId,
                'mod_warnings_cleared',
                `${payload.guildId}:${payload.targetId}`,
                `Cleared ${clearedCount} active warning(s)`
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, clearedCount }
              });
              break;
            }
            case 'mod_logs_list': {
              const modCases = this.expansionRepo.listModLogs(
                payload.guildId,
                payload.targetId ?? null,
                payload.limit
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, modCases }
              });
              break;
            }
            case 'afk_set': {
              const afk = this.expansionRepo.setAfk(
                payload.guildId,
                payload.userId,
                payload.username ?? null,
                payload.reason
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, afkList: [afk] }
              });
              break;
            }
            case 'afk_clear': {
              const cleared = this.expansionRepo.clearAfk(payload.guildId, payload.userId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, afkList: cleared ? [cleared] : [] }
              });
              break;
            }
            case 'afk_get_many': {
              const afkList = this.expansionRepo.getAfkForUsers(payload.guildId, payload.userIds);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, afkList }
              });
              break;
            }
            case 'giveaway_create': {
              const giveaway = this.expansionRepo.createGiveaway({
                guildId: payload.guildId,
                channelId: payload.channelId,
                prize: payload.prize,
                description: payload.description ?? null,
                winnerCount: payload.winnerCount,
                hostId: payload.hostId,
                endsAt: payload.endsAt
              });
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, giveaway }
              });
              break;
            }
            case 'giveaway_set_message': {
              const giveaway = this.expansionRepo.setGiveawayMessageId(
                payload.giveawayId,
                payload.messageId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: Boolean(giveaway), giveaway }
              });
              break;
            }
            case 'giveaway_toggle_entry': {
              const res = this.expansionRepo.toggleGiveawayEntry(payload.giveawayId, payload.userId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: Boolean(res.giveaway), entered: res.entered, giveaway: res.giveaway }
              });
              break;
            }
            case 'giveaway_end': {
              const giveaway = this.expansionRepo.endGiveaway(payload.giveawayId, payload.reroll);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(giveaway),
                  giveaway,
                  error: giveaway ? undefined : 'Giveaway not found.'
                }
              });
              break;
            }
            case 'giveaway_get': {
              const giveaway = this.expansionRepo.getGiveaway(payload.giveawayId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(giveaway),
                  giveaway,
                  error: giveaway ? undefined : 'Giveaway not found.'
                }
              });
              break;
            }
            case 'giveaway_list_due': {
              const giveaways = this.expansionRepo.listDueGiveaways(payload.nowIso);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, giveaways }
              });
              break;
            }
            case 'poll_create': {
              const poll = this.expansionRepo.createPoll(payload);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, poll }
              });
              break;
            }
            case 'poll_set_message': {
              const poll = this.expansionRepo.setPollMessageId(payload.pollId, payload.messageId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: Boolean(poll), poll }
              });
              break;
            }
            case 'poll_vote': {
              const poll = this.expansionRepo.votePoll(
                payload.pollId,
                payload.userId,
                payload.optionIndex
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(poll),
                  poll,
                  error: poll ? undefined : 'Poll is closed or unavailable.'
                }
              });
              break;
            }
            case 'poll_close': {
              const current = this.expansionRepo.getPoll(payload.pollId);
              if (!current) {
                this.send({
                  type: 'bot_expansion_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Poll not found.' }
                });
                break;
              }
              if (!payload.force && current.creatorId !== payload.actorId) {
                this.send({
                  type: 'bot_expansion_result',
                  requestId: msg.requestId,
                  payload: { ok: false, error: 'Only the poll creator or a moderator can close this poll.' }
                });
                break;
              }
              const poll = this.expansionRepo.closePoll(payload.pollId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, poll }
              });
              break;
            }
            case 'temp_vc_register': {
              const tempVc = this.expansionRepo.registerTempVc(payload);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, tempVc }
              });
              break;
            }
            case 'temp_vc_transfer': {
              const tempVc = this.expansionRepo.transferTempVc(
                payload.guildId,
                payload.channelId,
                payload.newOwnerId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(tempVc),
                  tempVc,
                  error: tempVc ? undefined : 'Temporary voice channel record not found.'
                }
              });
              break;
            }
            case 'temp_vc_unregister': {
              const removed = this.expansionRepo.unregisterTempVc(payload.channelId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, removed }
              });
              break;
            }
            case 'temp_vc_list': {
              const tempVcs = this.expansionRepo.listTempVcs(payload.guildId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, tempVcs }
              });
              break;
            }
            case 'xp_award': {
              const res = this.expansionRepo.awardMessageXp({
                guildId: payload.guildId,
                userId: payload.userId,
                username: payload.username,
                amount: payload.amount,
                messageHash: payload.messageHash
              });
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: true,
                  memberLevel: res.memberLevel,
                  xpAwarded: res.xpAwarded,
                  leveledUp: res.leveledUp
                }
              });
              break;
            }
            case 'xp_get': {
              const res = this.expansionRepo.getMemberRank(payload.guildId, payload.userId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, memberLevel: res.memberLevel, rank: res.rank }
              });
              break;
            }
            case 'xp_leaderboard': {
              const xpLeaderboard = this.expansionRepo.getXpLeaderboard(
                payload.guildId,
                payload.limit
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, xpLeaderboard }
              });
              break;
            }
            case 'rep_give': {
              const res = this.expansionRepo.giveReputation({
                guildId: payload.guildId,
                fromUserId: payload.fromUserId,
                toUserId: payload.toUserId,
                toUsername: payload.toUsername,
                note: payload.note
              });
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: res.ok,
                  error: res.error,
                  memberLevel: res.memberLevel ?? null,
                  nextRepAt: res.nextRepAt ?? null
                }
              });
              break;
            }
            case 'rr_create': {
              const reactionPanel = this.expansionRepo.createReactionPanel(payload);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, reactionPanel }
              });
              break;
            }
            case 'rr_set_message': {
              const reactionPanel = this.expansionRepo.setReactionPanelMessageId(
                payload.panelId,
                payload.messageId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: Boolean(reactionPanel), reactionPanel }
              });
              break;
            }
            case 'rr_add_item': {
              const reactionPanel = this.expansionRepo.addReactionRoleItem(payload);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(reactionPanel),
                  reactionPanel,
                  error: reactionPanel ? undefined : 'Reaction role panel not found.'
                }
              });
              break;
            }
            case 'rr_remove_item': {
              const reactionPanel = this.expansionRepo.removeReactionRoleItem(
                payload.panelId,
                payload.roleId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(reactionPanel),
                  reactionPanel,
                  error: reactionPanel ? undefined : 'Reaction role panel not found.'
                }
              });
              break;
            }
            case 'rr_delete': {
              const removed = this.expansionRepo.deleteReactionPanel(
                payload.guildId,
                payload.panelId
              );
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: removed, removed, error: removed ? undefined : 'Panel not found.' }
              });
              break;
            }
            case 'rr_list': {
              const reactionPanels = this.expansionRepo.listReactionPanels(payload.guildId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, reactionPanels }
              });
              break;
            }
            case 'rr_get': {
              const reactionPanel = this.expansionRepo.getReactionPanel(payload.panelId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: {
                  ok: Boolean(reactionPanel),
                  reactionPanel,
                  error: reactionPanel ? undefined : 'Reaction role panel not found.'
                }
              });
              break;
            }
            case 'alias_set': {
              const alias = this.expansionRepo.setAlias(payload);
              const aliases = this.expansionRepo.listAliases(payload.guildId);
              this.broadcastGuildAliases(payload.guildId, aliases);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, alias, aliases }
              });
              break;
            }
            case 'alias_delete': {
              const removed = this.expansionRepo.deleteAlias(payload.guildId, payload.aliasName);
              const aliases = this.expansionRepo.listAliases(payload.guildId);
              this.broadcastGuildAliases(payload.guildId, aliases);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: removed, removed, aliases, error: removed ? undefined : 'Alias not found.' }
              });
              break;
            }
            case 'alias_list': {
              const aliases = this.expansionRepo.listAliases(payload.guildId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, aliases }
              });
              break;
            }
            case 'confession_create': {
              const confession = this.expansionRepo.createConfession(payload);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true, confession }
              });
              break;
            }
            case 'confession_set_message': {
              this.expansionRepo.setConfessionMessageId(payload.confessionId, payload.messageId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: true }
              });
              break;
            }
            case 'confession_report': {
              const confession = this.expansionRepo.reportConfession(payload.confessionId);
              this.send({
                type: 'bot_expansion_result',
                requestId: msg.requestId,
                payload: { ok: Boolean(confession), confession }
              });
              break;
            }
          }
        } catch (err) {
          this.send({
            type: 'bot_expansion_result',
            requestId: msg.requestId,
            payload: { ok: false, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }

      case 'bot_notification_op': {
        const payload = msg.payload;
        try {
          switch (payload.action) {
            case 'enqueue': {
              const res = this.notificationRepo.enqueueOrSchedule({
                dedupeKey: payload.dedupeKey ?? null,
                userId: payload.userId,
                guildId: payload.guildId ?? null,
                category: payload.category,
                eventType: payload.eventType,
                mandatory: payload.mandatory,
                payload: payload.payload,
                deliverAt: payload.deliverAt,
                maxAttempts: payload.maxAttempts
              });
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, inserted: res.inserted, notification: res.record }
              });
              break;
            }
            case 'record_delivery': {
              const res = this.notificationRepo.recordDelivery({
                dedupeKey: payload.dedupeKey ?? null,
                userId: payload.userId,
                guildId: payload.guildId ?? null,
                category: payload.category,
                eventType: payload.eventType,
                mandatory: payload.mandatory,
                payload: payload.payload,
                status: payload.status,
                discordErrorCode: payload.discordErrorCode ?? null,
                lastError: payload.lastError ?? null,
                deliveredAt: payload.deliveredAt ?? null
              });
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, inserted: res.inserted, notification: res.record }
              });
              break;
            }
            case 'poll_due': {
              const notifications = this.notificationRepo.pollDue(payload.nowIso, payload.limit);
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, notifications }
              });
              break;
            }
            case 'mark_result': {
              const updated = this.notificationRepo.markResult({
                id: payload.id,
                status: payload.status,
                attempts: payload.attempts,
                nextRetryAt: payload.nextRetryAt ?? null,
                discordErrorCode: payload.discordErrorCode ?? null,
                lastError: payload.lastError ?? null,
                deliveredAt: payload.deliveredAt ?? null
              });
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, notification: updated }
              });
              break;
            }
            case 'cancel_dedupe_prefix': {
              const canceledCount = this.notificationRepo.cancelByDedupePrefix(payload.prefix);
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, canceledCount }
              });
              break;
            }
            case 'get_prefs': {
              const preferences = this.notificationRepo.getPreferences(payload.userId);
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, preferences }
              });
              break;
            }
            case 'set_prefs': {
              const preferences = this.notificationRepo.updatePreferences(payload.userId, payload.patch);
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, preferences }
              });
              break;
            }
            case 'list_history': {
              const notifications = this.notificationRepo.listUserHistory(payload.userId, payload.limit);
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, notifications }
              });
              break;
            }
            case 'stats': {
              const summary = this.notificationRepo.getSummary();
              this.send({
                type: 'bot_notification_result',
                requestId: msg.requestId,
                payload: { ok: true, summary }
              });
              break;
            }
          }
        } catch (err) {
          this.send({
            type: 'bot_notification_result',
            requestId: msg.requestId,
            payload: { ok: false, error: sanitizeErrorMessage(err) }
          });
        }
        break;
      }
    }
  }

  private findPlaylistByNameOrId(nameOrId: string) {
    const byId = this.libraryRepo.getPlaylist(nameOrId);
    if (byId) return byId;
    const lowered = nameOrId.trim().toLowerCase();
    const match = this.libraryRepo
      .listPlaylists()
      .find((p) => p.name.toLowerCase() === lowered);
    return match ? this.libraryRepo.getPlaylist(match.id) : null;
  }

  broadcastGuildPrefix(guildId: string, prefix: string): void {
    this.send({
      type: 'guild_prefix_sync',
      payload: { guildId, prefix }
    });
  }

  broadcastNoPrefixGrants(): void {
    this.send({
      type: 'no_prefix_grants_sync',
      payload: { grants: this.noPrefixRepo.listGrants() }
    });
  }

  broadcastApprovedUsers(): void {
    this.send({
      type: 'approved_users_sync',
      payload: { approvedUsers: this.approvedUserRepo.listUsers() }
    });
  }

  getEffectiveOwnerIds(): string[] {
    const secondaryIds = this.adminMgmtRepo?.listSecondaryOwners().map((s: { userId: string }) => s.userId) ?? [];
    return Array.from(new Set([...this.config.discord.ownerIds, ...secondaryIds]));
  }

  broadcastSecondaryOwners(): void {
    this.send({
      type: 'secondary_owners_sync',
      payload: { ownerIds: this.getEffectiveOwnerIds() }
    });
  }

  sendModerationAction(payload: {
    action: 'warn' | 'timeout' | 'kick' | 'ban' | 'unban' | 'lock_channel' | 'unlock_channel' | 'slowmode';
    guildId: string;
    targetUserId?: string;
    channelId?: string;
    durationMinutes?: number;
    seconds?: number;
    reason?: string;
  }): Promise<{ ok: boolean; action: string; targetUserId?: string; error?: string }> {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingModerations.delete(requestId);
        resolve({ ok: false, action: payload.action, error: 'Bot moderation action timed out.' });
      }, 5000);

      this.pendingModerations.set(requestId, { resolve, timer });
      this.send({
        type: 'bot_moderation_action',
        requestId,
        payload
      });
    });
  }

  broadcastGuildDjRole(guildId: string, djRoleId: string | null, djOnlyPlayback?: boolean): void {
    this.send({
      type: 'guild_dj_role_sync',
      payload: { guildId, djRoleId, djOnlyPlayback }
    });
  }

  broadcastExpansionSettings(
    guildId: string,
    settings: ReturnType<ExpansionRepository['getSettings']>
  ): void {
    this.send({
      type: 'expansion_settings_sync',
      payload: { guildId, settings }
    });
  }

  broadcastGuildAliases(
    guildId: string,
    aliases: ReturnType<ExpansionRepository['listAliases']>
  ): void {
    this.send({
      type: 'guild_aliases_sync',
      payload: { guildId, aliases }
    });
  }

  dispatchDmNotification(notification: ReturnType<NotificationRepository['enqueueOrSchedule']>['record']): void {
    this.send({
      type: 'dm_notification_dispatch',
      payload: { notification }
    });
  }

  private sendDirective(payload: Extract<BotBridgeOutbound, { type: 'audio_directive' }>['payload']): void {
    this.send({ type: 'audio_directive', payload });
  }

  private send(message: BotBridgeOutbound): void {
    if (this.socket && this.socket.readyState === 1) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private rejectAllPendingSearches(error: Error): void {
    for (const [id, entry] of this.pendingSearches.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pendingSearches.delete(id);
    }
    for (const [id, entry] of this.pendingAutoplays.entries()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
      this.pendingAutoplays.delete(id);
    }
  }
}
