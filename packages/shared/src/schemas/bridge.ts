import { z } from 'zod';
import {
  AfkStatusSchema,
  ConfessionSummarySchema,
  CustomAliasSchema,
  GiveawaySchema,
  MemberLevelSchema,
  ModActionTypeSchema,
  ModCaseSchema,
  PersistentPollSchema,
  ReactionRolePanelSchema,
  ServerExpansionSettingsSchema,
  ServerExpansionSettingsUpdateSchema,
  TempVoiceChannelSchema
} from './expansion.js';
import {
  DmNotificationRecordSchema,
  NotificationCategorySchema,
  NotificationDeliveryStatusSchema,
  NotificationDeliverySummarySchema,
  NotificationEventTypeSchema,
  NotificationPreferencesSchema,
  NotificationPreferencesUpdateSchema
} from './notifications.js';
import {
  ApprovedUserSchema,
  ListeningHistoryItemSchema,
  NoPrefixGrantSchema,
  PlaybackCommandSchema,
  PlaybackSessionStateSchema,
  PlaylistSchema,
  PlaylistWithTracksSchema,
  ProviderIdSchema,
  ReminderSchema,
  SubscriptionDurationKeySchema,
  SubscriptionPurchaseSchema,
  SubscriptionScopeSchema,
  TokenEconomyStatsSchema,
  TokenLeaderboardEntrySchema,
  TokenShopConfigSchema,
  TokenTransactionSchema,
  TokenWalletSchema,
  TrackSchema,
  VoiceBanSchema,
  VoiceConnectionStateSchema
} from './domain.js';

export const BotStatusSnapshotSchema = z.object({
  discordConnected: z.boolean(),
  discordTag: z.string().nullable().default(null),
  lavalinkConnected: z.boolean(),
  lavalinkNodeId: z.string().nullable().default(null),
  enabledSources: z.array(z.string()).default([]),
  guilds: z
    .array(
      z.object({
        guildId: z.string(),
        guildName: z.string()
      })
    )
    .default([])
});
export type BotStatusSnapshot = z.infer<typeof BotStatusSnapshotSchema>;

export const BotBridgeInboundSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('bot_status'),
    payload: BotStatusSnapshotSchema
  }),
  z.object({
    type: z.literal('bot_voice_update'),
    payload: z.object({
      guildId: z.string(),
      guildName: z.string(),
      voice: VoiceConnectionStateSchema
    })
  }),
  z.object({
    type: z.literal('bot_position_update'),
    payload: z.object({
      guildId: z.string(),
      positionMs: z.number().int().min(0)
    })
  }),
  z.object({
    type: z.literal('bot_track_ended'),
    payload: z.object({
      guildId: z.string(),
      reason: z.string()
    })
  }),
  z.object({
    type: z.literal('bot_track_error'),
    payload: z.object({
      guildId: z.string(),
      message: z.string()
    })
  }),
  z.object({
    type: z.literal('bot_command'),
    requestId: z.string(),
    payload: z.object({
      userId: z.string(),
      guildId: z.string(),
      guildName: z.string().optional(),
      userRoleIds: z.array(z.string()).default([]),
      isServerAdmin: z.boolean().default(false),
      command: PlaybackCommandSchema
    })
  }),
  z.object({
    type: z.literal('bot_get_session'),
    requestId: z.string(),
    payload: z.object({
      guildId: z.string(),
      guildName: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_search_response'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      tracks: z.array(TrackSchema),
      message: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_autoplay_response'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      track: TrackSchema.nullable(),
      message: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_voice_ban_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('ban'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().default(null),
        moderatorId: z.string().min(1),
        reason: z.string().max(250).nullable().default(null)
      }),
      z.object({
        action: z.literal('unban'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        userId: z.string().min(1),
        moderatorId: z.string().min(1)
      }),
      z.object({
        action: z.literal('list'),
        guildId: z.string().min(1),
        channelId: z.string().min(1)
      })
    ])
  }),
  z.object({
    type: z.literal('bot_reminder_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('create'),
        guildId: z.string().nullable().default(null),
        channelId: z.string().min(1),
        userId: z.string().min(1),
        message: z.string().min(1).max(400),
        dueAt: z.string().min(1)
      }),
      z.object({
        action: z.literal('list_user'),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('poll_due'),
        nowIso: z.string().min(1),
        limit: z.number().int().min(1).max(50).default(20)
      }),
      z.object({
        action: z.literal('mark_delivered'),
        reminderIds: z.array(z.number().int()).min(1).max(50),
        deliveredAt: z.string().min(1)
      })
    ])
  }),
  z.object({
    type: z.literal('bot_prefix_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('get'),
        guildId: z.string().min(1),
        guildName: z.string().optional()
      }),
      z.object({
        action: z.literal('set'),
        guildId: z.string().min(1),
        guildName: z.string().min(1),
        actorId: z.string().min(1),
        prefix: z.string().min(1).max(8)
      }),
      z.object({
        action: z.literal('reset'),
        guildId: z.string().min(1),
        guildName: z.string().min(1),
        actorId: z.string().min(1)
      }),
      z.object({
        action: z.literal('list_all')
      })
    ])
  }),
  z.object({
    type: z.literal('bot_noprefix_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('grant'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().default(null),
        grantedBy: z.string().min(1),
        note: z.string().max(200).nullable().default(null),
        durationKey: z.enum(['permanent', '1m', '3m', '5m', 'lifetime']).optional(),
        expiresAt: z.string().nullable().optional(),
        source: z.enum(['owner_grant', 'token_shop', 'admin']).optional()
      }),
      z.object({
        action: z.literal('revoke'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        revokedBy: z.string().min(1)
      }),
      z.object({
        action: z.literal('list'),
        guildId: z.string().min(1).optional()
      }),
      z.object({
        action: z.literal('check'),
        guildId: z.string().min(1),
        userId: z.string().min(1)
      })
    ])
  }),
  z.object({
    type: z.literal('bot_access_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('add'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().default(null),
        addedBy: z.string().min(1),
        note: z.string().max(200).nullable().default(null)
      }),
      z.object({
        action: z.literal('remove'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        removedBy: z.string().min(1)
      }),
      z.object({
        action: z.literal('list'),
        guildId: z.string().min(1).optional()
      }),
      z.object({
        action: z.literal('check'),
        guildId: z.string().min(1),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('admin_add'),
        userId: z.string().min(1),
        username: z.string().nullable().default(null),
        addedBy: z.string().min(1),
        note: z.string().max(200).nullable().default(null)
      }),
      z.object({
        action: z.literal('admin_remove'),
        userId: z.string().min(1),
        removedBy: z.string().min(1)
      }),
      z.object({
        action: z.literal('admin_list')
      })
    ])
  }),
  z.object({
    type: z.literal('bot_token_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('wallet'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('daily'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('listening_reward'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional(),
        trackId: z.string().min(1),
        trackTitle: z.string().min(1).max(200),
        trackDurationMs: z.number().int().min(0),
        listenedMs: z.number().int().min(0),
        sessionPlayKey: z.string().min(1).max(120)
      }),
      z.object({
        action: z.literal('leaderboard'),
        guildId: z.string().min(1),
        limit: z.number().int().min(1).max(25).default(10)
      }),
      z.object({
        action: z.literal('history'),
        userId: z.string().min(1),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      z.object({
        action: z.literal('shop_info'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('purchase_subscription'),
        purchaseUid: z.string().min(6).max(80),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional(),
        durationKey: SubscriptionDurationKeySchema,
        scope: SubscriptionScopeSchema.default('guild'),
        isOwnerActor: z.boolean().default(false)
      }),
      z.object({
        action: z.literal('admin_grant'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1),
        targetUsername: z.string().nullable().optional(),
        amount: z.number().int().min(1).max(1_000_000),
        reason: z.string().max(200).optional()
      }),
      z.object({
        action: z.literal('admin_remove'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1),
        amount: z.number().int().min(1).max(1_000_000),
        reason: z.string().max(200).optional()
      }),
      z.object({
        action: z.literal('admin_set'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1),
        targetUsername: z.string().nullable().optional(),
        amount: z.number().int().min(0).max(5_000_000),
        reason: z.string().max(200).optional()
      }),
      z.object({
        action: z.literal('admin_set_price'),
        actorId: z.string().min(1),
        durationKey: SubscriptionDurationKeySchema,
        price: z.number().int().min(1).max(5_000_000)
      }),
      z.object({
        action: z.literal('admin_set_reward'),
        actorId: z.string().min(1),
        dailyRewardAmount: z.number().int().min(1).max(100_000).optional(),
        dailyCooldownHours: z.number().int().min(1).max(168).optional(),
        listeningRewardAmount: z.number().int().min(0).max(10_000).optional(),
        listeningCooldownSeconds: z.number().int().min(15).max(86_400).optional(),
        listeningDailyCap: z.number().int().min(0).max(100_000).optional(),
        globalShopEnabled: z.boolean().optional()
      }),
      z.object({
        action: z.literal('admin_stats'),
        guildId: z.string().min(1).optional()
      }),
      z.object({
        action: z.literal('admin_revoke_sub'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1)
      }),
      z.object({
        action: z.literal('admin_inspect_user'),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1)
      }),
      z.object({
        action: z.literal('admin_grant_lifetime'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1),
        targetUsername: z.string().nullable().optional(),
        scope: SubscriptionScopeSchema.default('guild'),
        note: z.string().max(200).optional()
      }),
      z.object({
        action: z.literal('server_logs_setup'),
        guildId: z.string().min(1),
        existingMappings: z.record(z.string(), z.string()).optional()
      }),
      z.object({
        action: z.literal('send_transfer'),
        guildId: z.string().min(1),
        guildName: z.string().optional(),
        fromUserId: z.string().min(1),
        fromUsername: z.string().nullable().optional(),
        toUserId: z.string().min(1),
        toUsername: z.string().nullable().optional(),
        amount: z.number().int().min(1).max(1_000_000),
        reason: z.string().max(200).optional()
      }),
      z.object({
        action: z.literal('refund_tx'),
        actorId: z.string().min(1),
        guildId: z.string().min(1),
        targetUserId: z.string().min(1),
        targetUsername: z.string().nullable().optional(),
        amount: z.number().int().min(1).max(1_000_000),
        referenceTxId: z.string().min(1).max(80).optional(),
        reason: z.string().max(200).optional()
      })
    ])
  }),
  z.object({
    type: z.literal('bot_library_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('fav_toggle'),
        userId: z.string().min(1),
        track: TrackSchema
      }),
      z.object({
        action: z.literal('fav_list'),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('history_list'),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      z.object({
        action: z.literal('playlist_create'),
        userId: z.string().min(1),
        guildId: z.string().min(1),
        name: z.string().min(1).max(80),
        scope: z.enum(['personal', 'server']).default('personal')
      }),
      z.object({
        action: z.literal('playlist_list'),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('playlist_view'),
        nameOrId: z.string().min(1)
      }),
      z.object({
        action: z.literal('playlist_save_queue'),
        userId: z.string().min(1),
        guildId: z.string().min(1),
        nameOrId: z.string().min(1)
      }),
      z.object({
        action: z.literal('playlist_load'),
        userId: z.string().min(1),
        guildId: z.string().min(1),
        nameOrId: z.string().min(1)
      }),
      z.object({
        action: z.literal('playlist_delete'),
        userId: z.string().min(1),
        nameOrId: z.string().min(1)
      })
    ])
  }),
  z.object({
    type: z.literal('bot_expansion_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({ action: z.literal('settings_get'), guildId: z.string().min(1) }),
      z.object({
        action: z.literal('settings_update'),
        guildId: z.string().min(1),
        patch: ServerExpansionSettingsUpdateSchema
      }),
      z.object({
        action: z.literal('mod_record'),
        guildId: z.string().min(1),
        modAction: ModActionTypeSchema,
        targetId: z.string().min(1),
        targetTag: z.string().nullable().optional(),
        moderatorId: z.string().min(1),
        moderatorTag: z.string().nullable().optional(),
        reason: z.string().nullable().optional(),
        durationMs: z.number().int().nullable().optional(),
        channelId: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('mod_warnings_list'),
        guildId: z.string().min(1),
        targetId: z.string().min(1)
      }),
      z.object({
        action: z.literal('mod_warnings_clear'),
        guildId: z.string().min(1),
        targetId: z.string().min(1),
        moderatorId: z.string().min(1)
      }),
      z.object({
        action: z.literal('mod_logs_list'),
        guildId: z.string().min(1),
        targetId: z.string().nullable().optional(),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      z.object({
        action: z.literal('afk_set'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional(),
        reason: z.string().min(1).max(200)
      }),
      z.object({
        action: z.literal('afk_clear'),
        guildId: z.string().min(1),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('afk_get_many'),
        guildId: z.string().min(1),
        userIds: z.array(z.string().min(1)).max(20)
      }),
      z.object({
        action: z.literal('giveaway_create'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        prize: z.string().min(1).max(200),
        description: z.string().max(400).nullable().optional(),
        winnerCount: z.number().int().min(1).max(20),
        hostId: z.string().min(1),
        endsAt: z.string().min(1)
      }),
      z.object({
        action: z.literal('giveaway_set_message'),
        giveawayId: z.string().min(1),
        messageId: z.string().min(1)
      }),
      z.object({
        action: z.literal('giveaway_toggle_entry'),
        giveawayId: z.string().min(1),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('giveaway_end'),
        giveawayId: z.string().min(1),
        reroll: z.boolean().default(false)
      }),
      z.object({
        action: z.literal('giveaway_get'),
        giveawayId: z.string().min(1)
      }),
      z.object({
        action: z.literal('giveaway_list_due'),
        nowIso: z.string().min(1)
      }),
      z.object({
        action: z.literal('poll_create'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        messageId: z.string().nullable().optional(),
        question: z.string().min(1).max(256),
        options: z.array(z.string().min(1).max(100)).min(2).max(5),
        creatorId: z.string().min(1)
      }),
      z.object({
        action: z.literal('poll_set_message'),
        pollId: z.string().min(1),
        messageId: z.string().min(1)
      }),
      z.object({
        action: z.literal('poll_vote'),
        pollId: z.string().min(1),
        userId: z.string().min(1),
        optionIndex: z.number().int().min(0).max(4)
      }),
      z.object({
        action: z.literal('poll_close'),
        pollId: z.string().min(1),
        actorId: z.string().min(1),
        force: z.boolean().default(false)
      }),
      z.object({
        action: z.literal('temp_vc_register'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        ownerId: z.string().min(1),
        lobbyChannelId: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('temp_vc_transfer'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        newOwnerId: z.string().min(1)
      }),
      z.object({
        action: z.literal('temp_vc_unregister'),
        channelId: z.string().min(1)
      }),
      z.object({
        action: z.literal('temp_vc_list'),
        guildId: z.string().min(1).optional()
      }),
      z.object({
        action: z.literal('xp_award'),
        guildId: z.string().min(1),
        userId: z.string().min(1),
        username: z.string().nullable().optional(),
        amount: z.number().int().min(1).max(500),
        messageHash: z.string().min(1)
      }),
      z.object({
        action: z.literal('xp_get'),
        guildId: z.string().min(1),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('xp_leaderboard'),
        guildId: z.string().min(1),
        limit: z.number().int().min(1).max(25).default(10)
      }),
      z.object({
        action: z.literal('rep_give'),
        guildId: z.string().min(1),
        fromUserId: z.string().min(1),
        toUserId: z.string().min(1),
        toUsername: z.string().nullable().optional(),
        note: z.string().max(200).nullable().optional()
      }),
      z.object({
        action: z.literal('rr_create'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        title: z.string().min(1).max(150),
        description: z.string().min(1).max(1500),
        mode: z.enum(['buttons', 'select']).default('buttons'),
        createdBy: z.string().min(1)
      }),
      z.object({
        action: z.literal('rr_set_message'),
        panelId: z.string().min(1),
        messageId: z.string().min(1)
      }),
      z.object({
        action: z.literal('rr_add_item'),
        panelId: z.string().min(1),
        roleId: z.string().min(1),
        roleName: z.string().nullable().optional(),
        label: z.string().min(1).max(80),
        emoji: z.string().max(64).nullable().optional(),
        style: z.enum(['primary', 'secondary', 'success', 'danger']).default('secondary')
      }),
      z.object({
        action: z.literal('rr_remove_item'),
        panelId: z.string().min(1),
        roleId: z.string().min(1)
      }),
      z.object({
        action: z.literal('rr_delete'),
        guildId: z.string().min(1),
        panelId: z.string().min(1)
      }),
      z.object({
        action: z.literal('rr_list'),
        guildId: z.string().min(1)
      }),
      z.object({
        action: z.literal('rr_get'),
        panelId: z.string().min(1)
      }),
      z.object({
        action: z.literal('alias_set'),
        guildId: z.string().min(1),
        aliasName: z.string().min(1).max(32),
        targetCommand: z.string().min(1).max(100),
        createdBy: z.string().min(1)
      }),
      z.object({
        action: z.literal('alias_delete'),
        guildId: z.string().min(1),
        aliasName: z.string().min(1).max(32)
      }),
      z.object({
        action: z.literal('alias_list'),
        guildId: z.string().min(1)
      }),
      z.object({
        action: z.literal('confession_create'),
        guildId: z.string().min(1),
        channelId: z.string().min(1),
        authorId: z.string().min(1),
        content: z.string().min(1).max(1800)
      }),
      z.object({
        action: z.literal('confession_set_message'),
        confessionId: z.number().int(),
        messageId: z.string().min(1)
      }),
      z.object({
        action: z.literal('confession_report'),
        confessionId: z.number().int()
      })
    ])
  }),
  z.object({
    type: z.literal('bot_notification_op'),
    requestId: z.string(),
    payload: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('enqueue'),
        dedupeKey: z.string().max(200).nullable().optional(),
        userId: z.string().min(1),
        guildId: z.string().nullable().optional(),
        category: NotificationCategorySchema,
        eventType: NotificationEventTypeSchema,
        mandatory: z.boolean().default(false),
        payload: z.record(z.string(), z.unknown()),
        deliverAt: z.string().optional(),
        maxAttempts: z.number().int().min(1).max(5).default(3)
      }),
      z.object({
        action: z.literal('record_delivery'),
        dedupeKey: z.string().max(200).nullable().optional(),
        userId: z.string().min(1),
        guildId: z.string().nullable().optional(),
        category: NotificationCategorySchema,
        eventType: NotificationEventTypeSchema,
        mandatory: z.boolean().default(false),
        payload: z.record(z.string(), z.unknown()),
        status: NotificationDeliveryStatusSchema,
        discordErrorCode: z.number().int().nullable().optional(),
        lastError: z.string().max(400).nullable().optional(),
        deliveredAt: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('poll_due'),
        nowIso: z.string().min(1),
        limit: z.number().int().min(1).max(50).default(20)
      }),
      z.object({
        action: z.literal('mark_result'),
        id: z.number().int(),
        status: NotificationDeliveryStatusSchema,
        attempts: z.number().int().min(0),
        nextRetryAt: z.string().nullable().optional(),
        discordErrorCode: z.number().int().nullable().optional(),
        lastError: z.string().max(400).nullable().optional(),
        deliveredAt: z.string().nullable().optional()
      }),
      z.object({
        action: z.literal('cancel_dedupe_prefix'),
        prefix: z.string().min(1).max(160)
      }),
      z.object({
        action: z.literal('get_prefs'),
        userId: z.string().min(1)
      }),
      z.object({
        action: z.literal('set_prefs'),
        userId: z.string().min(1),
        patch: NotificationPreferencesUpdateSchema
      }),
      z.object({
        action: z.literal('list_history'),
        userId: z.string().min(1),
        limit: z.number().int().min(1).max(30).default(15)
      }),
      z.object({
        action: z.literal('stats')
      })
    ])
  }),
  z.object({
    type: z.literal('bot_moderation_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      action: z.enum(['warn', 'timeout', 'kick', 'ban', 'unban', 'lock_channel', 'unlock_channel', 'slowmode']),
      targetUserId: z.string().optional(),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_expansion_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      settings: ServerExpansionSettingsSchema.nullable().optional(),
      setup: z.object({
        ok: z.boolean(),
        categoryId: z.string(),
        createdChannels: z.array(z.object({ eventType: z.string(), channelId: z.string(), channelName: z.string() })),
        reusedChannels: z.array(z.object({ eventType: z.string(), channelId: z.string(), channelName: z.string() })),
        failedChannels: z.array(z.object({ eventType: z.string(), reason: z.string() })),
        error: z.string().optional()
      }).optional()
    })
  })
]);
export type BotBridgeInbound = z.infer<typeof BotBridgeInboundSchema>;

export const BotBridgeOutboundSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('bridge_welcome'),
    payload: z.object({
      hostId: z.string(),
      sessions: z.array(PlaybackSessionStateSchema),
      guildPrefixes: z.record(z.string(), z.string()).default({}),
      noPrefixGrants: z.array(NoPrefixGrantSchema).default([]),
      approvedUsers: z.array(ApprovedUserSchema).default([]),
      guildDjRoles: z.record(z.string(), z.string().nullable()).default({}),
      guildDjOnlyPlayback: z.record(z.string(), z.boolean()).default({}),
      expansionSettings: z.record(z.string(), ServerExpansionSettingsSchema).default({}),
      guildAliases: z.record(z.string(), z.array(CustomAliasSchema)).default({}),
      ownerProtection: z
        .object({
          enabled: z.boolean(),
          overrides: z.record(z.string(), z.boolean())
        })
        .optional()
    })
  }),
  z.object({
    type: z.literal('bot_command_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      session: PlaybackSessionStateSchema.optional(),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_expansion_op'),
    requestId: z.string(),
    payload: z.object({
      action: z.string(),
      guildId: z.string(),
      existingMappings: z.record(z.string(), z.string()).optional()
    })
  }),
  z.object({
    type: z.literal('audio_directive'),
    payload: z.discriminatedUnion('directive', [
      z.object({
        directive: z.literal('play_track'),
        guildId: z.string(),
        track: TrackSchema
      }),
      z.object({
        directive: z.literal('set_paused'),
        guildId: z.string(),
        paused: z.boolean()
      }),
      z.object({
        directive: z.literal('seek'),
        guildId: z.string(),
        positionMs: z.number().int().min(0)
      }),
      z.object({
        directive: z.literal('set_volume'),
        guildId: z.string(),
        volume: z.number().int().min(0).max(150)
      }),
      z.object({
        directive: z.literal('set_eq'),
        guildId: z.string(),
        preset: z.enum(['studio', 'bass', 'vocal', 'treble', 'flat'])
      }),
      z.object({
        directive: z.literal('stop'),
        guildId: z.string()
      }),
      z.object({
        directive: z.literal('disconnect'),
        guildId: z.string(),
        reason: z.string().optional()
      })
    ])
  }),
  z.object({
    type: z.literal('search_request'),
    requestId: z.string(),
    payload: z.object({
      query: z.string(),
      provider: ProviderIdSchema.optional(),
      limit: z.number().int().min(1).max(25).default(10)
    })
  }),
  z.object({
    type: z.literal('autoplay_request'),
    requestId: z.string(),
    payload: z.object({
      guildId: z.string(),
      seedTrack: TrackSchema,
      excludedIds: z.array(z.string()).default([]),
      excludedSignatures: z.array(z.string()).default([])
    })
  }),
  z.object({
    type: z.literal('bot_voice_ban_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      bans: z.array(VoiceBanSchema).default([]),
      removed: z.boolean().optional(),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_reminder_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      reminder: ReminderSchema.nullable().optional(),
      reminders: z.array(ReminderSchema).default([]),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_prefix_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      guildId: z.string().optional(),
      prefix: z.string().optional(),
      prefixes: z.record(z.string(), z.string()).default({}),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('secondary_owners_sync'),
    payload: z.object({
      ownerIds: z.array(z.string())
    })
  }),
  z.object({
    type: z.literal('bot_moderation_action'),
    requestId: z.string(),
    payload: z.object({
      action: z.enum(['warn', 'timeout', 'kick', 'ban', 'unban', 'lock_channel', 'unlock_channel', 'slowmode']),
      guildId: z.string(),
      targetUserId: z.string().optional(),
      channelId: z.string().optional(),
      durationMinutes: z.number().int().min(0).optional(),
      seconds: z.number().int().min(0).optional(),
      reason: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_noprefix_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      hasAccess: z.boolean().optional(),
      removed: z.boolean().optional(),
      grant: NoPrefixGrantSchema.nullable().optional(),
      grants: z.array(NoPrefixGrantSchema).default([]),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('guild_prefix_sync'),
    payload: z.object({
      guildId: z.string(),
      prefix: z.string()
    })
  }),
  z.object({
    type: z.literal('no_prefix_grants_sync'),
    payload: z.object({
      grants: z.array(NoPrefixGrantSchema)
    })
  }),
  z.object({
    type: z.literal('bot_access_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      hasAccess: z.boolean().optional(),
      removed: z.boolean().optional(),
      approval: ApprovedUserSchema.nullable().optional(),
      approvedUsers: z.array(ApprovedUserSchema).optional(),
      admin: z.object({ userId: z.string(), username: z.string().nullable() }).optional(),
      admins: z.array(z.object({
        userId: z.string(),
        username: z.string().nullable(),
        addedBy: z.string(),
        note: z.string().nullable(),
        createdAt: z.string()
      })).optional(),
      error: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('approved_users_sync'),
    payload: z.object({
      approvedUsers: z.array(ApprovedUserSchema)
    })
  }),
  z.object({
    type: z.literal('guild_dj_role_sync'),
    payload: z.object({
      guildId: z.string(),
      djRoleId: z.string().nullable(),
      djOnlyPlayback: z.boolean().optional()
    })
  }),
  z.object({
    type: z.literal('bot_token_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      claimedAmount: z.number().int().optional(),
      nextClaimAt: z.string().nullable().optional(),
      wallet: TokenWalletSchema.nullable().optional(),
      shopConfig: TokenShopConfigSchema.nullable().optional(),
      activeGrant: NoPrefixGrantSchema.nullable().optional(),
      grants: z.array(NoPrefixGrantSchema).optional(),
      purchase: SubscriptionPurchaseSchema.nullable().optional(),
      transactions: z.array(TokenTransactionSchema).optional(),
      purchases: z.array(SubscriptionPurchaseSchema).optional(),
      leaderboard: z.array(TokenLeaderboardEntrySchema).optional(),
      stats: TokenEconomyStatsSchema.nullable().optional(),
      recipientWallet: TokenWalletSchema.nullable().optional(),
      transaction: TokenTransactionSchema.nullable().optional(),
      referenceId: z.string().nullable().optional(),
      reason: z.string().optional()
    })
  }),
  z.object({
    type: z.literal('bot_library_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      added: z.boolean().optional(),
      deleted: z.boolean().optional(),
      loadedCount: z.number().int().optional(),
      playlist: PlaylistWithTracksSchema.nullable().optional(),
      playlists: z.array(PlaylistSchema).optional(),
      favourites: z.array(TrackSchema).optional(),
      history: z.array(ListeningHistoryItemSchema).optional(),
      session: PlaybackSessionStateSchema.nullable().optional()
    })
  }),
  z.object({
    type: z.literal('expansion_settings_sync'),
    payload: z.object({
      guildId: z.string(),
      settings: ServerExpansionSettingsSchema
    })
  }),
  z.object({
    type: z.literal('guild_aliases_sync'),
    payload: z.object({
      guildId: z.string(),
      aliases: z.array(CustomAliasSchema)
    })
  }),
  z.object({
    type: z.literal('bot_expansion_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      settings: ServerExpansionSettingsSchema.nullable().optional(),
      modCase: ModCaseSchema.nullable().optional(),
      modCases: z.array(ModCaseSchema).optional(),
      clearedCount: z.number().int().optional(),
      afkList: z.array(AfkStatusSchema).optional(),
      giveaway: GiveawaySchema.nullable().optional(),
      giveaways: z.array(GiveawaySchema).optional(),
      entered: z.boolean().optional(),
      poll: PersistentPollSchema.nullable().optional(),
      tempVc: TempVoiceChannelSchema.nullable().optional(),
      tempVcs: z.array(TempVoiceChannelSchema).optional(),
      removed: z.boolean().optional(),
      memberLevel: MemberLevelSchema.nullable().optional(),
      rank: z.number().int().nullable().optional(),
      leveledUp: z.boolean().optional(),
      xpAwarded: z.boolean().optional(),
      xpLeaderboard: z.array(MemberLevelSchema).optional(),
      nextRepAt: z.string().nullable().optional(),
      reactionPanel: ReactionRolePanelSchema.nullable().optional(),
      reactionPanels: z.array(ReactionRolePanelSchema).optional(),
      alias: CustomAliasSchema.nullable().optional(),
      aliases: z.array(CustomAliasSchema).optional(),
      confession: ConfessionSummarySchema.nullable().optional(),
      setup: z.object({
        ok: z.boolean(),
        categoryId: z.string(),
        createdChannels: z.array(z.object({ eventType: z.string(), channelId: z.string(), channelName: z.string() })),
        reusedChannels: z.array(z.object({ eventType: z.string(), channelId: z.string(), channelName: z.string() })),
        failedChannels: z.array(z.object({ eventType: z.string(), reason: z.string() })),
        error: z.string().optional()
      }).optional()
    })
  }),
  z.object({
    type: z.literal('bot_notification_result'),
    requestId: z.string(),
    payload: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      notification: DmNotificationRecordSchema.nullable().optional(),
      notifications: z.array(DmNotificationRecordSchema).optional(),
      inserted: z.boolean().optional(),
      canceledCount: z.number().int().optional(),
      preferences: NotificationPreferencesSchema.nullable().optional(),
      summary: NotificationDeliverySummarySchema.nullable().optional()
    })
  }),
  z.object({
    type: z.literal('dm_notification_dispatch'),
    payload: z.object({
      notification: DmNotificationRecordSchema
    })
  })
]);
export type BotBridgeOutbound = z.infer<typeof BotBridgeOutboundSchema>;
