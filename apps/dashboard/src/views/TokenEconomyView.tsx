import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Gift,
  History,
  Shield,
  ShoppingBag,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  SHOP_PURCHASABLE_TIERS,
  SUBSCRIPTION_TIER_LABELS,
  type ShopSubscriptionDurationKey,
  type SubscriptionScope,
  type TokenShopConfig
} from '@sonora/shared';
import { sonoraApi, type TokenOverviewApiResponse } from '../lib/api.ts';
import { ConfirmDialog, SectionHeader, StatusPill, SurfaceCard, type ToastMessage } from '../components/ui.tsx';

function getPriceForTier(shop: TokenShopConfig, tier: ShopSubscriptionDurationKey): number {
  switch (tier) {
    case '1m':
      return shop.price1m;
    case '3m':
      return shop.price3m;
    case '5m':
      return shop.price5m;
  }
}

export function TokenEconomyView({
  guildId,
  onToast
}: {
  guildId?: string;
  onToast: (tone: ToastMessage['tone'], message: string) => void;
}) {
  const [data, setData] = useState<TokenOverviewApiResponse | null>(null);
  const [scope, setScope] = useState<SubscriptionScope>('guild');
  const [pendingTier, setPendingTier] = useState<ShopSubscriptionDurationKey | null>(null);
  const [busy, setBusy] = useState(false);

  // Owner adjustment states
  const [targetUserId, setTargetUserId] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('100');
  const [adjustReason, setAdjustReason] = useState('');

  const loadOverview = useCallback(async () => {
    const res = await sonoraApi.getTokenOverview(guildId);
    setData(res);
  }, [guildId]);

  useEffect(() => {
    void loadOverview().catch((err) => {
      onToast('error', err instanceof Error ? err.message : 'Unable to load token economy.');
    });
  }, [loadOverview, onToast]);

  if (!data) {
    return <p className="text-sm text-[#9895A0]">Loading real token wallet and shop telemetry...</p>;
  }

  const { wallet, shopConfig, activeGrant, activeGrants, recentTransactions, allPurchases, leaderboard, stats, isOwner } = data;
  const globalAllowed = shopConfig.globalShopEnabled || isOwner;
  const effectiveScope: SubscriptionScope = scope === 'global' && globalAllowed ? 'global' : 'guild';

  async function handleClaimDaily() {
    setBusy(true);
    try {
      const res = await sonoraApi.claimDailyTokens(guildId);
      if (!res.ok) {
        onToast(
          'info',
          `Daily reward already claimed. Next claim at ${new Date(res.nextClaimAt).toLocaleString()}.`
        );
      } else {
        onToast('success', `Claimed +${res.claimedAmount} daily tokens!`);
      }
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Daily claim failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPurchase() {
    if (!pendingTier) return;
    setBusy(true);
    const tier = pendingTier;
    setPendingTier(null);
    try {
      await sonoraApi.purchaseSubscription({
        durationKey: tier,
        scope: effectiveScope,
        guildId
      });
      onToast('success', `Activated ${SUBSCRIPTION_TIER_LABELS[tier]} no-prefix subscription.`);
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Subscription purchase failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustBalance(action: 'grant' | 'remove' | 'set') {
    const parsedAmount = Number.parseInt(adjustAmount, 10);
    if (!targetUserId.trim() || !Number.isInteger(parsedAmount) || parsedAmount < (action === 'set' ? 0 : 1)) {
      onToast('error', 'Enter a valid Discord User ID and positive token amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await sonoraApi.adminAdjustTokens({
        action,
        targetUserId: targetUserId.trim(),
        amount: parsedAmount,
        reason: adjustReason.trim() || undefined
      });
      onToast('success', `Updated ${res.wallet.userId} balance to ${res.wallet.balance.toLocaleString()} tokens.`);
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Balance adjustment failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfig(patch: Partial<TokenShopConfig>, label: string) {
    setBusy(true);
    try {
      await sonoraApi.adminUpdateTokenConfig(patch);
      onToast('success', `Saved ${label}.`);
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Config update failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Token Economy"
        title="Rewards &amp; No-Prefix Store"
        subtitle="Real SQLite balances, verified listening rewards, and atomic no-prefix subscription claims."
        action={
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleClaimDaily()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#B9A1D6] px-4 py-2 text-sm font-semibold text-[#0B0B0E] transition hover:bg-[#CDB8E8] disabled:opacity-50"
          >
            <Gift className="h-4 w-4" />
            Claim Daily (+{shopConfig.dailyRewardAmount})
          </button>
        }
      />

      {/* Wallet & Subscription KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SurfaceCard elevated className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[#9895A0]">
              Token Balance
            </span>
            <Coins className="h-4 w-4 text-[#B9A1D6]" />
          </div>
          <p className="tabular-nums mt-3 text-3xl font-semibold text-[#F2F0F4]">
            {wallet.balance.toLocaleString()}
          </p>
          <p className="mt-1.5 text-xs text-[#9895A0]">
            Earned {wallet.totalEarned.toLocaleString()} · Spent {wallet.totalSpent.toLocaleString()}
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[#9895A0]">
              No-Prefix Status
            </span>
            <Sparkles className="h-4 w-4 text-[#B9A1D6]" />
          </div>
          <div className="mt-3">
            <StatusPill
              status={activeGrant ? 'active' : 'offline'}
              label={
                activeGrant
                  ? activeGrant.expiresAt
                    ? `${activeGrant.durationKey.toUpperCase()} Active`
                    : 'Lifetime / Permanent'
                  : 'Standard Prefix'
              }
            />
          </div>
          <p className="mt-2.5 text-xs text-[#9895A0]">
            {activeGrant
              ? activeGrant.expiresAt
                ? `Expires ${new Date(activeGrant.expiresAt).toLocaleString()}`
                : 'No automatic expiration'
              : 'Earn tokens or claim a subscription below'}
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[#9895A0]">
              Daily &amp; Listening
            </span>
            <Award className="h-4 w-4 text-[#B9A1D6]" />
          </div>
          <p className="tabular-nums mt-3 text-2xl font-semibold text-[#F2F0F4]">
            {wallet.dailyStreak} day streak
          </p>
          <p className="mt-1.5 text-xs text-[#9895A0]">
            Listening today: {wallet.listeningDailyEarned}/{shopConfig.listeningDailyCap} tokens
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[#9895A0]">
              Global Economy
            </span>
            <Crown className="h-4 w-4 text-[#B9A1D6]" />
          </div>
          <p className="tabular-nums mt-3 text-2xl font-semibold text-[#F2F0F4]">
            {stats.activeSubscriptions} active subs
          </p>
          <p className="mt-1.5 text-xs text-[#9895A0]">
            {stats.totalWallets} wallets · {stats.totalCirculatingTokens.toLocaleString()} circulating
          </p>
        </SurfaceCard>
      </div>

      {/* Token Shop */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-base font-semibold text-[#F2F0F4]">No-Prefix Subscription Shop</h2>
              <p className="text-xs text-[#9895A0]">
                Timed 1m, 3m, and 5m plans extend from active expiration. Lifetime access is owner-granted only.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScope('guild')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                effectiveScope === 'guild'
                  ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-[#F2F0F4]/12 text-[#9895A0]'
              }`}
            >
              This Server
            </button>
            <button
              type="button"
              disabled={!globalAllowed}
              onClick={() => setScope('global')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                effectiveScope === 'global'
                  ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-[#F2F0F4]/12 text-[#9895A0]'
              }`}
            >
              Global {!globalAllowed ? '(Owner Only)' : ''}
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {SHOP_PURCHASABLE_TIERS.map((tier) => {
            const price = getPriceForTier(shopConfig, tier);
            const affordable = wallet.balance >= price;
            return (
              <div
                key={tier}
                className="flex flex-col justify-between rounded-xl border border-[#F2F0F4]/10 bg-[#121218] p-4"
              >
                <div>
                  <p className="text-xs uppercase tracking-wider text-[#9895A0]">{tier}</p>
                  <p className="mt-1 text-lg font-semibold text-[#F2F0F4]">
                    {SUBSCRIPTION_TIER_LABELS[tier]}
                  </p>
                  <p className="tabular-nums mt-2 text-2xl font-semibold text-[#B9A1D6]">
                    {price.toLocaleString()} <span className="text-xs font-normal text-[#9895A0]">tokens</span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || !affordable}
                  onClick={() => setPendingTier(tier)}
                  className={`mt-4 w-full rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    affordable
                      ? 'bg-[#B9A1D6] text-[#0B0B0E] hover:bg-[#CDB8E8]'
                      : 'border border-[#F2F0F4]/10 bg-[#191920] text-[#9895A0] cursor-not-allowed'
                  }`}
                >
                  {affordable
                    ? `Claim ${SUBSCRIPTION_TIER_LABELS[tier]}`
                    : `Need ${(price - wallet.balance).toLocaleString()} more`}
                </button>
              </div>
            );
          })}
        </div>
      </SurfaceCard>

      {/* Transactions, Purchases & Leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SurfaceCard className="p-6">
          <div className="flex items-center gap-2 border-b border-[#F2F0F4]/8 pb-3">
            <History className="h-4 w-4 text-[#B9A1D6]" />
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Recent Token Activity</h2>
          </div>
          {recentTransactions.length === 0 ? (
            <p className="mt-4 text-xs text-[#9895A0]">No token transactions recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[#F2F0F4]/6">
              {recentTransactions.slice(0, 10).map((tx) => (
                <li key={tx.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F2F0F4]">{tx.reason}</p>
                    <p className="text-[#9895A0]">
                      {new Date(tx.createdAt).toLocaleString()} · Bal: {tx.balanceAfter.toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={`tabular-nums shrink-0 font-semibold ${
                      tx.amount >= 0 ? 'text-[#B9A1D6]' : 'text-amber-300'
                    }`}
                  >
                    {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>

        <SurfaceCard className="p-6">
          <div className="flex items-center gap-2 border-b border-[#F2F0F4]/8 pb-3">
            <CheckCircle2 className="h-4 w-4 text-[#B9A1D6]" />
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Leaderboard &amp; Purchases</h2>
          </div>
          <ul className="mt-3 divide-y divide-[#F2F0F4]/6">
            {leaderboard.slice(0, 8).map((row) => (
              <li key={row.userId} className="flex items-center justify-between py-2 text-xs">
                <span className="text-[#F2F0F4]">
                  <strong className="text-[#B9A1D6]">#{row.rank}</strong> {row.username || row.userId}
                  {row.subscriptionActive ? (
                    <span className="ml-2 rounded bg-[#B9A1D6]/15 px-1.5 py-0.5 text-[10px] text-[#CDB8E8]">
                      {(row.subscriptionDurationKey || 'active').toUpperCase()}
                    </span>
                  ) : null}
                </span>
                <span className="tabular-nums text-[#F2F0F4]">{row.balance.toLocaleString()} tokens</span>
              </li>
            ))}
          </ul>
          {allPurchases.length > 0 && (
            <div className="mt-4 border-t border-[#F2F0F4]/8 pt-3">
              <p className="text-[11px] uppercase tracking-wider text-[#9895A0]">Recent Shop Purchases</p>
              <ul className="mt-2 space-y-1.5 text-xs text-[#9895A0]">
                {allPurchases.slice(0, 5).map((p) => (
                  <li key={p.purchaseUid} className="flex justify-between">
                    <span>
                      {p.userId} · {p.durationKey.toUpperCase()} ({p.scope})
                    </span>
                    <span className="tabular-nums text-[#F2F0F4]">{p.priceTokens} tokens</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SurfaceCard>
      </div>

      {/* Owner-Only Controls */}
      {isOwner && (
        <SurfaceCard elevated className="p-6 space-y-6">
          <div className="flex items-center gap-2.5 border-b border-[#F2F0F4]/8 pb-3">
            <Shield className="h-4 w-4 text-[#B9A1D6]" />
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Owner Administration — Prices, Rewards &amp; Balances</h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {(['price1m', 'price3m', 'price5m', 'priceLifetime'] as const).map((field) => (
              <label key={field} className="space-y-1 text-xs text-[#9895A0]">
                <span>{field.replace('price', 'Price ')}</span>
                <input
                  type="number"
                  min={1}
                  defaultValue={shopConfig[field]}
                  onBlur={(e) => {
                    const val = Number.parseInt(e.target.value, 10);
                    if (Number.isInteger(val) && val >= 1 && val !== shopConfig[field]) {
                      void handleSaveConfig({ [field]: val }, field);
                    }
                  }}
                  className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
                />
              </label>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Daily Reward Amount</span>
              <input
                type="number"
                min={1}
                defaultValue={shopConfig.dailyRewardAmount}
                onBlur={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (Number.isInteger(val) && val >= 1 && val !== shopConfig.dailyRewardAmount) {
                    void handleSaveConfig({ dailyRewardAmount: val }, 'daily reward');
                  }
                }}
                className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Listening Track Reward</span>
              <input
                type="number"
                min={0}
                defaultValue={shopConfig.listeningRewardAmount}
                onBlur={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (Number.isInteger(val) && val >= 0 && val !== shopConfig.listeningRewardAmount) {
                    void handleSaveConfig({ listeningRewardAmount: val }, 'listening reward');
                  }
                }}
                className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Listening Daily Cap</span>
              <input
                type="number"
                min={0}
                defaultValue={shopConfig.listeningDailyCap}
                onBlur={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (Number.isInteger(val) && val >= 0 && val !== shopConfig.listeningDailyCap) {
                    void handleSaveConfig({ listeningDailyCap: val }, 'listening daily cap');
                  }
                }}
                className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() =>
                  void handleSaveConfig(
                    { globalShopEnabled: !shopConfig.globalShopEnabled },
                    'global shop toggle'
                  )
                }
                className={`w-full rounded-lg border px-3 py-2 text-xs font-medium ${
                  shopConfig.globalShopEnabled
                    ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                    : 'border-[#F2F0F4]/12 text-[#9895A0]'
                }`}
              >
                Global Shop: {shopConfig.globalShopEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          </div>

          <div className="grid gap-3 border-t border-[#F2F0F4]/8 pt-4 sm:grid-cols-4">
            <input
              type="text"
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              placeholder="Target Discord User ID"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
            />
            <input
              type="number"
              min={0}
              value={adjustAmount}
              onChange={(e) => setAdjustAmount(e.target.value)}
              placeholder="Amount"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
            />
            <input
              type="text"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="Optional reason"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleAdjustBalance('grant')}
                className="flex-1 rounded-lg bg-[#B9A1D6] px-2.5 py-2 text-xs font-semibold text-[#0B0B0E]"
              >
                Grant
              </button>
              <button
                type="button"
                onClick={() => void handleAdjustBalance('remove')}
                className="flex-1 rounded-lg border border-[#F2F0F4]/12 px-2.5 py-2 text-xs text-[#F2F0F4]"
              >
                Remove
              </button>
              <button
                type="button"
                disabled={busy || !targetUserId.trim()}
                onClick={() => {
                  if (!targetUserId.trim()) return;
                  setBusy(true);
                  void sonoraApi
                    .grantNoPrefix({
                      userId: targetUserId.trim(),
                      scope: effectiveScope,
                      guildId
                    })
                    .then(() => {
                      onToast('success', `Granted direct no-prefix access to ${targetUserId.trim()}.`);
                      return loadOverview();
                    })
                    .catch((err) => {
                      onToast('error', err instanceof Error ? err.message : 'Grant failed.');
                    })
                    .finally(() => setBusy(false));
                }}
                className="flex-1 rounded-lg border border-[#F2F0F4]/15 px-2.5 py-2 text-xs text-[#F2F0F4] disabled:opacity-40"
              >
                +No-Prefix
              </button>
              <button
                type="button"
                disabled={busy || !targetUserId.trim()}
                onClick={() => {
                  if (!targetUserId.trim()) return;
                  setBusy(true);
                  void sonoraApi
                    .adminGrantLifetime({
                      targetUserId: targetUserId.trim(),
                      scope: effectiveScope,
                      guildId
                    })
                    .then(() => {
                      onToast('success', `Granted Lifetime no-prefix access to ${targetUserId.trim()}.`);
                      return loadOverview();
                    })
                    .catch((err) => {
                      onToast('error', err instanceof Error ? err.message : 'Lifetime grant failed.');
                    })
                    .finally(() => setBusy(false));
                }}
                className="flex-1 rounded-lg border border-[#B9A1D6]/40 bg-[#B9A1D6]/15 px-2.5 py-2 text-xs font-medium text-[#CDB8E8] disabled:opacity-40"
              >
                +Lifetime
              </button>
            </div>
          </div>

          {activeGrants.length > 0 && (
            <div className="border-t border-[#F2F0F4]/8 pt-4">
              <p className="text-xs font-medium text-[#F2F0F4]">Active No-Prefix Entitlements ({activeGrants.length})</p>
              <ul className="mt-2 divide-y divide-[#F2F0F4]/6 text-xs">
                {activeGrants.slice(0, 12).map((g) => (
                  <li key={`${g.guildId}:${g.userId}`} className="flex items-center justify-between py-2">
                    <span className="text-[#9895A0]">
                      <strong className="text-[#F2F0F4]">{g.userId}</strong> · {g.guildId === '*' ? 'Global' : g.guildId} ·{' '}
                      {g.durationKey} · {g.expiresAt ? `Expires ${new Date(g.expiresAt).toLocaleString()}` : 'Permanent'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void sonoraApi
                          .revokeNoPrefix({
                            userId: g.userId,
                            scope: g.guildId === '*' ? 'global' : 'guild',
                            guildId: g.guildId === '*' ? guildId : g.guildId
                          })
                          .then(() => {
                            onToast('info', `Revoked no-prefix access for ${g.userId}.`);
                            return loadOverview();
                          })
                          .catch((err) => {
                            onToast('error', err instanceof Error ? err.message : 'Could not revoke grant.');
                          })
                      }
                      className="inline-flex items-center gap-1 rounded border border-amber-400/25 px-2 py-1 text-[11px] text-amber-200 hover:bg-amber-400/10"
                    >
                      <Trash2 className="h-3 w-3" />
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SurfaceCard>
      )}

      <ConfirmDialog
        open={Boolean(pendingTier)}
        title={pendingTier ? `Confirm ${SUBSCRIPTION_TIER_LABELS[pendingTier]} Subscription?` : ''}
        description={
          pendingTier
            ? `This will deduct ${getPriceForTier(shopConfig, pendingTier).toLocaleString()} tokens atomically and activate ${SUBSCRIPTION_TIER_LABELS[pendingTier]} no-prefix access (${effectiveScope === 'global' ? 'Global' : 'This Server'}).`
            : ''
        }
        confirmLabel="Confirm Claim"
        onConfirm={() => void handleConfirmPurchase()}
        onCancel={() => setPendingTier(null)}
      />
    </div>
  );
}
