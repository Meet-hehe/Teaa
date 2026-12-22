import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { NotificationPreferencesUpdateSchema } from '@sonora/shared';
import type { AuthenticatedActor } from '../auth/session.js';
import type { NotificationRepository, SecurityRepository } from '../db/repositories.js';

export interface NotificationRouteDeps {
  app: FastifyInstance;
  requireActor: (request: FastifyRequest, reply: FastifyReply) => AuthenticatedActor | null;
  notificationRepo: NotificationRepository;
  securityRepo: SecurityRepository;
}

export function registerNotificationRoutes(deps: NotificationRouteDeps): void {
  const { app, requireActor, notificationRepo, securityRepo } = deps;

  app.get('/api/notifications/overview', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const preferences = notificationRepo.getPreferences(actor.userId);
    const history = notificationRepo.listUserHistory(actor.userId, 20);
    const summary = notificationRepo.getSummary();

    return {
      preferences,
      history,
      summary
    };
  });

  app.patch('/api/notifications/preferences', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = NotificationPreferencesUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid notification preferences payload.',
        issues: parsed.error.issues
      });
    }

    const preferences = notificationRepo.updatePreferences(actor.userId, parsed.data);
    securityRepo.recordAudit(
      actor.userId,
      'notification_preferences_updated',
      actor.userId,
      JSON.stringify(parsed.data)
    );
    return { preferences };
  });
}
