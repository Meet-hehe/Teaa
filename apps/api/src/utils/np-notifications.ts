import type { NoPrefixGrant, SubscriptionDurationKey, SubscriptionScope } from '@sonora/shared';
import type { NotificationRepository } from '../db/notification-repository.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Computes when an expiration reminder should fire for a timed No-Prefix grant:
 * 24h before expiry (or at 25% remaining for very short grants < 24h).
 * Returns null if already expired or permanent.
 */
export function computeNpExpiryReminderIso(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!expiresAtIso) return null;
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return null;
  }
  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= ONE_DAY_MS) {
    const offset = Math.max(5_000, Math.floor(remainingMs * 0.25));
    const remindMs = Math.max(nowMs + 1_000, expiresMs - offset);
    return remindMs < expiresMs ? new Date(remindMs).toISOString() : null;
  }
  return new Date(expiresMs - ONE_DAY_MS).toISOString();
}

export function enqueueNpSubscriptionPurchasedOrRenewed(params: {
  notificationRepo: NotificationRepository;
  userId: string;
  guildId: string;
  guildName?: string | null;
  durationKey: SubscriptionDurationKey;
  scope: SubscriptionScope;
  expiresAt: string | null;
  previousExpiresAt?: string | null;
  renewed?: boolean;
  priceTokens: number;
  balanceAfter: number;
  purchaseUid: string;
  activatedAt?: string;
  onEnqueue?: (record: ReturnType<NotificationRepository['enqueueOrSchedule']>['record']) => void;
}): void {
  const scopeGuildKey = params.scope === 'global' ? '*' : params.guildId;
  // Cancel any older pending expiration reminder so renewal never sends a stale warning
  params.notificationRepo.cancelByDedupePrefix(`np_reminder:${scopeGuildKey}:${params.userId}:`);

  const eventType = params.renewed ? 'np_renewed' : 'np_claimed';
  const confirmed = params.notificationRepo.enqueueOrSchedule({
    dedupeKey: `np_purchase:${params.purchaseUid}`,
    userId: params.userId,
    guildId: params.guildId,
    category: 'entitlement',
    eventType,
    mandatory: true,
    payload: {
      guildName: params.guildName ?? null,
      scope: params.scope,
      durationKey: params.durationKey,
      activatedAt: params.activatedAt ?? new Date().toISOString(),
      expiresAt: params.expiresAt,
      previousExpiresAt: params.previousExpiresAt ?? null,
      priceTokens: params.priceTokens,
      balanceAfter: params.balanceAfter,
      purchaseUid: params.purchaseUid
    }
  });
  if (confirmed.inserted) {
    params.onEnqueue?.(confirmed.record);
  }

  const reminderAt = computeNpExpiryReminderIso(params.expiresAt);
  if (reminderAt && params.expiresAt) {
    params.notificationRepo.enqueueOrSchedule({
      dedupeKey: `np_reminder:${scopeGuildKey}:${params.userId}:${params.expiresAt}`,
      userId: params.userId,
      guildId: params.guildId,
      category: 'entitlement',
      eventType: 'np_expiring_soon',
      mandatory: true,
      deliverAt: reminderAt,
      payload: {
        guildName: params.guildName ?? null,
        scope: params.scope,
        durationKey: params.durationKey,
        expiresAt: params.expiresAt
      }
    });
  }
}

export function enqueueNpGrantedNotification(params: {
  notificationRepo: NotificationRepository;
  grant: NoPrefixGrant;
  guildName?: string | null;
  grantedBy: string;
  onEnqueue?: (record: ReturnType<NotificationRepository['enqueueOrSchedule']>['record']) => void;
}): void {
  params.notificationRepo.cancelByDedupePrefix(`np_reminder:${params.grant.guildId}:${params.grant.userId}:`);
  const scope: SubscriptionScope = params.grant.guildId === '*' ? 'global' : 'guild';
  const dedupeStamp = params.grant.expiresAt ?? params.grant.createdAt;
  const created = params.notificationRepo.enqueueOrSchedule({
    dedupeKey: `np_grant:${params.grant.guildId}:${params.grant.userId}:${dedupeStamp}:${params.grant.durationKey}`,
    userId: params.grant.userId,
    guildId: params.grant.guildId === '*' ? null : params.grant.guildId,
    category: 'entitlement',
    eventType: 'np_granted',
    mandatory: true,
    payload: {
      guildName: params.guildName ?? null,
      scope,
      durationKey: params.grant.durationKey,
      expiresAt: params.grant.expiresAt,
      grantedBy: params.grantedBy,
      note: params.grant.note,
      activatedAt: params.grant.createdAt
    }
  });
  if (created.inserted) {
    params.onEnqueue?.(created.record);
  }

  const reminderAt = computeNpExpiryReminderIso(params.grant.expiresAt);
  if (reminderAt && params.grant.expiresAt) {
    params.notificationRepo.enqueueOrSchedule({
      dedupeKey: `np_reminder:${params.grant.guildId}:${params.grant.userId}:${params.grant.expiresAt}`,
      userId: params.grant.userId,
      guildId: params.grant.guildId === '*' ? null : params.grant.guildId,
      category: 'entitlement',
      eventType: 'np_expiring_soon',
      mandatory: true,
      deliverAt: reminderAt,
      payload: {
        guildName: params.guildName ?? null,
        scope,
        durationKey: params.grant.durationKey,
        expiresAt: params.grant.expiresAt
      }
    });
  }
}

export function enqueueNpRevokedNotification(params: {
  notificationRepo: NotificationRepository;
  guildId: string;
  guildName?: string | null;
  userId: string;
  revokedBy: string;
  reason?: string | null;
  onEnqueue?: (record: ReturnType<NotificationRepository['enqueueOrSchedule']>['record']) => void;
}): void {
  params.notificationRepo.cancelByDedupePrefix(`np_reminder:${params.guildId}:${params.userId}:`);
  const scope: SubscriptionScope = params.guildId === '*' ? 'global' : 'guild';
  const created = params.notificationRepo.enqueueOrSchedule({
    userId: params.userId,
    guildId: params.guildId === '*' ? null : params.guildId,
    category: 'entitlement',
    eventType: 'np_revoked',
    mandatory: true,
    payload: {
      guildName: params.guildName ?? null,
      scope,
      revokedBy: params.revokedBy,
      reason: params.reason?.trim() || null
    }
  });
  if (created.inserted) {
    params.onEnqueue?.(created.record);
  }
}

export function enqueueNpExpiredNotifications(params: {
  notificationRepo: NotificationRepository;
  expiredGrants: NoPrefixGrant[];
  resolveGuildName?: (guildId: string) => string | null;
  onEnqueue?: (record: ReturnType<NotificationRepository['enqueueOrSchedule']>['record']) => void;
}): void {
  for (const grant of params.expiredGrants) {
    const scope: SubscriptionScope = grant.guildId === '*' ? 'global' : 'guild';
    const guildName =
      grant.guildId === '*' ? null : params.resolveGuildName?.(grant.guildId) ?? null;
    const expiryKey = grant.expiresAt ?? grant.createdAt;
    const res = params.notificationRepo.enqueueOrSchedule({
      dedupeKey: `np_expired:${grant.guildId}:${grant.userId}:${expiryKey}`,
      userId: grant.userId,
      guildId: grant.guildId === '*' ? null : grant.guildId,
      category: 'entitlement',
      eventType: 'np_expired',
      mandatory: true,
      payload: {
        guildName,
        scope,
        durationKey: grant.durationKey,
        expiredAt: grant.expiresAt
      }
    });
    if (res.inserted) {
      params.onEnqueue?.(res.record);
    }
  }
}
