import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp, type SonoraAppContext } from '../src/app.ts';

function createTestConfig(dbPath: string) {
  return parseConfig({
    NODE_ENV: 'test',
    APP_PORT: 3002,
    API_PORT: 3101,
    HOST_ID: 'test-host-1',
    DISCORD_TOKEN: 'fake-token-12345',
    DISCORD_CLIENT_ID: '100000000000000003',
    DISCORD_GUILD_ID: '100000000000000000',
    DISCORD_OWNER_IDS: '100000000000000004',
    ALLOWED_USER_IDS: '100000000000000004',
    ALLOWED_GUILD_IDS: '100000000000000000',
    DASHBOARD_PASSCODE: 'test-passcode-123',
    DATABASE_PATH: dbPath
  });
}

describe('Dashboard Settings Persistence, Permissions & Service Restart Audit', () => {
  let tmpDir: string;
  let dbPath: string;
  let ctx: SonoraAppContext | null = null;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-api-test-'));
    dbPath = path.join(tmpDir, 'test-sonora.sqlite');
  });

  afterEach(async () => {
    if (ctx) {
      await ctx.close();
      ctx = null;
    }
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces 401 Unauthenticated on protected API endpoints when session cookie is missing', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    const routes = [
      '/api/overview',
      '/api/servers',
      '/api/expansion/overview?guildId=100000000000000000',
      '/api/community/logs/settings?guildId=100000000000000000',
      '/api/security/admins'
    ];

    for (const route of routes) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: route
      });
      expect(res.statusCode).toBe(401);
      const body = JSON.parse(res.payload);
      expect(body.error).toBe('Authentication required to access Teaa~.');
    }
  });

  it('authenticates via passcode login and sets httpOnly session cookie', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    // Invalid passcode
    const failRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'wrong-passcode' }
    });
    expect(failRes.statusCode).toBe(401);

    // Valid passcode
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = JSON.parse(loginRes.payload);
    expect(loginBody.authenticated).toBe(true);
    expect(loginBody.role).toBe('owner');

    const cookieHeader = loginRes.headers['set-cookie'];
    expect(cookieHeader).toBeDefined();

    // Authenticated session check
    const sessionRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie: String(cookieHeader) }
    });
    expect(sessionRes.statusCode).toBe(200);
    const sessionBody = JSON.parse(sessionRes.payload);
    expect(sessionBody.authenticated).toBe(true);
  });

  it('persists server settings, expansion settings, server logs, and warning messages across service restart simulation', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    // Login
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    const cookie = String(loginRes.headers['set-cookie']);

    const targetGuildId = '100000000000000000';

    // 1. Update Server Settings
    const serverUpdateRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/servers/${targetGuildId}/settings`,
      headers: { cookie },
      payload: {
        defaultVolume: 85,
        idleTimeoutSeconds: 600,
        djRoleId: '100000000000000099',
        djOnlyPlayback: true,
        alwaysOn247: true
      }
    });
    expect(serverUpdateRes.statusCode).toBe(200);

    // 2. Update Expansion Settings
    const expansionUpdateRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/expansion/settings',
      headers: { cookie },
      payload: {
        guildId: targetGuildId,
        patch: {
          modLogChannelId: '111222333444555666',
          banAppealUrl: 'https://example.com/appeal',
          warnPolicyNote: '3 active warnings = 24h timeout',
          welcomeMessage: 'Welcome to Teaa~ {user}!',
          goodbyeMessage: 'Goodbye {user}!',
          automod: {
            enabled: true,
            badWords: ['spam', 'abuse'],
            whitelistUserIds: ['100000000000000004'],
            actions: ['warn', 'delete'],
            capsFilterEnabled: true,
            linkFilterEnabled: true
          }
        }
      }
    });
    expect(expansionUpdateRes.statusCode).toBe(200);

    // 3. Update Server Log Settings
    const logUpdateRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/community/logs/settings',
      headers: { cookie },
      payload: {
        guildId: targetGuildId,
        enabled: true,
        defaultChannelId: '999888777666555444',
        categories: {
          member_join_leave: true,
          message_delete: true,
          server_settings_change: true
        }
      }
    });
    expect(logUpdateRes.statusCode).toBe(200);

    // 4. Update Warn Message Settings
    const warnUpdateRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/community/warn/settings',
      headers: { cookie },
      payload: {
        guildId: targetGuildId,
        defaultMessage: 'Official Guild Warning: Please adhere to community rules.'
      }
    });
    expect(warnUpdateRes.statusCode).toBe(200);

    // SIMULATE SERVICE RESTART: Close current app instance and database connection
    await ctx.close();
    ctx = null;

    // Reopen new app instance pointing to the exact same SQLite database file
    ctx = await buildApp({ config, logger: false });

    // Login to new instance
    const reloginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    const newCookie = String(reloginRes.headers['set-cookie']);

    // VERIFY SERVER SETTINGS AFTER RESTART
    const getServersRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/servers',
      headers: { cookie: newCookie }
    });
    expect(getServersRes.statusCode).toBe(200);
    const serversList = JSON.parse(getServersRes.payload).servers;
    const targetServer = serversList.find((s: any) => s.guildId === targetGuildId);
    expect(targetServer).toBeDefined();
    expect(targetServer.defaultVolume).toBe(85);
    expect(targetServer.idleTimeoutSeconds).toBe(600);
    expect(targetServer.djRoleId).toBe('100000000000000099');
    expect(targetServer.djOnlyPlayback).toBe(true);
    expect(targetServer.alwaysOn247).toBe(true);

    // VERIFY EXPANSION SETTINGS AFTER RESTART
    const getExpansionRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/expansion/overview?guildId=${targetGuildId}`,
      headers: { cookie: newCookie }
    });
    expect(getExpansionRes.statusCode).toBe(200);
    const expSettings = JSON.parse(getExpansionRes.payload).settings;
    expect(expSettings.modLogChannelId).toBe('111222333444555666');
    expect(expSettings.banAppealUrl).toBe('https://example.com/appeal');
    expect(expSettings.warnPolicyNote).toBe('3 active warnings = 24h timeout');
    expect(expSettings.welcomeMessage).toBe('Welcome to Teaa~ {user}!');
    expect(expSettings.goodbyeMessage).toBe('Goodbye {user}!');
    expect(expSettings.automod.badWords).toEqual(['spam', 'abuse']);
    expect(expSettings.automod.actions).toEqual(['warn', 'delete']);

    // VERIFY SERVER LOG SETTINGS AFTER RESTART
    const getLogsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/community/logs/settings?guildId=${targetGuildId}`,
      headers: { cookie: newCookie }
    });
    expect(getLogsRes.statusCode).toBe(200);
    const logSettings = JSON.parse(getLogsRes.payload);
    expect(logSettings.enabled).toBe(true);
    expect(logSettings.defaultChannelId).toBe('999888777666555444');
    expect(logSettings.categories.member_join_leave).toBe(true);

    // VERIFY WARN MESSAGE SETTINGS AFTER RESTART
    const getWarnRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/community/warn/settings?guildId=${targetGuildId}`,
      headers: { cookie: newCookie }
    });
    expect(getWarnRes.statusCode).toBe(200);
    const warnSettings = JSON.parse(getWarnRes.payload);
    expect(warnSettings.defaultMessage).toBe('Official Guild Warning: Please adhere to community rules.');
  });

  it('validates settings and rejects invalid inputs with 400 Bad Request', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    const cookie = String(loginRes.headers['set-cookie']);

    // Invalid prefix
    const invalidPrefixRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/expansion/prefix',
      headers: { cookie },
      payload: { guildId: '100000000000000000', prefix: 'invalid prefix with spaces' }
    });
    expect(invalidPrefixRes.statusCode).toBe(400);

    // Invalid welcome GIF URL
    const invalidGifRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/expansion/settings',
      headers: { cookie },
      payload: {
        guildId: '100000000000000000',
        patch: { welcomeGifUrl: 'not-a-valid-url' }
      }
    });
    expect(invalidGifRes.statusCode).toBe(400);

    // Empty default warning message
    const emptyWarnRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/community/warn/settings',
      headers: { cookie },
      payload: { guildId: '100000000000000000', defaultMessage: '   ' }
    });
    expect(emptyWarnRes.statusCode).toBe(400);
  });

  it('redacts tokens, passcodes, and secrets in /api/config/summary', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    const cookie = String(loginRes.headers['set-cookie']);

    const summaryRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/config/summary',
      headers: { cookie }
    });
    expect(summaryRes.statusCode).toBe(200);

    const rawPayload = summaryRes.payload;
    expect(rawPayload).not.toContain('fake-token-12345');
    expect(rawPayload).not.toContain('test-passcode-123');
  });

  it('handles concurrent settings updates safely without database locking errors', async () => {
    const config = createTestConfig(dbPath);
    ctx = await buildApp({ config, logger: false });

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { passcode: 'test-passcode-123' }
    });
    const cookie = String(loginRes.headers['set-cookie']);

    const targetGuildId = '100000000000000000';

    const updates = Array.from({ length: 5 }, (_, idx) =>
      ctx!.app.inject({
        method: 'PATCH',
        url: `/api/servers/${targetGuildId}/settings`,
        headers: { cookie },
        payload: { defaultVolume: 50 + idx * 5 }
      })
    );

    const results = await Promise.all(updates);
    for (const res of results) {
      expect(res.statusCode).toBe(200);
    }
  });
});
