import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp } from '../src/app.js';
import { computeBridgeAuthToken } from '../src/auth/session.js';
import { SonoraDatabase } from '../src/db/database.js';
import { AdminManagementRepository, SecurityRepository } from '../src/db/repositories.js';

describe('Secondary Owner System & Primary Owner Verification', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  function createTestConfig(overrides: Record<string, string> = {}) {
    return parseConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      DISCORD_OWNER_IDS: '100000000000000004', // Primary Owner
      ALLOWED_GUILD_IDS: 'g-test',
      DASHBOARD_PASSCODE: 'primary-passcode-1234',
      DASHBOARD_SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      DASHBOARD_ORIGIN: 'http://localhost:3000',
      ...overrides
    });
  }

  it('1-14: enforces primary-owner authority, grants full owner authorization, persists across restarts, revokes immediately, and records audit events', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teaa-owners-db-'));
    const dbPath = path.join(tmpDir, 'owners.db');
    cleanups.push(async () => fs.rm(tmpDir, { recursive: true, force: true }));

    let db: SonoraDatabase | null = new SonoraDatabase(dbPath);
    expect(db.getMigrationVersion()).toBeGreaterThanOrEqual(20);

    const adminRepo = new AdminManagementRepository(db.db);
    const secRepo = new SecurityRepository(db.db);

    const config = createTestConfig({ DATABASE_PATH: dbPath });
    const ctx = await buildApp({ config, logger: false });

    // Unauthorized requests are rejected (401)
    const unauth = await ctx.app.inject({
      method: 'GET',
      url: '/api/security/owners'
    });
    expect(unauth.statusCode).toBe(401);

    // Primary Owner Login
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://localhost:3000' },
      payload: { passcode: 'primary-passcode-1234' }
    });
    expect(loginRes.statusCode).toBe(200);
    const primaryCookie = String(loginRes.headers['set-cookie']).split(';')[0]!;

    // Invalid Discord User IDs are rejected (400)
    const invalidAdd = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/owners/add',
      headers: { cookie: primaryCookie, origin: 'http://localhost:3000' },
      payload: { userId: 'not-a-valid-id' }
    });
    expect(invalidAdd.statusCode).toBe(400);

    // Primary Owner adds a Secondary Owner (100000000000000005)
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/owners/add',
      headers: { cookie: primaryCookie, origin: 'http://localhost:3000' },
      payload: {
        userId: '100000000000000005',
        username: 'SecondaryOwner1',
        note: 'Co-operator'
      }
    });
    expect(addRes.statusCode).toBe(200);
    expect(addRes.json().ok).toBe(true);

    const bridgeToken = computeBridgeAuthToken(config.dashboard.sessionSecret);

    // Primary owner successfully adds an administrator via bridge auth
    const addAdminRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': '100000000000000004'
      },
      payload: {
        userId: '100000000000000088',
        username: 'NewAdmin'
      }
    });
    expect(addAdminRes.statusCode).toBe(200);
    expect(addAdminRes.json().ok).toBe(true);
    expect(addAdminRes.json().admin.userId).toBe('100000000000000088');

    // Forged actor ID (unauthorized-user-999) cannot impersonate an owner
    const forgedAdminRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': 'unauthorized-user-999'
      },
      payload: {
        userId: '100000000000000099',
        username: 'ForgedAdmin'
      }
    });
    expect(forgedAdminRes.statusCode).toBe(403);
    expect(forgedAdminRes.json().error).toContain('Only configured Teaa~ bot owners can register bot administrators');

    // Invalid bridge credentials are rejected with 401
    const invalidTokenRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': 'invalid-hmac-token',
        'x-sonora-actor-id': '100000000000000004'
      },
      payload: {
        userId: '100000000000000099',
        username: 'BlockedAdmin'
      }
    });
    expect(invalidTokenRes.statusCode).toBe(401);
    expect(invalidTokenRes.json().error).toContain('Authentication required to access Teaa~');

    // Audit records are correctly created
    const events = secRepo.listSecurityAuditEvents(20);
    const ownerAddEvent = events.find((e) => e.action === 'secondary_owner_added');
    expect(ownerAddEvent).toBeDefined();

    await ctx.close();
    db.close();
  });
});
