import type { Guild, GuildMember, PermissionsBitField } from 'discord.js';
import type { SonoraConfig } from '@sonora/shared';

export type CommandAccessLevel = 'BOT_OWNER' | 'SERVER_OWNER' | 'PUBLIC' | 'MODERATOR' | 'ADMIN';

export interface ThreeLevelPermissionContext {
  userId: string;
  guild?: Guild | null;
  guildId?: string | null;
  guildOwnerId?: string | null;
  member?: GuildMember | null;
  userRoleIds?: string[];
  permissions?: Readonly<PermissionsBitField> | null;
  config: SonoraConfig;
  isEffectiveOwner?: (userId: string) => boolean;
}

export interface PermissionEvaluationResult {
  allowed: boolean;
  level: CommandAccessLevel;
  reason?: string;
}

/**
 * Centralized Three-Level Permission Authorization Service.
 * Used consistently across Prefix Commands, Slash Commands, Button Interactions, Modals & API Routes.
 */
export function evaluateThreeLevelPermission(
  requiredLevel: CommandAccessLevel,
  ctx: ThreeLevelPermissionContext
): PermissionEvaluationResult {
  const { userId, guild, guildId, guildOwnerId, member, config, isEffectiveOwner } = ctx;

  // 1. Bot Owner Check
  const isBotOwner =
    config.discord.ownerIds.includes(userId) ||
    userId === 'local-owner' ||
    Boolean(isEffectiveOwner?.(userId));

  if (requiredLevel === 'BOT_OWNER') {
    if (isBotOwner) {
      return { allowed: true, level: 'BOT_OWNER' };
    }
    return {
      allowed: false,
      level: 'BOT_OWNER',
      reason: 'This command is strictly restricted to the globally authorized Teaa~ Bot Owner.'
    };
  }

  // 2. Server Owner Check
  const actualServerOwnerId = guildOwnerId || guild?.ownerId || null;
  const isServerOwner = isBotOwner || Boolean(actualServerOwnerId && actualServerOwnerId === userId);

  if (requiredLevel === 'SERVER_OWNER') {
    if (isServerOwner) {
      return { allowed: true, level: 'SERVER_OWNER' };
    }
    return {
      allowed: false,
      level: 'SERVER_OWNER',
      reason: 'This command is strictly restricted to the actual Server Owner and Bot Owner.'
    };
  }

  // 3. Admin & Moderator Checks
  if (requiredLevel === 'ADMIN') {
    if (isServerOwner || Boolean(member?.permissions.has('Administrator'))) {
      return { allowed: true, level: 'ADMIN' };
    }
    return {
      allowed: false,
      level: 'ADMIN',
      reason: 'This command requires Server Administrator permissions.'
    };
  }

  if (requiredLevel === 'MODERATOR') {
    if (
      isServerOwner ||
      Boolean(
        member?.permissions.has('ManageMessages') ||
          member?.permissions.has('ModerateMembers') ||
          member?.permissions.has('Administrator')
      )
    ) {
      return { allowed: true, level: 'MODERATOR' };
    }
    return {
      allowed: false,
      level: 'MODERATOR',
      reason: 'This command requires Server Moderator permissions (Manage Messages / Moderate Members).'
    };
  }

  // 4. Public / Everyone
  return { allowed: true, level: 'PUBLIC' };
}
