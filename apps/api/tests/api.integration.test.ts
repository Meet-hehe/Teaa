import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp, type SonoraAppContext } from '../src/app.js';

describe('SONORA API integration', () => {
  const contexts: SonoraAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.close();
    }
  });

  it('enforces auth, validates CSRF origins, persists queue/library/analytics, and supports backup + handover', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonora-api-test-'));
    try {
      const dbPath = path.join(tempDir, 'sonora.db');
      const backupDir = path.join(tempDir, 'backups');
      const config = parseConfig({
        NODE_ENV: 'test',
        DATABASE_PATH: dbPath,
        BACKUP_DIR: backupDir,
        DASHBOARD_PASSCODE: 'test-passcode-123',
        DASHBOARD_ORIGIN: 'http://localhost:3000'
      });

      const ctx = await buildApp({
        config,
        logger: false,
        acquireHostLeaseOnBoot: true
      });
      contexts.push(ctx);

      // 1. Health endpoint works without auth and leaks no secrets
      const healthRes = await ctx.app.inject({ method: 'GET', url: '/api/health' });
      expect(healthRes.statusCode).toBe(200);
      const healthBody = healthRes.json();
      expect(healthBody.status).toBe('healthy');
      expect(healthBody.database.connected).toBe(true);
      expect(healthBody.database.migrationVersion).toBeGreaterThanOrEqual(12);
      expect(healthBody.host.leaseActive).toBe(true);
      expect(JSON.stringify(healthBody)).not.toContain('test-passcode-123');

      // 2. Protected routes reject unauthenticated requests
      const unauthRes = await ctx.app.inject({ method: 'GET', url: '/api/playback' });
      expect(unauthRes.statusCode).toBe(401);

      // 3. Cross-site Origin is rejected by CSRF guard
      const csrfRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'https://evil.example.com' },
        payload: { passcode: 'test-passcode-123' }
      });
      expect(csrfRes.statusCode).toBe(403);

      // 4. Login issues HttpOnly cookie
      const loginRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://localhost:3000' },
        payload: { passcode: 'test-passcode-123' }
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = loginRes.headers['set-cookie'];
      expect(setCookie).toBeDefined();
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie[0]!.split(';')[0]!
        : String(setCookie).split(';')[0]!;

      // 5. Validation rejects malformed playback command
      const badCmdRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/playback/command',
        headers: { cookie: cookieHeader },
        payload: { action: 'volume', volume: 999 }
      });
      expect(badCmdRes.statusCode).toBe(400);

      // 6. Enqueue track & verify queue + analytics persistence
      const track = {
        id: 'stream:demo-1',
        title: 'Midnight Study Stream',
        artist: 'Radio Example',
        durationMs: 240_000,
        provider: 'direct_stream' as const,
        streamUri: 'https://streams.example.org/study.mp3',
        isStream: true
      };

      const enqueueRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/playback/command',
        headers: { cookie: cookieHeader },
        payload: { action: 'enqueue', track }
      });
      expect(enqueueRes.statusCode).toBe(200);
      expect(enqueueRes.json().currentTrack.title).toBe('Midnight Study Stream');

      const analyticsRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/analytics',
        headers: { cookie: cookieHeader }
      });
      expect(analyticsRes.statusCode).toBe(200);
      expect(analyticsRes.json().totalTracksPlayed).toBe(1);

      // 7. Playlist creation, track insertion, and load into queue
      const createPlRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/library/playlists',
        headers: { cookie: cookieHeader },
        payload: { name: 'Late Night', scope: 'personal' }
      });
      expect(createPlRes.statusCode).toBe(201);
      const playlistId = createPlRes.json().id;

      const addTrackRes = await ctx.app.inject({
        method: 'POST',
        url: `/api/library/playlists/${playlistId}/tracks`,
        headers: { cookie: cookieHeader },
        payload: { track: { ...track, id: 'stream:demo-2', title: 'Second Signal' } }
      });
      expect(addTrackRes.statusCode).toBe(200);
      expect(addTrackRes.json().tracks).toHaveLength(1);

      const loadPlRes = await ctx.app.inject({
        method: 'POST',
        url: `/api/library/playlists/${playlistId}/load`,
        headers: { cookie: cookieHeader }
      });
      expect(loadPlRes.statusCode).toBe(200);
      expect(loadPlRes.json().queue).toHaveLength(1);

      // 8. Backup & Host handover release
      const handoverRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/host/handover',
        headers: { cookie: cookieHeader }
      });
      expect(handoverRes.statusCode).toBe(200);
      const handoverBody = handoverRes.json();
      expect(handoverBody.released.status).toBe('released');
      expect(handoverBody.backup.fileName).toMatch(/^sonora-backup-.*\.db$/);

      const backupFiles = await fs.readdir(backupDir);
      expect(backupFiles.length).toBeGreaterThanOrEqual(1);

      // 9. Persistent Voice Ban & Reminder endpoints + SQLite persistence
      const voiceBansRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/voice-bans',
        headers: { cookie: cookieHeader }
      });
      expect(voiceBansRes.statusCode).toBe(200);
      expect(voiceBansRes.json().bans).toEqual([]);

      const remindersRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/reminders',
        headers: { cookie: cookieHeader }
      });
      expect(remindersRes.statusCode).toBe(200);
      expect(remindersRes.json().reminders).toEqual([]);
    } finally {
      while (contexts.length > 0) {
        const ctx = contexts.pop();
        if (ctx) await ctx.close();
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
