import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_TOKEN_SHOP_CONFIG,
  computeSubscriptionExpiryIso,
  type NoPrefixGrant,
  type SubscriptionDurationKey,
  type SubscriptionPurchase,
  type SubscriptionScope,
  type TokenEconomyStats,
  type TokenLeaderboardEntry,
  type TokenShopConfig,
  type TokenTransaction,
  type TokenWallet
} from '@sonora/shared';

interface WalletRow {
  user_id: string;
  username: string | null;
  balance: number;
  total_earned: number;
  total_spent: number;
  last_daily_claim_at: string | null;
  daily_streak: number;
  last_listening_reward_at: string | null;
  listening_day_key: string | null;
  listening_daily_earned: number;
  created_at: string;
  updated_at: string;
}

interface ShopConfigRow {
  id: number;
  price_1m: number;
  price_3m: number;
  price_5m: number;
  price_lifetime: number;
  daily_reward_amount: number;
  daily_cooldown_hours: number;
  listening_reward_amount: number;
  listening_cooldown_seconds: number;
  listening_daily_cap: number;
  global_shop_enabled: number;
  updated_at: string;
  updated_by: string | null;
}

interface TxRow {
  id: number;
  user_id: string;
  guild_id: string | null;
  tx_type: TokenTransaction['txType'];
  amount: number;
  balance_after: number;
  reason: string;
  reference_id: string | null;
  actor_id: string | null;
  created_at: string;
}

interface PurchaseRow {
  id: number;
  purchase_uid: string;
  user_id: string;
  guild_id: string;
  scope: SubscriptionScope;
  duration_key: SubscriptionDurationKey;
  price_tokens: number;
  expires_at: string | null;
  created_at: string;
}

export class TokenEconomyRepository {
  constructor(private readonly db: DatabaseSync) {}

  private runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
  }

  private ensureWalletRow(userId: string, username: string | null, nowIso: string): WalletRow {
    this.db
      .prepare(
        `INSERT INTO token_wallets (
           user_id, username, balance, total_earned, total_spent,
           last_daily_claim_at, daily_streak, last_listening_reward_at,
           listening_day_key, listening_daily_earned, created_at, updated_at
         ) VALUES (?, ?, 0, 0, 0, NULL, 0, NULL, NULL, 0, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           username = COALESCE(excluded.username, token_wallets.username)`
      )
      .run(userId, username, nowIso, nowIso);

    return this.db
      .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
      .get(userId) as unknown as WalletRow;
  }

  getWallet(userId: string, username?: string | null, now = new Date()): TokenWallet {
    const nowIso = now.toISOString();
    const row = this.runTransaction(() => this.ensureWalletRow(userId, username ?? null, nowIso));
    return this.mapWallet(row, now);
  }

  getShopConfig(): TokenShopConfig {
    let row = this.db
      .prepare('SELECT * FROM token_shop_config WHERE id = 1')
      .get() as unknown as ShopConfigRow | undefined;

    if (!row) {
      const nowIso = new Date().toISOString();
      this.db
        .prepare('INSERT OR IGNORE INTO token_shop_config (id, updated_at) VALUES (1, ?)')
        .run(nowIso);
      row = this.db
        .prepare('SELECT * FROM token_shop_config WHERE id = 1')
        .get() as unknown as ShopConfigRow | undefined;
    }

    if (!row) {
      return {
        ...DEFAULT_TOKEN_SHOP_CONFIG,
        updatedAt: new Date().toISOString(),
        updatedBy: null
      };
    }

    return {
      price1m: row.price_1m,
      price3m: row.price_3m,
      price5m: row.price_5m,
      priceLifetime: row.price_lifetime,
      dailyRewardAmount: row.daily_reward_amount,
      dailyCooldownHours: row.daily_cooldown_hours,
      listeningRewardAmount: row.listening_reward_amount,
      listeningCooldownSeconds: row.listening_cooldown_seconds,
      listeningDailyCap: row.listening_daily_cap,
      globalShopEnabled: Boolean(row.global_shop_enabled),
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    };
  }

  updateShopConfig(
    actorId: string,
    patch: Partial<{
      price1m: number;
      price3m: number;
      price5m: number;
      priceLifetime: number;
      dailyRewardAmount: number;
      dailyCooldownHours: number;
      listeningRewardAmount: number;
      listeningCooldownSeconds: number;
      listeningDailyCap: number;
      globalShopEnabled: boolean;
    }>
  ): TokenShopConfig {
    const nowIso = new Date().toISOString();
    return this.runTransaction(() => {
      const current = this.getShopConfig();
      const next: TokenShopConfig = {
        price1m: patch.price1m ?? current.price1m,
        price3m: patch.price3m ?? current.price3m,
        price5m: patch.price5m ?? current.price5m,
        priceLifetime: patch.priceLifetime ?? current.priceLifetime,
        dailyRewardAmount: patch.dailyRewardAmount ?? current.dailyRewardAmount,
        dailyCooldownHours: patch.dailyCooldownHours ?? current.dailyCooldownHours,
        listeningRewardAmount: patch.listeningRewardAmount ?? current.listeningRewardAmount,
        listeningCooldownSeconds: patch.listeningCooldownSeconds ?? current.listeningCooldownSeconds,
        listeningDailyCap: patch.listeningDailyCap ?? current.listeningDailyCap,
        globalShopEnabled: patch.globalShopEnabled ?? current.globalShopEnabled,
        updatedAt: nowIso,
        updatedBy: actorId
      };

      this.db
        .prepare(
          `UPDATE token_shop_config SET
             price_1m = ?,
             price_3m = ?,
             price_5m = ?,
             price_lifetime = ?,
             daily_reward_amount = ?,
             daily_cooldown_hours = ?,
             listening_reward_amount = ?,
             listening_cooldown_seconds = ?,
             listening_daily_cap = ?,
             global_shop_enabled = ?,
             updated_at = ?,
             updated_by = ?
           WHERE id = 1`
        )
        .run(
          next.price1m,
          next.price3m,
          next.price5m,
          next.priceLifetime,
          next.dailyRewardAmount,
          next.dailyCooldownHours,
          next.listeningRewardAmount,
          next.listeningCooldownSeconds,
          next.listeningDailyCap,
          next.globalShopEnabled ? 1 : 0,
          nowIso,
          actorId
        );

      return next;
    });
  }

  getTierPrice(config: TokenShopConfig, durationKey: SubscriptionDurationKey): number {
    switch (durationKey) {
      case '1m':
        return config.price1m;
      case '3m':
        return config.price3m;
      case '5m':
        return config.price5m;
      case 'lifetime':
        return config.priceLifetime;
    }
  }

  /**
   * Atomically claims a once-per-cooldown daily token reward inside a SQLite write transaction.
   */
  claimDailyReward(input: {
    userId: string;
    guildId: string | null;
    username?: string | null;
    now?: Date;
  }): {
    ok: boolean;
    claimedAmount: number;
    nextClaimAt: string;
    referenceId?: string;
    wallet: TokenWallet;
    reason?: string;
  } {
    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    return this.runTransaction(() => {
      const cfg = this.getShopConfig();
      const walletRow = this.ensureWalletRow(input.userId, input.username ?? null, nowIso);
      const cooldownMs = cfg.dailyCooldownHours * 3_600_000;

      if (walletRow.last_daily_claim_at) {
        const lastMs = Date.parse(walletRow.last_daily_claim_at);
        if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
          const nextClaimAt = new Date(lastMs + cooldownMs).toISOString();
          return {
            ok: false,
            claimedAmount: 0,
            nextClaimAt,
            wallet: this.mapWallet(walletRow, now),
            reason: 'Daily reward has already been claimed during this cooldown window.'
          };
        }
      }

      const prevClaimMs = walletRow.last_daily_claim_at ? Date.parse(walletRow.last_daily_claim_at) : NaN;
      const withinStreakWindow =
        Number.isFinite(prevClaimMs) && nowMs - prevClaimMs <= cooldownMs * 2;
      const nextStreak = withinStreakWindow ? walletRow.daily_streak + 1 : 1;
      const amount = cfg.dailyRewardAmount;
      const nextBalance = walletRow.balance + amount;
      const nextEarned = walletRow.total_earned + amount;

      this.db
        .prepare(
          `UPDATE token_wallets SET
             balance = ?,
             total_earned = ?,
             last_daily_claim_at = ?,
             daily_streak = ?,
             updated_at = ?
           WHERE user_id = ?`
        )
        .run(nextBalance, nextEarned, nowIso, nextStreak, nowIso, input.userId);

      const dayBucket = `${input.userId}:${Math.floor(nowMs / cooldownMs)}`;
      const referenceId = `daily:${dayBucket}:${crypto.randomUUID().slice(0, 8)}`;
      this.insertTransaction({
        userId: input.userId,
        guildId: input.guildId,
        txType: 'daily_claim',
        amount,
        balanceAfter: nextBalance,
        reason: `Daily token reward (streak ${nextStreak})`,
        referenceId,
        actorId: input.userId,
        createdAt: nowIso
      });

      const updatedRow = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.userId) as unknown as WalletRow;

      return {
        ok: true,
        claimedAmount: amount,
        nextClaimAt: new Date(nowMs + cooldownMs).toISOString(),
        referenceId,
        wallet: this.mapWallet(updatedRow, now)
      };
    });
  }

  /**
   * Awards verified listening activity tokens while blocking skip/pause/disconnect replay exploits.
   */
  awardListeningReward(input: {
    userId: string;
    guildId: string;
    username?: string | null;
    trackId: string;
    trackTitle: string;
    trackDurationMs: number;
    listenedMs: number;
    sessionPlayKey: string;
    now?: Date;
  }): {
    ok: boolean;
    claimedAmount: number;
    wallet?: TokenWallet;
    reason?: string;
  } {
    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const dayKey = nowIso.slice(0, 10);

    // Legitimate track & listen duration validation
    if (input.trackDurationMs < 30_000) {
      return { ok: false, claimedAmount: 0, reason: 'Track shorter than 30 seconds is ineligible.' };
    }
    const minRequiredListenMs = Math.min(30_000, Math.floor(input.trackDurationMs * 0.5));
    if (input.listenedMs < minRequiredListenMs) {
      return { ok: false, claimedAmount: 0, reason: 'Insufficient verified listening duration.' };
    }

    const referenceId = `listen:${input.guildId}:${input.userId}:${input.sessionPlayKey}`;

    return this.runTransaction(() => {
      const cfg = this.getShopConfig();
      if (cfg.listeningRewardAmount <= 0 || cfg.listeningDailyCap <= 0) {
        return { ok: false, claimedAmount: 0, reason: 'Listening rewards are currently disabled.' };
      }

      const duplicate = this.db
        .prepare('SELECT 1 AS ok FROM token_transactions WHERE reference_id = ?')
        .get(referenceId) as { ok: number } | undefined;
      if (duplicate) {
        return { ok: false, claimedAmount: 0, reason: 'Track playback event already rewarded.' };
      }

      const walletRow = this.ensureWalletRow(input.userId, input.username ?? null, nowIso);
      if (walletRow.last_listening_reward_at) {
        const lastMs = Date.parse(walletRow.last_listening_reward_at);
        if (Number.isFinite(lastMs) && nowMs - lastMs < cfg.listeningCooldownSeconds * 1000) {
          return { ok: false, claimedAmount: 0, reason: 'Listening reward cooldown active.' };
        }
      }

      const earnedToday = walletRow.listening_day_key === dayKey ? walletRow.listening_daily_earned : 0;
      const remainingCap = Math.max(0, cfg.listeningDailyCap - earnedToday);
      if (remainingCap <= 0) {
        return { ok: false, claimedAmount: 0, reason: 'Daily listening token cap reached.' };
      }

      const reward = Math.min(cfg.listeningRewardAmount, remainingCap);
      const nextBalance = walletRow.balance + reward;
      const nextTotalEarned = walletRow.total_earned + reward;
      const nextDailyEarned = earnedToday + reward;

      this.db
        .prepare(
          `UPDATE token_wallets SET
             balance = ?,
             total_earned = ?,
             last_listening_reward_at = ?,
             listening_day_key = ?,
             listening_daily_earned = ?,
             updated_at = ?
           WHERE user_id = ?`
        )
        .run(
          nextBalance,
          nextTotalEarned,
          nowIso,
          dayKey,
          nextDailyEarned,
          nowIso,
          input.userId
        );

      this.insertTransaction({
        userId: input.userId,
        guildId: input.guildId,
        txType: 'listening_reward',
        amount: reward,
        balanceAfter: nextBalance,
        reason: `Verified listening reward: ${input.trackTitle.slice(0, 80)}`,
        referenceId,
        actorId: input.userId,
        createdAt: nowIso
      });

      const updated = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.userId) as unknown as WalletRow;

      return {
        ok: true,
        claimedAmount: reward,
        wallet: this.mapWallet(updated, now)
      };
    });
  }

  /**
   * Atomically purchases or extends a timed/lifetime no-prefix subscription.
   * Guards against double clicks (`purchaseUid`), negative balances, overwriting permanent/lifetime,
   * and unauthorized global purchases inside a single SQLite `BEGIN IMMEDIATE` transaction.
   */
  purchaseSubscription(input: {
    purchaseUid: string;
    userId: string;
    guildId: string;
    username?: string | null;
    durationKey: SubscriptionDurationKey;
    scope: SubscriptionScope;
    isOwnerActor: boolean;
    now?: Date;
  }): {
    ok: boolean;
    error?: string;
    wallet: TokenWallet;
    purchase?: SubscriptionPurchase;
    grant?: NoPrefixGrant;
    renewed?: boolean;
    previousExpiresAt?: string | null;
  } {
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();

    return this.runTransaction(() => {
      const cfg = this.getShopConfig();
      const walletRow = this.ensureWalletRow(input.userId, input.username ?? null, nowIso);

      // Lifetime no-prefix access is strictly owner-granted and never purchasable via tokens.
      if (input.durationKey === 'lifetime') {
        return {
          ok: false,
          error:
            'Lifetime no-prefix access cannot be purchased or claimed with tokens. Only configured Teaa~ owners can grant lifetime access.',
          wallet: this.mapWallet(walletRow, now)
        };
      }

      // Replay / double-click guard
      const existingPurchase = this.db
        .prepare('SELECT * FROM subscription_purchases WHERE purchase_uid = ?')
        .get(input.purchaseUid) as unknown as PurchaseRow | undefined;
      if (existingPurchase) {
        return {
          ok: false,
          error: 'This purchase confirmation was already processed.',
          wallet: this.mapWallet(walletRow, now)
        };
      }

      if (input.scope === 'global' && !cfg.globalShopEnabled && !input.isOwnerActor) {
        return {
          ok: false,
          error: 'Global no-prefix shop purchases are disabled. Select Server scope or contact an Teaa~ owner.',
          wallet: this.mapWallet(walletRow, now)
        };
      }

      const price = this.getTierPrice(cfg, input.durationKey);
      if (walletRow.balance < price) {
        const missing = price - walletRow.balance;
        return {
          ok: false,
          error: `Insufficient tokens: you need **${missing.toLocaleString()} more tokens** (Balance: ${walletRow.balance.toLocaleString()}, Price: ${price.toLocaleString()}). Claim \`$daily\` or earn \`$rewards\`.`,
          wallet: this.mapWallet(walletRow, now)
        };
      }

      const targetGrantGuildId = input.scope === 'global' ? '*' : input.guildId;
      const existingGrant = this.db
        .prepare(
          'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants WHERE guild_id = ? AND user_id = ?'
        )
        .get(targetGrantGuildId, input.userId) as
        | {
            id: number;
            guild_id: string;
            user_id: string;
            username: string | null;
            granted_by: string;
            note: string | null;
            duration_key: NoPrefixGrant['durationKey'];
            expires_at: string | null;
            source: NoPrefixGrant['source'];
            created_at: string;
          }
        | undefined;

      if (existingGrant && existingGrant.expires_at === null) {
        return {
          ok: false,
          error: `You already hold permanent/lifetime no-prefix access for ${
            input.scope === 'global' ? 'all servers' : 'this server'
          }. No tokens were deducted.`,
          wallet: this.mapWallet(walletRow, now)
        };
      }

      const previousExpiresAt = existingGrant?.expires_at ?? null;
      const renewed = Boolean(
        existingGrant &&
          previousExpiresAt &&
          Number.isFinite(Date.parse(previousExpiresAt)) &&
          Date.parse(previousExpiresAt) > now.getTime()
      );

      const nextExpiresAt = computeSubscriptionExpiryIso(
        input.durationKey,
        existingGrant?.expires_at ?? null,
        now
      );

      // Atomic conditional debit (never allows negative balance)
      const debit = this.db
        .prepare(
          `UPDATE token_wallets SET
             balance = balance - ?,
             total_spent = total_spent + ?,
             updated_at = ?
           WHERE user_id = ? AND balance >= ?`
        )
        .run(price, price, nowIso, input.userId, price);

      if (Number(debit.changes) !== 1) {
        throw new Error('Balance verification failed during atomic token deduction.');
      }

      const note = `Token Shop · ${input.durationKey.toUpperCase()} No-Prefix`;

      this.db
        .prepare(
          `INSERT INTO no_prefix_grants (
             guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'token_shop', ?, ?)
           ON CONFLICT(guild_id, user_id) DO UPDATE SET
             username = COALESCE(excluded.username, no_prefix_grants.username),
             note = excluded.note,
             duration_key = excluded.duration_key,
             expires_at = excluded.expires_at,
             source = 'token_shop',
             updated_at = excluded.updated_at`
        )
        .run(
          targetGrantGuildId,
          input.userId,
          input.username ?? null,
          input.userId,
          note,
          input.durationKey,
          nextExpiresAt,
          nowIso,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO subscription_purchases (
             purchase_uid, user_id, guild_id, scope, duration_key, price_tokens, expires_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.purchaseUid,
          input.userId,
          input.guildId,
          input.scope,
          input.durationKey,
          price,
          nextExpiresAt,
          nowIso
        );

      const newBalance = walletRow.balance - price;
      this.insertTransaction({
        userId: input.userId,
        guildId: input.guildId,
        txType: 'shop_purchase',
        amount: -price,
        balanceAfter: newBalance,
        reason: `Claimed ${input.durationKey} no-prefix subscription (${input.scope})`,
        referenceId: `purchase:${input.purchaseUid}`,
        actorId: input.userId,
        createdAt: nowIso
      });

      const updatedWallet = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.userId) as unknown as WalletRow;

      const grantRow = this.db
        .prepare(
          'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants WHERE guild_id = ? AND user_id = ?'
        )
        .get(targetGrantGuildId, input.userId) as {
        id: number;
        guild_id: string;
        user_id: string;
        username: string | null;
        granted_by: string;
        note: string | null;
        duration_key: NoPrefixGrant['durationKey'];
        expires_at: string | null;
        source: NoPrefixGrant['source'];
        created_at: string;
      };

      const purchaseRow = this.db
        .prepare('SELECT * FROM subscription_purchases WHERE purchase_uid = ?')
        .get(input.purchaseUid) as unknown as PurchaseRow;

      return {
        ok: true,
        wallet: this.mapWallet(updatedWallet, now),
        purchase: this.mapPurchase(purchaseRow),
        renewed,
        previousExpiresAt,
        grant: {
          id: grantRow.id,
          guildId: grantRow.guild_id,
          userId: grantRow.user_id,
          username: grantRow.username,
          grantedBy: grantRow.granted_by,
          note: grantRow.note,
          durationKey: grantRow.duration_key,
          expiresAt: grantRow.expires_at,
          source: grantRow.source,
          createdAt: grantRow.created_at
        }
      };
    });
  }

  adminAdjustBalance(input: {
    action: 'grant' | 'remove' | 'set';
    actorId: string;
    guildId: string | null;
    targetUserId: string;
    targetUsername?: string | null;
    amount: number;
    reason?: string;
  }): TokenWallet {
    const now = new Date();
    const nowIso = now.toISOString();

    return this.runTransaction(() => {
      const walletRow = this.ensureWalletRow(
        input.targetUserId,
        input.targetUsername ?? null,
        nowIso
      );

      let nextBalance = walletRow.balance;
      let delta = 0;
      let nextEarned = walletRow.total_earned;
      let nextSpent = walletRow.total_spent;
      let txType: TokenTransaction['txType'] = 'owner_grant';

      if (input.action === 'grant') {
        delta = Math.max(0, Math.floor(input.amount));
        nextBalance = walletRow.balance + delta;
        nextEarned += delta;
        txType = 'owner_grant';
      } else if (input.action === 'remove') {
        const deduct = Math.min(walletRow.balance, Math.max(0, Math.floor(input.amount)));
        delta = -deduct;
        nextBalance = walletRow.balance - deduct;
        txType = 'owner_remove';
      } else {
        const target = Math.max(0, Math.floor(input.amount));
        delta = target - walletRow.balance;
        nextBalance = target;
        if (delta > 0) nextEarned += delta;
        txType = 'owner_set';
      }

      this.db
        .prepare(
          `UPDATE token_wallets SET
             balance = ?,
             total_earned = ?,
             total_spent = ?,
             updated_at = ?
           WHERE user_id = ?`
        )
        .run(nextBalance, nextEarned, nextSpent, nowIso, input.targetUserId);

      this.insertTransaction({
        userId: input.targetUserId,
        guildId: input.guildId,
        txType,
        amount: delta,
        balanceAfter: nextBalance,
        reason: input.reason?.trim() || `Owner adjustment (${input.action})`,
        referenceId: `admin:${input.action}:${input.actorId}:${crypto.randomUUID()}`,
        actorId: input.actorId,
        createdAt: nowIso
      });

      const updated = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.targetUserId) as unknown as WalletRow;

      return this.mapWallet(updated, now);
    });
  }

  /**
   * Atomically transfers tokens between two user wallets inside one transaction.
   */
  transferTokens(input: {
    fromUserId: string;
    fromUsername?: string | null;
    toUserId: string;
    toUsername?: string | null;
    guildId: string | null;
    amount: number;
    reason?: string;
    now?: Date;
  }): {
    ok: boolean;
    error?: string;
    senderWallet?: TokenWallet;
    recipientWallet?: TokenWallet;
    referenceId?: string;
  } {
    const amount = Math.floor(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: 'Transfer amount must be at least 1 token.' };
    }
    if (input.fromUserId === input.toUserId) {
      return { ok: false, error: 'You cannot send tokens to yourself.' };
    }
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const transferRef = `transfer:${crypto.randomUUID().slice(0, 12)}`;
    const cleanReason = input.reason?.trim() || null;

    return this.runTransaction(() => {
      const sender = this.ensureWalletRow(input.fromUserId, input.fromUsername ?? null, nowIso);
      const recipient = this.ensureWalletRow(input.toUserId, input.toUsername ?? null, nowIso);

      if (sender.balance < amount) {
        return {
          ok: false,
          error: `Insufficient balance: you have **${sender.balance.toLocaleString()}** tokens but tried to send **${amount.toLocaleString()}**.`,
          senderWallet: this.mapWallet(sender, now)
        };
      }

      const debit = this.db
        .prepare(
          `UPDATE token_wallets
           SET balance = balance - ?,
               total_spent = total_spent + ?,
               updated_at = ?
           WHERE user_id = ? AND balance >= ?`
        )
        .run(amount, amount, nowIso, input.fromUserId, amount);

      if (Number(debit.changes) !== 1) {
        throw new Error('Sender balance check failed during atomic token transfer.');
      }

      this.db
        .prepare(
          `UPDATE token_wallets
           SET balance = balance + ?,
               total_earned = total_earned + ?,
               updated_at = ?
           WHERE user_id = ?`
        )
        .run(amount, amount, nowIso, input.toUserId);

      const senderBalanceAfter = sender.balance - amount;
      const recipientBalanceAfter = recipient.balance + amount;

      this.insertTransaction({
        userId: input.fromUserId,
        guildId: input.guildId,
        txType: 'transfer_out',
        amount: -amount,
        balanceAfter: senderBalanceAfter,
        reason: cleanReason
          ? `Sent to ${input.toUsername || input.toUserId}: ${cleanReason}`
          : `Sent to ${input.toUsername || input.toUserId}`,
        referenceId: `${transferRef}:out`,
        actorId: input.fromUserId,
        createdAt: nowIso
      });

      this.insertTransaction({
        userId: input.toUserId,
        guildId: input.guildId,
        txType: 'transfer_in',
        amount,
        balanceAfter: recipientBalanceAfter,
        reason: cleanReason
          ? `Received from ${input.fromUsername || input.fromUserId}: ${cleanReason}`
          : `Received from ${input.fromUsername || input.fromUserId}`,
        referenceId: `${transferRef}:in`,
        actorId: input.fromUserId,
        createdAt: nowIso
      });

      const updatedSender = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.fromUserId) as unknown as WalletRow;
      const updatedRecipient = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.toUserId) as unknown as WalletRow;

      return {
        ok: true,
        senderWallet: this.mapWallet(updatedSender, now),
        recipientWallet: this.mapWallet(updatedRecipient, now),
        referenceId: transferRef
      };
    });
  }

  /**
   * Idempotent owner-issued refund / reversal credited directly to a wallet.
   */
  refundTransaction(input: {
    actorId: string;
    targetUserId: string;
    targetUsername?: string | null;
    guildId: string | null;
    amount: number;
    referenceTxId?: string;
    reason?: string;
    now?: Date;
  }): {
    ok: boolean;
    error?: string;
    wallet?: TokenWallet;
    referenceId?: string;
  } {
    const amount = Math.floor(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: 'Refund amount must be at least 1 token.' };
    }
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const referenceId = input.referenceTxId?.trim()
      ? `refund:${input.referenceTxId.trim()}`
      : `refund:${crypto.randomUUID().slice(0, 12)}`;

    return this.runTransaction(() => {
      const existing = this.db
        .prepare('SELECT 1 AS ok FROM token_transactions WHERE reference_id = ?')
        .get(referenceId) as { ok: number } | undefined;
      if (existing) {
        return {
          ok: false,
          error: `Refund for reference \`${input.referenceTxId}\` was already processed.`
        };
      }

      const row = this.ensureWalletRow(input.targetUserId, input.targetUsername ?? null, nowIso);
      const nextBalance = row.balance + amount;
      const nextEarned = row.total_earned + amount;

      this.db
        .prepare(
          `UPDATE token_wallets
           SET balance = ?,
               total_earned = ?,
               updated_at = ?
           WHERE user_id = ?`
        )
        .run(nextBalance, nextEarned, nowIso, input.targetUserId);

      this.insertTransaction({
        userId: input.targetUserId,
        guildId: input.guildId,
        txType: 'refund',
        amount,
        balanceAfter: nextBalance,
        reason: input.reason?.trim() || 'Token refund / transaction reversal',
        referenceId,
        actorId: input.actorId,
        createdAt: nowIso
      });

      const updated = this.db
        .prepare('SELECT * FROM token_wallets WHERE user_id = ?')
        .get(input.targetUserId) as unknown as WalletRow;

      return {
        ok: true,
        wallet: this.mapWallet(updated, now),
        referenceId
      };
    });
  }

  /**
   * Owner-only manual grant of permanent Lifetime no-prefix access.
   * Preserves existing permanent/lifetime access and records an entry in `token_transactions`.
   */
  adminGrantLifetimeSubscription(input: {
    actorId: string;
    guildId: string;
    targetUserId: string;
    targetUsername?: string | null;
    scope: SubscriptionScope;
    note?: string;
    now?: Date;
  }): { wallet: TokenWallet; grant: NoPrefixGrant } {
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const targetGrantGuildId = input.scope === 'global' ? '*' : input.guildId;

    return this.runTransaction(() => {
      const walletRow = this.ensureWalletRow(
        input.targetUserId,
        input.targetUsername ?? null,
        nowIso
      );

      const note =
        input.note?.trim() ||
        `Owner-granted Lifetime No-Prefix (${input.scope === 'global' ? 'Global' : 'Server'})`;

      this.db
        .prepare(
          `INSERT INTO no_prefix_grants (
             guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'lifetime', NULL, 'owner_grant', ?, ?)
           ON CONFLICT(guild_id, user_id) DO UPDATE SET
             username = COALESCE(excluded.username, no_prefix_grants.username),
             granted_by = excluded.granted_by,
             note = CASE WHEN no_prefix_grants.expires_at IS NULL THEN no_prefix_grants.note ELSE excluded.note END,
             duration_key = CASE WHEN no_prefix_grants.duration_key = 'permanent' THEN 'permanent' ELSE 'lifetime' END,
             expires_at = NULL,
             source = 'owner_grant',
             updated_at = excluded.updated_at`
        )
        .run(
          targetGrantGuildId,
          input.targetUserId,
          input.targetUsername ?? null,
          input.actorId,
          note,
          nowIso,
          nowIso
        );

      this.insertTransaction({
        userId: input.targetUserId,
        guildId: input.guildId,
        txType: 'owner_grant',
        amount: 0,
        balanceAfter: walletRow.balance,
        reason: `Owner granted lifetime no-prefix access (${input.scope === 'global' ? 'Global' : 'This Server'})`,
        referenceId: `lifetime:${input.actorId}:${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        createdAt: nowIso
      });

      const grantRow = this.db
        .prepare(
          'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants WHERE guild_id = ? AND user_id = ?'
        )
        .get(targetGrantGuildId, input.targetUserId) as {
        id: number;
        guild_id: string;
        user_id: string;
        username: string | null;
        granted_by: string;
        note: string | null;
        duration_key: NoPrefixGrant['durationKey'];
        expires_at: string | null;
        source: NoPrefixGrant['source'];
        created_at: string;
      };

      return {
        wallet: this.mapWallet(walletRow, now),
        grant: {
          id: grantRow.id,
          guildId: grantRow.guild_id,
          userId: grantRow.user_id,
          username: grantRow.username,
          grantedBy: grantRow.granted_by,
          note: grantRow.note,
          durationKey: grantRow.duration_key,
          expiresAt: grantRow.expires_at,
          source: grantRow.source,
          createdAt: grantRow.created_at
        }
      };
    });
  }

  listTransactions(userId: string, limit = 20): TokenTransaction[] {
    const rows = this.db
      .prepare('SELECT * FROM token_transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(userId, limit) as unknown as TxRow[];
    return rows.map((row) => this.mapTx(row));
  }

  listPurchases(userId?: string, limit = 20): SubscriptionPurchase[] {
    const rows = userId
      ? (this.db
          .prepare('SELECT * FROM subscription_purchases WHERE user_id = ? ORDER BY id DESC LIMIT ?')
          .all(userId, limit) as unknown as PurchaseRow[])
      : (this.db
          .prepare('SELECT * FROM subscription_purchases ORDER BY id DESC LIMIT ?')
          .all(limit) as unknown as PurchaseRow[]);
    return rows.map((row) => this.mapPurchase(row));
  }

  getLeaderboard(guildId: string, limit = 10, now = new Date()): TokenLeaderboardEntry[] {
    const nowIso = now.toISOString();
    const rows = this.db
      .prepare(
        `SELECT w.user_id, w.username, w.balance, w.total_earned, w.total_spent,
                g.duration_key, g.expires_at
         FROM token_wallets w
         LEFT JOIN no_prefix_grants g
           ON g.id = (
             SELECT g2.id FROM no_prefix_grants g2
             WHERE g2.user_id = w.user_id
               AND (g2.guild_id = ? OR g2.guild_id = '*')
               AND (g2.expires_at IS NULL OR g2.expires_at > ?)
             ORDER BY CASE WHEN g2.expires_at IS NULL THEN 0 ELSE 1 END, g2.expires_at DESC
             LIMIT 1
           )
         ORDER BY w.balance DESC, w.total_earned DESC
         LIMIT ?`
      )
      .all(guildId, nowIso, limit) as Array<{
      user_id: string;
      username: string | null;
      balance: number;
      total_earned: number;
      total_spent: number;
      duration_key: string | null;
      expires_at: string | null;
    }>;

    return rows.map((r, index) => ({
      rank: index + 1,
      userId: r.user_id,
      username: r.username,
      balance: r.balance,
      totalEarned: r.total_earned,
      totalSpent: r.total_spent,
      subscriptionActive: Boolean(r.duration_key),
      subscriptionDurationKey: r.duration_key,
      subscriptionExpiresAt: r.expires_at
    }));
  }

  getEconomyStats(now = new Date()): TokenEconomyStats {
    const nowIso = now.toISOString();
    const walletAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS total_wallets,
                COALESCE(SUM(balance), 0) AS total_balance,
                COALESCE(SUM(total_earned), 0) AS total_earned,
                COALESCE(SUM(total_spent), 0) AS total_spent
         FROM token_wallets`
      )
      .get() as {
      total_wallets: number;
      total_balance: number;
      total_earned: number;
      total_spent: number;
    };

    const purchaseAgg = this.db
      .prepare('SELECT COUNT(*) AS total_purchases FROM subscription_purchases')
      .get() as { total_purchases: number };

    const activeSubsAgg = this.db
      .prepare(
        'SELECT COUNT(*) AS active_subs FROM no_prefix_grants WHERE expires_at IS NULL OR expires_at > ?'
      )
      .get(nowIso) as { active_subs: number };

    return {
      totalWallets: walletAgg.total_wallets,
      totalCirculatingTokens: walletAgg.total_balance,
      totalEarnedAllTime: walletAgg.total_earned,
      totalSpentAllTime: walletAgg.total_spent,
      totalPurchases: purchaseAgg.total_purchases,
      activeSubscriptions: activeSubsAgg.active_subs
    };
  }

  private insertTransaction(tx: Omit<TokenTransaction, 'id'>): void {
    this.db
      .prepare(
        `INSERT INTO token_transactions (
           user_id, guild_id, tx_type, amount, balance_after, reason, reference_id, actor_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tx.userId,
        tx.guildId,
        tx.txType,
        tx.amount,
        tx.balanceAfter,
        tx.reason,
        tx.referenceId,
        tx.actorId,
        tx.createdAt
      );
  }

  private mapWallet(row: WalletRow, now = new Date()): TokenWallet {
    const todayKey = now.toISOString().slice(0, 10);
    return {
      userId: row.user_id,
      username: row.username,
      balance: row.balance,
      totalEarned: row.total_earned,
      totalSpent: row.total_spent,
      lastDailyClaimAt: row.last_daily_claim_at,
      dailyStreak: row.daily_streak,
      lastListeningRewardAt: row.last_listening_reward_at,
      listeningDailyEarned: row.listening_day_key === todayKey ? row.listening_daily_earned : 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapTx(row: TxRow): TokenTransaction {
    return {
      id: row.id,
      userId: row.user_id,
      guildId: row.guild_id,
      txType: row.tx_type,
      amount: row.amount,
      balanceAfter: row.balance_after,
      reason: row.reason,
      referenceId: row.reference_id,
      actorId: row.actor_id,
      createdAt: row.created_at
    };
  }

  private mapPurchase(row: PurchaseRow): SubscriptionPurchase {
    return {
      id: row.id,
      purchaseUid: row.purchase_uid,
      userId: row.user_id,
      guildId: row.guild_id,
      scope: row.scope,
      durationKey: row.duration_key,
      priceTokens: row.price_tokens,
      expiresAt: row.expires_at,
      createdAt: row.created_at
    };
  }
}
