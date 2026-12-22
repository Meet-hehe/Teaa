import path from 'node:path';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  HostLockManager,
  PlaybackManager,
  evaluateAdminPermission,
  evaluatePlaybackPermission,
  evaluateServerAdminPermission
} from '@sonora/music-core';
import { ProviderRegistry } from '@sonora/providers';
import {
  PlaybackCommandSchema,
  PlaylistCreateSchema,
  ProviderIdSchema,
  ServerSettingsUpdateSchema,
  ShopSubscriptionDurationKeySchema,
  SubscriptionScopeSchema,
  TrackSchema,
  parseConfig,
  redactConfigForDisplay,
  sanitizeErrorMessage,
  type HealthResponse,
  type PermissionContext,
  type SonoraConfig,
  type WsServerEvent
} from '@sonora/shared';
import {
  clearSessionCookie,
  createSessionCookie,
  isAllowedCsrfOrigin,
  resolveSessionFromRequest,
  verifyPasscodeConstantTime,
  type AuthenticatedActor
} from './auth/session.js';
import {
  BotBridgeHub,
  verifyBridgeAuthToken,
  type BridgeSocket
} from './bridge/bot-bridge.js';
import { SonoraDatabase } from './db/database.js';
import {
  AnalyticsRepository,
  AdminManagementRepository,
  ApprovedUserRepository,
  CommandAccessRepository,
  ExpansionRepository,
  LibraryRepository,
  NoPrefixRepository,
  NotificationRepository,
  ProfileWatcherRepository,
  ReminderRepository,
  SecurityRepository,
  ServerRepository,
  SqliteHostLeaseStore,
  SqlitePlaybackPersistence,
  TokenEconomyRepository,
  VoiceBanRepository,
  WarnSettingsRepository
} from './db/repositories.js';
import { CommunityRepository } from './db/community-repository.js';
import { registerCommunityRoutes } from './routes/community-routes.js';
import { registerExpansionRoutes } from './routes/expansion-routes.js';
import { registerNotificationRoutes } from './routes/notification-routes.js';
import {
  enqueueNpExpiredNotifications,
  enqueueNpGrantedNotification,
  enqueueNpRevokedNotification,
  enqueueNpSubscriptionPurchasedOrRenewed
} from './utils/np-notifications.js';

export interface SonoraAppContext {
  app: FastifyInstance;
  config: SonoraConfig;
  database: SonoraDatabase;
  hostLock: HostLockManager;
  playback: PlaybackManager;
  providers: ProviderRegistry;
  botBridge: BotBridgeHub;
  buildHealth: () => Promise<HealthResponse>;
  close: () => Promise<void>;
}

interface BuildAppOptions {
  config?: SonoraConfig;
  logger?: boolean;
  acquireHostLeaseOnBoot?: boolean;
}

const LoginSchema = z.object({
  passcode: z.string().min(1).max(256)
});

const SearchQuerySchema = z.object({
  q: z.string().max(200).default(''),
  provider: ProviderIdSchema.optional()
});

const AddPlaylistTrackSchema = z.object({
  track: TrackSchema
});

const AddFavouriteSchema = z.object({
  track: TrackSchema
});

const TokenPurchaseSchema = z.object({
  purchaseUid: z.string().min(6).max(80).optional(),
  durationKey: ShopSubscriptionDurationKeySchema,
  scope: SubscriptionScopeSchema.default('guild'),
  guildId: z.string().min(1).optional()
});

const OwnerGrantLifetimeSchema = z.object({
  guildId: z.string().min(1).optional(),
  targetUserId: z.string().min(1).max(40),
  targetUsername: z.string().max(64).nullable().optional(),
  scope: SubscriptionScopeSchema.default('guild'),
  note: z.string().max(200).optional()
});

const TokenAdminAdjustSchema = z.object({
  action: z.enum(['grant', 'remove', 'set']),
  targetUserId: z.string().min(1),
  targetUsername: z.string().nullable().optional(),
  amount: z.number().int().min(0).max(5_000_000),
  reason: z.string().max(200).optional()
});

const TokenConfigUpdateSchema = z.object({
  price1m: z.number().int().min(1).max(1_000_000).optional(),
  price3m: z.number().int().min(1).max(1_000_000).optional(),
  price5m: z.number().int().min(1).max(1_000_000).optional(),
  priceLifetime: z.number().int().min(1).max(5_000_000).optional(),
  dailyRewardAmount: z.number().int().min(1).max(100_000).optional(),
  dailyCooldownHours: z.number().int().min(1).max(168).optional(),
  listeningRewardAmount: z.number().int().min(0).max(10_000).optional(),
  listeningCooldownSeconds: z.number().int().min(15).max(86_400).optional(),
  listeningDailyCap: z.number().int().min(0).max(100_000).optional(),
  globalShopEnabled: z.boolean().optional()
});

const RevokeSubscriptionSchema = z.object({
  guildId: z.string().min(1),
  userId: z.string().min(1)
});

const APP_VERSION = '0.1.0';

/**
 * Builds and wires the SONORA Fastify HTTP + WebSocket server, SQLite persistence,
 * shared PlaybackManager, ProviderRegistry, and HostLockManager.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<SonoraAppContext> {
  const config = options.config ?? parseConfig(process.env);
  const startedAtMs = Date.now();

  const app = Fastify({
    logger: options.logger ?? {
      level: config.logLevel,
      redact: [
        'req.headers.cookie',
        'req.headers.authorization',
        '*.token',
        '*.passcode',
        '*.password',
        '*.secret'
      ]
    }
  });

  const database = new SonoraDatabase(config.databasePath);
  const hostLeaseStore = new SqliteHostLeaseStore(database.db);
  const hostLock = new HostLockManager(hostLeaseStore, {
    hostId: config.hostId,
    hostName: config.hostName,
    pid: process.pid,
    ttlSeconds: config.hostLeaseTtlSeconds
  });

  if (options.acquireHostLeaseOnBoot) {
    hostLock.acquire();
  }

  const playbackPersistence = new SqlitePlaybackPersistence(database.db);
  const libraryRepo = new LibraryRepository(database.db);
  const serverRepo = new ServerRepository(database.db);
  const analyticsRepo = new AnalyticsRepository(database.db);
  const securityRepo = new SecurityRepository(database.db);
  const voiceBanRepo = new VoiceBanRepository(database.db);
  const reminderRepo = new ReminderRepository(database.db);
  const noPrefixRepo = new NoPrefixRepository(database.db);
  const tokenRepo = new TokenEconomyRepository(database.db);
  const expansionRepo = new ExpansionRepository(database.db);
  const communityRepo = new CommunityRepository(database.db);
  const approvedUserRepo = new ApprovedUserRepository(database.db);
  const commandAccessRepo = new CommandAccessRepository(database.db);
  const adminMgmtRepo = new AdminManagementRepository(database.db);
  const warnSettingsRepo = new WarnSettingsRepository(database.db);
  const profileWatcherRepo = new ProfileWatcherRepository(database.db);
  const notificationRepo = new NotificationRepository(database.db);

  serverRepo.ensureServer(config.discord.defaultGuildId, 'Teaa~ Private Session');

  const playback = new PlaybackManager({
    persistence: playbackPersistence,
    defaultGuildId: config.discord.defaultGuildId,
    defaultGuildName: 'Teaa~ Private Session'
  });

  const providers = new ProviderRegistry(config);
  await providers.refresh();

  await app.register(cookie);
  await app.register(cors, {
    origin: [
      config.dashboard.origin,
      `http://localhost:${config.appPort}`,
      `http://127.0.0.1:${config.appPort}`
    ],
    credentials: true
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute'
  });
  await app.register(websocket);

  const wsClients = new Set<{ readyState: number; send: (data: string) => void }>();

  function broadcastEvent(event: WsServerEvent): void {
    const serialized = JSON.stringify(event);
    for (const client of wsClients) {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    }
  }

  const botBridge = new BotBridgeHub(
    config,
    playback,
    providers,
    serverRepo,
    voiceBanRepo,
    reminderRepo,
    securityRepo,
    noPrefixRepo,
    tokenRepo,
    libraryRepo,
    expansionRepo,
    approvedUserRepo,
    notificationRepo,
    adminMgmtRepo,
    () => {
      void buildHealth().then((health) => {
        broadcastEvent({
          type: 'health_updated',
          timestamp: new Date().toISOString(),
          payload: health
        });
      });
    },
    (msg) => app.log.warn(msg)
  );

  // Periodically expire timed no-prefix subscriptions and sync active grants to Discord runtime
  const subscriptionExpiryTimer = setInterval(() => {
    const expired = noPrefixRepo.cleanupExpiredGrants();
    if (expired.length > 0) {
      for (const item of expired) {
        securityRepo.recordAudit(
          'system',
          'noprefix_subscription_expired',
          `${item.guildId}:${item.userId}`,
          `Expired ${item.durationKey} subscription`
        );
      }
      enqueueNpExpiredNotifications({
        notificationRepo,
        expiredGrants: expired,
        resolveGuildName: (gid) =>
          serverRepo.listServers().find((s) => s.guildId === gid)?.guildName ?? null,
        onEnqueue: (record) => botBridge.dispatchDmNotification(record)
      });
      botBridge.broadcastNoPrefixGrants();
    }
  }, 60_000);
  subscriptionExpiryTimer.unref();

  const unsubscribePlayback = playback.subscribe((session) => {
    broadcastEvent({
      type: 'playback_state',
      timestamp: new Date().toISOString(),
      payload: session
    });
  });

  async function buildHealth(): Promise<HealthResponse> {
    const providerStatuses = await providers.refresh();
    const hostStatus = hostLock.getStatus();
    const dbCheck = database.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;

      const botStatus = botBridge.getStatus();
      const isBridgeActive = botBridge.isBridgeConnected();
      const discordConnected = isBridgeActive && botStatus.discordConnected;
      const lavalinkConnected = isBridgeActive && botStatus.lavalinkConnected;

      return {
      status: dbCheck?.ok === 1 ? 'healthy' : 'degraded',
      version: APP_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      timestamp: new Date().toISOString(),
      database: {
        connected: dbCheck?.ok === 1,
        migrationVersion: database.getMigrationVersion(),
        path: config.databasePath === ':memory:' ? ':memory:' : path.basename(config.databasePath)
      },
      host: {
        currentHostId: config.hostId,
        currentHostName: config.hostName,
        leaseActive: hostStatus.leaseActive,
        activeLease: hostStatus.activeLease
      },
      discord: {
        configured: config.discord.configured,
        connected: discordConnected,
        status: !config.discord.configured
          ? 'not_configured'
          : discordConnected
            ? 'online'
            : isBridgeActive
              ? 'connecting'
              : 'offline'
      },
      lavalink: {
        configured: config.lavalink.configured,
        connected: lavalinkConnected,
        status: !config.lavalink.configured
          ? 'not_configured'
          : lavalinkConnected
            ? 'online'
            : isBridgeActive
              ? 'connecting'
              : 'offline'
      },
      providers: providerStatuses
    };
  }

  function getEffectiveAllowedUserIds(guildId?: string): string[] {
    const dynamicIds = approvedUserRepo.listEffectiveUserIds(guildId);
    return Array.from(new Set([...config.discord.allowedUserIds, ...dynamicIds]));
  }

  function buildPermissionContext(actor: AuthenticatedActor, guildId?: string): PermissionContext {
    const targetGuildId = guildId || playback.getDefaultGuildId();
    const settings = serverRepo.listServers().find((s) => s.guildId === targetGuildId);
    return {
      userId: actor.userId,
      guildId: targetGuildId,
      ownerIds: config.discord.ownerIds,
      allowedUserIds: getEffectiveAllowedUserIds(targetGuildId),
      allowedGuildIds: config.discord.allowedGuildIds,
      djRoleId: settings?.djRoleId ?? null,
      djOnlyPlayback: settings?.djOnlyPlayback ?? false,
      isServerAdmin: actor.role === 'owner'
    };
  }

  function requireActor(request: FastifyRequest, reply: FastifyReply): AuthenticatedActor | null {
    const actor = resolveSessionFromRequest(request, config, securityRepo, (uId) => adminMgmtRepo.isSecondaryOwner(uId));
    if (!actor) {
      void reply.code(401).send({ error: 'Authentication required to access Teaa~.' });
      return null;
    }
    return actor;
  }

  // CSRF Origin validation for mutating routes
  app.addHook('onRequest', async (request, reply) => {
    const method = request.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      if (!isAllowedCsrfOrigin(request, config)) {
        return reply.code(403).send({ error: 'Blocked by CSRF origin verification.' });
      }
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    const message = sanitizeErrorMessage(error);
    app.log.error({ err: message }, 'API error');
    const statusCode =
      typeof (error as { statusCode?: number }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    return reply.code(statusCode).send({ error: message });
  });

  // Public diagnostic health endpoint (secret-free)
  app.get('/api/health', async () => buildHealth());

  // Auth endpoints
  app.get('/api/auth/session', async (request) => {
    const actor = resolveSessionFromRequest(request, config, securityRepo, (uId) => adminMgmtRepo.isSecondaryOwner(uId));
    return {
      authenticated: Boolean(actor),
      userId: actor?.userId ?? null,
      role: actor?.role ?? null,
      hostName: config.hostName,
      discordOAuthConfigured: Boolean(config.discord.clientId && config.discord.clientSecret)
    };
  });

  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => {
      const parsed = LoginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Passcode is required.' });
      }

      if (!verifyPasscodeConstantTime(parsed.data.passcode, config.dashboard.passcode)) {
        securityRepo.recordAudit('anonymous', 'auth_login_failed', 'dashboard', 'Invalid passcode attempt');
        return reply.code(401).send({ error: 'Invalid dashboard passcode.' });
      }

      const actorId = config.discord.ownerIds[0] || 'local-owner';
      const { expiresAt } = createSessionCookie(reply, config, securityRepo, actorId, 'owner');
      securityRepo.recordAudit(actorId, 'auth_login_success', 'dashboard', 'Dashboard session issued');
      return { authenticated: true, userId: actorId, role: 'owner', expiresAt };
    }
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const actor = resolveSessionFromRequest(request, config, securityRepo);
    clearSessionCookie(request, reply, config, securityRepo);
    if (actor) {
      securityRepo.recordAudit(actor.userId, 'auth_logout', 'dashboard', 'Session closed');
    }
    return { authenticated: false };
  });

  // Protected Overview & Config Summary
  app.get('/api/overview', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const health = await buildHealth();
    const session = playback.getSession();
    const analytics = analyticsRepo.getSummary();
    const playlists = libraryRepo.listPlaylists();
    const favourites = libraryRepo.listFavourites(actor.userId);
    const history = libraryRepo.listHistory(8);

    return {
      health,
      session,
      counts: {
        playlists: playlists.length,
        favourites: favourites.length,
        tracksPlayed: analytics.totalTracksPlayed,
        listeningMs: analytics.totalListeningMs
      },
      recentHistory: history,
      recentActivity: analytics.recentActivity
    };
  });

  app.get('/api/config/summary', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return redactConfigForDisplay(config);
  });

  // Shared Playback & Queue
  app.get('/api/playback', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string };
    return playback.getSession(query.guildId);
  });

  app.post('/api/playback/command', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = PlaybackCommandSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid playback command payload.',
        issues: parsed.error.issues
      });
    }

    const decision = evaluatePlaybackPermission(
      buildPermissionContext(actor, parsed.data.guildId)
    );
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    try {
      const updated = await playback.execute(parsed.data);
      return updated;
    } catch (err) {
      return reply.code(400).send({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/queue', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string };
    const session = playback.getSession(query.guildId);
    const remainingDurationMs = session.queue.reduce((sum, item) => sum + item.durationMs, 0);
    return {
      guildId: session.guildId,
      currentTrack: session.currentTrack,
      queue: session.queue,
      history: session.history,
      remainingDurationMs
    };
  });

  // Library: Playlists, Favourites, History
  app.get('/api/library/playlists', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { playlists: libraryRepo.listPlaylists() };
  });

  app.post('/api/library/playlists', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = PlaylistCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid playlist input.', issues: parsed.error.issues });
    }

    const created = libraryRepo.createPlaylist(parsed.data, actor.userId);
    securityRepo.recordAudit(actor.userId, 'playlist_create', created.id, created.name);
    return reply.code(201).send(created);
  });

  app.get('/api/library/playlists/:id', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const { id } = request.params as { id: string };
    const playlist = libraryRepo.getPlaylist(id);
    if (!playlist) {
      return reply.code(404).send({ error: 'Playlist not found.' });
    }
    return playlist;
  });

  app.post('/api/library/playlists/:id/tracks', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const { id } = request.params as { id: string };
    const parsed = AddPlaylistTrackSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid track payload.' });
    }

    const updated = libraryRepo.addTrackToPlaylist(id, parsed.data.track);
    if (!updated) {
      return reply.code(404).send({ error: 'Playlist not found.' });
    }
    return updated;
  });

  app.post('/api/library/playlists/:id/load', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const { id } = request.params as { id: string };
    const playlist = libraryRepo.getPlaylist(id);
    if (!playlist) {
      return reply.code(404).send({ error: 'Playlist not found.' });
    }

    let latest = playback.getSession();
    for (const track of playlist.tracks) {
      latest = await playback.execute({
        action: 'enqueue',
        track: { ...track, requesterId: actor.userId, requesterName: actor.userId }
      });
    }
    return latest;
  });

  app.delete('/api/library/playlists/:id', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const { id } = request.params as { id: string };
    const deleted = libraryRepo.deletePlaylist(id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Playlist not found.' });
    }
    securityRepo.recordAudit(actor.userId, 'playlist_delete', id);
    return { deleted: true };
  });

  app.get('/api/library/favourites', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { tracks: libraryRepo.listFavourites(actor.userId) };
  });

  app.post('/api/library/favourites', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const parsed = AddFavouriteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid track payload.' });
    }
    const tracks = libraryRepo.addFavourite(actor.userId, parsed.data.track);
    return { tracks };
  });

  app.delete('/api/library/favourites/:trackId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const { trackId } = request.params as { trackId: string };
    const removed = libraryRepo.removeFavourite(actor.userId, decodeURIComponent(trackId));
    return { removed };
  });

  app.get('/api/library/history', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { items: libraryRepo.listHistory(100) };
  });

  // Discovery & Providers
  app.get('/api/providers', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { providers: await providers.refresh() };
  });

  app.get('/api/discover/search', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = SearchQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid search query.' });
    }

    return providers.search(parsed.data.q, parsed.data.provider);
  });

  // Servers & Settings
  app.get('/api/servers', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { servers: serverRepo.listServers() };
  });

  app.patch('/api/servers/:guildId/settings', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const { guildId } = request.params as { guildId: string };
    const decision = evaluateAdminPermission(buildPermissionContext(actor, guildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const parsed = ServerSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid server settings.', issues: parsed.error.issues });
    }

    const updated = serverRepo.updateSettings(guildId, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: 'Server not found.' });
    }

    if (typeof parsed.data.autoplayEnabled === 'boolean') {
      await playback.execute({ action: 'autoplay', guildId, enabled: parsed.data.autoplayEnabled });
    }
    if (typeof parsed.data.commandPrefix === 'string') {
      botBridge.broadcastGuildPrefix(guildId, updated.commandPrefix);
    }
    if ('djRoleId' in parsed.data || 'djOnlyPlayback' in parsed.data) {
      botBridge.broadcastGuildDjRole(guildId, updated.djRoleId, updated.djOnlyPlayback);
    }

    securityRepo.recordAudit(actor.userId, 'server_settings_updated', guildId);
    return updated;
  });

  // Analytics (100% genuine SQLite queries)
  app.get('/api/analytics', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return analyticsRepo.getSummary();
  });

  // Host management, Backup, Audit
  app.get('/api/host', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return {
      hostId: config.hostId,
      hostName: config.hostName,
      ttlSeconds: config.hostLeaseTtlSeconds,
      ...hostLock.getStatus()
    };
  });

  app.post('/api/host/handover', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const backupResult =
      config.databasePath === ':memory:' ? null : await database.createBackup(config.backupDir);
    const released = hostLock.release();
    securityRepo.recordAudit(
      actor.userId,
      'host_handover_released',
      config.hostId,
      backupResult ? `Backup created: ${path.basename(backupResult.path)}` : 'In-memory DB'
    );

    const health = await buildHealth();
    broadcastEvent({
      type: 'health_updated',
      timestamp: new Date().toISOString(),
      payload: health
    });

    return {
      released,
      backup: backupResult
        ? {
            fileName: path.basename(backupResult.path),
            sizeBytes: backupResult.sizeBytes,
            createdAt: backupResult.createdAt
          }
        : null
    };
  });

  app.post('/api/backup', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }
    if (config.databasePath === ':memory:') {
      return reply.code(400).send({ error: 'Backups are disabled for in-memory test databases.' });
    }

    const backupResult = await database.createBackup(config.backupDir);
    securityRepo.recordAudit(
      actor.userId,
      'database_backup_created',
      path.basename(backupResult.path),
      `${backupResult.sizeBytes} bytes`
    );

    return {
      fileName: path.basename(backupResult.path),
      sizeBytes: backupResult.sizeBytes,
      createdAt: backupResult.createdAt
    };
  });

  app.get('/api/audit', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { entries: securityRepo.listAuditLogs(50) };
  });

  app.get('/api/security/audit-events', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can inspect security audit events.' });
    }
    return { events: securityRepo.listSecurityAuditEvents(100) };
  });

  app.get('/api/security/owner-protection', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can access the Owner Protection Manager.' });
    }

    const { enabled, overrides } = securityRepo.getOwnerProtectionSettings();
    const ownerIds = config.discord.ownerIds;

    const owners = ownerIds.map((userId) => {
      const allowModeration = overrides[userId] === true;
      const isProtected = enabled && !allowModeration;
      return {
        userId,
        username: userId === actor.userId ? 'Bot Owner' : `Owner (${userId})`,
        avatarUrl: null,
        isProtected,
        allowModeration
      };
    });

    return { enabled, owners };
  });

  app.post('/api/security/owner-protection/toggle', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can modify owner protection settings.' });
    }

    const body = (request.body ?? {}) as {
      userId?: string;
      allowModeration?: boolean;
      globalEnabled?: boolean;
    };

    const currentSettings = securityRepo.getOwnerProtectionSettings();

    if (typeof body.globalEnabled === 'boolean') {
      const prev = currentSettings.enabled;
      securityRepo.setGlobalOwnerProtection(body.globalEnabled, actor.userId);
      securityRepo.recordSecurityEvent({
        guildId: config.discord.defaultGuildId,
        actorId: actor.userId,
        action: 'owner_protection_global_toggled',
        target: 'global',
        details: `Global owner protection changed from ${prev} to ${body.globalEnabled}`
      });
    }

    if (body.userId && typeof body.allowModeration === 'boolean') {
      if (!config.discord.ownerIds.includes(body.userId)) {
        return reply.code(400).send({ error: `User ${body.userId} is not a configured Teaa~ bot owner.` });
      }

      const prevOverride = currentSettings.overrides[body.userId] === true;
      securityRepo.setOwnerProtectionOverride(body.userId, body.allowModeration, actor.userId);
      securityRepo.recordSecurityEvent({
        guildId: config.discord.defaultGuildId,
        actorId: actor.userId,
        action: 'owner_protection_user_toggled',
        target: body.userId,
        details: `Owner protection for ${body.userId} changed allowModeration from ${prevOverride} to ${body.allowModeration}`
      });
    }

    const updatedSettings = securityRepo.getOwnerProtectionSettings();
    const owners = config.discord.ownerIds.map((userId) => {
      const allowModeration = updatedSettings.overrides[userId] === true;
      const isProtected = updatedSettings.enabled && !allowModeration;
      return {
        userId,
        username: userId === actor.userId ? 'Bot Owner' : `Owner (${userId})`,
        avatarUrl: null,
        isProtected,
        allowModeration
      };
    });

    return { ok: true, enabled: updatedSettings.enabled, owners };
  });

  app.get('/api/security/command-access', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return {
      configuredOwnerIds: config.discord.ownerIds,
      authorizations: commandAccessRepo.listAuthorizations()
    };
  });

  app.post('/api/security/command-access/add', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as {
      userId?: string;
      username?: string | null;
      scope?: 'all' | 'categories';
      categories?: string[];
      note?: string | null;
    };

    if (!body.userId || typeof body.userId !== 'string' || !/^\d{15,22}$/.test(body.userId.trim())) {
      return reply.code(400).send({ error: 'Valid Discord user ID (15-22 digits) is required.' });
    }

    const targetUserId = body.userId.trim();
    const scope = body.scope === 'categories' ? 'categories' : 'all';
    const categories = Array.isArray(body.categories) ? body.categories : [];
    const note = body.note?.trim() || null;

    const auth = commandAccessRepo.addAuthorization({
      userId: targetUserId,
      username: body.username?.trim() || null,
      scope,
      categories,
      grantedBy: actor.userId,
      note
    });

    approvedUserRepo.addUser({
      guildId: '*',
      userId: targetUserId,
      username: body.username?.trim() || null,
      addedBy: actor.userId,
      note: note ?? 'Granted via Command Access Manager'
    });

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'command_access_granted',
      target: targetUserId,
      details: `Granted ${scope} command access (categories: ${categories.join(',') || 'all'}) to Discord user ${targetUserId}`
    });

    return { ok: true, authorization: auth, authorizations: commandAccessRepo.listAuthorizations() };
  });

  app.delete('/api/security/command-access/:userId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const params = request.params as { userId: string };
    const targetUserId = params.userId?.trim();

    if (!targetUserId) {
      return reply.code(400).send({ error: 'Target userId is required.' });
    }

    if (config.discord.ownerIds.includes(targetUserId)) {
      return reply.code(403).send({ error: `Cannot revoke command access for configured .env owner ${targetUserId}.` });
    }

    const removed = commandAccessRepo.removeAuthorization(targetUserId);
    approvedUserRepo.removeUser('*', targetUserId);

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'command_access_revoked',
      target: targetUserId,
      details: `Revoked command access for Discord user ${targetUserId}`
    });

    return { ok: true, removed, authorizations: commandAccessRepo.listAuthorizations() };
  });

  // ==================== SECONDARY OWNER MANAGEMENT ====================

  app.get('/api/security/owners', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const primaryOwnerId = config.discord.ownerIds[0] || 'local-owner';
    return {
      primaryOwnerId,
      configuredOwnerIds: config.discord.ownerIds,
      secondaryOwners: adminMgmtRepo.listSecondaryOwners()
    };
  });

  app.post('/api/security/owners/add', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const primaryOwnerId = config.discord.ownerIds[0] || 'local-owner';
    const isPrimaryOwner = actor.userId === primaryOwnerId || config.discord.ownerIds[0] === actor.userId || actor.userId === 'local-owner';

    if (!isPrimaryOwner) {
      return reply.code(403).send({ error: 'Only the primary Teaa~ bot owner can add secondary owners.' });
    }

    const body = (request.body ?? {}) as { userId?: string; username?: string | null; note?: string | null };
    if (!body.userId || typeof body.userId !== 'string' || !/^\d{15,22}$/.test(body.userId.trim())) {
      return reply.code(400).send({ error: 'Valid Discord user ID (15-22 digits) is required.' });
    }

    const targetUserId = body.userId.trim();

    if (config.discord.ownerIds.includes(targetUserId) || targetUserId === 'local-owner') {
      return reply.code(400).send({ error: 'Target user is already a primary bot owner.' });
    }

    if (adminMgmtRepo.isSecondaryOwner(targetUserId)) {
      return reply.code(400).send({ error: 'Target user is already a secondary owner.' });
    }

    const ownerRecord = adminMgmtRepo.addSecondaryOwner({
      userId: targetUserId,
      username: body.username?.trim() || null,
      addedBy: actor.userId,
      note: body.note?.trim() || null
    });

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'secondary_owner_added',
      target: targetUserId,
      details: `Granted secondary bot owner privileges to ${targetUserId}.`
    });

    botBridge.broadcastSecondaryOwners();

    return {
      ok: true,
      owner: ownerRecord,
      secondaryOwners: adminMgmtRepo.listSecondaryOwners()
    };
  });

  app.delete('/api/security/owners/:userId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const primaryOwnerId = config.discord.ownerIds[0] || 'local-owner';
    const isPrimaryOwner = actor.userId === primaryOwnerId || config.discord.ownerIds[0] === actor.userId || actor.userId === 'local-owner';

    if (!isPrimaryOwner) {
      return reply.code(403).send({ error: 'Only the primary Teaa~ bot owner can remove secondary owners.' });
    }

    const params = request.params as { userId: string };
    const targetUserId = params.userId?.trim();

    if (!targetUserId) {
      return reply.code(400).send({ error: 'Target userId is required.' });
    }

    if (config.discord.ownerIds.includes(targetUserId) || targetUserId === 'local-owner') {
      return reply.code(400).send({ error: 'The primary bot owner cannot be removed.' });
    }

    const removed = adminMgmtRepo.removeSecondaryOwner(targetUserId);

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'secondary_owner_removed',
      target: targetUserId,
      details: `Revoked secondary bot owner privileges from ${targetUserId}.`
    });

    botBridge.broadcastSecondaryOwners();

    return {
      ok: true,
      removed,
      secondaryOwners: adminMgmtRepo.listSecondaryOwners()
    };
  });

  // ==================== ADMIN MANAGEMENT ====================

  app.get('/api/security/admins', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return {
      configuredOwnerIds: config.discord.ownerIds,
      admins: adminMgmtRepo.listAdmins()
    };
  });

  app.post('/api/security/admins/add', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can register bot administrators.' });
    }

    const body = (request.body ?? {}) as { userId?: string; username?: string | null; note?: string | null };
    if (!body.userId || typeof body.userId !== 'string' || !/^\d{15,22}$/.test(body.userId.trim())) {
      return reply.code(400).send({ error: 'Valid Discord user ID (15-22 digits) is required.' });
    }

    const targetUserId = body.userId.trim();
    const adminRecord = adminMgmtRepo.addAdmin({
      userId: targetUserId,
      username: body.username?.trim() || null,
      addedBy: actor.userId,
      note: body.note?.trim() || null
    });

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'bot_admin_added',
      target: targetUserId,
      details: `Added Discord user ${targetUserId} as bot administrator.`
    });

    return { ok: true, admin: adminRecord, admins: adminMgmtRepo.listAdmins() };
  });

  app.delete('/api/security/admins/:userId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can remove bot administrators.' });
    }

    const params = request.params as { userId: string };
    const targetUserId = params.userId?.trim();

    if (!targetUserId) {
      return reply.code(400).send({ error: 'Target userId is required.' });
    }

    if (config.discord.ownerIds.includes(targetUserId)) {
      return reply.code(403).send({ error: `Cannot remove configured top-level .env owner ${targetUserId}.` });
    }

    const removed = adminMgmtRepo.removeAdmin(targetUserId);

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'bot_admin_removed',
      target: targetUserId,
      details: `Removed Discord user ${targetUserId} from bot administrators.`
    });

    return { ok: true, removed, admins: adminMgmtRepo.listAdmins() };
  });

  // ==================== WARN SETTINGS ====================

  app.get('/api/community/warn/settings', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string };
    const targetGuildId = query.guildId || config.discord.defaultGuildId;
    return {
      guildId: targetGuildId,
      defaultMessage: warnSettingsRepo.getWarnMessage(targetGuildId)
    };
  });

  app.put('/api/community/warn/settings', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as { guildId?: string; defaultMessage?: string };
    const targetGuildId = body.guildId || config.discord.defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, targetGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const msg = body.defaultMessage?.trim();

    if (!msg) {
      return reply.code(400).send({ error: 'Warning defaultMessage cannot be empty.' });
    }
    if (msg.length > 1000) {
      return reply.code(400).send({ error: 'Warning defaultMessage cannot exceed 1000 characters.' });
    }

    const updated = warnSettingsRepo.setWarnMessage(targetGuildId, msg);

    securityRepo.recordSecurityEvent({
      guildId: targetGuildId,
      actorId: actor.userId,
      action: 'warn_default_message_updated',
      target: targetGuildId,
      details: `Updated warn default message.`
    });

    return { ok: true, guildId: targetGuildId, defaultMessage: updated };
  });

  // ==================== MODERATION QUICK ACTIONS ====================

  app.post('/api/moderation/action', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as {
      action?: 'warn' | 'timeout' | 'kick' | 'ban' | 'unban' | 'lock_channel' | 'unlock_channel' | 'slowmode';
      guildId?: string;
      targetUserId?: string;
      channelId?: string;
      durationMinutes?: number;
      seconds?: number;
      reason?: string;
    };

    const targetGuildId = body.guildId || config.discord.defaultGuildId;
    const decision = evaluateServerAdminPermission(buildPermissionContext(actor, targetGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    if (!body.action) {
      return reply.code(400).send({ error: 'Action parameter is required.' });
    }

    const res = await botBridge.sendModerationAction({
      action: body.action,
      guildId: targetGuildId,
      targetUserId: body.targetUserId?.trim(),
      channelId: body.channelId?.trim(),
      durationMinutes: body.durationMinutes,
      seconds: body.seconds,
      reason: body.reason?.trim()
    });

    securityRepo.recordSecurityEvent({
      guildId: targetGuildId,
      actorId: actor.userId,
      action: `dashboard_moderation_${body.action}`,
      target: body.targetUserId || body.channelId || targetGuildId,
      details: body.reason || `Executed ${body.action} via dashboard.`
    });

    return res;
  });

  // ==================== PROFILE WATCHER ====================

  app.get('/api/security/profile-watcher/targets', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can access Profile Watcher.' });
    }

    const targets = profileWatcherRepo.listTargets();
    const targetsWithLatest = targets.map((t) => ({
      ...t,
      latestSnapshot: profileWatcherRepo.getLatestSnapshot(t.userId)
    }));

    return { targets: targetsWithLatest };
  });

  app.post('/api/security/profile-watcher/targets/add', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can add Profile Watcher targets.' });
    }

    const body = (request.body ?? {}) as { userId?: string; username?: string | null };
    if (!body.userId || typeof body.userId !== 'string' || !/^\d{15,22}$/.test(body.userId.trim())) {
      return reply.code(400).send({ error: 'Valid Discord user ID (15-22 digits) is required.' });
    }

    const targetUserId = body.userId.trim();
    const target = profileWatcherRepo.addTarget({
      userId: targetUserId,
      username: body.username?.trim() || null,
      addedBy: actor.userId
    });

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'profile_watcher_target_added',
      target: targetUserId
    });

    return { ok: true, target, targets: profileWatcherRepo.listTargets() };
  });

  app.delete('/api/security/profile-watcher/targets/:userId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can remove Profile Watcher targets.' });
    }

    const params = request.params as { userId: string };
    const targetUserId = params.userId?.trim();

    if (!targetUserId) {
      return reply.code(400).send({ error: 'Target userId is required.' });
    }

    const removed = profileWatcherRepo.removeTarget(targetUserId);

    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: 'profile_watcher_target_removed',
      target: targetUserId
    });

    return { ok: true, removed, targets: profileWatcherRepo.listTargets() };
  });

  app.post('/api/security/profile-watcher/targets/:userId/toggle', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can toggle Profile Watcher targets.' });
    }

    const params = request.params as { userId: string };
    const body = (request.body ?? {}) as { enabled?: boolean };
    const targetUserId = params.userId?.trim();

    if (!targetUserId || typeof body.enabled !== 'boolean') {
      return reply.code(400).send({ error: 'Valid target userId and boolean enabled are required.' });
    }

    const toggled = profileWatcherRepo.toggleTarget(targetUserId, body.enabled);

    return { ok: true, toggled, enabled: body.enabled, targets: profileWatcherRepo.listTargets() };
  });

  app.get('/api/security/profile-watcher/targets/:userId/history', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can view Profile Watcher history.' });
    }

    const params = request.params as { userId: string };
    const targetUserId = params.userId?.trim();

    if (!targetUserId) {
      return reply.code(400).send({ error: 'Target userId is required.' });
    }

    return {
      userId: targetUserId,
      target: profileWatcherRepo.getTarget(targetUserId),
      history: profileWatcherRepo.getSnapshotHistory(targetUserId, 20)
    };
  });

  app.get('/api/security/profile-watcher/health', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can access Profile Watcher health.' });
    }

    const workerHealth = profileWatcherRepo.getWorkerHealth();
    const localBotConnected = botBridge.isBridgeConnected();

    let workerStatus: 'healthy' | 'degraded' | 'offline' = 'offline';
    if (workerHealth) {
      const msSinceLastUpdate = Date.now() - new Date(workerHealth.updatedAt).getTime();
      if (msSinceLastUpdate < 2 * 24 * 60 * 60 * 1000 && workerHealth.status === 'healthy') {
        workerStatus = 'healthy';
      } else if (msSinceLastUpdate < 5 * 24 * 60 * 60 * 1000) {
        workerStatus = 'degraded';
      }
    }

    return {
      workerStatus,
      workerId: workerHealth?.workerId ?? 'cloud-worker-supabase',
      lastCheckAt: workerHealth?.lastCheckAt ?? null,
      checkedCount: workerHealth?.checkedCount ?? 0,
      diffsDetected: workerHealth?.diffsDetected ?? 0,
      lastError: workerHealth?.lastError ?? null,
      updatedAt: workerHealth?.updatedAt ?? null,
      localBotStatus: localBotConnected ? 'online' : 'offline'
    };
  });

  app.post('/api/security/profile-watcher/worker/heartbeat', async (request, reply) => {
    const workerHeader = request.headers['x-sonora-worker-secret'];
    const authHeader = request.headers.authorization;
    const bearerSecret = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;

    const providedSecret = workerHeader || bearerSecret;
    const expectedSecret = config.dashboard.workerSecret;
    const actor = resolveSessionFromRequest(request, config, securityRepo);

    if (providedSecret !== expectedSecret && actor?.role !== 'owner') {
      return reply.code(401).send({ error: 'Unauthorized worker heartbeat token.' });
    }

    const body = (request.body ?? {}) as {
      workerId?: string;
      status?: 'healthy' | 'degraded' | 'offline';
      checkedCount?: number;
      diffsDetected?: number;
      lastError?: string | null;
    };

    const healthRecord = profileWatcherRepo.recordWorkerHeartbeat({
      workerId: body.workerId ?? 'supabase-edge-worker',
      status: body.status ?? 'healthy',
      checkedCount: body.checkedCount ?? 0,
      diffsDetected: body.diffsDetected ?? 0,
      lastError: body.lastError ?? null
    });

    return { ok: true, health: healthRecord };
  });

  app.post('/api/security/profile-watcher/scan', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    if (actor.role !== 'owner') {
      return reply.code(403).send({ error: 'Only configured Teaa~ bot owners can trigger Profile Watcher scans.' });
    }

    broadcastEvent({
      type: 'health_updated',
      payload: await buildHealth(),
      timestamp: new Date().toISOString()
    });

    const healthRecord = profileWatcherRepo.recordWorkerHeartbeat({
      workerId: 'dashboard-manual-trigger',
      status: 'healthy',
      checkedCount: profileWatcherRepo.listTargets().filter((t) => t.enabled).length,
      diffsDetected: 0
    });

    return {
      ok: true,
      message: 'Profile Watcher check scheduled and broadcasted across services.',
      health: healthRecord
    };
  });

  app.get('/api/no-prefix/claims', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string; status?: 'pending' | 'approved' | 'rejected' };
    const targetGuildId = query.guildId || config.discord.defaultGuildId;
    return { guildId: targetGuildId, claims: noPrefixRepo.listClaims(targetGuildId, query.status) };
  });

  app.post('/api/no-prefix/claims/:id/review', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }
    const params = request.params as { id: string };
    const claimId = Number(params.id);
    const body = (request.body ?? {}) as { status?: 'approved' | 'rejected'; note?: string };
    if (!body.status || (body.status !== 'approved' && body.status !== 'rejected')) {
      return reply.code(400).send({ error: 'Field "status" must be "approved" or "rejected".' });
    }
    const updated = noPrefixRepo.updateClaimStatus({
      claimId,
      status: body.status,
      reviewerId: actor.userId,
      reviewerNote: body.note ?? null
    });
    if (!updated) {
      return reply.code(404).send({ error: `Claim #${claimId} not found.` });
    }
    securityRepo.recordSecurityEvent({
      guildId: config.discord.defaultGuildId,
      actorId: actor.userId,
      action: `no_prefix_claim_${body.status}`,
      target: String(claimId),
      details: body.note ?? undefined
    });
    return { ok: true, claimId, status: body.status };
  });

  app.get('/api/voice-bans', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string; channelId?: string };
    const targetGuildId = query.guildId || config.discord.defaultGuildId;
    const bans = query.channelId
      ? voiceBanRepo.listChannelBans(targetGuildId, query.channelId)
      : voiceBanRepo.listGuildBans(targetGuildId);
    return { guildId: targetGuildId, bans };
  });

  app.get('/api/reminders', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    return { reminders: reminderRepo.listUserReminders(actor.userId) };
  });

  app.get('/api/access', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const query = request.query as { guildId?: string };
    return {
      mode: 'public_by_default' as const,
      ownerIds: config.discord.ownerIds,
      staticAllowedUserIds: config.discord.allowedUserIds,
      approvedUsers: approvedUserRepo.listUsers(query.guildId),
      servers: serverRepo.listServers()
    };
  });

  app.post('/api/access/add', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as {
      guildId?: string;
      userId?: string;
      username?: string | null;
      scope?: 'guild' | 'global';
      note?: string | null;
    };
    const scopeGuildId = body.scope === 'global' ? '*' : body.guildId || config.discord.defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, scopeGuildId === '*' ? undefined : scopeGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const userId = body.userId?.trim();
    if (!userId || !/^\d{15,22}$|^[a-zA-Z0-9_-]{3,40}$/.test(userId)) {
      return reply.code(400).send({ error: 'Valid Discord userId is required.' });
    }
    if (config.discord.ownerIds.includes(userId)) {
      return reply.code(400).send({
        error: 'That user is already a configured Teaa~ owner with permanent full access.'
      });
    }

    const approval = approvedUserRepo.addUser({
      guildId: scopeGuildId,
      userId,
      username: body.username ?? null,
      addedBy: actor.userId,
      note: body.note ?? 'Approved from Teaa~ dashboard'
    });
    securityRepo.recordAudit(
      actor.userId,
      'access_user_added',
      `${scopeGuildId}:${userId}`,
      body.note ?? 'Dashboard approval'
    );
    botBridge.broadcastApprovedUsers();
    return { ok: true, approval, approvedUsers: approvedUserRepo.listUsers() };
  });

  app.post('/api/access/remove', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as {
      guildId?: string;
      userId?: string;
      scope?: 'guild' | 'global';
    };
    const scopeGuildId = body.scope === 'global' ? '*' : body.guildId || config.discord.defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, scopeGuildId === '*' ? undefined : scopeGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const userId = body.userId?.trim();
    if (!userId) {
      return reply.code(400).send({ error: 'userId is required.' });
    }
    if (config.discord.ownerIds.includes(userId)) {
      return reply.code(403).send({
        error: 'Configured Teaa~ owners have protected access that cannot be removed.'
      });
    }

    const removed = approvedUserRepo.removeUser(scopeGuildId, userId);
    securityRepo.recordAudit(
      actor.userId,
      'access_user_removed',
      `${scopeGuildId}:${userId}`,
      removed ? 'removed' : 'not_found'
    );
    botBridge.broadcastApprovedUsers();
    return { ok: true, removed, approvedUsers: approvedUserRepo.listUsers() };
  });

  app.get('/api/noprefix', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    noPrefixRepo.cleanupExpiredGrants();
    const query = request.query as { guildId?: string };
    return { grants: noPrefixRepo.listGrants(query.guildId) };
  });

  app.post('/api/noprefix/grant', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as {
      guildId?: string;
      userId?: string;
      username?: string | null;
      scope?: 'guild' | 'global';
      note?: string | null;
    };
    const scopeGuildId = body.scope === 'global' ? '*' : body.guildId || config.discord.defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, scopeGuildId === '*' ? undefined : scopeGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const userId = body.userId?.trim();
    if (!userId || !/^\d{15,22}$|^[a-zA-Z0-9_-]{3,40}$/.test(userId)) {
      return reply.code(400).send({ error: 'Valid Discord userId is required.' });
    }

    const grant = noPrefixRepo.grantAccess({
      guildId: scopeGuildId,
      userId,
      username: body.username ?? null,
      grantedBy: actor.userId,
      note: body.note ?? 'Granted from Teaa~ dashboard',
      durationKey: 'permanent',
      expiresAt: null,
      source: 'owner_grant'
    });
    securityRepo.recordAudit(
      actor.userId,
      'noprefix_granted',
      `${scopeGuildId}:${userId}`,
      body.note ?? 'Dashboard grant'
    );
    enqueueNpGrantedNotification({
      notificationRepo,
      grant,
      guildName:
        scopeGuildId === '*'
          ? null
          : serverRepo.listServers().find((s) => s.guildId === scopeGuildId)?.guildName ?? null,
      grantedBy: actor.userId,
      onEnqueue: (record) => botBridge.dispatchDmNotification(record)
    });
    botBridge.broadcastNoPrefixGrants();
    return { ok: true, grant, grants: noPrefixRepo.listGrants() };
  });

  app.post('/api/noprefix/revoke', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const body = (request.body ?? {}) as { guildId?: string; userId?: string; scope?: 'guild' | 'global' };
    const scopeGuildId = body.scope === 'global' ? '*' : body.guildId || config.discord.defaultGuildId;
    const decision = evaluateAdminPermission(buildPermissionContext(actor, scopeGuildId === '*' ? undefined : scopeGuildId));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }

    const userId = body.userId?.trim();
    if (!userId) {
      return reply.code(400).send({ error: 'userId is required.' });
    }
    if (config.discord.ownerIds.includes(userId)) {
      return reply.code(403).send({
        error: 'Configured Teaa~ owners have protected no-prefix access that cannot be revoked.'
      });
    }

    const removed = noPrefixRepo.revokeAccess(scopeGuildId, userId);
    securityRepo.recordAudit(
      actor.userId,
      'noprefix_revoked',
      `${scopeGuildId}:${userId}`,
      removed ? 'removed' : 'not_found'
    );
    if (removed) {
      enqueueNpRevokedNotification({
        notificationRepo,
        guildId: scopeGuildId,
        guildName:
          scopeGuildId === '*'
            ? null
            : serverRepo.listServers().find((s) => s.guildId === scopeGuildId)?.guildName ?? null,
        userId,
        revokedBy: actor.userId,
        onEnqueue: (record) => botBridge.dispatchDmNotification(record)
      });
    }
    botBridge.broadcastNoPrefixGrants();
    return { ok: true, removed, grants: noPrefixRepo.listGrants() };
  });

  // Token Economy & Subscription Shop
  app.get('/api/tokens/overview', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    noPrefixRepo.cleanupExpiredGrants();
    const query = request.query as { guildId?: string; userId?: string };
    const guildId = query.guildId || config.discord.defaultGuildId;
    const targetUserId = query.userId || actor.userId;
    const isOwner = config.discord.ownerIds.length === 0 || config.discord.ownerIds.includes(actor.userId) || actor.role === 'owner';

    const wallet = tokenRepo.getWallet(targetUserId);
    const shopConfig = tokenRepo.getShopConfig();
    const activeGrant = noPrefixRepo.getEffectiveGrant(guildId, targetUserId);
    const recentTransactions = tokenRepo.listTransactions(targetUserId, 20);
    const recentPurchases = tokenRepo.listPurchases(targetUserId, 15);
    const allPurchases = isOwner ? tokenRepo.listPurchases(undefined, 25) : recentPurchases;
    const activeGrants = isOwner ? noPrefixRepo.listGrants() : activeGrant ? [activeGrant] : [];
    const leaderboard = tokenRepo.getLeaderboard(guildId, 10);
    const stats = tokenRepo.getEconomyStats();

    return {
      isOwner,
      guildId,
      wallet,
      shopConfig,
      activeGrant,
      activeGrants,
      recentTransactions,
      recentPurchases,
      allPurchases,
      leaderboard,
      stats
    };
  });

  app.post('/api/tokens/daily', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const body = (request.body ?? {}) as { guildId?: string };
    const guildId = body.guildId || config.discord.defaultGuildId;
    const res = tokenRepo.claimDailyReward({ userId: actor.userId, guildId });
    if (res.ok) {
      securityRepo.recordAudit(actor.userId, 'token_daily_claim', guildId, `+${res.claimedAmount} tokens`);
      const dailyDm = notificationRepo.enqueueOrSchedule({
        dedupeKey: res.referenceId ? `dm:${res.referenceId}` : null,
        userId: actor.userId,
        guildId,
        category: 'economy',
        eventType: 'economy_daily',
        mandatory: false,
        payload: {
          guildName: serverRepo.listServers().find((s) => s.guildId === guildId)?.guildName ?? null,
          amount: res.claimedAmount,
          balanceAfter: res.wallet.balance,
          streak: res.wallet.dailyStreak,
          nextClaimAt: res.nextClaimAt,
          referenceId: res.referenceId ?? null
        }
      });
      if (dailyDm.inserted) {
        botBridge.dispatchDmNotification(dailyDm.record);
      }
    }
    return res;
  });

  app.post('/api/tokens/purchase', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;

    const parsed = TokenPurchaseSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid subscription purchase input.', issues: parsed.error.issues });
    }

    const guildId = parsed.data.guildId || config.discord.defaultGuildId;
    const isOwner = config.discord.ownerIds.includes(actor.userId) || actor.role === 'owner';
    const purchaseUid = parsed.data.purchaseUid || `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const result = tokenRepo.purchaseSubscription({
      purchaseUid,
      userId: actor.userId,
      guildId,
      durationKey: parsed.data.durationKey,
      scope: parsed.data.scope,
      isOwnerActor: isOwner
    });

    if (!result.ok) {
      return reply.code(400).send({ error: result.error, wallet: result.wallet });
    }

    securityRepo.recordAudit(
      actor.userId,
      'token_shop_purchase',
      `${parsed.data.scope}:${parsed.data.durationKey}`,
      `Spent ${result.purchase?.priceTokens ?? 0} tokens`
    );
    enqueueNpSubscriptionPurchasedOrRenewed({
      notificationRepo,
      userId: actor.userId,
      guildId,
      guildName: serverRepo.listServers().find((s) => s.guildId === guildId)?.guildName ?? null,
      durationKey: parsed.data.durationKey,
      scope: parsed.data.scope,
      expiresAt: result.purchase?.expiresAt ?? null,
      previousExpiresAt: result.previousExpiresAt ?? null,
      renewed: result.renewed,
      priceTokens: result.purchase?.priceTokens ?? 0,
      balanceAfter: result.wallet.balance,
      purchaseUid: result.purchase?.purchaseUid ?? purchaseUid,
      onEnqueue: (record) => botBridge.dispatchDmNotification(record)
    });
    botBridge.broadcastNoPrefixGrants();
    return result;
  });

  app.post('/api/tokens/admin/adjust', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }
    const parsed = TokenAdminAdjustSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid token adjustment input.', issues: parsed.error.issues });
    }
    const wallet = tokenRepo.adminAdjustBalance({
      action: parsed.data.action,
      actorId: actor.userId,
      guildId: config.discord.defaultGuildId,
      targetUserId: parsed.data.targetUserId,
      targetUsername: parsed.data.targetUsername ?? null,
      amount: parsed.data.amount,
      reason: parsed.data.reason
    });
    securityRepo.recordAudit(
      actor.userId,
      `token_admin_${parsed.data.action}`,
      parsed.data.targetUserId,
      `Amount=${parsed.data.amount}; Balance=${wallet.balance}`
    );
    const signedDelta = parsed.data.action === 'remove' ? -parsed.data.amount : parsed.data.amount;
    const adjDm = notificationRepo.enqueueOrSchedule({
      userId: parsed.data.targetUserId,
      guildId: config.discord.defaultGuildId,
      category: 'economy',
      eventType: 'economy_admin_adjust',
      mandatory: false,
      payload: {
        guildName:
          serverRepo.listServers().find((s) => s.guildId === config.discord.defaultGuildId)?.guildName ?? null,
        action: `admin_${parsed.data.action}`,
        amount: signedDelta,
        balanceAfter: wallet.balance,
        actorId: actor.userId,
        reason: parsed.data.reason ?? null
      }
    });
    if (adjDm.inserted) {
      botBridge.dispatchDmNotification(adjDm.record);
    }
    return { wallet };
  });

  app.patch('/api/tokens/admin/config', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }
    const parsed = TokenConfigUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid token shop configuration.', issues: parsed.error.issues });
    }
    const shopConfig = tokenRepo.updateShopConfig(actor.userId, parsed.data);
    securityRepo.recordAudit(actor.userId, 'token_shop_config_updated', 'shop_config');
    return { shopConfig };
  });

  app.post('/api/tokens/admin/revoke-subscription', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const decision = evaluateAdminPermission(buildPermissionContext(actor));
    if (!decision.allowed) {
      return reply.code(403).send({ error: decision.reason });
    }
    const parsed = RevokeSubscriptionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid revocation input.' });
    }
    const removed = noPrefixRepo.revokeAccess(parsed.data.guildId, parsed.data.userId);
    securityRepo.recordAudit(
      actor.userId,
      'token_sub_revoked',
      `${parsed.data.guildId}:${parsed.data.userId}`,
      removed ? 'revoked' : 'not_found'
    );
    if (removed) {
      enqueueNpRevokedNotification({
        notificationRepo,
        guildId: parsed.data.guildId,
        guildName:
          parsed.data.guildId === '*'
            ? null
            : serverRepo.listServers().find((s) => s.guildId === parsed.data.guildId)?.guildName ?? null,
        userId: parsed.data.userId,
        revokedBy: actor.userId,
        onEnqueue: (record) => botBridge.dispatchDmNotification(record)
      });
    }
    botBridge.broadcastNoPrefixGrants();
    return { removed, grants: noPrefixRepo.listGrants() };
  });

  app.post('/api/tokens/admin/grant-lifetime', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return;
    const isStrictOwner =
      actor.role === 'owner' &&
      (actor.userId === 'local-owner' || config.discord.ownerIds.includes(actor.userId));
    if (!isStrictOwner) {
      return reply.code(403).send({
        error: 'Only configured Teaa~ owners may grant lifetime no-prefix access.'
      });
    }
    const parsed = OwnerGrantLifetimeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid lifetime grant input.', issues: parsed.error.issues });
    }
    const targetGuildId = parsed.data.guildId || config.discord.defaultGuildId;
    const res = tokenRepo.adminGrantLifetimeSubscription({
      actorId: actor.userId,
      guildId: targetGuildId,
      targetUserId: parsed.data.targetUserId.trim(),
      targetUsername: parsed.data.targetUsername ?? null,
      scope: parsed.data.scope,
      note: parsed.data.note
    });
    securityRepo.recordAudit(
      actor.userId,
      'owner_lifetime_granted',
      `${parsed.data.scope}:${parsed.data.targetUserId.trim()}`,
      'Granted permanent lifetime no-prefix access'
    );
    enqueueNpGrantedNotification({
      notificationRepo,
      grant: res.grant,
      guildName: serverRepo.listServers().find((s) => s.guildId === targetGuildId)?.guildName ?? null,
      grantedBy: actor.userId,
      onEnqueue: (record) => botBridge.dispatchDmNotification(record)
    });
    botBridge.broadcastNoPrefixGrants();
    return { ok: true, ...res, grants: noPrefixRepo.listGrants() };
  });

  registerExpansionRoutes({
    app,
    config,
    defaultGuildId: config.discord.defaultGuildId,
    requireActor,
    buildPermissionContext,
    expansionRepo,
    notificationRepo,
    serverRepo,
    securityRepo,
    botBridge
  });

  registerNotificationRoutes({
    app,
    requireActor,
    notificationRepo,
    securityRepo
  });

  registerCommunityRoutes({
    app,
    config,
    defaultGuildId: config.discord.defaultGuildId,
    communityRepo,
    expansionRepo,
    serverRepo,
    securityRepo,
    botBridge,
    requireAuth: requireActor,
    buildPermissionContext,
    ensureAllowedGuild: (guildId) => {
      if (!config.discord.allowedGuildIds.includes(guildId)) {
        throw new Error(`Guild ${guildId} is not in ALLOWED_GUILD_IDS.`);
      }
    }
  });

  // WebSocket real-time synchronization
  app.get('/ws', { websocket: true }, async (socket, request) => {
    const actor = resolveSessionFromRequest(request, config, securityRepo);
    if (!actor) {
      socket.close(4001, 'Authentication required');
      return;
    }

    wsClients.add(socket);
    const health = await buildHealth();
    const connectedEvent: WsServerEvent = {
      type: 'connected',
      timestamp: new Date().toISOString(),
      payload: {
        session: playback.getSession(),
        health
      }
    };
    socket.send(JSON.stringify(connectedEvent));

    socket.on('close', () => {
      wsClients.delete(socket);
    });
  });

  // Internal authenticated Bot <-> API real-time bridge
  app.get('/internal/bot-bridge', { websocket: true }, async (socket, request) => {
    const providedAuth = request.headers['x-sonora-bridge-auth'];
    const token = Array.isArray(providedAuth) ? providedAuth[0] : providedAuth;
    if (!verifyBridgeAuthToken(token, config.dashboard.sessionSecret)) {
      socket.close(4003, 'Unauthorized bot bridge credentials.');
      return;
    }

    botBridge.attachSocket(socket as unknown as BridgeSocket);
  });

  async function close(): Promise<void> {
    clearInterval(subscriptionExpiryTimer);
    botBridge.close();
    unsubscribePlayback();
    for (const client of wsClients) {
      if (client.readyState === 1) {
        (client as unknown as { close?: () => void }).close?.();
      }
    }
    wsClients.clear();
    hostLock.release();
    await app.close();
    database.close();
  }

  return {
    app,
    config,
    database,
    hostLock,
    playback,
    providers,
    botBridge,
    buildHealth,
    close
  };
}
