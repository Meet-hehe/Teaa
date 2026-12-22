import { z } from 'zod';
import { validateWelcomeGifUrl } from '../utils/welcome-gif.js';
import { isValidPublicHttpsUrl } from './notifications.js';

export const AutomodActionSchema = z.enum(['delete', 'warn', 'timeout']);
export type AutomodAction = z.infer<typeof AutomodActionSchema>;

export const AutomodConfigSchema = z.object({
  enabled: z.boolean().default(false),
  spamWindowSeconds: z.number().int().min(2).max(60).default(6),
  spamMaxMessages: z.number().int().min(3).max(25).default(5),
  duplicateThreshold: z.number().int().min(2).max(15).default(3),
  maxMentions: z.number().int().min(2).max(30).default(5),
  blockInvites: z.boolean().default(false),
  badWords: z.array(z.string().min(1).max(64)).max(150).default([]),
  actions: z.array(AutomodActionSchema).min(1).max(3).default(['delete', 'warn']),
  timeoutSeconds: z.number().int().min(10).max(2_419_200).default(120),
  whitelistedRoleIds: z.array(z.string().min(1)).max(100).default([]),
  whitelistedChannelIds: z.array(z.string().min(1)).max(100).default([])
});
export type AutomodConfig = z.infer<typeof AutomodConfigSchema>;

export const DEFAULT_AUTOMOD_CONFIG: AutomodConfig = {
  enabled: false,
  spamWindowSeconds: 6,
  spamMaxMessages: 5,
  duplicateThreshold: 3,
  maxMentions: 5,
  blockInvites: false,
  badWords: [],
  actions: ['delete', 'warn'],
  timeoutSeconds: 120,
  whitelistedRoleIds: [],
  whitelistedChannelIds: []
};

export const ServerExpansionSettingsSchema = z.object({
  guildId: z.string().min(1),
  modLogChannelId: z.string().nullable().default(null),
  confessionChannelId: z.string().nullable().default(null),
  welcomeEnabled: z.boolean().default(false),
  welcomeChannelId: z.string().nullable().default(null),
  welcomeMessage: z
    .string()
    .min(1)
    .max(1000)
    .default('Welcome to {server}, {user}! You are member #{memberCount}.'),
  welcomeGifUrl: z.string().max(1000).nullable().default(null),
  welcomeGifEnabled: z.boolean().default(true),
  goodbyeEnabled: z.boolean().default(false),
  goodbyeChannelId: z.string().nullable().default(null),
  goodbyeMessage: z
    .string()
    .min(1)
    .max(1000)
    .default('{username} has left {server}. We are now {memberCount} members.'),
  levelingEnabled: z.boolean().default(true),
  levelUpChannelId: z.string().nullable().default(null),
  xpPerMessageMin: z.number().int().min(1).max(500).default(15),
  xpPerMessageMax: z.number().int().min(1).max(500).default(25),
  xpCooldownSeconds: z.number().int().min(5).max(3600).default(45),
  tempVcLobbyChannelId: z.string().nullable().default(null),
  tempVcCategoryId: z.string().nullable().default(null),
  tempVcDefaultName: z.string().min(1).max(80).default('{user} Channel'),
  tempVcDefaultLimit: z.number().int().min(0).max(99).default(0),
  stickyNowPlaying: z.boolean().default(true),
  banAppealUrl: z.string().max(500).nullable().default(null),
  warnPolicyNote: z.string().max(300).nullable().default(null),
  automod: AutomodConfigSchema.default(DEFAULT_AUTOMOD_CONFIG),
  updatedAt: z.string()
});
export type ServerExpansionSettings = z.infer<typeof ServerExpansionSettingsSchema>;

export const ServerExpansionSettingsUpdateSchema = z.object({
  modLogChannelId: z.string().nullable().optional(),
  confessionChannelId: z.string().nullable().optional(),
  welcomeEnabled: z.boolean().optional(),
  welcomeChannelId: z.string().nullable().optional(),
  welcomeMessage: z.string().min(1).max(1000).optional(),
  welcomeGifUrl: z
    .string()
    .max(1000)
    .refine((val) => validateWelcomeGifUrl(val).ok, {
      message: 'Welcome GIF URL must be a valid HTTPS GIF link from Tenor, Giphy, Discord CDN, or a direct .gif URL.'
    })
    .nullable()
    .optional(),
  welcomeGifEnabled: z.boolean().optional(),
  goodbyeEnabled: z.boolean().optional(),
  goodbyeChannelId: z.string().nullable().optional(),
  goodbyeMessage: z.string().min(1).max(1000).optional(),
  levelingEnabled: z.boolean().optional(),
  levelUpChannelId: z.string().nullable().optional(),
  xpPerMessageMin: z.number().int().min(1).max(500).optional(),
  xpPerMessageMax: z.number().int().min(1).max(500).optional(),
  xpCooldownSeconds: z.number().int().min(5).max(3600).optional(),
  tempVcLobbyChannelId: z.string().nullable().optional(),
  tempVcCategoryId: z.string().nullable().optional(),
  tempVcDefaultName: z.string().min(1).max(80).optional(),
  tempVcDefaultLimit: z.number().int().min(0).max(99).optional(),
  stickyNowPlaying: z.boolean().optional(),
  banAppealUrl: z
    .string()
    .max(500)
    .refine((val) => isValidPublicHttpsUrl(val), {
      message: 'Ban appeal URL must be a valid public https:// URL.'
    })
    .nullable()
    .optional(),
  warnPolicyNote: z.string().trim().max(300).nullable().optional(),
  automod: AutomodConfigSchema.partial().optional()
});
export type ServerExpansionSettingsUpdate = z.infer<typeof ServerExpansionSettingsUpdateSchema>;

export const ModActionTypeSchema = z.enum([
  'warn',
  'timeout',
  'untimeout',
  'kick',
  'ban',
  'unban',
  'purge',
  'lock',
  'unlock',
  'slowmode',
  'role_add',
  'role_remove',
  'nick',
  'nickreset',
  'automod'
]);
export type ModActionType = z.infer<typeof ModActionTypeSchema>;

export const ModCaseSchema = z.object({
  id: z.number().int(),
  guildId: z.string(),
  caseNumber: z.number().int().min(1),
  action: ModActionTypeSchema,
  targetId: z.string(),
  targetTag: z.string().nullable().default(null),
  moderatorId: z.string(),
  moderatorTag: z.string().nullable().default(null),
  reason: z.string().nullable().default(null),
  durationMs: z.number().int().nullable().default(null),
  active: z.boolean().default(true),
  channelId: z.string().nullable().default(null),
  createdAt: z.string()
});
export type ModCase = z.infer<typeof ModCaseSchema>;

export const AfkStatusSchema = z.object({
  guildId: z.string(),
  userId: z.string(),
  username: z.string().nullable().default(null),
  reason: z.string().max(200),
  setAt: z.string()
});
export type AfkStatus = z.infer<typeof AfkStatusSchema>;

export const GiveawayStatusSchema = z.enum(['active', 'ended', 'cancelled']);
export type GiveawayStatus = z.infer<typeof GiveawayStatusSchema>;

export const GiveawaySchema = z.object({
  id: z.string(),
  guildId: z.string(),
  channelId: z.string(),
  messageId: z.string().nullable().default(null),
  prize: z.string(),
  description: z.string().nullable().default(null),
  winnerCount: z.number().int().min(1).max(20),
  hostId: z.string(),
  endsAt: z.string(),
  endedAt: z.string().nullable().default(null),
  status: GiveawayStatusSchema,
  winners: z.array(z.string()).default([]),
  entryCount: z.number().int().min(0).default(0),
  createdAt: z.string()
});
export type Giveaway = z.infer<typeof GiveawaySchema>;

export const PersistentPollSchema = z.object({
  id: z.string(),
  guildId: z.string(),
  channelId: z.string(),
  messageId: z.string().nullable().default(null),
  question: z.string(),
  options: z.array(z.string()),
  creatorId: z.string(),
  closed: z.boolean(),
  counts: z.array(z.number().int().min(0)),
  totalVotes: z.number().int().min(0),
  createdAt: z.string()
});
export type PersistentPoll = z.infer<typeof PersistentPollSchema>;

export const TempVoiceChannelSchema = z.object({
  channelId: z.string(),
  guildId: z.string(),
  ownerId: z.string(),
  lobbyChannelId: z.string().nullable().default(null),
  createdAt: z.string()
});
export type TempVoiceChannel = z.infer<typeof TempVoiceChannelSchema>;

export const MemberLevelSchema = z.object({
  guildId: z.string(),
  userId: z.string(),
  username: z.string().nullable().default(null),
  xp: z.number().int().min(0),
  level: z.number().int().min(0),
  messageCount: z.number().int().min(0),
  reputation: z.number().int().min(0),
  lastXpAt: z.string().nullable().default(null),
  updatedAt: z.string()
});
export type MemberLevel = z.infer<typeof MemberLevelSchema>;

export const ReactionRoleItemSchema = z.object({
  id: z.number().int(),
  panelId: z.string(),
  roleId: z.string(),
  roleName: z.string().nullable().default(null),
  label: z.string(),
  emoji: z.string().nullable().default(null),
  style: z.enum(['primary', 'secondary', 'success', 'danger']).default('secondary')
});
export type ReactionRoleItem = z.infer<typeof ReactionRoleItemSchema>;

export const ReactionRolePanelSchema = z.object({
  id: z.string(),
  guildId: z.string(),
  channelId: z.string(),
  messageId: z.string().nullable().default(null),
  title: z.string(),
  description: z.string(),
  mode: z.enum(['buttons', 'select']).default('buttons'),
  createdBy: z.string(),
  items: z.array(ReactionRoleItemSchema).default([]),
  createdAt: z.string()
});
export type ReactionRolePanel = z.infer<typeof ReactionRolePanelSchema>;

export const CustomAliasSchema = z.object({
  guildId: z.string(),
  aliasName: z.string().min(1).max(32),
  targetCommand: z.string().min(1).max(100),
  createdBy: z.string(),
  createdAt: z.string()
});
export type CustomAlias = z.infer<typeof CustomAliasSchema>;

export const ConfessionSummarySchema = z.object({
  id: z.number().int(),
  guildId: z.string(),
  confessionNumber: z.number().int().min(1),
  channelId: z.string(),
  messageId: z.string().nullable().default(null),
  content: z.string(),
  reportedCount: z.number().int().min(0).default(0),
  createdAt: z.string()
});
export type ConfessionSummary = z.infer<typeof ConfessionSummarySchema>;

export const GuildExpansionOverviewSchema = z.object({
  guildId: z.string(),
  prefix: z.string(),
  settings: ServerExpansionSettingsSchema,
  modCases: z.array(ModCaseSchema),
  giveaways: z.array(GiveawaySchema),
  polls: z.array(PersistentPollSchema),
  reactionPanels: z.array(ReactionRolePanelSchema),
  leaderboard: z.array(MemberLevelSchema),
  aliases: z.array(CustomAliasSchema),
  tempVoiceChannels: z.array(TempVoiceChannelSchema),
  recentConfessions: z.array(ConfessionSummarySchema)
});
export type GuildExpansionOverview = z.infer<typeof GuildExpansionOverviewSchema>;

/**
 * Total XP required to advance from `level` to `level + 1`.
 */
export function xpRequiredForNextLevel(level: number): number {
  const safe = Math.max(0, Math.floor(level));
  return 5 * safe * safe + 50 * safe + 100;
}

/**
 * Computes `{ level, currentLevelXp, nextLevelXp }` deterministically from cumulative XP.
 */
export function computeLevelProgress(totalXp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  totalXp: number;
} {
  let remaining = Math.max(0, Math.floor(totalXp));
  let level = 0;
  while (level < 500) {
    const needed = xpRequiredForNextLevel(level);
    if (remaining < needed) {
      return {
        level,
        currentLevelXp: remaining,
        nextLevelXp: needed,
        totalXp: Math.max(0, Math.floor(totalXp))
      };
    }
    remaining -= needed;
    level += 1;
  }
  return {
    level,
    currentLevelXp: remaining,
    nextLevelXp: xpRequiredForNextLevel(level),
    totalXp: Math.max(0, Math.floor(totalXp))
  };
}
