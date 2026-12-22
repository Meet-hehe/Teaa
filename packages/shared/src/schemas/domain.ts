import { z } from 'zod';

export const ProviderIdSchema = z.enum([
  'local',
  'direct_stream',
  'soundcloud',
  'youtube',
  'bandcamp',
  'spotify_metadata'
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ProviderCapabilitySchema = z.enum([
  'search',
  'stream',
  'playlist',
  'metadata_only'
]);
export type ProviderCapability = z.infer<typeof ProviderCapabilitySchema>;

export const ProviderStatusSchema = z.object({
  id: ProviderIdSchema,
  name: z.string(),
  category: z.enum(['local', 'stream', 'platform', 'metadata']),
  configured: z.boolean(),
  available: z.boolean(),
  reason: z.string(),
  capabilities: z.array(ProviderCapabilitySchema)
});
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

export const TrackSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(300),
  artist: z.string().min(1).max(200),
  album: z.string().max(200).optional(),
  durationMs: z.number().int().min(0),
  artworkUrl: z.string().url().optional(),
  sourceUrl: z.string().optional(),
  streamUri: z.string().optional(),
  provider: ProviderIdSchema,
  isStream: z.boolean().default(false),
  requesterId: z.string().optional(),
  requesterName: z.string().optional(),
  requesterAvatarUrl: z.string().url().optional(),
  addedAt: z.string().optional(),
  queueItemId: z.string().optional()
});
export type Track = z.infer<typeof TrackSchema>;

export const RepeatModeSchema = z.enum(['off', 'track', 'queue']);
export type RepeatMode = z.infer<typeof RepeatModeSchema>;

export const PlaybackStatusSchema = z.enum([
  'idle',
  'playing',
  'paused',
  'buffering',
  'error'
]);
export type PlaybackStatus = z.infer<typeof PlaybackStatusSchema>;

export const VoiceConnectionStateSchema = z.object({
  connected: z.boolean(),
  guildId: z.string().optional(),
  guildName: z.string().optional(),
  channelId: z.string().optional(),
  channelName: z.string().optional(),
  listenerCount: z.number().int().min(0).default(0)
});
export type VoiceConnectionState = z.infer<typeof VoiceConnectionStateSchema>;

export const PlaybackSessionStateSchema = z.object({
  guildId: z.string().min(1),
  guildName: z.string().min(1),
  status: PlaybackStatusSchema,
  currentTrack: TrackSchema.nullable(),
  queue: z.array(TrackSchema),
  history: z.array(TrackSchema),
  positionMs: z.number().int().min(0),
  volume: z.number().int().min(0).max(150),
  repeatMode: RepeatModeSchema,
  shuffle: z.boolean(),
  autoplay: z.boolean(),
  eqPreset: z.enum(['studio', 'bass', 'vocal', 'treble', 'flat']).optional().default('studio'),
  voice: VoiceConnectionStateSchema,
  provider: ProviderIdSchema.nullable(),
  audioEngineConnected: z.boolean(),
  lastError: z.string().nullable(),
  updatedAt: z.string()
});
export type PlaybackSessionState = z.infer<typeof PlaybackSessionStateSchema>;

export const PlaybackCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('pause'), guildId: z.string().optional() }),
  z.object({ action: z.literal('resume'), guildId: z.string().optional() }),
  z.object({ action: z.literal('toggle_pause'), guildId: z.string().optional() }),
  z.object({ action: z.literal('skip'), guildId: z.string().optional() }),
  z.object({ action: z.literal('previous'), guildId: z.string().optional() }),
  z.object({ action: z.literal('stop'), guildId: z.string().optional() }),
  z.object({ action: z.literal('replay'), guildId: z.string().optional() }),
  z.object({
    action: z.literal('seek'),
    guildId: z.string().optional(),
    positionMs: z.number().int().min(0)
  }),
  z.object({
    action: z.literal('volume'),
    guildId: z.string().optional(),
    volume: z.number().int().min(0).max(150)
  }),
  z.object({
    action: z.literal('repeat'),
    guildId: z.string().optional(),
    mode: RepeatModeSchema
  }),
  z.object({
    action: z.literal('shuffle'),
    guildId: z.string().optional(),
    enabled: z.boolean().optional()
  }),
  z.object({
    action: z.literal('autoplay'),
    guildId: z.string().optional(),
    enabled: z.boolean()
  }),
  z.object({
    action: z.literal('eq'),
    guildId: z.string().optional(),
    preset: z.enum(['studio', 'bass', 'vocal', 'treble', 'flat'])
  }),
  z.object({
    action: z.literal('enqueue'),
    guildId: z.string().optional(),
    track: TrackSchema
  }),
  z.object({
    action: z.literal('play_next'),
    guildId: z.string().optional(),
    track: TrackSchema
  }),
  z.object({
    action: z.literal('remove'),
    guildId: z.string().optional(),
    index: z.number().int().min(0)
  }),
  z.object({
    action: z.literal('move'),
    guildId: z.string().optional(),
    fromIndex: z.number().int().min(0),
    toIndex: z.number().int().min(0)
  }),
  z.object({
    action: z.literal('jump'),
    guildId: z.string().optional(),
    index: z.number().int().min(0)
  }),
  z.object({
    action: z.literal('clear'),
    guildId: z.string().optional()
  }),
  z.object({
    action: z.literal('disconnect'),
    guildId: z.string().optional(),
    reason: z.string().optional()
  })
]);
export type PlaybackCommand = z.infer<typeof PlaybackCommandSchema>;

export const PlaylistCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(''),
  scope: z.enum(['personal', 'server']).default('personal'),
  guildId: z.string().optional()
});
export type PlaylistCreateInput = z.infer<typeof PlaylistCreateSchema>;

export const PlaylistSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  scope: z.enum(['personal', 'server']),
  ownerId: z.string(),
  guildId: z.string().nullable(),
  trackCount: z.number().int().min(0),
  totalDurationMs: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type Playlist = z.infer<typeof PlaylistSchema>;

export const PlaylistWithTracksSchema = PlaylistSchema.extend({
  tracks: z.array(TrackSchema)
});
export type PlaylistWithTracks = z.infer<typeof PlaylistWithTracksSchema>;

export const DEFAULT_COMMAND_PREFIX = '$';
export const MAX_CUSTOM_PREFIX_LENGTH = 8;

/**
 * Validates a custom server command prefix, rejecting whitespace, empty inputs,
 * Discord slash/mention triggers (`/`, `@`, `#`, `<`, `` ` ``, `\`), excessively long strings,
 * and bare word prefixes without punctuation that would trigger accidentally on normal chat.
 */
export function validateCustomPrefix(
  raw: string
): { ok: true; prefix: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, reason: 'Prefix cannot be empty.' };
  }
  if (/\s/.test(raw)) {
    return { ok: false, reason: 'Prefix cannot contain spaces or whitespace.' };
  }
  if (raw.length > MAX_CUSTOM_PREFIX_LENGTH) {
    return {
      ok: false,
      reason: `Prefix is too long (${raw.length} characters). Maximum length is ${MAX_CUSTOM_PREFIX_LENGTH} characters.`
    };
  }
  if (/^[/\\@#<`]/.test(raw) || /[`\\<>@/\u0000-\u001f\u007f]/.test(raw)) {
    return {
      ok: false,
      reason: 'Prefix cannot contain slashes (`/`), mentions (`@`, `#`, `<`), backticks, or control characters.'
    };
  }
  if (!/^[a-zA-Z0-9!$?.,~%^&*_+\-=>:;]{1,8}$/.test(raw)) {
    return {
      ok: false,
      reason: 'Prefix contains unsupported characters. Use standard letters, digits, or symbols like `!`, `.`, `?`, `s!`, or `music!`.'
    };
  }
  if (!/[!$?.,~%^&*_+\-=>:;]/.test(raw)) {
    return {
      ok: false,
      reason: 'Include at least one symbol (such as `!`, `.`, `?`, or `$`) so normal words do not trigger commands accidentally.'
    };
  }
  return { ok: true, prefix: raw };
}

export const ServerSettingsSchema = z.object({
  guildId: z.string().min(1),
  guildName: z.string().min(1),
  defaultVolume: z.number().int().min(0).max(150).default(80),
  autoplayEnabled: z.boolean().default(false),
  alwaysOn247: z.boolean().default(false),
  idleTimeoutSeconds: z.number().int().min(30).max(86400).default(300),
  djRoleId: z.string().nullable().default(null),
  djOnlyPlayback: z.boolean().default(false),
  commandPrefix: z.string().min(1).max(MAX_CUSTOM_PREFIX_LENGTH).default(DEFAULT_COMMAND_PREFIX),
  updatedAt: z.string()
});
export type ServerSettings = z.infer<typeof ServerSettingsSchema>;

export const ServerSettingsUpdateSchema = z.object({
  defaultVolume: z.number().int().min(0).max(150).optional(),
  autoplayEnabled: z.boolean().optional(),
  alwaysOn247: z.boolean().optional(),
  idleTimeoutSeconds: z.number().int().min(30).max(86400).optional(),
  djRoleId: z.string().nullable().optional(),
  djOnlyPlayback: z.boolean().optional(),
  commandPrefix: z
    .string()
    .min(1)
    .max(MAX_CUSTOM_PREFIX_LENGTH)
    .refine((val) => validateCustomPrefix(val).ok, {
      message: 'Invalid command prefix.'
    })
    .optional()
});
export type ServerSettingsUpdate = z.infer<typeof ServerSettingsUpdateSchema>;

export const HostLeaseSchema = z.object({
  hostId: z.string(),
  hostName: z.string(),
  pid: z.number().int(),
  status: z.enum(['active', 'released', 'expired']),
  acquiredAt: z.string(),
  lastHeartbeatAt: z.string(),
  expiresAt: z.string()
});
export type HostLease = z.infer<typeof HostLeaseSchema>;

export const AuditLogEntrySchema = z.object({
  id: z.number().int(),
  actorId: z.string(),
  action: z.string(),
  target: z.string().nullable(),
  details: z.string().nullable(),
  createdAt: z.string()
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const ListeningHistoryItemSchema = z.object({
  id: z.number().int(),
  guildId: z.string(),
  trackId: z.string(),
  title: z.string(),
  artist: z.string(),
  provider: ProviderIdSchema,
  durationMs: z.number().int().min(0),
  artworkUrl: z.string().nullable(),
  requesterId: z.string().nullable(),
  playedAt: z.string()
});
export type ListeningHistoryItem = z.infer<typeof ListeningHistoryItemSchema>;

export const HealthResponseSchema = z.object({
  status: z.enum(['healthy', 'degraded']),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string(),
  database: z.object({
    connected: z.boolean(),
    migrationVersion: z.number().int().min(0),
    path: z.string()
  }),
  host: z.object({
    currentHostId: z.string(),
    currentHostName: z.string(),
    leaseActive: z.boolean(),
    activeLease: HostLeaseSchema.nullable()
  }),
  discord: z.object({
    configured: z.boolean(),
    connected: z.boolean(),
    status: z.enum(['online', 'offline', 'connecting', 'not_configured'])
  }),
  lavalink: z.object({
    configured: z.boolean(),
    connected: z.boolean(),
    status: z.enum(['online', 'offline', 'connecting', 'not_configured'])
  }),
  providers: z.array(ProviderStatusSchema)
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const AnalyticsResponseSchema = z.object({
  totalTracksPlayed: z.number().int().min(0),
  totalListeningMs: z.number().int().min(0),
  uniqueArtists: z.number().int().min(0),
  topTracks: z.array(
    z.object({
      title: z.string(),
      artist: z.string(),
      provider: ProviderIdSchema,
      playCount: z.number().int().min(1)
    })
  ),
  topArtists: z.array(
    z.object({
      artist: z.string(),
      playCount: z.number().int().min(1)
    })
  ),
  recentActivity: z.array(
    z.object({
      id: z.number().int(),
      eventType: z.string(),
      summary: z.string(),
      createdAt: z.string()
    })
  )
});
export type AnalyticsResponse = z.infer<typeof AnalyticsResponseSchema>;

export const WsServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('connected'),
    timestamp: z.string(),
    payload: z.object({
      session: PlaybackSessionStateSchema,
      health: HealthResponseSchema
    })
  }),
  z.object({
    type: z.literal('playback_state'),
    timestamp: z.string(),
    payload: PlaybackSessionStateSchema
  }),
  z.object({
    type: z.literal('health_updated'),
    timestamp: z.string(),
    payload: HealthResponseSchema
  }),
  z.object({
    type: z.literal('error'),
    timestamp: z.string(),
    payload: z.object({
      message: z.string()
    })
  })
]);
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;

export type PermissionLevel = 'PUBLIC' | 'DJ' | 'SERVER_ADMIN' | 'BOT_OWNER';

export type UserRole = 'owner' | 'server_admin' | 'dj' | 'approved' | 'public' | 'denied';

export interface PermissionContext {
  userId: string;
  guildId?: string;
  userRoleIds?: string[];
  ownerIds: string[];
  allowedUserIds?: string[];
  allowedGuildIds: string[];
  djRoleId?: string | null;
  djOnlyPlayback?: boolean;
  isServerAdmin?: boolean;
}

export interface PermissionDecision {
  allowed: boolean;
  role: UserRole;
  level?: PermissionLevel;
  reason: string;
}

export const VoiceBanSchema = z.object({
  id: z.number().int(),
  guildId: z.string().min(1),
  channelId: z.string().min(1),
  userId: z.string().min(1),
  username: z.string().nullable().default(null),
  moderatorId: z.string().min(1),
  reason: z.string().nullable().default(null),
  createdAt: z.string()
});
export type VoiceBan = z.infer<typeof VoiceBanSchema>;

export const ReminderSchema = z.object({
  id: z.number().int(),
  guildId: z.string().nullable(),
  channelId: z.string().min(1),
  userId: z.string().min(1),
  message: z.string().min(1).max(400),
  dueAt: z.string(),
  createdAt: z.string()
});
export type Reminder = z.infer<typeof ReminderSchema>;

export const ShopSubscriptionDurationKeySchema = z.enum(['1m', '3m', '5m']);
export type ShopSubscriptionDurationKey = z.infer<typeof ShopSubscriptionDurationKeySchema>;

export const SHOP_PURCHASABLE_TIERS: readonly ShopSubscriptionDurationKey[] = [
  '1m',
  '3m',
  '5m'
] as const;

export const SubscriptionDurationKeySchema = z.enum(['1m', '3m', '5m', 'lifetime']);
export type SubscriptionDurationKey = z.infer<typeof SubscriptionDurationKeySchema>;

export const SubscriptionScopeSchema = z.enum(['guild', 'global']);
export type SubscriptionScope = z.infer<typeof SubscriptionScopeSchema>;

export const SUBSCRIPTION_TIER_LABELS: Record<SubscriptionDurationKey, string> = {
  '1m': '1 Month',
  '3m': '3 Months',
  '5m': '5 Months',
  lifetime: 'Lifetime'
};

/**
 * Adds exact UTC calendar months for `1m` / `3m` / `5m` subscriptions with day-of-month clamping,
 * extending from `max(now, currentExpiresAt)` so active subscriptions never lose remaining time.
 */
export function computeSubscriptionExpiryIso(
  durationKey: SubscriptionDurationKey,
  currentExpiresAtIso?: string | null,
  now = new Date()
): string | null {
  if (durationKey === 'lifetime') return null;

  const months = durationKey === '1m' ? 1 : durationKey === '3m' ? 3 : 5;
  const currentExpiryMs = currentExpiresAtIso ? Date.parse(currentExpiresAtIso) : NaN;
  const baseMs =
    Number.isFinite(currentExpiryMs) && currentExpiryMs > now.getTime()
      ? currentExpiryMs
      : now.getTime();
  const base = new Date(baseMs);
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();
  const hours = base.getUTCHours();
  const mins = base.getUTCMinutes();
  const secs = base.getUTCSeconds();
  const ms = base.getUTCMilliseconds();

  const targetMonthZero = month + months;
  const targetYear = year + Math.floor(targetMonthZero / 12);
  const targetMonth = ((targetMonthZero % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, mins, secs, ms)).toISOString();
}

export const NoPrefixGrantSchema = z.object({
  id: z.number().int(),
  guildId: z.string().min(1),
  userId: z.string().min(1),
  username: z.string().nullable().default(null),
  grantedBy: z.string().min(1),
  note: z.string().nullable().default(null),
  durationKey: z.enum(['permanent', '1m', '3m', '5m', 'lifetime']).default('permanent'),
  expiresAt: z.string().nullable().default(null),
  source: z.enum(['owner_grant', 'token_shop', 'admin']).default('owner_grant'),
  createdAt: z.string()
});
export type NoPrefixGrant = z.infer<typeof NoPrefixGrantSchema>;

export const TokenWalletSchema = z.object({
  userId: z.string().min(1),
  username: z.string().nullable().default(null),
  balance: z.number().int().min(0),
  totalEarned: z.number().int().min(0),
  totalSpent: z.number().int().min(0),
  lastDailyClaimAt: z.string().nullable(),
  dailyStreak: z.number().int().min(0),
  lastListeningRewardAt: z.string().nullable(),
  listeningDailyEarned: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type TokenWallet = z.infer<typeof TokenWalletSchema>;

export const TokenTransactionSchema = z.object({
  id: z.number().int(),
  userId: z.string().min(1),
  guildId: z.string().nullable(),
  txType: z.enum([
    'daily_claim',
    'listening_reward',
    'shop_purchase',
    'owner_grant',
    'owner_remove',
    'owner_set',
    'promo_reward',
    'refund',
    'transfer_in',
    'transfer_out'
  ]),
  amount: z.number().int(),
  balanceAfter: z.number().int().min(0),
  reason: z.string(),
  referenceId: z.string().nullable(),
  actorId: z.string().nullable(),
  createdAt: z.string()
});
export type TokenTransaction = z.infer<typeof TokenTransactionSchema>;

export const TokenShopConfigSchema = z.object({
  price1m: z.number().int().min(1).max(1_000_000).default(500),
  price3m: z.number().int().min(1).max(1_000_000).default(1300),
  price5m: z.number().int().min(1).max(1_000_000).default(2000),
  priceLifetime: z.number().int().min(1).max(5_000_000).default(5000),
  dailyRewardAmount: z.number().int().min(1).max(100_000).default(100),
  dailyCooldownHours: z.number().int().min(1).max(168).default(24),
  listeningRewardAmount: z.number().int().min(0).max(10_000).default(15),
  listeningCooldownSeconds: z.number().int().min(15).max(86_400).default(120),
  listeningDailyCap: z.number().int().min(0).max(100_000).default(300),
  globalShopEnabled: z.boolean().default(false),
  updatedAt: z.string(),
  updatedBy: z.string().nullable().default(null)
});
export type TokenShopConfig = z.infer<typeof TokenShopConfigSchema>;

export const DEFAULT_TOKEN_SHOP_CONFIG: Omit<TokenShopConfig, 'updatedAt' | 'updatedBy'> = {
  price1m: 500,
  price3m: 1300,
  price5m: 2000,
  priceLifetime: 5000,
  dailyRewardAmount: 100,
  dailyCooldownHours: 24,
  listeningRewardAmount: 15,
  listeningCooldownSeconds: 120,
  listeningDailyCap: 300,
  globalShopEnabled: false
};

export const SubscriptionPurchaseSchema = z.object({
  id: z.number().int(),
  purchaseUid: z.string(),
  userId: z.string(),
  guildId: z.string(),
  scope: SubscriptionScopeSchema,
  durationKey: SubscriptionDurationKeySchema,
  priceTokens: z.number().int().min(0),
  expiresAt: z.string().nullable(),
  createdAt: z.string()
});
export type SubscriptionPurchase = z.infer<typeof SubscriptionPurchaseSchema>;

export const TokenLeaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string(),
  username: z.string().nullable(),
  balance: z.number().int().min(0),
  totalEarned: z.number().int().min(0),
  totalSpent: z.number().int().min(0),
  subscriptionActive: z.boolean(),
  subscriptionDurationKey: z.string().nullable(),
  subscriptionExpiresAt: z.string().nullable()
});
export type TokenLeaderboardEntry = z.infer<typeof TokenLeaderboardEntrySchema>;

export const TokenEconomyStatsSchema = z.object({
  totalWallets: z.number().int().min(0),
  totalCirculatingTokens: z.number().int().min(0),
  totalEarnedAllTime: z.number().int().min(0),
  totalSpentAllTime: z.number().int().min(0),
  totalPurchases: z.number().int().min(0),
  activeSubscriptions: z.number().int().min(0)
});
export type TokenEconomyStats = z.infer<typeof TokenEconomyStatsSchema>;

export const ApprovedUserSchema = z.object({
  id: z.number().int(),
  guildId: z.string().min(1),
  userId: z.string().min(1),
  username: z.string().nullable().default(null),
  addedBy: z.string().min(1),
  note: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type ApprovedUser = z.infer<typeof ApprovedUserSchema>;
