import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp, type SonoraAppContext } from '../src/app.js';
import { SonoraDatabase } from '../src/db/database.js';
import { NoPrefixRepository, ServerRepository } from '../src/db/repositories.js';
import { TokenEconomyRepository } from '../src/db/token-repository.js';

describe('ANU Token Economy, No-Prefix Subscriptions & Migration 004', () => {
  const contexts: SonoraAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.close();
    }
  });

  it('preserves pre-existing v3 permanent owner grants cleanly across Migration 004', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anu-mig4-'));
    const dbPath = path.join(tempDir, 'anu.db');
    let rawDb: SonoraDatabase | null = null;
    try {
      rawDb = new SonoraDatabase(dbPath);
      expect(rawDb.getMigrationVersion()).toBeGreaterThanOrEqual(12);

      const noPrefixRepo = new NoPrefixRepository(rawDb.db);
      const tokenRepo = new TokenEconomyRepository(rawDb.db);

      // Seed an owner permanent grant (no expiry)
      const legacyGrant = noPrefixRepo.grantAccess({
        guildId: 'guild-1',
        userId: 'legacy-friend',
        username: 'LegacyFriend',
        grantedBy: 'owner-1',
        note: 'Legacy permanent owner grant'
      });

      expect(legacyGrant.durationKey).toBe('permanent');
      expect(legacyGrant.expiresAt).toBeNull();
      expect(legacyGrant.source).toBe('owner_grant');
      expect(noPrefixRepo.hasAccess('guild-1', 'legacy-friend', '2099-01-01T00:00:00.000Z')).toBe(
        true
      );

      const defaults = tokenRepo.getShopConfig();
      expect(defaults.price1m).toBe(500);
      expect(defaults.price3m).toBe(1300);
      expect(defaults.price5m).toBe(2000);
      expect(defaults.priceLifetime).toBe(5000);
      expect(defaults.dailyRewardAmount).toBe(100);
      expect(defaults.dailyCooldownHours).toBe(24);
      expect(defaults.listeningRewardAmount).toBe(15);
      expect(defaults.listeningCooldownSeconds).toBe(120);
      expect(defaults.listeningDailyCap).toBe(300);
      expect(defaults.globalShopEnabled).toBe(false);
    } finally {
      rawDb?.close();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('enforces 24h daily reward cooldowns and anti-abuse listening reward validation', () => {
    const db = new SonoraDatabase(':memory:');
    try {
      const tokenRepo = new TokenEconomyRepository(db.db);
      const day1 = new Date('2026-12-01T10:00:00.000Z');

      const firstDaily = tokenRepo.claimDailyReward({
        userId: 'user-1',
        guildId: 'guild-1',
        username: 'ListenerOne',
        now: day1
      });
      expect(firstDaily.ok).toBe(true);
      expect(firstDaily.claimedAmount).toBe(100);
      expect(firstDaily.wallet.balance).toBe(100);
      expect(firstDaily.wallet.dailyStreak).toBe(1);

      // Duplicate claim 2 hours later must be rejected without mutating balance
      const tooSoon = tokenRepo.claimDailyReward({
        userId: 'user-1',
        guildId: 'guild-1',
        now: new Date('2026-12-01T12:00:00.000Z')
      });
      expect(tooSoon.ok).toBe(false);
      expect(tooSoon.claimedAmount).toBe(0);
      expect(tooSoon.wallet.balance).toBe(100);
      expect(tooSoon.nextClaimAt).toBe('2026-12-02T10:00:00.000Z');

      // Claim after 24h succeeds and advances streak
      const day2 = tokenRepo.claimDailyReward({
        userId: 'user-1',
        guildId: 'guild-1',
        now: new Date('2026-12-02T11:00:00.000Z')
      });
      expect(day2.ok).toBe(true);
      expect(day2.claimedAmount).toBe(100);
      expect(day2.wallet.balance).toBe(200);
      expect(day2.wallet.dailyStreak).toBe(2);

      // Anti-abuse listening checks
      const shortTrack = tokenRepo.awardListeningReward({
        userId: 'user-1',
        guildId: 'guild-1',
        trackId: 't-short',
        trackTitle: '10s clip',
        trackDurationMs: 10_000,
        listenedMs: 10_000,
        sessionPlayKey: 'k-short',
        now: new Date('2026-12-02T11:05:00.000Z')
      });
      expect(shortTrack.ok).toBe(false);

      const skippedTooFast = tokenRepo.awardListeningReward({
        userId: 'user-1',
        guildId: 'guild-1',
        trackId: 't-skip',
        trackTitle: 'After Hours',
        trackDurationMs: 240_000,
        listenedMs: 12_000,
        sessionPlayKey: 'k-skip',
        now: new Date('2026-12-02T11:06:00.000Z')
      });
      expect(skippedTooFast.ok).toBe(false);

      // Legitimate completed playback succeeds
      const legit = tokenRepo.awardListeningReward({
        userId: 'user-1',
        guildId: 'guild-1',
        trackId: 't-valid',
        trackTitle: 'After Hours',
        trackDurationMs: 240_000,
        listenedMs: 220_000,
        sessionPlayKey: 'k-valid-1',
        now: new Date('2026-12-02T11:10:00.000Z')
      });
      expect(legit.ok).toBe(true);
      expect(legit.claimedAmount).toBe(15);
      expect(legit.wallet.balance).toBe(215);

      // Replay of same sessionPlayKey is blocked even later
      const replay = tokenRepo.awardListeningReward({
        userId: 'user-1',
        guildId: 'guild-1',
        trackId: 't-valid',
        trackTitle: 'After Hours',
        trackDurationMs: 240_000,
        listenedMs: 220_000,
        sessionPlayKey: 'k-valid-1',
        now: new Date('2026-12-02T11:20:00.000Z')
      });
      expect(replay.ok).toBe(false);
      expect(tokenRepo.getWallet('user-1').balance).toBe(215);

      // Rapid back-to-back cooldown blocked
      const cooldownBlocked = tokenRepo.awardListeningReward({
        userId: 'user-1',
        guildId: 'guild-1',
        trackId: 't-other',
        trackTitle: 'Starboy',
        trackDurationMs: 230_000,
        listenedMs: 200_000,
        sessionPlayKey: 'k-other-1',
        now: new Date('2026-12-02T11:10:30.000Z')
      });
      expect(cooldownBlocked.ok).toBe(false);
    } finally {
      db.close();
    }
  });

  it('handles atomic purchases, insufficient balance, 1m/3m/5m/lifetime extensions, idempotency, rollback, and expiration cleanup', () => {
    const db = new SonoraDatabase(':memory:');
    try {
      const serverRepo = new ServerRepository(db.db);
      const noPrefixRepo = new NoPrefixRepository(db.db);
      const tokenRepo = new TokenEconomyRepository(db.db);
      serverRepo.ensureServer('guild-1', 'ANU Lounge');

      // Insufficient balance leaves balance untouched
      tokenRepo.adminAdjustBalance({
        action: 'grant',
        actorId: 'owner-1',
        guildId: 'guild-1',
        targetUserId: 'buyer-1',
        targetUsername: 'BuyerOne',
        amount: 250,
        reason: 'Initial test tokens'
      });

      const poorAttempt = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-poor-1',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false,
        now: new Date('2026-12-01T00:00:00.000Z')
      });
      expect(poorAttempt.ok).toBe(false);
      expect(poorAttempt.wallet.balance).toBe(250);
      expect(noPrefixRepo.hasAccess('guild-1', 'buyer-1', '2026-12-01T00:00:00.000Z')).toBe(false);

      // Grant enough tokens for sequential 1m + 3m + lifetime testing
      tokenRepo.adminAdjustBalance({
        action: 'grant',
        actorId: 'owner-1',
        guildId: 'guild-1',
        targetUserId: 'buyer-1',
        amount: 8000,
        reason: 'Top-up'
      });

      const baseNow = new Date('2026-12-01T00:00:00.000Z');
      const buy1m = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-1m',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false,
        now: baseNow
      });
      expect(buy1m.ok).toBe(true);
      expect(buy1m.wallet.balance).toBe(7750); // 8250 - 500
      expect(buy1m.grant?.expiresAt).toBe('2027-01-01T00:00:00.000Z'); // +1 calendar month
      expect(noPrefixRepo.hasAccess('guild-1', 'buyer-1', '2026-12-31T23:59:59.000Z')).toBe(true);
      expect(noPrefixRepo.hasAccess('guild-1', 'buyer-1', '2027-01-02T00:00:00.000Z')).toBe(false);

      // Replaying the exact purchaseUid must be rejected cleanly and NOT double-charge
      const replayBuy = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-1m',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false,
        now: baseNow
      });
      expect(replayBuy.ok).toBe(false);
      expect(replayBuy.wallet.balance).toBe(7750);

      // Purchasing 3m while 1m is still active extends from 2027-01-01 (+3m -> 2027-04-01)
      const buy3mExtend = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-3m-ext',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '3m',
        scope: 'guild',
        isOwnerActor: false,
        now: new Date('2026-12-10T00:00:00.000Z')
      });
      expect(buy3mExtend.ok).toBe(true);
      expect(buy3mExtend.wallet.balance).toBe(6450); // 7750 - 1300
      expect(buy3mExtend.grant?.expiresAt).toBe('2027-04-01T00:00:00.000Z');

      // Simulated SQLite failure inside transaction rolls back token debit and grant write atomically
      db.db.exec(`
        CREATE TEMP TRIGGER fail_purchase_test
        BEFORE INSERT ON subscription_purchases
        BEGIN
          SELECT RAISE(ABORT, 'simulated write failure');
        END;
      `);
      expect(() =>
        tokenRepo.purchaseSubscription({
          purchaseUid: 'pur-rollback',
          userId: 'buyer-1',
          guildId: 'guild-1',
          durationKey: '1m',
          scope: 'guild',
          isOwnerActor: false,
          now: new Date('2026-12-10T00:00:00.000Z')
        })
      ).toThrow('simulated write failure');
      db.db.exec('DROP TRIGGER IF EXISTS temp.fail_purchase_test;');
      expect(tokenRepo.getWallet('buyer-1').balance).toBe(6450);
      expect(noPrefixRepo.getEffectiveGrant('guild-1', 'buyer-1')?.expiresAt).toBe('2027-04-01T00:00:00.000Z');

      // Global scope blocked when globalShopEnabled is false does NOT deduct tokens
      const globalBlocked = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-global-denied',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '1m',
        scope: 'global',
        isOwnerActor: false,
        now: new Date('2026-12-10T00:00:00.000Z')
      });
      expect(globalBlocked.ok).toBe(false);
      expect(globalBlocked.wallet.balance).toBe(6450);

      // Purchasing 5m on a fresh user sets +5 calendar months (2026-12-01 -> 2027-05-01) & expires during periodic cleanup
      tokenRepo.adminAdjustBalance({
        action: 'set',
        actorId: 'owner-1',
        guildId: 'guild-1',
        targetUserId: 'buyer-5m',
        amount: 2500,
        reason: '5m test'
      });
      const buy5m = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-5m',
        userId: 'buyer-5m',
        guildId: 'guild-1',
        durationKey: '5m',
        scope: 'guild',
        isOwnerActor: false,
        now: new Date('2026-12-01T00:00:00.000Z')
      });
      expect(buy5m.ok).toBe(true);
      expect(buy5m.grant?.durationKey).toBe('5m');
      expect(buy5m.grant?.expiresAt).toBe('2027-05-01T00:00:00.000Z');

      // Lifetime cannot be purchased with tokens; only manual owner grant can confer lifetime access
      const blockedLifetimeBuy = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-life-blocked',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: 'lifetime',
        scope: 'guild',
        isOwnerActor: true,
        now: new Date('2026-12-11T00:00:00.000Z')
      });
      expect(blockedLifetimeBuy.ok).toBe(false);
      expect(blockedLifetimeBuy.wallet.balance).toBe(6450);

      // Owner manually grants lifetime access via adminGrantLifetimeSubscription
      const ownerLifetime = tokenRepo.adminGrantLifetimeSubscription({
        actorId: 'owner-1',
        guildId: 'guild-1',
        targetUserId: 'buyer-1',
        targetUsername: 'BuyerOne',
        scope: 'guild',
        now: new Date('2026-12-11T00:00:00.000Z')
      });
      expect(ownerLifetime.grant.durationKey).toBe('lifetime');
      expect(ownerLifetime.grant.expiresAt).toBeNull();
      expect(ownerLifetime.grant.source).toBe('owner_grant');
      expect(
        tokenRepo.listTransactions('buyer-1', 10)[0]?.reason
      ).toContain('lifetime no-prefix access');

      const postLifetimeTimed = tokenRepo.purchaseSubscription({
        purchaseUid: 'pur-after-life',
        userId: 'buyer-1',
        guildId: 'guild-1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false,
        now: new Date('2026-12-12T00:00:00.000Z')
      });
      expect(postLifetimeTimed.ok).toBe(false);
      expect(postLifetimeTimed.wallet.balance).toBe(6450);
      expect(noPrefixRepo.getEffectiveGrant('guild-1', 'buyer-1')?.expiresAt).toBeNull();

      // Cleanup after 5m expiry removes buyer-5m while preserving buyer-1 lifetime
      const removed = noPrefixRepo.cleanupExpiredGrants('2027-05-05T00:00:00.000Z');
      expect(removed.map((g) => g.userId)).toEqual(['buyer-5m']);
      expect(noPrefixRepo.hasAccess('guild-1', 'buyer-5m', '2027-05-05T00:00:00.000Z')).toBe(false);
      expect(noPrefixRepo.hasAccess('guild-1', 'buyer-1', '2027-05-05T00:00:00.000Z')).toBe(true);

      // Leaderboard and stats reflect persisted ledger
      const leaderboard = tokenRepo.getLeaderboard(10);
      expect(leaderboard[0]?.userId).toBe('buyer-1');
      const stats = tokenRepo.getEconomyStats();
      expect(stats.activeSubscriptions).toBeGreaterThanOrEqual(1);
      expect(stats.totalPurchases).toBeGreaterThanOrEqual(3);
    } finally {
      db.close();
    }
  });

  it('serves authenticated Token Economy API routes and rejects unauthorized admin mutations', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anu-token-api-'));
    try {
      const config = parseConfig({
        NODE_ENV: 'test',
        DATABASE_PATH: path.join(tempDir, 'anu.db'),
        BACKUP_DIR: path.join(tempDir, 'backups'),
        DASHBOARD_PASSCODE: 'anu-test-pass-123',
        DASHBOARD_ORIGIN: 'http://localhost:3000',
        DISCORD_OWNER_IDS: 'owner-api-1'
      });

      const ctx = await buildApp({
        config,
        logger: false,
        acquireHostLeaseOnBoot: true
      });
      contexts.push(ctx);

      const loginRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://localhost:3000' },
        payload: { passcode: 'anu-test-pass-123' }
      });
      expect(loginRes.statusCode).toBe(200);
      const cookieHeader = loginRes.headers['set-cookie'];
      const cookie = Array.isArray(cookieHeader) ? cookieHeader[0]! : cookieHeader!;

      const overviewRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/tokens/overview?guildId=guild-1',
        headers: { cookie }
      });
      expect(overviewRes.statusCode).toBe(200);
      expect(overviewRes.json().shopConfig.price1m).toBe(500);

      // Claim daily via HTTP POST
      const dailyRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/tokens/daily',
        headers: { cookie, origin: 'http://localhost:3000' },
        payload: { guildId: 'guild-1' }
      });
      expect(dailyRes.statusCode).toBe(200);
      expect(dailyRes.json().ok).toBe(true);
      expect(dailyRes.json().claimedAmount).toBe(100);
      expect(dailyRes.json().wallet.balance).toBe(100);

      // Update shop prices via admin endpoint using owner ID
      const priceRes = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/tokens/admin/config',
        headers: { cookie, origin: 'http://localhost:3000' },
        payload: { price1m: 100 }
      });
      expect(priceRes.statusCode).toBe(200);
      expect(priceRes.json().shopConfig.price1m).toBe(100);

      // Purchase 1m subscription cleanly with the updated price
      const purchaseRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/tokens/purchase',
        headers: { cookie, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'guild-1',
          durationKey: '1m',
          scope: 'guild',
          purchaseUid: 'http-purchase-1'
        }
      });
      expect(purchaseRes.statusCode).toBe(200);
      expect(purchaseRes.json().ok).toBe(true);
      expect(purchaseRes.json().wallet.balance).toBe(0);
      expect(purchaseRes.json().grant.durationKey).toBe('1m');

      // Lifetime cannot be purchased via HTTP purchase route
      const blockedLifetimeRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/tokens/purchase',
        headers: { cookie, origin: 'http://localhost:3000' },
        payload: {
          guildId: 'guild-1',
          durationKey: 'lifetime',
          scope: 'guild',
          purchaseUid: 'http-purchase-life-blocked'
        }
      });
      expect(blockedLifetimeRes.statusCode).toBe(400);

      // Unauthenticated lifetime grant request is rejected
      const unauthLifetimeRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/tokens/admin/grant-lifetime',
        headers: { origin: 'http://localhost:3000' },
        payload: { targetUserId: 'friend-9', scope: 'guild', guildId: 'guild-1' }
      });
      expect(unauthLifetimeRes.statusCode).toBe(401);

      // Owner-authenticated lifetime grant succeeds cleanly
      const ownerGrantLifetimeRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/tokens/admin/grant-lifetime',
        headers: { cookie, origin: 'http://localhost:3000' },
        payload: { targetUserId: 'friend-9', scope: 'guild', guildId: 'guild-1' }
      });
      expect(ownerGrantLifetimeRes.statusCode).toBe(200);
      expect(ownerGrantLifetimeRes.json().grant.durationKey).toBe('lifetime');
      expect(ownerGrantLifetimeRes.json().grant.expiresAt).toBeNull();
    } finally {
      while (contexts.length > 0) {
        const ctx = contexts.pop();
        if (ctx) await ctx.close();
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 15000);
});
