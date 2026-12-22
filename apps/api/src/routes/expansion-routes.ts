import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { evaluateAdminPermission } from '@sonora/music-core';
import {
  ServerExpansionSettingsUpdateSchema,
  validateCustomPrefix,
  validateWelcomeGifUrl,
  type PermissionContext,
  type SonoraConfig
} from '@sonora/shared';
import type { AuthenticatedActor } from '../auth/session.js';
import type { BotBridgeHub } from '../bridge/bot-bridge.js';
import type {
  ExpansionRepository,
  NotificationRepository,
  SecurityRepository,
  ServerRepository
} from '../db/repositories.js';
import { resolveWelcomeGifUrlForSave } from '../utils/welcome-gif-resolver.js';

const GuildQuerySchema = z.object({
  guildId: z.string().min(1).optional()
});

const SettingsPatchEnvelopeSchema = z.object({
  guildId: z.string().min(1).optional(),
  patch: ServerExpansionSettingsUpdateSchema
});

const PrefixPatchSchema = z.object({
  guildId: z.string().min(1).optional(),
  prefix: z.string().min(1).max(16)
});

const AliasCreateSchema = z.object({
  guildId: z.string().min(1).optional(),
  aliasName: z.string().min(1).max(32),
  targetCommand: z.string().min(1).max(100)
});

const ClearWarningsSchema = z.object({
  guildId: z.string().min(1).optional(),
  targetId: z.string().min(1).max(40)
});

const GiveawayEndSchema = z.object({
  reroll: z.boolean().default(false)
});

export interface ExpansionRouteDeps {
  app: FastifyInstance;
  config: SonoraConfig;
  defaultGuildId: string;
  requireActor: (request: FastifyRequest, reply: FastifyReply) => AuthenticatedActor | null;
  buildPermissionContext: (actor: AuthenticatedActor, guildId?: string) => PermissionContext;
  expansionRepo: ExpansionRepository;
  notificationRepo: NotificationRepository;
  serverRepo: ServerRepository;
  securityRepo: SecurityRepository;
  botBridge: BotBridgeHub;
}

export function registerExpansionRoutes(deps: ExpansionRouteDeps): void {
  const {
    app,
    defaultGuildId,
    requireActor,
    buildPermissionContext,
    expansionRepo,
    notificationRepo,
    serverRepo,
    securityRepo,
    botBridge
  } = deps;

  app.get('/api/expansion/overview', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = GuildQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid guild query.' });
    }
    const guildId = parsed.data.guildId || defaultGuildId;
    serverRepo.ensureServer(guildId, guildId);

    const settings = expansionRepo.getSettings(guildId);
    const prefix = serverRepo.getGuildPrefix(guildId);
    const modCases = expansionRepo.listModLogs(guildId, null, 30);
    const giveaways = expansionRepo.listGiveaways(guildId, 20);
    const polls = expansionRepo.listPolls(guildId, 20);
    const reactionPanels = expansionRepo.listReactionPanels(guildId);
    const leaderboard = expansionRepo.getXpLeaderboard(guildId, 15);
    const aliases = expansionRepo.listAliases(guildId);
    const tempVoiceChannels = expansionRepo.listTempVcs(guildId);
    const recentConfessions = expansionRepo.listRecentConfessions(guildId, 15);

    return {
      guildId,
      prefix,
      settings,
      modCases,
      giveaways,
      polls,
      reactionPanels,
      leaderboard,
      aliases,
      tempVoiceChannels,
      recentConfessions
    };
  });

  app.patch('/api/expansion/settings', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = SettingsPatchEnvelopeSchema.safeParse(request.body);
    if (!parsed.success) {
      const rawGif = (request.body as { patch?: { welcomeGifUrl?: unknown } } | null)?.patch
        ?.welcomeGifUrl;
      const gifHint =
        typeof rawGif === 'string' ? validateWelcomeGifUrl(rawGif) : null;
      return reply.code(400).send({
        error:
          gifHint && !gifHint.ok
            ? gifHint.reason
            : parsed.error.issues[0]?.message || 'Invalid expansion settings payload.',
        issues: parsed.error.issues
      });
    }

    const guildId = parsed.data.guildId || defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const patch = { ...parsed.data.patch };
    if (typeof patch.welcomeGifUrl === 'string') {
      try {
        patch.welcomeGifUrl = await resolveWelcomeGifUrlForSave(patch.welcomeGifUrl);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Invalid welcome GIF URL.'
        });
      }
    }

    serverRepo.ensureServer(guildId, guildId);
    const updated = expansionRepo.updateSettings(guildId, patch);
    botBridge.broadcastExpansionSettings(guildId, updated);
    securityRepo.recordAudit(actor.userId, 'expansion_settings_updated', guildId);
    return { settings: updated };
  });

  app.patch('/api/expansion/prefix', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = PrefixPatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid prefix payload.' });
    }

    const guildId = parsed.data.guildId || defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const validation = validateCustomPrefix(parsed.data.prefix);
    if (!validation.ok) {
      return reply.code(400).send({ error: validation.reason });
    }

    const existingServer = serverRepo.listServers().find((s) => s.guildId === guildId);
    const updated = serverRepo.setGuildPrefix(
      guildId,
      existingServer?.guildName ?? guildId,
      validation.prefix
    );
    botBridge.broadcastGuildPrefix(guildId, updated.commandPrefix);
    securityRepo.recordAudit(actor.userId, 'guild_prefix_updated', guildId, updated.commandPrefix);
    return { guildId, prefix: updated.commandPrefix };
  });

  app.post('/api/expansion/aliases', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = AliasCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid alias payload.', issues: parsed.error.issues });
    }

    const guildId = parsed.data.guildId || defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const alias = expansionRepo.setAlias({
      guildId,
      aliasName: parsed.data.aliasName,
      targetCommand: parsed.data.targetCommand,
      createdBy: actor.userId
    });
    const aliases = expansionRepo.listAliases(guildId);
    botBridge.broadcastGuildAliases(guildId, aliases);
    securityRepo.recordAudit(
      actor.userId,
      'custom_alias_set',
      `${guildId}:${alias.aliasName}`,
      alias.targetCommand
    );
    return { alias, aliases };
  });

  app.delete('/api/expansion/aliases/:aliasName', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const { aliasName } = request.params as { aliasName: string };
    const query = GuildQuerySchema.safeParse(request.query);
    const guildId = (query.success ? query.data.guildId : undefined) || defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const removed = expansionRepo.deleteAlias(guildId, decodeURIComponent(aliasName));
    const aliases = expansionRepo.listAliases(guildId);
    botBridge.broadcastGuildAliases(guildId, aliases);
    if (removed) {
      securityRepo.recordAudit(actor.userId, 'custom_alias_deleted', `${guildId}:${aliasName}`);
    }
    return { removed, aliases };
  });

  app.post('/api/expansion/mod/clear-warnings', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = ClearWarningsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid clear-warnings payload.' });
    }
    const guildId = parsed.data.guildId || defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const clearedCount = expansionRepo.clearWarnings(guildId, parsed.data.targetId);
    securityRepo.recordAudit(
      actor.userId,
      'mod_warnings_cleared',
      `${guildId}:${parsed.data.targetId}`,
      `Cleared ${clearedCount}`
    );
    return { clearedCount, modCases: expansionRepo.listModLogs(guildId, null, 30) };
  });

  app.post('/api/expansion/giveaways/:id/end', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const existing = expansionRepo.getGiveaway(id);
    if (!existing) {
      return reply.code(404).send({ error: 'Giveaway not found.' });
    }
    const decision = evaluateAdminPermission(buildPermissionContext(actor, existing.guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const parsed = GiveawayEndSchema.safeParse(request.body ?? {});
    const reroll = parsed.success ? parsed.data.reroll : false;
    const giveaway = expansionRepo.endGiveaway(id, reroll);
    if (giveaway && giveaway.winners.length > 0) {
      const guildName =
        serverRepo.listServers().find((s) => s.guildId === giveaway.guildId)?.guildName ?? null;
      for (const winnerId of giveaway.winners) {
        const dm = notificationRepo.enqueueOrSchedule({
          dedupeKey: `giveaway_win:${giveaway.id}:${winnerId}`,
          userId: winnerId,
          guildId: giveaway.guildId,
          category: 'community',
          eventType: 'giveaway_won',
          mandatory: false,
          payload: {
            giveawayId: giveaway.id,
            prize: giveaway.prize,
            guildName,
            channelId: giveaway.channelId,
            messageId: giveaway.messageId
          }
        });
        if (dm.inserted) {
          botBridge.dispatchDmNotification(dm.record);
        }
      }
    }
    securityRepo.recordAudit(actor.userId, reroll ? 'giveaway_rerolled' : 'giveaway_ended', id);
    return { giveaway };
  });

  app.post('/api/expansion/polls/:id/close', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const { id } = request.params as { id: string };
    const existing = expansionRepo.getPoll(id);
    if (!existing) {
      return reply.code(404).send({ error: 'Poll not found.' });
    }
    const decision = evaluateAdminPermission(buildPermissionContext(actor, existing.guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const poll = expansionRepo.closePoll(id);
    securityRepo.recordAudit(actor.userId, 'poll_closed', id);
    return { poll };
  });

  app.delete('/api/expansion/reaction-panels/:panelId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const { panelId } = request.params as { panelId: string };
    const existing = expansionRepo.getReactionPanel(panelId);
    if (!existing) {
      return reply.code(404).send({ error: 'Reaction role panel not found.' });
    }
    const decision = evaluateAdminPermission(buildPermissionContext(actor, existing.guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const deleted = expansionRepo.deleteReactionPanel(existing.guildId, panelId);
    securityRepo.recordAudit(actor.userId, 'reaction_panel_deleted', panelId);
    return { deleted };
  });
}
