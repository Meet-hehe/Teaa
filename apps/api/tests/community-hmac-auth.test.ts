import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SonoraConfig } from '@sonora/shared';
import { CommunityRepository } from '../src/db/community-repository.js';
import { SonoraDatabase } from '../src/db/database.js';
import { ExpansionRepository, SecurityRepository, ServerRepository } from '../src/db/repositories.js';
import { registerCommunityRoutes } from '../src/routes/community-routes.js';

function makeHmac(secret: string): string {
  return createHmac('sha256', secret).update('sonora:internal:bot-bridge:v1').digest('hex');
}

describe('Community Routes HMAC Bot Auth & SQLite Persistence', () => {
  let tempDir: string;
  let db: SonoraDatabase;
  let app: ReturnType<typeof Fastify>;
  const secret = 'super-secret-key-for-test-32chars';

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'teaa-community-auth-'));
    db = new SonoraDatabase(join(tempDir, 'test.sqlite'));
    const communityRepo = new CommunityRepository(db.db);
    const expansionRepo = new ExpansionRepository(db.db);
    const serverRepo = new ServerRepository(db.db);
    const securityRepo = new SecurityRepository(db.db);

    serverRepo.ensureServer('g-1', 'Guild One');

    app = Fastify({ logger: false });

    const mockConfig: SonoraConfig = {
      apiHost: '127.0.0.1',
      apiPort: 3001,
      dashboardOrigin: 'http://localhost:3000',
      dashboard: {
        passcodeHash: 'hash',
        sessionSecret: secret
      },
      discord: {
        token: 'token',
        clientId: 'bot-123',
        ownerIds: ['owner-99'],
        commandPrefix: '$',
        allowedUserIds: [],
        allowedGuildIds: ['g-1']
      },
      lavalink: { host: '127.0.0.1', port: 2333, password: 'pass' },
      audio: { defaultVolume: 80, localAudioDir: null }
    };

    registerCommunityRoutes({
      app,
      config: mockConfig,
      defaultGuildId: 'g-1',
      communityRepo,
      expansionRepo,
      serverRepo,
      securityRepo,
      requireAuth: (_req, reply) => {
        reply.code(401).send({ error: 'Unauthorized' });
        return null;
      },
      buildPermissionContext: (_actor, guildId) => ({
        guildId,
        userId: _actor.userId ?? 'unknown',
        role: _actor.role ?? 'approved',
        isOwner: _actor.role === 'owner',
        isApprovedUser: true,
        isServerAllowed: true,
        isServerAdmin: _actor.role === 'owner' || _actor.role === 'server_admin' || _actor.role === 'dj',
        hasDjRole: false
      }),
      ensureAllowedGuild: () => {}
    });

    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('rejects missing or invalid HMAC', async () => {
    const noAuth = await app.inject({ method: 'GET', url: '/api/community/confessions/settings?guildId=g-1' });
    expect(noAuth.statusCode).toBe(401);

    const badHmac = await app.inject({
      method: 'GET',
      url: '/api/community/confessions/settings?guildId=g-1',
      headers: { 'x-sonora-bridge-auth': 'invalid-hmac' }
    });
    expect(badHmac.statusCode).toBe(401);
  });

  it('allows non-owner server admins to configure community features while blocking non-admins', async () => {
    const hmac = makeHmac(secret);
    const nonOwnerAdminHeaders = {
      'x-sonora-bridge-auth': hmac,
      'x-sonora-actor-id': 'admin-1',
      'x-sonora-actor-admin': '1'
    };
    const memberHeaders = {
      'x-sonora-bridge-auth': hmac,
      'x-sonora-actor-id': 'member-1',
      'x-sonora-actor-admin': '0'
    };

    const confessRes = await app.inject({
      method: 'PUT',
      url: '/api/community/confessions/settings',
      headers: nonOwnerAdminHeaders,
      payload: { guildId: 'g-1', confessionChannelId: 'ch-confess-1' }
    });
    expect(confessRes.statusCode).toBe(200);

    const suggestRes = await app.inject({
      method: 'PUT',
      url: '/api/community/suggestions/settings',
      headers: nonOwnerAdminHeaders,
      payload: { guildId: 'g-1', suggestionChannelId: 'ch-suggest-1' }
    });
    expect(suggestRes.statusCode).toBe(200);

    const memberDenied = await app.inject({
      method: 'PUT',
      url: '/api/community/suggestions/settings',
      headers: memberHeaders,
      payload: { guildId: 'g-1', suggestionChannelId: 'ch-suggest-bad' }
    });
    expect(memberDenied.statusCode).toBe(403);
  });

  it('strictly blocks non-owners from /api/community/confessions/owner-review', async () => {
    const hmac = makeHmac(secret);

    const adminDenied = await app.inject({
      method: 'GET',
      url: '/api/community/confessions/owner-review?guildId=g-1',
      headers: {
        'x-sonora-bridge-auth': hmac,
        'x-sonora-actor-id': 'admin-1',
        'x-sonora-actor-admin': '1'
      }
    });
    expect(adminDenied.statusCode).toBe(403);

    const ownerAllowed = await app.inject({
      method: 'GET',
      url: '/api/community/confessions/owner-review?guildId=g-1',
      headers: {
        'x-sonora-bridge-auth': hmac,
        'x-sonora-actor-id': 'owner-99',
        'x-sonora-actor-admin': '1'
      }
    });
    expect(ownerAllowed.statusCode).toBe(200);
  });
});
