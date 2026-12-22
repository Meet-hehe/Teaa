import type { PermissionContext, PermissionDecision, PermissionLevel, UserRole } from '@sonora/shared';

export const PERMISSION_ERRORS = {
  serverAllowlist: 'This Discord server is not on the Teaa~ server allowlist.',
  djRequired: 'This action requires the configured DJ role.',
  serverAdminRequired: 'This action requires server administrator permissions.',
  botOwnerRequired: 'This operation is restricted to the Teaa~ owner.'
} as const;

function isServerAllowed(ctx: PermissionContext): boolean {
  const allowedGuildIds = ctx.allowedGuildIds ?? [];
  if (
    ctx.guildId &&
    allowedGuildIds.length > 0 &&
    ctx.guildId !== 'local-preview' &&
    !allowedGuildIds.includes(ctx.guildId)
  ) {
    return false;
  }
  return true;
}

function resolveUserTier(ctx: PermissionContext): {
  isBotOwner: boolean;
  isServerAdmin: boolean;
  isDj: boolean;
  role: Exclude<UserRole, 'denied'>;
} {
  const ownerIds = ctx.ownerIds ?? [];
  const isBotOwner =
    ownerIds.includes(ctx.userId) ||
    (ctx.userId === 'local-owner' && ownerIds.length === 0);
  const isServerAdmin = Boolean(ctx.isServerAdmin);
  const isDj = Boolean(ctx.djRoleId && ctx.userRoleIds?.includes(ctx.djRoleId));

  const role: Exclude<UserRole, 'denied'> = isBotOwner
    ? 'owner'
    : isServerAdmin
      ? 'server_admin'
      : isDj
        ? 'dj'
        : 'public';

  return { isBotOwner, isServerAdmin, isDj, role };
}

/**
 * Centralized 4-tier permission evaluator used across Discord commands, buttons, bridge, and API routes.
 * Tiers: PUBLIC (default for all guild members) -> DJ -> SERVER_ADMIN -> BOT_OWNER.
 */
export function evaluatePermission(
  ctx: PermissionContext,
  requiredLevel: PermissionLevel = 'PUBLIC'
): PermissionDecision {
  const { isBotOwner, isServerAdmin, isDj, role } = resolveUserTier(ctx);

  // Global bot owner operations validate bot-owner identity strictly first.
  if (requiredLevel === 'BOT_OWNER') {
    if (!isBotOwner) {
      return {
        allowed: false,
        role: 'denied',
        level: 'BOT_OWNER',
        reason: PERMISSION_ERRORS.botOwnerRequired
      };
    }
    if (!isServerAllowed(ctx)) {
      return {
        allowed: false,
        role: 'denied',
        level: 'BOT_OWNER',
        reason: PERMISSION_ERRORS.serverAllowlist
      };
    }
    return {
      allowed: true,
      role: 'owner',
      level: 'BOT_OWNER',
      reason: 'Authorized as Teaa~ owner.'
    };
  }

  if (!isServerAllowed(ctx)) {
    return {
      allowed: false,
      role: 'denied',
      level: requiredLevel,
      reason: PERMISSION_ERRORS.serverAllowlist
    };
  }

  if (requiredLevel === 'SERVER_ADMIN') {
    if (isBotOwner || isServerAdmin) {
      return {
        allowed: true,
        role: isBotOwner ? 'owner' : 'server_admin',
        level: 'SERVER_ADMIN',
        reason: isBotOwner
          ? 'Authorized as Teaa~ owner.'
          : 'Authorized via Discord server administrator permissions.'
      };
    }
    return {
      allowed: false,
      role: 'denied',
      level: 'SERVER_ADMIN',
      reason: PERMISSION_ERRORS.serverAdminRequired
    };
  }

  if (requiredLevel === 'DJ') {
    if (isBotOwner || isServerAdmin || isDj) {
      return {
        allowed: true,
        role: isBotOwner ? 'owner' : isServerAdmin ? 'server_admin' : 'dj',
        level: 'DJ',
        reason: isBotOwner
          ? 'Authorized as Teaa~ owner.'
          : isServerAdmin
            ? 'Authorized via server administrator permissions.'
            : 'Authorized via server DJ role.'
      };
    }
    return {
      allowed: false,
      role: 'denied',
      level: 'DJ',
      reason: PERMISSION_ERRORS.djRequired
    };
  }

  return {
    allowed: true,
    role,
    level: 'PUBLIC',
    reason:
      role === 'owner'
        ? 'Authorized as Teaa~ owner.'
        : role === 'server_admin'
          ? 'Authorized as server administrator.'
          : role === 'dj'
            ? 'Authorized via server DJ role.'
            : 'Public access enabled for server members.'
  };
}

/**
 * Evaluates playback access in a guild: PUBLIC by default for everyone unless DJ-only playback is enabled.
 */
export function evaluatePlaybackPermission(ctx: PermissionContext): PermissionDecision {
  return evaluatePermission(ctx, ctx.djOnlyPlayback ? 'DJ' : 'PUBLIC');
}

/**
 * Evaluates strictly DJ-gated playback actions.
 */
export function evaluateDjPermission(ctx: PermissionContext): PermissionDecision {
  return evaluatePermission(ctx, 'DJ');
}

/**
 * Evaluates server-management actions requiring Discord server administrator / Manage Server authority (or Teaa~ owner).
 */
export function evaluateServerAdminPermission(ctx: PermissionContext): PermissionDecision {
  return evaluatePermission(ctx, 'SERVER_ADMIN');
}

/**
 * Evaluates global bot-owner operations restricted strictly to configured `DISCORD_OWNER_IDS`.
 */
export function evaluateAdminPermission(ctx: PermissionContext): PermissionDecision {
  return evaluatePermission(ctx, 'BOT_OWNER');
}
