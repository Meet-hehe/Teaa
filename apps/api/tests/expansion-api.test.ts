import { describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp } from '../src/app.js';
import { ExpansionRepository } from '../src/db/expansion-repository.js';

function createTestConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    DISCORD_OWNER_IDS: 'local-owner',
    ALLOWED_GUILD_IDS: 'g-test',
    DASHBOARD_PASSCODE: 'test-passcode-1234',
    DASHBOARD_SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    DASHBOARD_ORIGIN: 'http://localhost:3000'
  });
}

describe('ANU All-in-One Expansion SQLite Persistence & Dashboard API Auth', () => {
  it('persists mod cases, AFK, giveaways, temp VCs, XP cooldowns, reputation limits, reaction roles & confessions safely', () => {
    const dbAppPromise = buildApp({ config: createTestConfig(), logger: false });
    return dbAppPromise.then(async (ctx) => {
      try {
        expect(ctx.database.getMigrationVersion()).toBeGreaterThanOrEqual(5);
        const repo = new ExpansionRepository(ctx.database.db);

        // Moderation cases & active warnings
        const warn1 = repo.recordModCase({
          guildId: 'g-test',
          action: 'warn',
          targetId: 'u-bad',
          moderatorId: 'mod-1',
          reason: 'Spamming'
        });
        expect(warn1.caseNumber).toBe(1);
        expect(repo.listWarnings('g-test', 'u-bad')).toHaveLength(1);
        expect(repo.clearWarnings('g-test', 'u-bad')).toBe(1);
        expect(repo.listWarnings('g-test', 'u-bad')).toHaveLength(0);
        expect(repo.listModLogs('g-test', 'u-bad', 10)).toHaveLength(1);

        // AFK set & clear
        repo.setAfk('g-test', 'u-1', 'Alice', 'Grabbing coffee');
        expect(repo.getAfkForUsers('g-test', ['u-1', 'u-2'])).toHaveLength(1);
        expect(repo.clearAfk('g-test', 'u-1')?.reason).toBe('Grabbing coffee');
        expect(repo.getAfkForUsers('g-test', ['u-1'])).toHaveLength(0);

        // Giveaway entries, due polling & deterministic winner draw
        const gw = repo.createGiveaway({
          guildId: 'g-test',
          channelId: 'ch-gw',
          prize: 'Studio Pass',
          winnerCount: 1,
          hostId: 'mod-1',
          endsAt: '2026-12-01T00:00:00.000Z'
        });
        expect(repo.toggleGiveawayEntry(gw.id, 'u-1').entered).toBe(true);
        expect(repo.toggleGiveawayEntry(gw.id, 'u-2').entered).toBe(true);
        expect(repo.listDueGiveaways('2026-12-01T01:00:00.000Z')).toHaveLength(1);
        const ended = repo.endGiveaway(gw.id, false)!;
        expect(ended.status).toBe('ended');
        expect(ended.winners).toHaveLength(1);
        expect(['u-1', 'u-2']).toContain(ended.winners[0]);

        // XP cooldown & duplicate-hash anti-abuse + 24h reputation cooldown
        const t0 = new Date('2026-12-10T10:00:00.000Z');
        const xp1 = repo.awardMessageXp({
          guildId: 'g-test',
          userId: 'u-1',
          username: 'Alice',
          amount: 120,
          messageHash: 'hash-hello',
          now: t0
        });
        expect(xp1.xpAwarded).toBe(true);
        expect(xp1.leveledUp).toBe(true);

        // Within cooldown window -> rejected
        const xpSpam = repo.awardMessageXp({
          guildId: 'g-test',
          userId: 'u-1',
          amount: 50,
          messageHash: 'hash-different',
          now: new Date(t0.getTime() + 10_000)
        });
        expect(xpSpam.xpAwarded).toBe(false);

        // After cooldown, same exact message hash -> rejected
        const xpDup = repo.awardMessageXp({
          guildId: 'g-test',
          userId: 'u-1',
          amount: 50,
          messageHash: 'hash-hello',
          now: new Date(t0.getTime() + 60_000)
        });
        expect(xpDup.xpAwarded).toBe(false);

        // Reputation: blocks self-rep, grants once, blocks second within 24h
        expect(
          repo.giveReputation({
            guildId: 'g-test',
            fromUserId: 'u-2',
            toUserId: 'u-2',
            now: t0
          }).ok
        ).toBe(false);
        expect(
          repo.giveReputation({
            guildId: 'g-test',
            fromUserId: 'u-2',
            toUserId: 'u-1',
            now: t0
          }).ok
        ).toBe(true);
        expect(
          repo.giveReputation({
            guildId: 'g-test',
            fromUserId: 'u-2',
            toUserId: 'u-3',
            now: new Date(t0.getTime() + 3600_000)
          }).ok
        ).toBe(false);

        // Reaction Role panel & Confession without author exposure in summary list
        const panel = repo.createReactionPanel({
          guildId: 'g-test',
          channelId: 'ch-rr',
          title: 'Roles',
          description: 'Pick',
          createdBy: 'mod-1'
        });
        const updatedPanel = repo.addReactionRoleItem({
          panelId: panel.id,
          roleId: 'role-1',
          label: 'Listener'
        });
        expect(updatedPanel?.items).toHaveLength(1);

        repo.createConfession({
          guildId: 'g-test',
          channelId: 'ch-conf',
          authorId: 'hidden-author',
          content: 'Secret musical hot take'
        });
        const confessions = repo.listRecentConfessions('g-test');
        expect(confessions).toHaveLength(1);
        expect(JSON.stringify(confessions)).not.toContain('hidden-author');
      } finally {
        await ctx.close();
      }
    });
  });

  it('enforces authentication and admin authorization across all /api/expansion/* dashboard routes', async () => {
    const ctx = await buildApp({ config: createTestConfig(), logger: false });
    try {
      // Unauthenticated requests are rejected (401)
      const unauth = await ctx.app.inject({
        method: 'GET',
        url: '/api/expansion/overview?guildId=g-test'
      });
      expect(unauth.statusCode).toBe(401);

      // Log in via configured operator passcode
      const login = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://localhost:3000' },
        payload: { passcode: 'test-passcode-1234' }
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie) ? setCookie[0]!.split(';')[0]! : String(setCookie).split(';')[0]!;

      // Authorized settings patch (welcome, confession, automod, temp VC)
      const patchRes = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: {
            modLogChannelId: 'ch-logs',
            confessionChannelId: 'ch-conf',
            welcomeEnabled: true,
            welcomeChannelId: 'ch-welcome',
            tempVcLobbyChannelId: 'vc-lobby',
            stickyNowPlaying: false,
            automod: { enabled: true, blockInvites: true, maxMentions: 4 }
          }
        }
      });
      expect(patchRes.statusCode).toBe(200);
      const patchBody = patchRes.json();
      expect(patchBody.settings.automod.enabled).toBe(true);
      expect(patchBody.settings.confessionChannelId).toBe('ch-conf');
      expect(patchBody.settings.stickyNowPlaying).toBe(false);

      // Direct No-Prefix API Grant, Revoke & Owner Protection
      const npGrantRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/noprefix/grant',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: { guildId: 'g-test', userId: 'regular-friend-id', scope: 'guild' }
      });
      expect(npGrantRes.statusCode).toBe(200);
      expect(npGrantRes.json().grants.some((g: { userId: string }) => g.userId === 'regular-friend-id')).toBe(true);

      const npOwnerRevoke = await ctx.app.inject({
        method: 'POST',
        url: '/api/noprefix/revoke',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: { guildId: 'g-test', userId: 'local-owner', scope: 'guild' }
      });
      expect(npOwnerRevoke.statusCode).toBe(403);

      const npRevokeRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/noprefix/revoke',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: { guildId: 'g-test', userId: 'regular-friend-id', scope: 'guild' }
      });
      expect(npRevokeRes.statusCode).toBe(200);
      expect(npRevokeRes.json().removed).toBe(true);

      // Update prefix and custom aliases through dashboard routes
      const prefixRes = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/prefix',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: { guildId: 'g-test', prefix: '!' }
      });
      expect(prefixRes.statusCode).toBe(200);
      expect(prefixRes.json().prefix).toBe('!');

      const aliasRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/expansion/aliases',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: { guildId: 'g-test', aliasName: 'np2', targetCommand: 'nowplaying' }
      });
      expect(aliasRes.statusCode).toBe(200);
      expect(aliasRes.json().aliases).toHaveLength(1);

      const overviewRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/expansion/overview?guildId=g-test',
        headers: { cookie: cookieHeader }
      });
      expect(overviewRes.statusCode).toBe(200);
      expect(overviewRes.json().prefix).toBe('!');
      expect(overviewRes.json().settings.automod.blockInvites).toBe(true);

      // Non-owner session token created directly in SecurityRepository gets 403 on mutations
      const repo = new ExpansionRepository(ctx.database.db);
      expect(repo.listAliases('g-test')).toHaveLength(1);
      const nodeCrypto = await import('node:crypto');
      const guestSig = nodeCrypto
        .createHmac('sha256', createTestConfig().dashboard.sessionSecret)
        .update('guest-token')
        .digest('base64url');
      ctx.database.db
        .prepare(
          `INSERT INTO dashboard_sessions (token_hash, user_id, role, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          nodeCrypto.createHash('sha256').update('guest-token').digest('hex'),
          'regular-friend-id',
          'approved',
          new Date().toISOString(),
          new Date(Date.now() + 60_000).toISOString()
        );

      const nonAdminPatch = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: {
          cookie: `sonora_session=guest-token.${guestSig}`,
          origin: 'http://localhost:3000'
        },
        payload: {
          guildId: 'g-test',
          patch: { automod: { enabled: false } }
        }
      });
      expect(nonAdminPatch.statusCode).toBe(403);

      // Welcome GIF: validation, persistence, toggle, replace, removal, and admin permission enforcement
      const invalidGifPatch = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: { welcomeGifUrl: 'javascript:alert(1)//.gif' }
        }
      });
      expect(invalidGifPatch.statusCode).toBe(400);

      const httpGifPatch = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: { welcomeGifUrl: 'http://cdn.example.com/welcome.gif' }
        }
      });
      expect(httpGifPatch.statusCode).toBe(400);

      const giphySave = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: {
            welcomeGifUrl: 'https://giphy.com/gifs/welcome-hello-l0MYt5jPR6QX5pnqM',
            welcomeGifEnabled: true
          }
        }
      });
      expect(giphySave.statusCode).toBe(200);
      expect(giphySave.json().settings.welcomeGifUrl).toBe(
        'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
      );
      expect(giphySave.json().settings.welcomeGifEnabled).toBe(true);

      const disableGif = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: { welcomeGifEnabled: false }
        }
      });
      expect(disableGif.statusCode).toBe(200);
      expect(disableGif.json().settings.welcomeGifEnabled).toBe(false);
      expect(disableGif.json().settings.welcomeGifUrl).toBe(
        'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
      );

      const overviewAfterGif = await ctx.app.inject({
        method: 'GET',
        url: '/api/expansion/overview?guildId=g-test',
        headers: { cookie: cookieHeader }
      });
      expect(overviewAfterGif.statusCode).toBe(200);
      expect(overviewAfterGif.json().settings.welcomeGifEnabled).toBe(false);
      expect(overviewAfterGif.json().settings.welcomeGifUrl).toBe(
        'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
      );

      const nonAdminGifAttempt = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: {
          cookie: `sonora_session=guest-token.${guestSig}`,
          origin: 'http://localhost:3000'
        },
        payload: {
          guildId: 'g-test',
          patch: { welcomeGifUrl: 'https://cdn.discordapp.com/attachments/1/2/hi.gif' }
        }
      });
      expect(nonAdminGifAttempt.statusCode).toBe(403);

      const removeGif = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/expansion/settings',
        headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'g-test',
          patch: { welcomeGifUrl: null }
        }
      });
      expect(removeGif.statusCode).toBe(200);
      expect(removeGif.json().settings.welcomeGifUrl).toBeNull();
    } finally {
      await ctx.close();
    }
  });
});
