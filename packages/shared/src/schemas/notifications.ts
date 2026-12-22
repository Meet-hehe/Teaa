import { z } from 'zod';

export function isValidPublicHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /[\s<>"'`\\\u0000-\u001f\u007f]/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host.includes('.') ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.includes(':') ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const NotificationCategorySchema = z.enum([
  'moderation',
  'entitlement',
  'economy',
  'community'
]);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

export const NotificationEventTypeSchema = z.enum([
  'mod_kick',
  'mod_ban',
  'mod_tempban_expiry',
  'mod_unban',
  'mod_warn',
  'mod_timeout',
  'mod_timeout_expiry',
  'mod_untimeout',
  'mod_voice_mute',
  'mod_voice_unmute',
  'mod_voice_ban',
  'mod_voice_unban',
  'mod_voice_kick',
  'mod_role_change',
  'np_claimed',
  'np_renewed',
  'np_granted',
  'np_expiring_soon',
  'np_expired',
  'np_revoked',
  'economy_daily',
  'economy_transfer_sent',
  'economy_transfer_received',
  'economy_admin_adjust',
  'economy_refund',
  'economy_purchase_failed',
  'giveaway_won',
  'reminder_created',
  'reminder_due',
  'reaction_role',
  'rep_received',
  'temp_vc_transfer'
]);
export type NotificationEventType = z.infer<typeof NotificationEventTypeSchema>;

export const NotificationDeliveryStatusSchema = z.enum([
  'pending',
  'scheduled',
  'sent',
  'failed',
  'dm_disabled',
  'unavailable',
  'skipped_preference',
  'canceled'
]);
export type NotificationDeliveryStatus = z.infer<typeof NotificationDeliveryStatusSchema>;

export const NotificationPreferencesSchema = z.object({
  userId: z.string().min(1),
  dmsEnabled: z.boolean().default(true),
  economyDms: z.boolean().default(true),
  communityDms: z.boolean().default(true),
  reactionRoleDms: z.boolean().default(false),
  updatedAt: z.string()
});
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const NotificationPreferencesUpdateSchema = z.object({
  dmsEnabled: z.boolean().optional(),
  economyDms: z.boolean().optional(),
  communityDms: z.boolean().optional(),
  reactionRoleDms: z.boolean().optional()
});
export type NotificationPreferencesUpdate = z.infer<typeof NotificationPreferencesUpdateSchema>;

export const DmNotificationRecordSchema = z.object({
  id: z.number().int(),
  dedupeKey: z.string().nullable(),
  userId: z.string().min(1),
  guildId: z.string().nullable(),
  category: NotificationCategorySchema,
  eventType: NotificationEventTypeSchema,
  mandatory: z.boolean(),
  payload: z.record(z.string(), z.unknown()),
  status: NotificationDeliveryStatusSchema,
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  deliverAt: z.string(),
  nextRetryAt: z.string().nullable(),
  discordErrorCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type DmNotificationRecord = z.infer<typeof DmNotificationRecordSchema>;

export const NotificationDeliverySummarySchema = z.object({
  sent: z.number().int().min(0),
  pending: z.number().int().min(0),
  scheduled: z.number().int().min(0),
  dmDisabled: z.number().int().min(0),
  failed: z.number().int().min(0),
  skippedPreference: z.number().int().min(0)
});
export type NotificationDeliverySummary = z.infer<typeof NotificationDeliverySummarySchema>;

export function isMandatoryNotificationCategory(category: NotificationCategory): boolean {
  return category === 'moderation' || category === 'entitlement';
}

export function shouldDeliverNotificationForPreferences(params: {
  category: NotificationCategory;
  eventType: NotificationEventType;
  mandatory?: boolean;
  prefs: NotificationPreferences;
}): boolean {
  const effectiveMandatory =
    params.mandatory ?? isMandatoryNotificationCategory(params.category);
  if (effectiveMandatory) {
    return true;
  }
  if (!params.prefs.dmsEnabled) {
    return false;
  }
  if (params.eventType === 'reaction_role') {
    return params.prefs.reactionRoleDms;
  }
  if (params.category === 'economy') {
    return params.prefs.economyDms;
  }
  if (params.category === 'community') {
    return params.prefs.communityDms;
  }
  return true;
}
