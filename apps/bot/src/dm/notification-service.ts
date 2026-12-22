import type { Client, User } from 'discord.js';
import {
  isMandatoryNotificationCategory,
  sanitizeErrorMessage,
  shouldDeliverNotificationForPreferences,
  type BotBridgeInbound,
  type BotBridgeOutbound,
  type DmNotificationRecord,
  type NotificationCategory,
  type NotificationDeliveryStatus,
  type NotificationEventType,
  type NotificationPreferences
} from '@sonora/shared';
import type { EmbedBrandContext } from '../embeds.js';
import { buildNotificationDmPayload } from './dm-templates.js';

export interface NotificationBridgeClient {
  isConnected(): boolean;
  notificationOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_notification_op' }>['payload']
  ): Promise<Extract<BotBridgeOutbound, { type: 'bot_notification_result' }>['payload']>;
}

export interface DmSendableTarget {
  id: string;
  bot?: boolean;
  send(payload: unknown): Promise<unknown>;
}

export interface DmDeliveryOutcome {
  status: NotificationDeliveryStatus;
  label: string;
  discordErrorCode?: number | null;
  errorMessage?: string | null;
}

const PERMANENT_DM_ERROR_CODES = new Set([50007, 10013, 10003, 50001]);

export function extractDiscordErrorCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'number' && Number.isFinite(code) ? code : null;
}

export function describeDmOutcomeForModerator(outcome: DmDeliveryOutcome): string {
  switch (outcome.status) {
    case 'sent':
      return 'Sent (`Delivered via DM`)';
    case 'dm_disabled':
      return 'Unavailable (`User has DMs disabled · Discord 50007`)';
    case 'unavailable':
      return 'Unavailable (`User could not be reached`)';
    case 'skipped_preference':
      return 'Skipped (`Disabled in user DM preferences`)';
    case 'failed':
      return outcome.errorMessage ? `Failed (\`${outcome.errorMessage.slice(0, 90)}\`)` : 'Failed';
    default:
      return outcome.status;
  }
}

function defaultPrefs(userId: string): NotificationPreferences {
  return {
    userId,
    dmsEnabled: true,
    economyDms: true,
    communityDms: true,
    reactionRoleDms: false,
    updatedAt: new Date(0).toISOString()
  };
}

/**
 * Centralized Teaa~ DM Notification Service handling user preferences,
 * Obsidian/Lavender DM rendering, Discord API error classification (50007 vs transient),
 * bounded backoff retries, deduplication, and SQLite audit persistence.
 */
export class DmNotificationService {
  constructor(
    private readonly client: Client,
    private readonly bridge: NotificationBridgeClient,
    private readonly getBrand?: () => EmbedBrandContext,
    private readonly getSupportUrl?: () => string | null,
    private readonly logWarn: (msg: string) => void = (msg) =>
      console.warn(`[Teaa~ DM] ${msg}`)
  ) {}

  async getPreferencesSafe(userId: string): Promise<NotificationPreferences> {
    if (!this.bridge.isConnected()) return defaultPrefs(userId);
    try {
      const res = await this.bridge.notificationOp({ action: 'get_prefs', userId });
      return res.preferences ?? defaultPrefs(userId);
    } catch {
      return defaultPrefs(userId);
    }
  }

  /**
   * Sends an immediate DM (for example pre-kick/pre-ban) and persists outcome in SQLite.
   * Never throws into calling command handlers.
   */
  async sendImmediateDm(params: {
    target?: DmSendableTarget | null;
    userId: string;
    guildId?: string | null;
    category: NotificationCategory;
    eventType: NotificationEventType;
    payload: Record<string, unknown>;
    mandatory?: boolean;
    dedupeKey?: string | null;
    recordInDb?: boolean;
  }): Promise<DmDeliveryOutcome> {
    const mandatory =
      params.mandatory ?? isMandatoryNotificationCategory(params.category);

    if (!mandatory) {
      const prefs = await this.getPreferencesSafe(params.userId);
      const allowed = shouldDeliverNotificationForPreferences({
        category: params.category,
        eventType: params.eventType,
        mandatory,
        prefs
      });
      if (!allowed) {
        if (params.recordInDb !== false && this.bridge.isConnected()) {
          await this.bridge
            .notificationOp({
              action: 'record_delivery',
              dedupeKey: params.dedupeKey ?? null,
              userId: params.userId,
              guildId: params.guildId ?? null,
              category: params.category,
              eventType: params.eventType,
              mandatory,
              payload: params.payload,
              status: 'skipped_preference'
            })
            .catch(() => undefined);
        }
        return {
          status: 'skipped_preference',
          label: 'Skipped (User Opt-Out)'
        };
      }
    }

    let target: DmSendableTarget | null = params.target ?? null;
    if (!target) {
      try {
        target = (await this.client.users.fetch(params.userId)) as unknown as User;
      } catch {
        target = null;
      }
    }

    if (!target || target.bot) {
      const status: NotificationDeliveryStatus = 'unavailable';
      if (params.recordInDb !== false && this.bridge.isConnected()) {
        await this.bridge
          .notificationOp({
            action: 'record_delivery',
            dedupeKey: params.dedupeKey ?? null,
            userId: params.userId,
            guildId: params.guildId ?? null,
            category: params.category,
            eventType: params.eventType,
            mandatory,
            payload: params.payload,
            status,
            lastError: target?.bot ? 'Bots cannot receive DMs' : 'User not reachable via Discord API'
          })
          .catch(() => undefined);
      }
      return { status, label: 'DM Unavailable' };
    }

    const rendered = buildNotificationDmPayload({
      eventType: params.eventType,
      payload: { ...params.payload, guildId: params.guildId ?? params.payload.guildId ?? null },
      brand: this.getBrand?.(),
      supportUrl: this.getSupportUrl?.() ?? null
    });

    const outcome = await this.attemptTargetSend(target, rendered);

    if (params.recordInDb !== false && this.bridge.isConnected()) {
      await this.bridge
        .notificationOp({
          action: 'record_delivery',
          dedupeKey: params.dedupeKey ?? null,
          userId: params.userId,
          guildId: params.guildId ?? null,
          category: params.category,
          eventType: params.eventType,
          mandatory,
          payload: params.payload,
          status: outcome.status,
          discordErrorCode: outcome.discordErrorCode ?? null,
          lastError: outcome.errorMessage ?? null,
          deliveredAt: outcome.status === 'sent' ? new Date().toISOString() : null
        })
        .catch(() => undefined);
    }

    return outcome;
  }

  /**
   * Queues or schedules a durable notification in SQLite (survives restarts).
   */
  async scheduleDurableDm(params: {
    dedupeKey?: string | null;
    userId: string;
    guildId?: string | null;
    category: NotificationCategory;
    eventType: NotificationEventType;
    payload: Record<string, unknown>;
    deliverAt: string;
    mandatory?: boolean;
  }): Promise<boolean> {
    if (!this.bridge.isConnected()) return false;
    try {
      const res = await this.bridge.notificationOp({
        action: 'enqueue',
        dedupeKey: params.dedupeKey ?? null,
        userId: params.userId,
        guildId: params.guildId ?? null,
        category: params.category,
        eventType: params.eventType,
        mandatory: params.mandatory ?? isMandatoryNotificationCategory(params.category),
        payload: params.payload,
        deliverAt: params.deliverAt,
        maxAttempts: 3
      });
      return Boolean(res.ok && res.inserted);
    } catch {
      return false;
    }
  }

  async cancelByDedupePrefix(prefix: string): Promise<number> {
    if (!this.bridge.isConnected()) return 0;
    try {
      const res = await this.bridge.notificationOp({
        action: 'cancel_dedupe_prefix',
        prefix
      });
      return res.canceledCount ?? 0;
    } catch {
      return 0;
    }
  }

  /**
   * Processes one persisted notification record (real-time bridge dispatch or scheduled recovery).
   */
  async deliverQueuedRecord(record: DmNotificationRecord): Promise<DmDeliveryOutcome> {
    const nextAttempt = record.attempts + 1;

    // Scheduled temp ban expiry also lifts the Discord guild ban if still active
    if (record.eventType === 'mod_tempban_expiry' && record.guildId) {
      const guild =
        this.client.guilds.cache.get(record.guildId) ??
        (await this.client.guilds.fetch(record.guildId).catch(() => null));
      if (guild) {
        await guild.members
          .unban(record.userId, 'Temporary ban duration expired')
          .catch(() => undefined);
      }
    }

    if (!record.mandatory && !isMandatoryNotificationCategory(record.category)) {
      const prefs = await this.getPreferencesSafe(record.userId);
      const allowed = shouldDeliverNotificationForPreferences({
        category: record.category,
        eventType: record.eventType,
        mandatory: record.mandatory,
        prefs
      });
      if (!allowed) {
        await this.markResultSafe(record.id, {
          status: 'skipped_preference',
          attempts: nextAttempt
        });
        return { status: 'skipped_preference', label: 'Skipped (User Opt-Out)' };
      }
    }

    let target: User | null = null;
    try {
      target = await this.client.users.fetch(record.userId);
    } catch (err) {
      const code = extractDiscordErrorCode(err);
      if (code && PERMANENT_DM_ERROR_CODES.has(code)) {
        await this.markResultSafe(record.id, {
          status: 'unavailable',
          attempts: nextAttempt,
          discordErrorCode: code,
          lastError: sanitizeErrorMessage(err)
        });
        return { status: 'unavailable', label: 'DM Unavailable', discordErrorCode: code };
      }
      target = null;
    }

    if (!target || target.bot) {
      const retryAt =
        nextAttempt < record.maxAttempts
          ? new Date(Date.now() + nextAttempt * 30_000).toISOString()
          : null;
      await this.markResultSafe(record.id, {
        status: target?.bot || !retryAt ? 'unavailable' : 'failed',
        attempts: nextAttempt,
        nextRetryAt: target?.bot ? null : retryAt,
        lastError: target?.bot ? 'Bots cannot receive DMs' : 'User fetch unavailable'
      });
      return { status: 'unavailable', label: 'DM Unavailable' };
    }

    const rendered = buildNotificationDmPayload({
      eventType: record.eventType,
      payload: { ...record.payload, guildId: record.guildId ?? record.payload.guildId ?? null },
      brand: this.getBrand?.(),
      supportUrl: this.getSupportUrl?.() ?? null
    });

    const outcome = await this.attemptTargetSend(target, rendered);
    const retryable = outcome.status === 'failed' && nextAttempt < record.maxAttempts;
    const backoffMs = Math.min(300_000, 30_000 * Math.pow(2, nextAttempt - 1));

    await this.markResultSafe(record.id, {
      status: outcome.status,
      attempts: nextAttempt,
      nextRetryAt: retryable ? new Date(Date.now() + backoffMs).toISOString() : null,
      discordErrorCode: outcome.discordErrorCode ?? null,
      lastError: outcome.errorMessage ?? null,
      deliveredAt: outcome.status === 'sent' ? new Date().toISOString() : null
    });

    return outcome;
  }

  private async attemptTargetSend(
    target: DmSendableTarget,
    rendered: ReturnType<typeof buildNotificationDmPayload>
  ): Promise<DmDeliveryOutcome> {
    try {
      await target.send({
        embeds: rendered.embeds,
        components: rendered.components.length > 0 ? rendered.components : undefined
      });
      return { status: 'sent', label: 'DM Sent' };
    } catch (err) {
      const code = extractDiscordErrorCode(err);
      const msg = sanitizeErrorMessage(err);
      if (code === 50007) {
        return {
          status: 'dm_disabled',
          label: 'DM Closed (50007)',
          discordErrorCode: 50007,
          errorMessage: msg
        };
      }
      if (code && PERMANENT_DM_ERROR_CODES.has(code)) {
        return {
          status: 'unavailable',
          label: `DM Unavailable (${code})`,
          discordErrorCode: code,
          errorMessage: msg
        };
      }
      this.logWarn(`Transient DM delivery failure for user ${target.id}: ${msg}`);
      return {
        status: 'failed',
        label: 'DM Failed',
        discordErrorCode: code,
        errorMessage: msg
      };
    }
  }

  private async markResultSafe(
    id: number,
    patch: {
      status: NotificationDeliveryStatus;
      attempts: number;
      nextRetryAt?: string | null;
      discordErrorCode?: number | null;
      lastError?: string | null;
      deliveredAt?: string | null;
    }
  ): Promise<void> {
    if (!this.bridge.isConnected()) return;
    await this.bridge
      .notificationOp({
        action: 'mark_result',
        id,
        status: patch.status,
        attempts: patch.attempts,
        nextRetryAt: patch.nextRetryAt ?? null,
        discordErrorCode: patch.discordErrorCode ?? null,
        lastError: patch.lastError ?? null,
        deliveredAt: patch.deliveredAt ?? null
      })
      .catch(() => undefined);
  }
}

/**
 * Periodically polls persisted `dm_notifications` for scheduled expiry reminders,
 * timeout/temp-ban expirations, and bounded retries across bot restarts.
 */
export class DmDeliveryScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  private readonly inFlightIds = new Set<number>();

  constructor(
    private readonly bridge: NotificationBridgeClient,
    private readonly service: DmNotificationService,
    private readonly logWarn: (msg: string) => void = (msg) =>
      console.warn(`[Teaa~ DM] ${msg}`)
  ) {}

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async dispatchSingle(record: DmNotificationRecord): Promise<DmDeliveryOutcome | null> {
    if (this.inFlightIds.has(record.id)) return null;
    this.inFlightIds.add(record.id);
    try {
      return await this.service.deliverQueuedRecord(record);
    } catch (err) {
      this.logWarn(`DM dispatch error #${record.id}: ${sanitizeErrorMessage(err)}`);
      return null;
    } finally {
      this.inFlightIds.delete(record.id);
    }
  }

  async tick(nowIso = new Date().toISOString()): Promise<number> {
    if (this.polling || !this.bridge.isConnected()) return 0;
    this.polling = true;
    let processed = 0;
    try {
      const res = await this.bridge.notificationOp({
        action: 'poll_due',
        nowIso,
        limit: 20
      });
      const due = res.notifications ?? [];
      for (const item of due) {
        if (this.inFlightIds.has(item.id)) continue;
        await this.dispatchSingle(item);
        processed += 1;
      }
    } catch {
      // Transient API bridge outage; retries cleanly on next tick
    } finally {
      this.polling = false;
    }
    return processed;
  }
}
