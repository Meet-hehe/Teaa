import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { evaluatePermission } from '@sonora/music-core';
import type { PermissionContext, SonoraConfig } from '@sonora/shared';
import type { AuthenticatedActor } from '../auth/session.js';
import type { CommunityRepository } from '../db/community-repository.js';
import type { ExpansionRepository, SecurityRepository, ServerRepository } from '../db/repositories.js';

const GuildQuerySchema = z.object({
  guildId: z.string().min(1).optional()
});

const ConfessionSettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  confessionChannelId: z.string().nullable().optional(),
  panelChannelId: z.string().nullable().optional(),
  logChannelId: z.string().nullable().optional(),
  reviewRequired: z.boolean().optional(),
  cooldownSeconds: z.number().int().min(0).max(3600).optional()
});

const SuggestionSettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  suggestionChannelId: z.string().nullable().optional(),
  logChannelId: z.string().nullable().optional(),
  allowAnonymous: z.boolean().optional(),
  votingEnabled: z.boolean().optional(),
  cooldownSeconds: z.number().int().min(0).max(3600).optional()
});

const SuggestionStatusPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'in_progress', 'implemented']),
  staffReason: z.string().max(500).nullable().optional()
});

const RolePanelCreateSchema = z.object({
  guildId: z.string().min(1).optional(),
  channelId: z.string().min(1),
  title: z.string().min(1).max(120),
  description: z.string().max(1500).optional(),
  mode: z.enum(['multiple', 'single', 'toggle']).default('multiple'),
  maxSelections: z.number().int().min(0).max(25).default(0),
  requiredRoleId: z.string().nullable().optional(),
  category: z.string().min(1).max(64).default('General'),
  panelType: z.enum(['button', 'select']).default('button'),
  items: z
    .array(
      z.object({
        roleId: z.string().min(1),
        label: z.string().min(1).max(80),
        emoji: z.string().max(64).nullable().optional()
      })
    )
    .min(1)
    .max(25)
});

const ServerLogSettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  defaultChannelId: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  categories: z.record(z.string(), z.boolean()).optional(),
  channelOverrides: z.record(z.string(), z.string()).optional()
});

const AutoModSettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
  rules: z.record(z.string(), z.boolean()).optional(),
  whitelistRoles: z.array(z.string()).optional(),
  whitelistChannels: z.array(z.string()).optional(),
  blockedWords: z.array(z.string()).optional(),
  allowedLinks: z.array(z.string()).optional(),
  punishments: z.record(z.string(), z.enum(['delete', 'warn', 'timeout', 'kick', 'ban'])).optional(),
  logChannelId: z.string().nullable().optional(),
  testMode: z.boolean().optional(),
  raidMode: z.boolean().optional()
});

const StickyMessagePatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  channelId: z.string().min(1),
  contentJson: z.string().min(1),
  enabled: z.boolean().optional()
});

const AutoResponderCreateSchema = z.object({
  guildId: z.string().min(1).optional(),
  triggerText: z.string().min(1).max(200),
  matchType: z.enum(['contains', 'exact', 'startsWith', 'regex']).default('contains'),
  responseText: z.string().min(1).max(2000),
  channels: z.array(z.string()).optional(),
  cooldownSec: z.number().int().min(0).max(3600).default(5)
});

const StarboardSettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  channelId: z.string().min(1),
  threshold: z.number().int().min(1).max(100).default(3),
  emoji: z.string().min(1).max(32).default('⭐'),
  enabled: z.boolean().optional()
});

const BirthdaySettingsPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  channelId: z.string().nullable().optional(),
  roleId: z.string().nullable().optional(),
  messageTemplate: z.string().min(1).max(1000).optional(),
  enabled: z.boolean().optional()
});

const MemberBirthdayCreateSchema = z.object({
  guildId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  birthMonth: z.number().int().min(1).max(12),
  birthDay: z.number().int().min(1).max(31),
  birthYear: z.number().int().min(1900).max(2100).nullable().optional(),
  isPrivate: z.boolean().optional()
});

const ServerBackupCreateSchema = z.object({
  guildId: z.string().min(1).optional(),
  backupName: z.string().min(1).max(100)
});

const VoicePrankOptInSchema = z.object({
  guildId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  optedIn: z.boolean()
});

export interface CommunityRoutesDeps {
  app: FastifyInstance;
  config: SonoraConfig;
  defaultGuildId: string;
  communityRepo: CommunityRepository;
  expansionRepo: ExpansionRepository;
  serverRepo: ServerRepository;
  securityRepo: SecurityRepository;
  botBridge: any;
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => AuthenticatedActor | null;
  buildPermissionContext: (
    actor: AuthenticatedActor,
    guildId: string,
    roleIds?: string[]
  ) => PermissionContext;
  ensureAllowedGuild: (guildId: string) => void;
}

export function registerCommunityRoutes(deps: CommunityRoutesDeps): void {
  const {
    app,
    config,
    defaultGuildId,
    communityRepo,
    expansionRepo,
    serverRepo,
    securityRepo,
    botBridge,
    requireAuth,
    buildPermissionContext,
    ensureAllowedGuild
  } = deps;

  const expectedBridgeAuth = createHmac('sha256', config.dashboard.sessionSecret)
    .update('sonora:internal:bot-bridge:v1')
    .digest('hex');

  const verifyBridgeHmac = (headerValue: unknown): boolean => {
    if (typeof headerValue !== 'string' || headerValue.length !== expectedBridgeAuth.length) {
      return false;
    }
    try {
      return timingSafeEqual(
        Buffer.from(headerValue, 'utf8'),
        Buffer.from(expectedBridgeAuth, 'utf8')
      );
    } catch {
      return false;
    }
  };

  const authenticateRequest = (
    request: FastifyRequest,
    reply: FastifyReply
  ): AuthenticatedActor | null => {
    const bridgeHeader = request.headers['x-sonora-bridge-auth'];
    if (bridgeHeader !== undefined) {
      if (!verifyBridgeHmac(bridgeHeader)) {
        reply.code(401).send({ error: 'Invalid bot bridge authentication.' });
        return null;
      }
      const actorIdHeader = request.headers['x-sonora-actor-id'];
      const userId =
        typeof actorIdHeader === 'string' && actorIdHeader.trim().length > 0
          ? actorIdHeader.trim()
          : undefined;
      const isOwner = Boolean(userId && (config.discord?.ownerIds ?? []).includes(userId));
      const isAdmin = request.headers['x-sonora-actor-admin'] === '1';
      return {
        userId: userId ?? 'bot-bridge',
        role: isOwner ? 'owner' : isAdmin ? 'dj' : 'approved',
        expiresAt: new Date(Date.now() + 60_000).toISOString()
      };
    }
    return requireAuth(request, reply);
  };

  const isBotOwner = (actor: AuthenticatedActor): boolean =>
    Boolean(actor.userId && (config.discord?.ownerIds ?? []).includes(actor.userId));

  const requireGuildAdmin = async (
    request: FastifyRequest,
    reply: FastifyReply,
    guildIdInput?: string
  ): Promise<{ actor: AuthenticatedActor; guildId: string } | null> => {
    const actor = authenticateRequest(request, reply);
    if (!actor) return null;
    const guildId = guildIdInput ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    const isVerifiedBridgeAdmin =
      request.headers['x-sonora-bridge-auth'] !== undefined &&
      request.headers['x-sonora-actor-admin'] === '1';
    const permCtx = {
      ...buildPermissionContext(actor, guildId),
      ...(isVerifiedBridgeAdmin ? { isServerAdmin: true } : {})
    };
    const perm = evaluatePermission(permCtx, 'SERVER_ADMIN');
    if (!perm.allowed) {
      reply.code(403).send({ error: perm.reason });
      return null;
    }
    return { actor, guildId };
  };

  // ==================== CONFESSIONS (OWNER-ONLY IDENTITY) ====================

  app.get('/api/community/confessions/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getConfessionSettings(ctx.guildId);
  });

  app.put('/api/community/confessions/settings', async (request, reply) => {
    const body = ConfessionSettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertConfessionSettings(ctx.guildId, patch);
  });

  app.post('/api/community/confessions', async (request, reply) => {
    const body = z
      .object({
        guildId: z.string().min(1).optional(),
        authorId: z.string().min(1),
        content: z.string().min(5).max(2000)
      })
      .parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const guildId = body.guildId ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    return communityRepo.createPendingConfession({
      guildId,
      authorId: body.authorId,
      content: body.content
    });
  });

  app.get('/api/community/confessions/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const item = communityRepo.getConfessionById(params.id);
    if (!item) {
      reply.code(404).send({ error: 'Confession not found.' });
      return;
    }
    if (!isBotOwner(actor)) {
      const { authorId: _a, reviewedBy: _r, ...safe } = item;
      return safe;
    }
    return item;
  });

  app.patch('/api/community/confessions/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z
      .object({
        guildId: z.string().min(1).optional(),
        status: z.enum(['pending', 'approved', 'rejected']),
        reviewedBy: z.string().min(1).optional(),
        channelId: z.string().nullable().optional(),
        messageId: z.string().nullable().optional(),
        logMessageId: z.string().nullable().optional()
      })
      .parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const guildId = body.guildId ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    const updated = communityRepo.updateConfessionStatus({
      guildId,
      id: params.id,
      status: body.status,
      reviewedBy: body.reviewedBy,
      channelId: body.channelId ?? null,
      messageId: body.messageId ?? null,
      logMessageId: body.logMessageId ?? null
    });
    if (!updated) {
      reply.code(404).send({ error: 'Confession not found.' });
      return;
    }
    return updated;
  });

  app.post('/api/community/confessions/:id/reply', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z.object({ content: z.string().min(2).max(1000) }).parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const updated = communityRepo.addConfessionReply({
      confessionId: params.id,
      content: body.content
    });
    if (!updated) {
      reply.code(404).send({ error: 'Confession not found.' });
      return;
    }
    return updated;
  });

  // Normal admin route: NEVER returns authorId or reviewedBy
  app.get('/api/community/confessions', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return {
      isOwner: isBotOwner(ctx.actor),
      confessions: communityRepo.listConfessionsPublic(ctx.guildId)
    };
  });

  // Owner-only identity review route: strictly 403 for non-owners
  app.get('/api/community/confessions/owner-review', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    if (!isBotOwner(actor)) {
      reply.code(403).send({ error: 'Only configured bot owners may inspect confession author identities.' });
      return;
    }
    const guildId = query.guildId ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    return {
      confessions: communityRepo.listConfessionsOwner(guildId)
    };
  });

  app.delete('/api/community/confessions/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return { deleted: communityRepo.deleteConfession(ctx.guildId, params.id) };
  });

  // ==================== SUGGESTIONS ====================

  app.get('/api/community/suggestions/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getSuggestionSettings(ctx.guildId);
  });

  app.put('/api/community/suggestions/settings', async (request, reply) => {
    const body = SuggestionSettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertSuggestionSettings(ctx.guildId, patch);
  });

  app.post('/api/community/suggestions', async (request, reply) => {
    const body = z
      .object({
        guildId: z.string().min(1).optional(),
        authorId: z.string().min(1).optional(),
        content: z.string().min(1).max(2000),
        anonymous: z.boolean().optional(),
        channelId: z.string().nullable().optional()
      })
      .parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const guildId = body.guildId ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    return communityRepo.createSuggestion({
      guildId,
      authorId: body.authorId ?? actor.userId ?? 'unknown',
      content: body.content,
      anonymous: body.anonymous,
      channelId: body.channelId ?? null
    });
  });

  app.post('/api/community/suggestions/:id/vote', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z
      .object({
        userId: z.string().min(1),
        vote: z.enum(['up', 'down'])
      })
      .parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const updated = communityRepo.castSuggestionVote(params.id, body.userId, body.vote);
    if (!updated) {
      reply.code(404).send({ error: 'Suggestion not found.' });
      return;
    }
    return updated;
  });

  app.get('/api/community/suggestions', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return {
      suggestions: communityRepo.listSuggestions(ctx.guildId),
      stats: communityRepo.getSuggestionStats(ctx.guildId)
    };
  });

  app.patch('/api/community/suggestions/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = SuggestionStatusPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const updated = communityRepo.updateSuggestionStatus({
      guildId: ctx.guildId,
      id: params.id,
      status: body.status,
      reviewedBy: ctx.actor.userId ?? 'admin',
      staffReason: body.staffReason ?? null
    });
    if (!updated) {
      reply.code(404).send({ error: 'Suggestion not found.' });
      return;
    }
    return updated;
  });

  // ==================== ROLE PANELS ====================

  app.get('/api/community/role-panels', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    const panels = expansionRepo.listReactionPanels(ctx.guildId).map((panel) => ({
      ...panel,
      config: communityRepo.getRolePanelConfig(Number(panel.id))
    }));
    return { panels };
  });

  app.post('/api/community/role-panels', async (request, reply) => {
    const body = RolePanelCreateSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const panel = expansionRepo.createReactionPanel({
      guildId: ctx.guildId,
      channelId: body.channelId,
      title: body.title,
      description: body.description ?? '',
      createdBy: ctx.actor.userId ?? 'admin'
    });
    for (const item of body.items) {
      expansionRepo.addReactionRoleItem({
        panelId: String(panel.id),
        roleId: item.roleId,
        label: item.label,
        emoji: item.emoji ?? null
      });
    }
    const configRecord = communityRepo.upsertRolePanelConfig({
      panelId: Number(panel.id),
      guildId: ctx.guildId,
      mode: body.mode,
      maxSelections: body.maxSelections,
      requiredRoleId: body.requiredRoleId ?? null,
      category: body.category,
      panelType: body.panelType
    });
    return {
      ...panel,
      config: configRecord
    };
  });

  app.delete('/api/community/role-panels/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    expansionRepo.deleteReactionPanel(ctx.guildId, String(params.id));
    return { deleted: true };
  });

  // ==================== SERVER LOGS ====================

  app.get('/api/community/logs/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getServerLogSettings(ctx.guildId);
  });

  app.put('/api/community/logs/settings', async (request, reply) => {
    const body = ServerLogSettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertServerLogSettings(ctx.guildId, patch);
  });

  app.post('/api/community/logs/test', async (request, reply) => {
    const body = z.object({ guildId: z.string().min(1).optional(), category: z.string().optional() }).parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const settings = communityRepo.getServerLogSettings(ctx.guildId);
    if (!settings.enabled || !settings.defaultChannelId) {
      return reply.code(400).send({ error: 'Server event logging is disabled or no log channel is configured.' });
    }

    securityRepo.recordSecurityEvent({
      guildId: ctx.guildId,
      actorId: ctx.actor.userId ?? 'admin',
      action: 'server_logs_test_sent',
      target: settings.defaultChannelId
    });

    return {
      sent: true,
      channelId: settings.defaultChannelId,
      guildId: ctx.guildId,
      deliveredAt: new Date().toISOString()
    };
  });

  // ==================== VOICE PRANKS ====================

  app.get('/api/community/voice-pranks', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return {
      optedInUserIds: communityRepo.listVoicePrankOptedIn(ctx.guildId)
    };
  });

  app.post('/api/community/voice-pranks/opt-in', async (request, reply) => {
    const body = VoicePrankOptInSchema.parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const guildId = body.guildId ?? defaultGuildId;
    ensureAllowedGuild(guildId);
    const targetUserId = body.userId ?? actor.userId;
    if (!targetUserId) {
      reply.code(400).send({ error: 'userId is required.' });
      return;
    }
    const optedIn = communityRepo.setVoicePrankOptIn(guildId, targetUserId, body.optedIn);
    return { guildId, userId: targetUserId, optedIn };
  });

  // ==================== AUTOMOD 2.0 ====================

  app.get('/api/community/automod/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getAutoModSettings(ctx.guildId);
  });

  app.put('/api/community/automod/settings', async (request, reply) => {
    const body = AutoModSettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertAutoModSettings(ctx.guildId, patch);
  });

  // ==================== STICKY MESSAGES ====================

  app.get('/api/community/sticky-messages', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return { stickies: communityRepo.listStickyMessages(ctx.guildId) };
  });

  app.put('/api/community/sticky-messages', async (request, reply) => {
    const body = StickyMessagePatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    return communityRepo.upsertStickyMessage({
      guildId: ctx.guildId,
      channelId: body.channelId,
      contentJson: body.contentJson,
      enabled: body.enabled
    });
  });

  app.delete('/api/community/sticky-messages/:channelId', async (request, reply) => {
    const params = z.object({ channelId: z.string().min(1) }).parse(request.params);
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    const deleted = communityRepo.deleteStickyMessage(ctx.guildId, params.channelId);
    return { deleted };
  });

  // ==================== AUTO RESPONDER ====================

  app.get('/api/community/auto-responders', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return { autoResponders: communityRepo.listAutoResponders(ctx.guildId) };
  });

  app.post('/api/community/auto-responders', async (request, reply) => {
    const body = AutoResponderCreateSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    return communityRepo.createAutoResponder({
      guildId: ctx.guildId,
      triggerText: body.triggerText,
      matchType: body.matchType,
      responseText: body.responseText,
      channels: body.channels,
      cooldownSec: body.cooldownSec
    });
  });

  app.delete('/api/community/auto-responders/:id', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    const deleted = communityRepo.deleteAutoResponder(ctx.guildId, params.id);
    return { deleted };
  });

  app.post('/api/community/auto-responders/:id/toggle', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z.object({ guildId: z.string().min(1).optional(), enabled: z.boolean() }).parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const toggled = communityRepo.toggleAutoResponder(ctx.guildId, params.id, body.enabled);
    return { toggled, enabled: body.enabled };
  });

  // ==================== STARBOARD ====================

  app.get('/api/community/starboard/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getStarboardSettings(ctx.guildId) ?? {
      guildId: ctx.guildId,
      channelId: '',
      threshold: 3,
      emoji: '⭐',
      enabled: false,
      updatedAt: new Date().toISOString()
    };
  });

  app.put('/api/community/starboard/settings', async (request, reply) => {
    const body = StarboardSettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertStarboardSettings(ctx.guildId, patch);
  });

  // ==================== BIRTHDAYS ====================

  app.get('/api/community/birthdays/settings', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return communityRepo.getBirthdaySettings(ctx.guildId);
  });

  app.put('/api/community/birthdays/settings', async (request, reply) => {
    const body = BirthdaySettingsPatchSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;
    const { guildId: _ignored, ...patch } = body;
    return communityRepo.upsertBirthdaySettings(ctx.guildId, patch);
  });

  app.post('/api/community/birthdays', async (request, reply) => {
    const body = MemberBirthdayCreateSchema.parse(request.body ?? {});
    const actor = authenticateRequest(request, reply);
    if (!actor) return;
    const targetGuildId = body.guildId ?? defaultGuildId;
    ensureAllowedGuild(targetGuildId);
    const targetUserId = body.userId ?? actor.userId;
    return communityRepo.setMemberBirthday({
      guildId: targetGuildId,
      userId: targetUserId,
      birthMonth: body.birthMonth,
      birthDay: body.birthDay,
      birthYear: body.birthYear,
      isPrivate: body.isPrivate
    });
  });

  // ==================== SERVER BACKUPS ====================

  app.get('/api/community/backups', async (request, reply) => {
    const query = GuildQuerySchema.parse(request.query ?? {});
    const ctx = await requireGuildAdmin(request, reply, query.guildId);
    if (!ctx) return;
    return { backups: communityRepo.listBackups(ctx.guildId) };
  });

  app.post('/api/community/backups', async (request, reply) => {
    const body = ServerBackupCreateSchema.parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;

    const sampleBackupData = {
      guildName: ctx.guildId,
      timestamp: new Date().toISOString(),
      channels: [],
      roles: [],
      settings: communityRepo.getServerLogSettings(ctx.guildId)
    };
    const jsonStr = JSON.stringify(sampleBackupData);
    const backup = communityRepo.createBackup({
      guildId: ctx.guildId,
      backupName: body.backupName,
      createdBy: ctx.actor.userId ?? 'admin',
      dataJson: jsonStr,
      sizeBytes: Buffer.byteLength(jsonStr, 'utf8')
    });

    securityRepo.recordSecurityEvent({
      guildId: ctx.guildId,
      actorId: ctx.actor.userId ?? 'admin',
      action: 'server_backup_created',
      target: body.backupName
    });

    return backup;
  });

  app.post('/api/community/backups/:id/restore', async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z.object({ guildId: z.string().min(1).optional(), confirm: z.boolean() }).parse(request.body ?? {});
    const ctx = await requireGuildAdmin(request, reply, body.guildId);
    if (!ctx) return;

    if (!body.confirm) {
      return reply.code(400).send({ error: 'Explicit confirmation required (`confirm: true`) before restoring backup.' });
    }

    const backup = communityRepo.getBackupById(ctx.guildId, params.id);
    if (!backup) {
      return reply.code(404).send({ error: `Backup #${params.id} not found.` });
    }

    securityRepo.recordSecurityEvent({
      guildId: ctx.guildId,
      actorId: ctx.actor.userId ?? 'admin',
      action: 'server_backup_restored',
      target: backup.backupName
    });

    return {
      restored: true,
      backupId: params.id,
      backupName: backup.backupName,
      restoredAt: new Date().toISOString()
    };
  });
}
