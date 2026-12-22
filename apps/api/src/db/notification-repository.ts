import type { DatabaseSync } from 'node:sqlite';
import {
  isMandatoryNotificationCategory,
  type DmNotificationRecord,
  type NotificationCategory,
  type NotificationDeliveryStatus,
  type NotificationDeliverySummary,
  type NotificationEventType,
  type NotificationPreferences,
  type NotificationPreferencesUpdate
} from '@sonora/shared';

interface PrefRow {
  user_id: string;
  dms_enabled: number;
  economy_dms: number;
  community_dms: number;
  reaction_role_dms: number;
  updated_at: string;
}

interface NotificationRow {
  id: number;
  dedupe_key: string | null;
  user_id: string;
  guild_id: string | null;
  category: NotificationCategory;
  event_type: NotificationEventType;
  mandatory: number;
  payload_json: string;
  status: NotificationDeliveryStatus;
  attempts: number;
  max_attempts: number;
  deliver_at: string;
  next_retry_at: string | null;
  discord_error_code: number | null;
  last_error: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[\\%_]/g, '\\$&') + '%';
}

export class NotificationRepository {
  constructor(private readonly db: DatabaseSync) {}

  getPreferences(userId: string): NotificationPreferences {
    const row = this.db
      .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
      .get(userId) as unknown as PrefRow | undefined;

    if (!row) {
      return {
        userId,
        dmsEnabled: true,
        economyDms: true,
        communityDms: true,
        reactionRoleDms: false,
        updatedAt: new Date(0).toISOString()
      };
    }

    return {
      userId: row.user_id,
      dmsEnabled: Boolean(row.dms_enabled),
      economyDms: Boolean(row.economy_dms),
      communityDms: Boolean(row.community_dms),
      reactionRoleDms: Boolean(row.reaction_role_dms),
      updatedAt: row.updated_at
    };
  }

  updatePreferences(
    userId: string,
    patch: NotificationPreferencesUpdate
  ): NotificationPreferences {
    const current = this.getPreferences(userId);
    const nowIso = new Date().toISOString();
    const next: NotificationPreferences = {
      userId,
      dmsEnabled: patch.dmsEnabled ?? current.dmsEnabled,
      economyDms: patch.economyDms ?? current.economyDms,
      communityDms: patch.communityDms ?? current.communityDms,
      reactionRoleDms: patch.reactionRoleDms ?? current.reactionRoleDms,
      updatedAt: nowIso
    };

    this.db
      .prepare(
        `INSERT INTO notification_preferences (
           user_id, dms_enabled, economy_dms, community_dms, reaction_role_dms, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           dms_enabled = excluded.dms_enabled,
           economy_dms = excluded.economy_dms,
           community_dms = excluded.community_dms,
           reaction_role_dms = excluded.reaction_role_dms,
           updated_at = excluded.updated_at`
      )
      .run(
        userId,
        next.dmsEnabled ? 1 : 0,
        next.economyDms ? 1 : 0,
        next.communityDms ? 1 : 0,
        next.reactionRoleDms ? 1 : 0,
        nowIso
      );

    return this.getPreferences(userId);
  }

  enqueueOrSchedule(input: {
    dedupeKey?: string | null;
    userId: string;
    guildId?: string | null;
    category: NotificationCategory;
    eventType: NotificationEventType;
    mandatory?: boolean;
    payload: Record<string, unknown>;
    deliverAt?: string;
    maxAttempts?: number;
    nowIso?: string;
  }): { inserted: boolean; record: DmNotificationRecord } {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const deliverAt = input.deliverAt ?? nowIso;
    const isScheduledFuture = Date.parse(deliverAt) > Date.parse(nowIso) + 1000;
    const status: NotificationDeliveryStatus = isScheduledFuture ? 'scheduled' : 'pending';
    const mandatory =
      input.mandatory || isMandatoryNotificationCategory(input.category) ? 1 : 0;
    const maxAttempts = input.maxAttempts ?? 3;
    const dedupeKey = input.dedupeKey?.trim() || null;

    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO dm_notifications (
           dedupe_key, user_id, guild_id, category, event_type, mandatory,
           payload_json, status, attempts, max_attempts, deliver_at,
           next_retry_at, discord_error_code, last_error, delivered_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        dedupeKey,
        input.userId,
        input.guildId ?? null,
        input.category,
        input.eventType,
        mandatory,
        JSON.stringify(input.payload),
        status,
        maxAttempts,
        deliverAt,
        nowIso,
        nowIso
      );

    if (Number(info.changes) === 0 && dedupeKey) {
      const existing = this.db
        .prepare('SELECT * FROM dm_notifications WHERE dedupe_key = ?')
        .get(dedupeKey) as unknown as NotificationRow;
      return { inserted: false, record: this.mapRow(existing) };
    }

    const created = this.db
      .prepare('SELECT * FROM dm_notifications WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as unknown as NotificationRow;
    return { inserted: true, record: this.mapRow(created) };
  }

  recordDelivery(input: {
    dedupeKey?: string | null;
    userId: string;
    guildId?: string | null;
    category: NotificationCategory;
    eventType: NotificationEventType;
    mandatory?: boolean;
    payload: Record<string, unknown>;
    status: NotificationDeliveryStatus;
    discordErrorCode?: number | null;
    lastError?: string | null;
    deliveredAt?: string | null;
    nowIso?: string;
  }): { inserted: boolean; record: DmNotificationRecord } {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const dedupeKey = input.dedupeKey?.trim() || null;
    const mandatory =
      input.mandatory || isMandatoryNotificationCategory(input.category) ? 1 : 0;
    const deliveredAt =
      input.status === 'sent' ? input.deliveredAt ?? nowIso : input.deliveredAt ?? null;
    const attempts = input.status === 'pending' || input.status === 'scheduled' ? 0 : 1;

    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO dm_notifications (
           dedupe_key, user_id, guild_id, category, event_type, mandatory,
           payload_json, status, attempts, max_attempts, deliver_at,
           next_retry_at, discord_error_code, last_error, delivered_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 3, ?, NULL, ?, ?, ?, ?, ?)`
      )
      .run(
        dedupeKey,
        input.userId,
        input.guildId ?? null,
        input.category,
        input.eventType,
        mandatory,
        JSON.stringify(input.payload),
        input.status,
        attempts,
        nowIso,
        input.discordErrorCode ?? null,
        input.lastError ?? null,
        deliveredAt,
        nowIso,
        nowIso
      );

    if (Number(info.changes) === 0 && dedupeKey) {
      const existing = this.db
        .prepare('SELECT * FROM dm_notifications WHERE dedupe_key = ?')
        .get(dedupeKey) as unknown as NotificationRow;
      return { inserted: false, record: this.mapRow(existing) };
    }

    const row = this.db
      .prepare('SELECT * FROM dm_notifications WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as unknown as NotificationRow;
    return { inserted: true, record: this.mapRow(row) };
  }

  pollDue(nowIso = new Date().toISOString(), limit = 20): DmNotificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM dm_notifications
         WHERE (
           (status IN ('pending', 'scheduled') AND deliver_at <= ?)
           OR (status = 'failed' AND attempts < max_attempts AND (next_retry_at IS NULL OR next_retry_at <= ?))
         )
         ORDER BY deliver_at ASC, id ASC
         LIMIT ?`
      )
      .all(nowIso, nowIso, limit) as unknown as NotificationRow[];
    return rows.map((row) => this.mapRow(row));
  }

  markResult(input: {
    id: number;
    status: NotificationDeliveryStatus;
    attempts: number;
    nextRetryAt?: string | null;
    discordErrorCode?: number | null;
    lastError?: string | null;
    deliveredAt?: string | null;
    nowIso?: string;
  }): DmNotificationRecord | null {
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db
      .prepare(
        `UPDATE dm_notifications
         SET status = ?,
             attempts = ?,
             next_retry_at = ?,
             discord_error_code = ?,
             last_error = ?,
             delivered_at = COALESCE(?, delivered_at),
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.status,
        input.attempts,
        input.nextRetryAt ?? null,
        input.discordErrorCode ?? null,
        input.lastError ?? null,
        input.status === 'sent' ? input.deliveredAt ?? nowIso : null,
        nowIso,
        input.id
      );

    const row = this.db
      .prepare('SELECT * FROM dm_notifications WHERE id = ?')
      .get(input.id) as unknown as NotificationRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  cancelByDedupePrefix(prefix: string): number {
    const nowIso = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE dm_notifications
         SET status = 'canceled', updated_at = ?
         WHERE dedupe_key LIKE ? ESCAPE '\\'
           AND status IN ('pending', 'scheduled', 'failed')`
      )
      .run(nowIso, escapeLikePrefix(prefix));
    return Number(res.changes);
  }

  listUserHistory(userId: string, limit = 15): DmNotificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM dm_notifications
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(userId, limit) as unknown as NotificationRow[];
    return rows.map((row) => this.mapRow(row));
  }

  getSummary(userId?: string): NotificationDeliverySummary {
    const rows = (
      userId
        ? this.db
            .prepare(
              'SELECT status, COUNT(*) AS cnt FROM dm_notifications WHERE user_id = ? GROUP BY status'
            )
            .all(userId)
        : this.db.prepare('SELECT status, COUNT(*) AS cnt FROM dm_notifications GROUP BY status').all()
    ) as Array<{ status: NotificationDeliveryStatus; cnt: number }>;

    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.status] = Number(row.cnt ?? 0);
    }

    return {
      sent: counts.sent ?? 0,
      pending: counts.pending ?? 0,
      scheduled: counts.scheduled ?? 0,
      dmDisabled: counts.dm_disabled ?? 0,
      failed: counts.failed ?? 0,
      skippedPreference: counts.skipped_preference ?? 0
    };
  }

  private mapRow(row: NotificationRow): DmNotificationRecord {
    let payload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.payload_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }
    return {
      id: row.id,
      dedupeKey: row.dedupe_key,
      userId: row.user_id,
      guildId: row.guild_id,
      category: row.category,
      eventType: row.event_type,
      mandatory: Boolean(row.mandatory),
      payload,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      deliverAt: row.deliver_at,
      nextRetryAt: row.next_retry_at,
      discordErrorCode: row.discord_error_code,
      lastError: row.last_error,
      deliveredAt: row.delivered_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
