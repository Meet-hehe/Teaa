import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp } from '../src/app.js';
import { computeBridgeAuthToken } from '../src/auth/session.js';
import { SonoraDatabase } from '../src/db/database.js';

describe('Admin Bridge & Owner Authorization Integration', () => {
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
      DISCORD_OWNER_IDS: '100000000000000001', // Primary Owner
      ALLOWED_GUILD_IDS: 'g-test',
      DASHBOARD_PASSCODE: 'primary-passcode-1234',
      DASHBOARD_SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      DASHBOARD_ORIGIN: 'http://localhost:3000',
      ...overrides
    });
  }

  it('verifies owner authorization, rejects forged actor IDs, invalid HMAC tokens, and verifies admin persistence', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teaa-admin-bridge-'));
    const dbPath = path.join(tmpDir, 'admin-bridge.db');
    cleanups.push(async () => fs.rm(tmpDir, { recursive: true, force: true }));

    const config = createTestConfig({ DATABASE_PATH: dbPath });
    const ctx = await buildApp({ config, logger: false });
    cleanups.push(async () => ctx.close());

    const bridgeToken = computeBridgeAuthToken(config.dashboard.sessionSecret);

    // 1. Primary Owner successfully registers a bot administrator via bridge
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': '100000000000000001'
      },
      payload: {
        userId: '100000000000000088',
        username: 'NewAdminUser',
        note: 'Added via primary owner'
      }
    });
    expect(addRes.statusCode).toBe(200);
    expect(addRes.json().ok).toBe(true);
    expect(addRes.json().admin.userId).toBe('100000000000000088');

    // 2. Administrator is persisted and visible in admin list
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/security/admins',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': '100000000000000001'
      }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().admins).toHaveLength(1);
    expect(listRes.json().admins[0].userId).toBe('100000000000000088');

    // 3. Unauthorized Discord user (random-user-999) cannot add administrators
    const unauthAddRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': 'random-user-999'
      },
      payload: {
        userId: '100000000000000099',
        username: 'UnauthorizedAdmin'
      }
    });
    expect(unauthAddRes.statusCode).toBe(403);
    expect(unauthAddRes.json().error).toContain('Only configured Teaa~ bot owners can register bot administrators');

    // 4. Invalid bridge HMAC token is rejected with 401
    const invalidHmacRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-bridge-auth': 'invalid-hmac-secret-token',
        'x-sonora-actor-id': '100000000000000001'
      },
      payload: {
        userId: '100000000000000099'
      }
    });
    expect(invalidHmacRes.statusCode).toBe(401);

    // 5. Forged actor ID cannot impersonate an owner without valid HMAC
    const forgedNoHmacRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/security/admins/add',
      headers: {
        'x-sonora-actor-id': '100000000000000001'
      },
      payload: {
        userId: '100000000000000099'
      }
    });
    expect(forgedNoHmacRes.statusCode).toBe(401);

    // 6. Primary Owner successfully removes an administrator ($removeadmin)
    const removeRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/security/admins/100000000000000088',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': '100000000000000001'
      }
    });
    expect(removeRes.statusCode).toBe(200);
    expect(removeRes.json().removed).toBe(true);

    // 7. Verify admin list is empty after removal
    const listResAfter = await ctx.app.inject({
      method: 'GET',
      url: '/api/security/admins',
      headers: {
        'x-sonora-bridge-auth': bridgeToken,
        'x-sonora-actor-id': '100000000000000001'
      }
    });
    expect(listResAfter.statusCode).toBe(200);
    expect(listResAfter.json().admins).toHaveLength(0);
  });
});
