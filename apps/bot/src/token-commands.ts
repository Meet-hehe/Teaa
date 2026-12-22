import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type MessageActionRowComponentBuilder,
  type User
} from 'discord.js';
import { evaluatePlaybackPermission } from '@sonora/music-core';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  SUBSCRIPTION_TIER_LABELS,
  computeSubscriptionExpiryIso,
  sanitizeErrorMessage,
  type NoPrefixGrant,
  type SonoraConfig,
  type SubscriptionDurationKey,
  type SubscriptionScope,
  type TokenShopConfig,
  type TokenWallet
} from '@sonora/shared';
import { parseUserMentionOrId, resolveDiscordUserByArg, tokenizeCommandArgs } from './arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from './embeds.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export interface TokenBridgeClient {
  isConnected(): boolean;
  tokenOp(payload: Record<string, unknown>): Promise<{
    ok: boolean;
    error?: string;
    claimedAmount?: number;
    nextClaimAt?: string | null;
    wallet?: TokenWallet | null;
    shopConfig?: TokenShopConfig | null;
    activeGrant?: NoPrefixGrant | null;
    grants?: NoPrefixGrant[];
    purchase?: { id: number; purchaseUid: string; durationKey: SubscriptionDurationKey; scope: SubscriptionScope; priceTokens: number; expiresAt: string | null } | null;
    transactions?: Array<{
      id: number;
      txType: string;
      amount: number;
      balanceAfter: number;
      reason: string;
      createdAt: string;
    }>;
    purchases?: Array<{
      id: number;
      durationKey: SubscriptionDurationKey;
      scope: SubscriptionScope;
      priceTokens: number;
      expiresAt: string | null;
      createdAt: string;
    }>;
    leaderboard?: Array<{
      rank: number;
      userId: string;
      username: string | null;
      balance: number;
      totalEarned: number;
      totalSpent: number;
      subscriptionActive: boolean;
      subscriptionDurationKey: string | null;
      subscriptionExpiresAt: string | null;
    }>;
    recipientWallet?: TokenWallet | null;
    referenceId?: string | null;
    stats?: {
      totalWallets: number;
      totalCirculatingTokens: number;
      totalEarnedAllTime: number;
      totalSpentAllTime: number;
      totalPurchases: number;
      activeSubscriptions: number;
    } | null;
    reason?: string;
  }>;
}

export interface TokenCommandDeps {
  config: SonoraConfig;
  tokenBridge: TokenBridgeClient;
  getDjRoleId?: (guildId: string) => string | null;
  getAllowedUserIds?: (guildId: string) => string[];
  onGrantsUpdated?: (grants: NoPrefixGrant[]) => void;
}

function formatExpiryLabel(grant: NoPrefixGrant | null | undefined): string {
  if (!grant) return 'None';
  const scopeLabel = grant.guildId === '*' ? 'Global' : 'Server';
  if (!grant.expiresAt) {
    return `Active (${scopeLabel} · ${grant.durationKey === 'lifetime' ? 'Lifetime' : 'Permanent'})`;
  }
  const unix = Math.floor(Date.parse(grant.expiresAt) / 1000);
  return `Active (${scopeLabel} · ${grant.durationKey.toUpperCase()} · expires <t:${unix}:R>)`;
}

function getTierPrice(shop: TokenShopConfig, tier: SubscriptionDurationKey): number {
  switch (tier) {
    case '1m':
      return shop.price1m;
    case '3m':
      return shop.price3m;
    case '5m':
      return shop.price5m;
    case 'lifetime':
      return shop.priceLifetime;
  }
}

export function buildWalletEmbed(params: {
  targetUser: User;
  wallet: TokenWallet;
  activeGrant?: NoPrefixGrant | null;
  brand?: EmbedBrandContext;
}): EmbedBuilder {
  const { targetUser, wallet, activeGrant, brand } = params;
  return new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Token Wallet`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(`${targetUser.username}'s Wallet`)
    .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: 'Current Balance', value: `**${wallet.balance.toLocaleString()}** tokens`, inline: true },
      { name: 'Total Earned', value: `${wallet.totalEarned.toLocaleString()}`, inline: true },
      { name: 'Total Spent', value: `${wallet.totalSpent.toLocaleString()}`, inline: true },
      { name: 'Daily Streak', value: `${wallet.dailyStreak} day(s)`, inline: true },
      { name: 'Listening Earned Today', value: `${wallet.listeningDailyEarned} tokens`, inline: true },
      { name: 'No-Prefix Subscription', value: formatExpiryLabel(activeGrant), inline: false }
    )
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · Earn via $daily & $rewards · Claim via $claim`,
      iconURL: brand?.botAvatarUrl || undefined
    });
}

export function buildTokenShopPayload(params: {
  user: User;
  wallet: TokenWallet;
  shop: TokenShopConfig;
  activeGrant?: NoPrefixGrant | null;
  scope: SubscriptionScope;
  isOwner: boolean;
  brand?: EmbedBrandContext;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { user, wallet, shop, activeGrant, scope, isOwner, brand } = params;
  const globalAllowed = shop.globalShopEnabled || isOwner;
  const effectiveScope: SubscriptionScope = scope === 'global' && globalAllowed ? 'global' : 'guild';

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Token Shop`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle('No-Prefix Access Store')
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(
      [
        `Claim **no-prefix** command access using tokens earned from \`$daily\` and verified listening.`,
        `Your Balance: **${wallet.balance.toLocaleString()} tokens**`,
        `Current Access: **${formatExpiryLabel(activeGrant)}**`,
        `Selected Scope: **${effectiveScope === 'global' ? 'Global (All Allowed Servers)' : 'This Server'}**`
      ].join('\n')
    )
    .addFields(
      { name: '1 Month (`1m`)', value: `**${shop.price1m.toLocaleString()}** tokens`, inline: true },
      { name: '3 Months (`3m`)', value: `**${shop.price3m.toLocaleString()}** tokens`, inline: true },
      { name: '5 Months (`5m`)', value: `**${shop.price5m.toLocaleString()}** tokens`, inline: true }
    )
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Lifetime access is owner-granted only`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  const tiersRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    (['1m', '3m', '5m'] as const).map((tier) =>
      new ButtonBuilder()
        .setCustomId(`sonora:tok:select:${tier}:${effectiveScope}:${user.id}`)
        .setLabel(`${SUBSCRIPTION_TIER_LABELS[tier]} (${getTierPrice(shop, tier).toLocaleString()})`)
        .setStyle(wallet.balance >= getTierPrice(shop, tier) ? ButtonStyle.Primary : ButtonStyle.Secondary)
    )
  );

  const utilRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`sonora:tok:daily:${user.id}`)
      .setLabel('Claim Daily')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(
        `sonora:tok:scope:${effectiveScope === 'guild' ? 'global' : 'guild'}:${user.id}`
      )
      .setLabel(`Scope: ${effectiveScope === 'global' ? 'Global' : 'Server'}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!globalAllowed)
  );

  return {
    embeds: [embed],
    components: [
      tiersRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>,
      utilRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
    ]
  };
}

export function buildClaimConfirmationPayload(params: {
  user: User;
  wallet: TokenWallet;
  shop: TokenShopConfig;
  tier: SubscriptionDurationKey;
  scope: SubscriptionScope;
  activeGrant?: NoPrefixGrant | null;
  purchaseUid?: string;
  brand?: EmbedBrandContext;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { user, wallet, shop, tier, scope, activeGrant, brand } = params;
  const price = getTierPrice(shop, tier);
  const purchaseUid = params.purchaseUid ?? crypto.randomBytes(6).toString('hex');

  if (wallet.balance < price) {
    const missing = price - wallet.balance;
    const embed = buildErrorEmbed(
      'Insufficient Tokens',
      [
        `You selected **${SUBSCRIPTION_TIER_LABELS[tier]}** (${price.toLocaleString()} tokens).`,
        `You need **${missing.toLocaleString()} more tokens** (Current balance: **${wallet.balance.toLocaleString()}**).`,
        '',
        'Earn free tokens using `$daily` (daily claim) and `$rewards` (verified music listening).'
      ].join('\n'),
      brand
    );
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`sonora:tok:daily:${user.id}`)
        .setLabel('Claim Daily Reward')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`sonora:tok:shop:${scope}:${user.id}`)
        .setLabel('Back to Shop')
        .setStyle(ButtonStyle.Secondary)
    );
    return {
      embeds: [embed],
      components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
    };
  }

  const projectedExpiry = computeSubscriptionExpiryIso(tier, activeGrant?.expiresAt ?? null);
  const expiryText = projectedExpiry
    ? `<t:${Math.floor(Date.parse(projectedExpiry) / 1000)}:F> (<t:${Math.floor(Date.parse(projectedExpiry) / 1000)}:R>)`
    : 'Never (Permanent Lifetime Entitlement)';

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Confirm Claim`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(`Confirm ${SUBSCRIPTION_TIER_LABELS[tier]} No-Prefix Access`)
    .setDescription('Review the exact cost and resulting expiration date before confirming. No tokens are deducted until you confirm.')
    .addFields(
      { name: 'Duration', value: SUBSCRIPTION_TIER_LABELS[tier], inline: true },
      { name: 'Scope', value: scope === 'global' ? 'Global (`*`)' : 'This Server', inline: true },
      { name: 'Cost', value: `**${price.toLocaleString()}** tokens`, inline: true },
      { name: 'Balance After', value: `${(wallet.balance - price).toLocaleString()} tokens`, inline: true },
      { name: 'New Expiration', value: expiryText, inline: false }
    )
    .setFooter({ text: `Confirmation ID: ${purchaseUid}`, iconURL: brand?.botAvatarUrl || undefined });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`sonora:tok:confirm:${purchaseUid}:${tier}:${scope}:${user.id}`)
      .setLabel(`Confirm Purchase (${price.toLocaleString()})`)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`sonora:tok:cancel:${user.id}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Danger)
  );

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

export async function handleTokenPrefixCommand(
  message: Message,
  commandName: 'wallet' | 'daily' | 'rewards' | 'leaderboard' | 'claim' | 'token' | 'pay',
  rawArgs: string,
  prefix: string,
  deps: TokenCommandDeps,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const guild = message.guild;
  const member = message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  await executeTokenCommand(
    {
      guild,
      callerUser: message.author,
      roleIds,
      commandName,
      rawArgs,
      prefix
    },
    deps,
    {
      send: (payload) =>
        message.reply({
          embeds: payload.embeds,
          components: payload.components
        })
    },
    brand
  );
}

export async function handleTokenSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: TokenCommandDeps,
  prefix: string,
  brand?: EmbedBrandContext
): Promise<boolean> {
  const cmd = interaction.commandName;
  if (!['wallet', 'daily', 'rewards', 'leaderboard', 'claim', 'token'].includes(cmd)) {
    return false;
  }
  if (!interaction.guild) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Server Required', `Token commands must be run inside an approved ${BRAND_NAME} server.`, brand)]
    });
    return true;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  let rawArgs = '';
  if (cmd === 'claim') {
    const tier = interaction.options.getString('duration') ?? '';
    const scope = interaction.options.getString('scope') ?? '';
    rawArgs = [tier, scope].filter(Boolean).join(' ');
  } else if (cmd === 'token') {
    const sub = interaction.options.getSubcommand(true);
    const userOpt = interaction.options.getUser('user');
    const amountOpt = interaction.options.getInteger('amount');
    const durOpt = interaction.options.getString('duration');
    const scopeOpt = interaction.options.getString('scope');
    const reasonOpt = interaction.options.getString('reason');
    const settingOpt = interaction.options.getString('setting');
    const valOpt = interaction.options.getString('value');
    rawArgs = [
      sub === 'grant_lifetime' ? 'grant' : sub,
      durOpt,
      userOpt?.id,
      sub === 'grant_lifetime' ? 'lifetime' : amountOpt !== null ? String(amountOpt) : null,
      sub === 'grant_lifetime' ? scopeOpt : null,
      settingOpt,
      valOpt,
      reasonOpt ? `"${reasonOpt}"` : null
    ]
      .filter((v): v is string => Boolean(v))
      .join(' ');
  }

  await executeTokenCommand(
    {
      guild: interaction.guild,
      callerUser: interaction.user,
      roleIds,
      commandName: cmd as 'wallet' | 'daily' | 'rewards' | 'leaderboard' | 'claim' | 'token' | 'pay',
      rawArgs,
      prefix
    },
    deps,
    {
      send: (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        })
    },
    brand
  );
  return true;
}

export async function executeTokenCommand(
  input: {
    guild: Guild;
    callerUser: User;
    roleIds: string[];
    commandName: 'wallet' | 'daily' | 'rewards' | 'leaderboard' | 'claim' | 'token' | 'pay';
    rawArgs: string;
    prefix: string;
  },
  deps: TokenCommandDeps,
  responder: {
    send: (payload: {
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
      ephemeral?: boolean;
    }) => Promise<unknown>;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  const { config, tokenBridge } = deps;
  const access = evaluatePlaybackPermission({
    userId: input.callerUser.id,
    guildId: input.guild.id,
    userRoleIds: input.roleIds,
    ownerIds: config.discord.ownerIds,
    allowedUserIds: deps.getAllowedUserIds?.(input.guild.id) ?? config.discord.allowedUserIds,
    allowedGuildIds: config.discord.allowedGuildIds,
    djRoleId: deps.getDjRoleId?.(input.guild.id) ?? null
  });

  if (!access.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
    });
    return;
  }

  const isOwner = config.discord.ownerIds.includes(input.callerUser.id);
  const tokens = tokenizeCommandArgs(input.rawArgs);

  try {
    if (input.commandName === 'wallet') {
      const maybeTarget = tokens[0]
        ? await resolveDiscordUserByArg(input.guild, tokens[0])
        : input.callerUser;
      const targetUser = maybeTarget ?? input.callerUser;
      const res = await tokenBridge.tokenOp({
        action: 'wallet',
        guildId: input.guild.id,
        userId: targetUser.id,
        username: targetUser.username
      });
      if (!res.ok || !res.wallet) {
        throw new Error(res.error || 'Could not load wallet.');
      }
      await responder.send({
        embeds: [
          buildWalletEmbed({
            targetUser,
            wallet: res.wallet,
            activeGrant: res.activeGrant,
            brand
          })
        ]
      });
      return;
    }

    if (input.commandName === 'daily') {
      const res = await tokenBridge.tokenOp({
        action: 'daily',
        guildId: input.guild.id,
        userId: input.callerUser.id,
        username: input.callerUser.username
      });
      if (!res.ok && res.nextClaimAt) {
        const unix = Math.floor(Date.parse(res.nextClaimAt) / 1000);
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Daily Reward on Cooldown',
              `You already claimed your daily reward. Next claim available <t:${unix}:R> (<t:${unix}:t>).`,
              brand
            )
          ]
        });
        return;
      }
      const nextUnix = res.nextClaimAt ? Math.floor(Date.parse(res.nextClaimAt) / 1000) : null;
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Daily Reward Claimed',
            `Received **+${(res.claimedAmount ?? 0).toLocaleString()} tokens**!\n` +
              `New Balance: **${(res.wallet?.balance ?? 0).toLocaleString()} tokens** · Streak: **${
                res.wallet?.dailyStreak ?? 1
              } day(s)**` +
              (nextUnix ? `\nNext claim: <t:${nextUnix}:R>` : ''),
            brand
          )
        ]
      });
      return;
    }

    if (input.commandName === 'rewards') {
      const res = await tokenBridge.tokenOp({
        action: 'wallet',
        guildId: input.guild.id,
        userId: input.callerUser.id,
        username: input.callerUser.username
      });
      const shop = res.shopConfig;
      const wallet = res.wallet;
      if (!shop || !wallet) throw new Error('Unable to load reward configuration.');

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Token Rewards`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('Ways to Earn Tokens')
        .setThumbnail(input.callerUser.displayAvatarURL({ size: 256 }))
        .addFields(
          {
            name: '1. Daily Claim (`$daily`)',
            value: `**+${shop.dailyRewardAmount} tokens** every ${shop.dailyCooldownHours}h (streak tracked automatically)`,
            inline: false
          },
          {
            name: '2. Verified Listening Milestones',
            value:
              shop.listeningRewardAmount > 0
                ? `**+${shop.listeningRewardAmount} tokens** per completed track (>= 30s), ${shop.listeningCooldownSeconds}s cooldown · Daily cap: ${wallet.listeningDailyEarned}/${shop.listeningDailyCap} tokens today`
                : 'Listening rewards are currently paused by the owner.',
            inline: false
          },
          {
            name: '3. Community & Owner Rewards',
            value: 'Owners can distribute bonus tokens for server events or milestones via `$token grant`.',
            inline: false
          }
        )
        .setFooter({
          text: `Your Balance: ${wallet.balance.toLocaleString()} tokens · ${BRAND_NAME}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return;
    }

    if (input.commandName === 'leaderboard') {
      const res = await tokenBridge.tokenOp({
        action: 'leaderboard',
        guildId: input.guild.id,
        limit: 10
      });
      const rows = res.leaderboard ?? [];
      const lines =
        rows.length === 0
          ? ['No wallets have earned tokens yet. Run `$daily` to start!']
          : rows.map((entry) => {
              const name = entry.username || `<@${entry.userId}>`;
              const subBadge = entry.subscriptionActive
                ? ` · \`${(entry.subscriptionDurationKey || 'active').toUpperCase()}\``
                : '';
              return `**#${entry.rank}** ${name} — **${entry.balance.toLocaleString()}** tokens (earned ${entry.totalEarned.toLocaleString()})${subBadge}`;
            });

      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Token Leaderboard`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle(`${input.guild.name} Top Balances`)
            .setDescription(lines.join('\n'))
            .setTimestamp()
            .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return;
    }

    if (input.commandName === 'claim') {
      const info = await tokenBridge.tokenOp({
        action: 'shop_info',
        guildId: input.guild.id,
        userId: input.callerUser.id,
        username: input.callerUser.username
      });
      if (!info.ok || !info.wallet || !info.shopConfig) {
        throw new Error(info.error || 'Could not load Token Shop.');
      }

      const rawTier = tokens[0]?.toLowerCase();
      const rawScope = tokens[1]?.toLowerCase() === 'global' ? 'global' : 'guild';
      if (rawTier === 'lifetime') {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Owner-Only Entitlement',
              'Lifetime no-prefix access cannot be purchased or claimed with tokens. Only configured Teaa~ owners may grant lifetime access.',
              brand
            )
          ]
        });
        return;
      }
      const tier =
        rawTier === '1m' || rawTier === '3m' || rawTier === '5m'
          ? (rawTier as SubscriptionDurationKey)
          : null;

      if (!tier) {
        const shopPayload = buildTokenShopPayload({
          user: input.callerUser,
          wallet: info.wallet,
          shop: info.shopConfig,
          activeGrant: info.activeGrant,
          scope: rawScope,
          isOwner,
          brand
        });
        await responder.send(shopPayload);
        return;
      }

      if (rawScope === 'global' && !info.shopConfig.globalShopEnabled && !isOwner) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Global Shop Disabled',
              'Global no-prefix claims must be enabled by the Teaa~ owner. Omit `global` to claim for this server.',
              brand
            )
          ]
        });
        return;
      }

      const confirmPayload = buildClaimConfirmationPayload({
        user: input.callerUser,
        wallet: info.wallet,
        shop: info.shopConfig,
        tier,
        scope: rawScope,
        activeGrant: info.activeGrant,
        brand
      });
      await responder.send(confirmPayload);
      return;
    }

    // `$token <subcommand>` or `$pay @user <amount> [reason]`
    const isPay = input.commandName === 'pay';
    const sub = isPay ? 'send' : (tokens[0] ?? 'shop').toLowerCase();
    const rest = isPay ? tokens : tokens.slice(1);

    if (sub === 'send') {
      const targetUser = rest[0] ? await resolveDiscordUserByArg(input.guild, rest[0]) : null;
      const amount = rest[1] ? Number.parseInt(rest[1], 10) : NaN;
      if (!targetUser || targetUser.bot || !Number.isInteger(amount) || amount < 1) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Usage',
              `Use \`${input.prefix}pay @user <amount> [reason]\` or \`${input.prefix}token send @user <amount> [reason]\`.`,
              brand
            )
          ]
        });
        return;
      }
      if (targetUser.id === input.callerUser.id) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Recipient', 'You cannot send tokens to yourself.', brand)]
        });
        return;
      }
      const res = await tokenBridge.tokenOp({
        action: 'send_transfer',
        guildId: input.guild.id,
        guildName: input.guild.name,
        fromUserId: input.callerUser.id,
        fromUsername: input.callerUser.username,
        toUserId: targetUser.id,
        toUsername: targetUser.username,
        amount,
        reason: rest.slice(2).join(' ').trim() || undefined
      });
      if (!res.ok || !res.wallet) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Transfer Failed', res.error || 'Could not transfer tokens.', brand)]
        });
        return;
      }
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Tokens Sent',
            `Sent **${amount.toLocaleString()} tokens** to <@${targetUser.id}>.\nNew Balance: **${res.wallet.balance.toLocaleString()} tokens**` +
              (res.referenceId ? ` · Ref: \`${res.referenceId}\`` : ''),
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'shop') {
      const info = await tokenBridge.tokenOp({
        action: 'shop_info',
        guildId: input.guild.id,
        userId: input.callerUser.id,
        username: input.callerUser.username
      });
      if (!info.ok || !info.wallet || !info.shopConfig) {
        throw new Error(info.error || 'Unable to load Token Shop.');
      }
      await responder.send(
        buildTokenShopPayload({
          user: input.callerUser,
          wallet: info.wallet,
          shop: info.shopConfig,
          activeGrant: info.activeGrant,
          scope: 'guild',
          isOwner,
          brand
        })
      );
      return;
    }

    if (sub === 'history') {
      const res = await tokenBridge.tokenOp({
        action: 'history',
        userId: input.callerUser.id,
        limit: 12
      });
      const txs = res.transactions ?? [];
      const lines =
        txs.length === 0
          ? ['No token transactions recorded yet.']
          : txs.map((tx) => {
              const sign = tx.amount >= 0 ? `+${tx.amount}` : String(tx.amount);
              const unix = Math.floor(Date.parse(tx.createdAt) / 1000);
              return `\`${sign}\` (**${tx.balanceAfter.toLocaleString()}**) — ${tx.reason} · <t:${unix}:R>`;
            });
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Token History`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle(`${input.callerUser.username}'s Ledger`)
            .setDescription(lines.join('\n').slice(0, 3900))
            .setFooter({
              text: `Balance: ${(res.wallet?.balance ?? 0).toLocaleString()} tokens`,
              iconURL: brand?.botAvatarUrl || undefined
            })
        ]
      });
      return;
    }

    if (sub === 'prices') {
      const info = await tokenBridge.tokenOp({
        action: 'shop_info',
        guildId: input.guild.id,
        userId: input.callerUser.id,
        username: input.callerUser.username
      });
      if (!info.shopConfig) throw new Error('Unable to load prices.');
      const s = info.shopConfig;
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(ACCENT_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Shop Prices`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle('Configured Subscription Tiers')
            .addFields(
              { name: '1 Month (`1m`)', value: `${s.price1m.toLocaleString()} tokens`, inline: true },
              { name: '3 Months (`3m`)', value: `${s.price3m.toLocaleString()} tokens`, inline: true },
              { name: '5 Months (`5m`)', value: `${s.price5m.toLocaleString()} tokens`, inline: true },
              { name: 'Daily Reward', value: `${s.dailyRewardAmount} / ${s.dailyCooldownHours}h`, inline: true },
              { name: 'Listening Reward', value: `${s.listeningRewardAmount} (cap ${s.listeningDailyCap}/day)`, inline: true }
            )
            .setFooter({
              text: `Lifetime access is owner-granted only · Global shop: ${s.globalShopEnabled ? 'Enabled' : 'Disabled'} · ${BRAND_NAME}`,
              iconURL: brand?.botAvatarUrl || undefined
            })
        ]
      });
      return;
    }

    // Owner-only admin operations
    if (!isOwner) {
      await responder.send({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Owner Only',
            `Only configured ${BRAND_NAME} owners may execute \`${input.prefix}token ${sub}\`.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'grant' || sub === 'remove' || sub === 'set') {
      const targetUser = rest[0] ? await resolveDiscordUserByArg(input.guild, rest[0]) : null;
      if (sub === 'grant' && rest[1]?.toLowerCase() === 'lifetime') {
        if (!targetUser || targetUser.bot) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Valid User Required',
                `Use \`${input.prefix}token grant @user lifetime [global]\` with a real Discord user.`,
                brand
              )
            ]
          });
          return;
        }
        const scope = rest[2]?.toLowerCase() === 'global' ? 'global' : 'guild';
        const res = await tokenBridge.tokenOp({
          action: 'admin_grant_lifetime',
          actorId: input.callerUser.id,
          guildId: input.guild.id,
          targetUserId: targetUser.id,
          targetUsername: targetUser.username,
          scope
        });
        if (!res.ok) throw new Error(res.error || 'Could not grant lifetime access.');
        if (res.grants) deps.onGrantsUpdated?.(res.grants);
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Lifetime Access Granted',
              `Granted permanent **Lifetime** no-prefix access to <@${targetUser.id}> (**${
                scope === 'global' ? 'Global' : input.guild.name
              }**).`,
              brand
            )
          ]
        });
        return;
      }

      const amount = rest[1] ? Number.parseInt(rest[1], 10) : NaN;
      if (!targetUser || !Number.isInteger(amount) || amount < (sub === 'set' ? 0 : 1)) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Usage',
              sub === 'grant'
                ? `Use \`${input.prefix}token grant @user <amount> [reason]\` or \`${input.prefix}token grant @user lifetime [global]\`.`
                : `Use \`${input.prefix}token ${sub} @user <amount> [reason]\`.`,
              brand
            )
          ]
        });
        return;
      }
      const actionMap = {
        grant: 'admin_grant',
        remove: 'admin_remove',
        set: 'admin_set'
      } as const;
      const res = await tokenBridge.tokenOp({
        action: actionMap[sub],
        actorId: input.callerUser.id,
        guildId: input.guild.id,
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        amount,
        reason: rest.slice(2).join(' ') || undefined
      });
      if (!res.ok || !res.wallet) throw new Error(res.error || 'Token adjustment failed.');
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Token Balance Updated',
            `Updated <@${targetUser.id}> -> **${res.wallet.balance.toLocaleString()} tokens**.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'price') {
      const dur = rest[0]?.toLowerCase() as SubscriptionDurationKey | undefined;
      const amount = rest[1] ? Number.parseInt(rest[1], 10) : NaN;
      if (!dur || !['1m', '3m', '5m'].includes(dur) || !Number.isInteger(amount) || amount < 1) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Usage',
              `Use \`${input.prefix}token price <1m|3m|5m> <amount>\` (Lifetime is owner-granted only).`,
              brand
            )
          ]
        });
        return;
      }
      const res = await tokenBridge.tokenOp({
        action: 'admin_set_price',
        actorId: input.callerUser.id,
        durationKey: dur,
        price: amount
      });
      if (!res.ok) throw new Error(res.error || 'Could not update shop price.');
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Shop Price Updated',
            `Set **${SUBSCRIPTION_TIER_LABELS[dur]}** price to **${amount.toLocaleString()} tokens**.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'config') {
      const setting = rest[0]?.toLowerCase();
      const rawVal = rest[1]?.toLowerCase();
      const patch: Record<string, unknown> = {
        action: 'admin_set_reward',
        actorId: input.callerUser.id
      };
      const numVal = rawVal ? Number.parseInt(rawVal, 10) : NaN;
      if (setting === 'daily' && Number.isInteger(numVal) && numVal >= 1) {
        patch.dailyRewardAmount = numVal;
      } else if (setting === 'cooldown' && Number.isInteger(numVal) && numVal >= 1) {
        patch.dailyCooldownHours = numVal;
      } else if (setting === 'listening' && Number.isInteger(numVal) && numVal >= 0) {
        patch.listeningRewardAmount = numVal;
      } else if (setting === 'listencooldown' && Number.isInteger(numVal) && numVal >= 15) {
        patch.listeningCooldownSeconds = numVal;
      } else if (setting === 'cap' && Number.isInteger(numVal) && numVal >= 0) {
        patch.listeningDailyCap = numVal;
      } else if (setting === 'global' && (rawVal === 'on' || rawVal === 'off' || rawVal === 'true' || rawVal === 'false')) {
        patch.globalShopEnabled = rawVal === 'on' || rawVal === 'true';
      } else {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Reward Config Usage',
              `Use \`${input.prefix}token config <daily|cooldown|listening|listencooldown|cap|global> <value>\`.`,
              brand
            )
          ]
        });
        return;
      }

      const res = await tokenBridge.tokenOp(patch);
      if (!res.ok || !res.shopConfig) throw new Error(res.error || 'Could not update reward config.');
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Reward Configuration Saved',
            `Updated \`${setting}\` -> \`${rawVal}\` persistently in SQLite.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'stats') {
      const res = await tokenBridge.tokenOp({ action: 'admin_stats', guildId: input.guild.id });
      if (!res.ok || !res.stats) throw new Error(res.error || 'Could not load stats.');
      const st = res.stats;
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Economy Telemetry`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle('SQLite Token Economy Stats')
            .addFields(
              { name: 'Wallets', value: `${st.totalWallets}`, inline: true },
              { name: 'Circulating Supply', value: `${st.totalCirculatingTokens.toLocaleString()}`, inline: true },
              { name: 'Active Subscriptions', value: `${st.activeSubscriptions}`, inline: true },
              { name: 'Total Earned', value: `${st.totalEarnedAllTime.toLocaleString()}`, inline: true },
              { name: 'Total Spent', value: `${st.totalSpentAllTime.toLocaleString()}`, inline: true },
              { name: 'Shop Purchases', value: `${st.totalPurchases}`, inline: true }
            )
            .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return;
    }

    if (sub === 'inspect') {
      const target = rest[0] ? await resolveDiscordUserByArg(input.guild, rest[0]) : input.callerUser;
      if (!target) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Member Not Found', 'Provide a valid `@user` or user ID.', brand)]
        });
        return;
      }
      const res = await tokenBridge.tokenOp({
        action: 'admin_inspect_user',
        guildId: input.guild.id,
        targetUserId: target.id
      });
      if (!res.ok || !res.wallet) throw new Error(res.error || 'Could not inspect user.');
      const embed = buildWalletEmbed({
        targetUser: target,
        wallet: res.wallet,
        activeGrant: res.activeGrant,
        brand
      });
      const purchaseLines = (res.purchases ?? [])
        .slice(0, 5)
        .map((p) => `• \`${p.durationKey}\` (${p.scope}) — ${p.priceTokens} tokens`);
      if (purchaseLines.length > 0) {
        embed.addFields({ name: 'Recent Purchases', value: purchaseLines.join('\n'), inline: false });
      }
      await responder.send({ embeds: [embed] });
      return;
    }

    if (sub === 'revoke') {
      const targetId = rest[0] ? parseUserMentionOrId(rest[0]) : null;
      if (!targetId) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('User Required', `Use \`${input.prefix}token revoke @user\`.`, brand)]
        });
        return;
      }
      const res = await tokenBridge.tokenOp({
        action: 'admin_revoke_sub',
        actorId: input.callerUser.id,
        guildId: input.guild.id,
        targetUserId: targetId
      });
      if (!res.ok) throw new Error(res.error || 'Could not revoke subscription.');
      if (res.grants) deps.onGrantsUpdated?.(res.grants);
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Subscription Updated',
            res.reason === 'revoked'
              ? `Revoked active no-prefix subscription for <@${targetId}>.`
              : `No active no-prefix subscription was found for <@${targetId}>.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'refund') {
      const targetUser = rest[0] ? await resolveDiscordUserByArg(input.guild, rest[0]) : null;
      const amount = rest[1] ? Number.parseInt(rest[1], 10) : NaN;
      if (!targetUser || targetUser.bot || !Number.isInteger(amount) || amount < 1) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Usage',
              `Use \`${input.prefix}token refund @user <amount> [reason]\`.`,
              brand
            )
          ]
        });
        return;
      }
      const res = await tokenBridge.tokenOp({
        action: 'refund_tx',
        actorId: input.callerUser.id,
        guildId: input.guild.id,
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        amount,
        reason: rest.slice(2).join(' ').trim() || undefined
      });
      if (!res.ok || !res.wallet) {
        throw new Error(res.error || 'Token refund failed.');
      }
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Token Refund Issued',
            `Refunded **+${amount.toLocaleString()} tokens** to <@${targetUser.id}> (Balance: **${res.wallet.balance.toLocaleString()} tokens**).`,
            brand
          )
        ]
      });
      return;
    }

    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Unknown Token Subcommand',
          `Try \`${input.prefix}token shop\`, \`${input.prefix}token history\`, \`${input.prefix}token prices\`, or owner admin subcommands (\`grant\`, \`remove\`, \`set\`, \`price\`, \`config\`, \`stats\`, \`inspect\`, \`revoke\`).`,
          brand
        )
      ]
    });
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Token Economy Error', sanitizeErrorMessage(error), brand)]
    });
  }
}

export async function handleTokenComponentInteraction(
  interaction: ButtonInteraction,
  deps: TokenCommandDeps,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:tok:')) return false;

  const parts = interaction.customId.split(':');
  const op = parts[2];
  const targetOwnerId = parts[parts.length - 1];

  if (!targetOwnerId || interaction.user.id !== targetOwnerId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Personal Shop Control',
          'Open your own Token Shop with `$claim` or `$token shop` to interact with buttons.',
          brand
        )
      ]
    });
    return true;
  }

  const guildId = interaction.guildId ?? deps.config.discord.defaultGuildId;
  const isOwner = deps.config.discord.ownerIds.includes(interaction.user.id);

  try {
    if (op === 'cancel') {
      await interaction.update({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Token Shop`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle('Purchase Cancelled')
            .setDescription('No tokens were deducted from your wallet.')
        ],
        components: []
      });
      return true;
    }

    if (op === 'daily') {
      const res = await deps.tokenBridge.tokenOp({
        action: 'daily',
        guildId,
        userId: interaction.user.id,
        username: interaction.user.username
      });
      if (!res.ok && res.nextClaimAt) {
        const unix = Math.floor(Date.parse(res.nextClaimAt) / 1000);
        await interaction.reply({
          flags: MessageFlags.Ephemeral,
          embeds: [
            buildErrorEmbed(
              'Daily Reward on Cooldown',
              `Already claimed. Next daily reward available <t:${unix}:R>.`,
              brand
            )
          ]
        });
        return true;
      }
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildSuccessEmbed(
            'Daily Reward Claimed',
            `Received **+${res.claimedAmount ?? 0} tokens**! New balance: **${(res.wallet?.balance ?? 0).toLocaleString()}**.`,
            brand
          )
        ]
      });
      return true;
    }

    if (op === 'shop' || op === 'scope') {
      const scope = (parts[3] === 'global' ? 'global' : 'guild') as SubscriptionScope;
      const info = await deps.tokenBridge.tokenOp({
        action: 'shop_info',
        guildId,
        userId: interaction.user.id,
        username: interaction.user.username
      });
      if (!info.ok || !info.wallet || !info.shopConfig) {
        throw new Error(info.error || 'Could not load Token Shop.');
      }
      const payload = buildTokenShopPayload({
        user: interaction.user,
        wallet: info.wallet,
        shop: info.shopConfig,
        activeGrant: info.activeGrant,
        scope,
        isOwner,
        brand
      });
      await interaction.update({ embeds: payload.embeds, components: payload.components });
      return true;
    }

    if (op === 'select') {
      // sonora:tok:select:<tier>:<scope>:<userId>
      const tier = parts[3] as SubscriptionDurationKey;
      const scope = (parts[4] === 'global' ? 'global' : 'guild') as SubscriptionScope;
      if (tier === 'lifetime') {
        await interaction.reply({
          flags: MessageFlags.Ephemeral,
          embeds: [
            buildErrorEmbed(
              'Owner-Only Entitlement',
              'Lifetime no-prefix access is owner-granted only and cannot be purchased with tokens.',
              brand
            )
          ]
        });
        return true;
      }
      const info = await deps.tokenBridge.tokenOp({
        action: 'shop_info',
        guildId,
        userId: interaction.user.id,
        username: interaction.user.username
      });
      if (!info.ok || !info.wallet || !info.shopConfig) {
        throw new Error(info.error || 'Could not load wallet.');
      }
      const confirmPayload = buildClaimConfirmationPayload({
        user: interaction.user,
        wallet: info.wallet,
        shop: info.shopConfig,
        tier,
        scope,
        activeGrant: info.activeGrant,
        brand
      });
      await interaction.update({
        embeds: confirmPayload.embeds,
        components: confirmPayload.components
      });
      return true;
    }

    if (op === 'confirm') {
      // sonora:tok:confirm:<purchaseUid>:<tier>:<scope>:<userId>
      const purchaseUid = parts[3] ?? '';
      const tier = parts[4] as SubscriptionDurationKey;
      const scope = (parts[5] === 'global' ? 'global' : 'guild') as SubscriptionScope;
      if (tier === 'lifetime') {
        await interaction.update({
          embeds: [
            buildErrorEmbed(
              'Owner-Only Entitlement',
              'Lifetime no-prefix access is owner-granted only and cannot be purchased with tokens.',
              brand
            )
          ],
          components: []
        });
        return true;
      }

      const res = await deps.tokenBridge.tokenOp({
        action: 'purchase_subscription',
        purchaseUid,
        guildId,
        userId: interaction.user.id,
        username: interaction.user.username,
        durationKey: tier,
        scope,
        isOwnerActor: isOwner
      });

      if (!res.ok) {
        await interaction.update({
          embeds: [buildErrorEmbed('Purchase Not Completed', res.error || 'Unable to process claim.', brand)],
          components: []
        });
        return true;
      }

      if (res.grants) deps.onGrantsUpdated?.(res.grants);
      const exp = res.purchase?.expiresAt
        ? `<t:${Math.floor(Date.parse(res.purchase.expiresAt) / 1000)}:F> (<t:${Math.floor(Date.parse(res.purchase.expiresAt) / 1000)}:R>)`
        : 'Never (Lifetime)';

      await interaction.update({
        embeds: [
          buildSuccessEmbed(
            'No-Prefix Subscription Activated',
            [
              `Activated **${SUBSCRIPTION_TIER_LABELS[tier]}** no-prefix access (**${
                scope === 'global' ? 'Global' : 'This Server'
              }**).`,
              `Remaining Balance: **${(res.wallet?.balance ?? 0).toLocaleString()} tokens**`,
              `Expires: ${exp}`
            ].join('\n'),
            brand
          )
        ],
        components: []
      });
      return true;
    }
  } catch (error) {
    const errEmbed = buildErrorEmbed('Token Shop Error', sanitizeErrorMessage(error), brand);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ flags: MessageFlags.Ephemeral, embeds: [errEmbed] }).catch(() => undefined);
    } else {
      await interaction.reply({ flags: MessageFlags.Ephemeral, embeds: [errEmbed] }).catch(() => undefined);
    }
  }
  return true;
}
