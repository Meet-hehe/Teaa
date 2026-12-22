import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { buildApp } from '../src/app.js';
import { SonoraDatabase } from '../src/db/database.js';
import {
  NoPrefixRepository,
  NotificationRepository,
  TokenEconomyRepository
} from '../src/db/repositories.js';
import {
  computeNpExpiryReminderIso,
  enqueueNpExpiredNotifications,
  enqueueNpGrantedNotification,
  enqueueNpRevokedNotification,
  enqueueNpSubscriptionPurchasedOrRenewed
} from '../src/utils/np-notifications.js';

describe('DM Notifications, NP Lifecycle & Economy Persistence', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it('tracks preferences, prevents duplicates via dedupe_key, cancels stale reminders on renewal/revocation, and survives restarts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teaa-notif-db-'));
    const dbPath = path.join(tmpDir, 'notif.db');
    cleanups.push(async () => fs.rm(tmpDir, { recursive: true, force: true }));

    let db1: SonoraDatabase | null = new SonoraDatabase(dbPath);
    let db2: SonoraDatabase | null = null;
    try {
      expect(db1.getMigrationVersion()).toBeGreaterThanOrEqual(12);
      const repo1 = new NotificationRepository(db1.db);
      const tokenRepo1 = new TokenEconomyRepository(db1.db);
      const npRepo1 = new NoPrefixRepository(db1.db);

      // Default preferences enable optional DMs except opt-in reaction roles
      const defaults = repo1.getPreferences('user-1');
      expect(defaults.dmsEnabled).toBe(true);
      expect(defaults.economyDms).toBe(true);
      expect(defaults.communityDms).toBe(true);
      expect(defaults.reactionRoleDms).toBe(false);

      const updatedPrefs = repo1.updatePreferences('user-1', {
        economyDms: false,
        reactionRoleDms: true
      });
      expect(updatedPrefs.economyDms).toBe(false);
      expect(updatedPrefs.reactionRoleDms).toBe(true);

      // Deduplication prevents duplicate notification creation
      const first = repo1.enqueueOrSchedule({
        dedupeKey: 'giveaway_win:gw1:user-1',
        userId: 'user-1',
        guildId: 'g1',
        category: 'community',
        eventType: 'giveaway_won',
        payload: { prize: 'Studio Pass' }
      });
      const dup = repo1.enqueueOrSchedule({
        dedupeKey: 'giveaway_win:gw1:user-1',
        userId: 'user-1',
        guildId: 'g1',
        category: 'community',
        eventType: 'giveaway_won',
        payload: { prize: 'Studio Pass' }
      });
      expect(first.inserted).toBe(true);
      expect(dup.inserted).toBe(false);
      expect(dup.record.id).toBe(first.record.id);

      // Failed purchase never creates a success notification; successful purchase + renewal cycles reminders safely
      tokenRepo1.adminAdjustBalance({
        action: 'grant',
        actorId: 'owner-1',
        guildId: 'g1',
        targetUserId: 'user-1',
        amount: 2000
      });

      const badPurchase = tokenRepo1.purchaseSubscription({
        purchaseUid: 'bad-uid',
        userId: 'user-1',
        guildId: 'g1',
        durationKey: 'lifetime',
        scope: 'guild',
        isOwnerActor: false
      });
      expect(badPurchase.ok).toBe(false);

      const firstBuy = tokenRepo1.purchaseSubscription({
        purchaseUid: 'buy-1',
        userId: 'user-1',
        guildId: 'g1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false
      });
      expect(firstBuy.ok).toBe(true);
      expect(firstBuy.renewed).toBe(false);

      enqueueNpSubscriptionPurchasedOrRenewed({
        notificationRepo: repo1,
        userId: 'user-1',
        guildId: 'g1',
        guildName: 'Studio',
        durationKey: '1m',
        scope: 'guild',
        expiresAt: firstBuy.purchase!.expiresAt,
        previousExpiresAt: firstBuy.previousExpiresAt,
        renewed: firstBuy.renewed,
        priceTokens: firstBuy.purchase!.priceTokens,
        balanceAfter: firstBuy.wallet.balance,
        purchaseUid: 'buy-1'
      });

      const oldReminderIso = computeNpExpiryReminderIso(firstBuy.purchase!.expiresAt)!;
      expect(oldReminderIso).toBeTruthy();

      // Renewal must cancel the old reminder and schedule a single new reminder
      const renewBuy = tokenRepo1.purchaseSubscription({
        purchaseUid: 'buy-2',
        userId: 'user-1',
        guildId: 'g1',
        durationKey: '1m',
        scope: 'guild',
        isOwnerActor: false
      });
      expect(renewBuy.ok).toBe(true);
      expect(renewBuy.renewed).toBe(true);

      enqueueNpSubscriptionPurchasedOrRenewed({
        notificationRepo: repo1,
        userId: 'user-1',
        guildId: 'g1',
        guildName: 'Studio',
        durationKey: '1m',
        scope: 'guild',
        expiresAt: renewBuy.purchase!.expiresAt,
        previousExpiresAt: renewBuy.previousExpiresAt,
        renewed: renewBuy.renewed,
        priceTokens: renewBuy.purchase!.priceTokens,
        balanceAfter: renewBuy.wallet.balance,
        purchaseUid: 'buy-2'
      });

      const history1 = repo1.listUserHistory('user-1', 20);
      const reminders = history1.filter((n) => n.eventType === 'np_expiring_soon');
      expect(reminders).toHaveLength(2);
      expect(reminders.filter((r) => r.status === 'canceled')).toHaveLength(1);
      expect(reminders.filter((r) => r.status === 'scheduled')).toHaveLength(1);
      expect(history1.some((n) => n.eventType === 'np_renewed')).toBe(true);

      // Restart recovery: close and reopen SQLite, then expire an already-expired grant & check due reminder
      const pastGrant = npRepo1.grantAccess({
        guildId: 'g2',
        userId: 'user-2',
        username: 'UserTwo',
        grantedBy: 'owner-1',
        note: null,
        durationKey: '1m',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        source: 'token_shop'
      });
      expect(pastGrant.guildId).toBe('g2');

      db1.close();
      db1 = null;

      db2 = new SonoraDatabase(dbPath);
      const repo2 = new NotificationRepository(db2.db);
      const npRepo2 = new NoPrefixRepository(db2.db);

      const expired = npRepo2.cleanupExpiredGrants();
      expect(expired).toHaveLength(1);
      enqueueNpExpiredNotifications({
        notificationRepo: repo2,
        expiredGrants: expired
      });
      // Re-running with same expired grant does not duplicate np_expired
      enqueueNpExpiredNotifications({
        notificationRepo: repo2,
        expiredGrants: expired
      });
      const user2History = repo2.listUserHistory('user-2', 10);
      expect(user2History.filter((n) => n.eventType === 'np_expired')).toHaveLength(1);

      // Manual grant & revocation with reason
      const g3Grant = npRepo2.grantAccess({
        guildId: 'g3',
        userId: 'user-3',
        username: 'UserThree',
        grantedBy: 'owner-1',
        note: null,
        durationKey: '1m',
        expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
        source: 'owner_grant'
      });
      enqueueNpGrantedNotification({
        notificationRepo: repo2,
        grant: g3Grant,
        grantedBy: 'owner-1'
      });
      enqueueNpRevokedNotification({
        notificationRepo: repo2,
        guildId: 'g3',
        userId: 'user-3',
        revokedBy: 'owner-1',
        reason: 'Policy review'
      });
      const user3History = repo2.listUserHistory('user-3', 10);
      expect(user3History.find((n) => n.eventType === 'np_expiring_soon')?.status).toBe('canceled');
      expect(user3History.find((n) => n.eventType === 'np_revoked')?.payload.reason).toBe('Policy review');

      // Atomic transfer & idempotent refund
      const tokenRepo2 = new TokenEconomyRepository(db2.db);
      const xfer = tokenRepo2.transferTokens({
        fromUserId: 'user-1',
        toUserId: 'user-2',
        guildId: 'g1',
        amount: 100,
        reason: 'Contest prize'
      });
      expect(xfer.ok).toBe(true);
      expect(xfer.senderWallet?.balance).toBe(firstBuy.wallet.balance - renewBuy.purchase!.priceTokens - 100);
      expect(xfer.recipientWallet?.balance).toBe(100);

      const refund1 = tokenRepo2.refundTransaction({
        actorId: 'owner-1',
        targetUserId: 'user-1',
        guildId: 'g1',
        amount: 50,
        referenceTxId: 'tx-ref-99',
        reason: 'Duplicate debit'
      });
      const refundDup = tokenRepo2.refundTransaction({
        actorId: 'owner-1',
        targetUserId: 'user-1',
        guildId: 'g1',
        amount: 50,
        referenceTxId: 'tx-ref-99',
        reason: 'Duplicate debit'
      });
      expect(refund1.ok).toBe(true);
      expect(refundDup.ok).toBe(false);
    } finally {
      db1?.close();
      db2?.close();
    }
  });

  it('serves authenticated notification preferences and delivery summary API routes cleanly', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      DISCORD_OWNER_IDS: 'local-owner',
      ALLOWED_GUILD_IDS: 'g-notif',
      DASHBOARD_PASSCODE: 'notif-passcode-1234',
      DASHBOARD_SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      DASHBOARD_ORIGIN: 'http://localhost:3000'
    });
    const ctx = await buildApp({ config, logger: false });
    cleanups.push(() => ctx.close());

    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://localhost:3000' },
      payload: { passcode: 'notif-passcode-1234' }
    });
    const cookieHeader = String(login.headers['set-cookie']).split(';')[0]!;

    const overview1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/notifications/overview',
      headers: { cookie: cookieHeader }
    });
    expect(overview1.statusCode).toBe(200);
    expect(overview1.json().preferences.dmsEnabled).toBe(true);

    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/notifications/preferences',
      headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
      payload: { economyDms: false, reactionRoleDms: true }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().preferences.economyDms).toBe(false);
    expect(patchRes.json().preferences.reactionRoleDms).toBe(true);

    // Server moderation DM settings (banAppealUrl HTTPS validation & warnPolicyNote)
    const badAppeal = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/expansion/settings',
      headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
      payload: {
        guildId: 'g-notif',
        patch: { banAppealUrl: 'javascript:alert(1)' }
      }
    });
    expect(badAppeal.statusCode).toBe(400);

    const goodAppeal = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/expansion/settings',
      headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
      payload: {
        guildId: 'g-notif',
        patch: {
          banAppealUrl: 'https://appeals.example.com/teaa',
          warnPolicyNote: '3 warnings = 24h timeout'
        }
      }
    });
    expect(goodAppeal.statusCode).toBe(200);
    expect(goodAppeal.json().settings.banAppealUrl).toBe('https://appeals.example.com/teaa');
    expect(goodAppeal.json().settings.warnPolicyNote).toBe('3 warnings = 24h timeout');
  });
});
