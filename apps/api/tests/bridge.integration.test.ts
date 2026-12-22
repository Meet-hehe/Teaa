import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseConfig } from '@sonora/shared';
import { buildApp, type SonoraAppContext } from '../src/app.js';
import { computeBridgeAuthToken } from '../src/bridge/bot-bridge.js';
import { ApiBridgeClient } from '../../bot/src/bridge-client.js';

function waitForMessage(ws: WebSocket, predicate: (msg: any) => boolean): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket message')), 5000);
    const handler = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(String(raw));
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(parsed);
      }
    };
    ws.on('message', handler);
  });
}

describe('Bot <-> API <-> Dashboard real-time bridge integration (mocked WS client)', () => {
  const contexts: SonoraAppContext[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.close();
    }
    while (contexts.length > 0) {
      await contexts.pop()?.close();
    }
  });

  it('synchronizes commands, permissions, exclusivity, and audio directives over WebSockets', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      DISCORD_TOKEN: 'mock-token-for-config-check',
      DISCORD_CLIENT_ID: '123456789',
      DISCORD_OWNER_IDS: 'owner-user',
      ALLOWED_USER_IDS: 'friend-user',
      ALLOWED_GUILD_IDS: 'guild-1',
      LAVALINK_PASSWORD: 'test-lavalink-password',
      DASHBOARD_PASSCODE: 'bridge-test-pass',
      DASHBOARD_ORIGIN: 'http://localhost:3000'
    });

    const ctx = await buildApp({ config, logger: false, acquireHostLeaseOnBoot: true });
    contexts.push(ctx);
    const address = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = address.replace(/^http/, 'ws');

    // 1. Unauthorized bot bridge connection is rejected with 4003
    const unauthBridge = new WebSocket(`${wsBase}/internal/bot-bridge`);
    sockets.push(unauthBridge);
    const unauthCode = await new Promise<number>((resolve) => {
      unauthBridge.on('close', (code) => resolve(code));
    });
    expect(unauthCode).toBe(4003);

    // 2. Authorized bot bridge connects and receives bridge_welcome
    const authHeader = computeBridgeAuthToken(config.dashboard.sessionSecret);
    const botWs = new WebSocket(`${wsBase}/internal/bot-bridge`, {
      headers: { 'x-sonora-bridge-auth': authHeader }
    });
    sockets.push(botWs);
    const welcome = await waitForMessage(botWs, (m) => m.type === 'bridge_welcome');
    expect(welcome.payload.hostId).toBe(config.hostId);

    // 3. Second simultaneous bot bridge is rejected with 4009 exclusivity
    const secondBotWs = new WebSocket(`${wsBase}/internal/bot-bridge`, {
      headers: { 'x-sonora-bridge-auth': authHeader }
    });
    sockets.push(secondBotWs);
    const conflictCode = await new Promise<number>((resolve) => {
      secondBotWs.on('close', (code) => resolve(code));
    });
    expect(conflictCode).toBe(4009);

    // 4. Bot reports live Discord & Lavalink online status
    botWs.send(
      JSON.stringify({
        type: 'bot_status',
        payload: {
          discordConnected: true,
          discordTag: 'SONORA#0001',
          lavalinkConnected: true,
          lavalinkNodeId: 'sonora-primary',
          enabledSources: ['soundcloud', 'http', 'local'],
          guilds: [{ guildId: 'guild-1', guildName: 'Private Lounge' }]
        }
      })
    );

    // 5. Authenticate Dashboard session cookie and connect Dashboard WS
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://localhost:3000' },
      payload: { passcode: 'bridge-test-pass' }
    });
    const cookieHeader = String(loginRes.headers['set-cookie']).split(';')[0]!;
    const dashWs = new WebSocket(`${wsBase}/ws`, { headers: { cookie: cookieHeader } });
    sockets.push(dashWs);
    const dashConnected = await waitForMessage(dashWs, (m) => m.type === 'connected');
    expect(dashConnected.payload.health.discord.status).toBe('online');
    expect(dashConnected.payload.health.lavalink.status).toBe('online');

    // 6. Unallowlisted server command is denied cleanly (while ordinary guild members work by default)
    botWs.send(
      JSON.stringify({
        type: 'bot_command',
        requestId: 'req-denied',
        payload: {
          userId: 'stranger-user',
          guildId: 'guild-unapproved',
          command: { action: 'pause' }
        }
      })
    );
    const deniedResult = await waitForMessage(
      botWs,
      (m) => m.type === 'bot_command_result' && m.requestId === 'req-denied'
    );
    expect(deniedResult.payload.ok).toBe(false);

    // 7. Approved Discord user enqueues a track -> updates Dashboard WS AND sends play_track directive
    const directivePromise = waitForMessage(
      botWs,
      (m) => m.type === 'audio_directive' && m.payload.directive === 'play_track'
    );
    const dashPlaybackPromise = waitForMessage(
      dashWs,
      (m) => m.type === 'playback_state' && m.payload.currentTrack?.id === 'soundcloud:1'
    );

    botWs.send(
      JSON.stringify({
        type: 'bot_command',
        requestId: 'req-enqueue',
        payload: {
          userId: 'friend-user',
          guildId: 'guild-1',
          guildName: 'Private Lounge',
          command: {
            action: 'enqueue',
            track: {
              id: 'soundcloud:1',
              title: 'Nocturne Signal',
              artist: 'Aether',
              durationMs: 180_000,
              provider: 'soundcloud',
              isStream: false
            }
          }
        }
      })
    );

    const [directive, dashUpdate] = await Promise.all([directivePromise, dashPlaybackPromise]);
    expect(directive.payload.track.title).toBe('Nocturne Signal');
    expect(dashUpdate.payload.status).toBe('playing');

    // 8. Dashboard volume control pushes set_volume directive to Discord bot
    const volumeDirectivePromise = waitForMessage(
      botWs,
      (m) => m.type === 'audio_directive' && m.payload.directive === 'set_volume'
    );
    const dashVolRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/playback/command',
      headers: { cookie: cookieHeader },
      payload: { action: 'volume', guildId: 'guild-1', volume: 65 }
    });
    expect(dashVolRes.statusCode).toBe(200);
    const volumeDirective = await volumeDirectivePromise;
    expect(volumeDirective.payload.volume).toBe(65);

    // 9. API dispatches expansionOp (server_logs_setup) to bot bridge and receives setup response
    const opPromise = ctx.botBridge.expansionOp({
      action: 'server_logs_setup',
      guildId: 'guild-1',
      existingMappings: {}
    });

    const msg = await waitForMessage(botWs, (m) => m.type === 'bot_expansion_op');
    expect(msg.payload.action).toBe('server_logs_setup');

    botWs.send(
      JSON.stringify({
        type: 'bot_expansion_result',
        requestId: msg.requestId,
        payload: {
          ok: true,
          setup: {
            ok: true,
            categoryId: 'cat-123',
            createdChannels: [{ eventType: 'message_delete', channelId: 'ch-del', channelName: 'message-delete' }],
            reusedChannels: [],
            failedChannels: []
          }
        }
      })
    );

    const setupRes = await opPromise;
    expect(setupRes.ok).toBe(true);
    expect(setupRes.setup?.ok).toBe(true);
    expect(setupRes.setup?.categoryId).toBe('cat-123');
  });

  it('automatically reconnects ApiBridgeClient and restores status after API restart', async () => {
    const initialConfig = parseConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      DASHBOARD_PASSCODE: 'restart-test-pass',
      DASHBOARD_ORIGIN: 'http://localhost:3000'
    });

    const ctx1 = await buildApp({ config: initialConfig, logger: false, acquireHostLeaseOnBoot: true });
    const address = await ctx1.app.listen({ port: 0, host: '127.0.0.1' });
    const boundPort = Number(new URL(address).port);

    const botConfig = parseConfig({
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_PORT: String(boundPort),
      DASHBOARD_PASSCODE: 'restart-test-pass',
      DASHBOARD_ORIGIN: 'http://localhost:3000'
    });

    const bridgeClient = new ApiBridgeClient(
      botConfig,
      () => undefined,
      () => undefined,
      () => undefined
    );

    let reconnectedCount = 0;
    bridgeClient.onReconnected(() => {
      reconnectedCount += 1;
    });

    try {
      await bridgeClient.connectInitial(5000, 200);
      bridgeClient.updateStatus({
        discordConnected: true,
        discordTag: 'SONORA#7257',
        lavalinkConnected: true,
        lavalinkNodeId: 'sonora-primary',
        enabledSources: ['soundcloud', 'http'],
        guilds: []
      });
      expect(bridgeClient.isConnected()).toBe(true);

      // Simulate API restart (e.g. tsx watch reload) on the same port
      await ctx1.close();

      const ctx2 = await buildApp({ config: botConfig, logger: false, acquireHostLeaseOnBoot: true });
      contexts.push(ctx2);
      await ctx2.app.listen({ port: boundPort, host: '127.0.0.1' });

      // Wait up to 5s for ApiBridgeClient auto-reconnect (1.5s interval) and server bot_status ingestion
      const deadline = Date.now() + 5000;
      let health = await ctx2.buildHealth();
      while (
        (!bridgeClient.isConnected() || reconnectedCount === 0 || !health.discord.connected) &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 100));
        health = await ctx2.buildHealth();
      }

      expect(bridgeClient.isConnected()).toBe(true);
      expect(reconnectedCount).toBeGreaterThanOrEqual(1);
      expect(health.discord.connected).toBe(true);
      expect(health.lavalink.connected).toBe(true);
    } finally {
      bridgeClient.close();
    }
  });

  it('synchronizes approved users between API HTTP routes, SQLite, BotBridgeHub, and ApiBridgeClient', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teaa-access-bridge-'));
    const dbPath = path.join(tempDir, 'teaa-access.db');
    let bridgeClient: ApiBridgeClient | null = null;
    try {
      const apiConfig = parseConfig({
        NODE_ENV: 'test',
        DATABASE_PATH: dbPath,
        DASHBOARD_PASSCODE: 'access-test-pass',
        DASHBOARD_ORIGIN: 'http://localhost:3000',
        DISCORD_OWNER_IDS: 'owner-1',
        ALLOWED_USER_IDS: 'owner-1',
        ALLOWED_GUILD_IDS: 'guild-1'
      });

      const ctx1 = await buildApp({ config: apiConfig, logger: false, acquireHostLeaseOnBoot: true });
      contexts.push(ctx1);
      const address = await ctx1.app.listen({ port: 0, host: '127.0.0.1' });
      const boundPort = Number(new URL(address).port);

      const botConfig = parseConfig({
        NODE_ENV: 'test',
        API_HOST: '127.0.0.1',
        API_PORT: String(boundPort),
        DASHBOARD_PASSCODE: 'access-test-pass',
        DASHBOARD_ORIGIN: 'http://localhost:3000',
        DISCORD_OWNER_IDS: 'owner-1',
        ALLOWED_USER_IDS: 'owner-1',
        ALLOWED_GUILD_IDS: 'guild-1'
      });

      bridgeClient = new ApiBridgeClient(
        botConfig,
        () => undefined,
        () => undefined,
        () => undefined
      );
      await bridgeClient.connectInitial(5000, 100);

      // Second account starts denied in both bot runtime and API bridge
      expect(bridgeClient.getEffectiveAllowedUserIds('guild-1')).not.toContain('second-acct');

      // Add second account via bridge (same flow as $access add / /access add)
      const added = await bridgeClient.accessOp({
        action: 'add',
        guildId: 'guild-1',
        userId: 'second-acct',
        username: 'SecondAcct',
        addedBy: 'owner-1',
        note: 'Alt account'
      });
      expect(added.hasAccess).toBe(true);
      expect(bridgeClient.getEffectiveAllowedUserIds('guild-1')).toContain('second-acct');
      expect(bridgeClient.hasNoPrefixAccess('guild-1', 'second-acct')).toBe(false);

      // Owner cannot be removed via bridge
      await expect(
        bridgeClient.accessOp({
          action: 'remove',
          guildId: 'guild-1',
          userId: 'owner-1',
          removedBy: 'owner-1'
        })
      ).rejects.toThrow(/protected/i);

      // Dashboard HTTP API reflects SQLite approval and can remove it with immediate bot sync
      const loginRes = await ctx1.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://localhost:3000' },
        payload: { passcode: 'access-test-pass' }
      });
      const cookieHeader = String(loginRes.headers['set-cookie']).split(';')[0]!;

      const listRes = await ctx1.app.inject({
        method: 'GET',
        url: '/api/access?guildId=guild-1',
        headers: { cookie: cookieHeader }
      });
      expect(listRes.statusCode).toBe(200);
      expect((listRes.json() as { mode?: string }).mode).toBe('public_by_default');
      expect((listRes.json() as { approvedUsers: Array<{ userId: string }> }).approvedUsers.map((u) => u.userId)).toContain(
        'second-acct'
      );

      // Re-open API on persisted SQLite DB and verify bridge_welcome re-hydrates approvedUsers
      bridgeClient.close();
      await ctx1.close();

      const ctx2 = await buildApp({ config: apiConfig, logger: false, acquireHostLeaseOnBoot: true });
      contexts.push(ctx2);
      await ctx2.app.listen({ port: boundPort, host: '127.0.0.1' });

      bridgeClient = new ApiBridgeClient(
        botConfig,
        () => undefined,
        () => undefined,
        () => undefined
      );
      await bridgeClient.connectInitial(5000, 100);
      expect(bridgeClient.getEffectiveAllowedUserIds('guild-1')).toContain('second-acct');

      const loginRes2 = await ctx2.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://localhost:3000' },
        payload: { passcode: 'access-test-pass' }
      });
      const cookie2 = String(loginRes2.headers['set-cookie']).split(';')[0]!;
      const rmRes = await ctx2.app.inject({
        method: 'POST',
        url: '/api/access/remove',
        headers: { cookie: cookie2, origin: 'http://localhost:3000' },
        payload: { userId: 'second-acct', scope: 'guild', guildId: 'guild-1' }
      });
      expect(rmRes.statusCode).toBe(200);

      // Wait briefly for approved_users_sync WS frame to clear bot cache
      const deadline = Date.now() + 3000;
      while (bridgeClient.getEffectiveAllowedUserIds('guild-1').includes('second-acct') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(bridgeClient.getEffectiveAllowedUserIds('guild-1')).not.toContain('second-acct');
    } finally {
      bridgeClient?.close();
      while (contexts.length > 0) {
        const c = contexts.pop();
        if (c) await c.close().catch(() => undefined);
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
