import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  SUBSCRIPTION_TIER_LABELS,
  formatDurationMs,
  isValidPublicHttpsUrl,
  type NotificationEventType,
  type SubscriptionDurationKey
} from '@sonora/shared';
import type { EmbedBrandContext } from '../embeds.js';

export const DM_ACCENT_COLOR = 0xb9a1d6;
export const DM_SURFACE_COLOR = 0x121218;
export const DM_WARN_COLOR = 0xd9a457;
export const DM_DANGER_COLOR = 0xd97757;
export const DM_SUCCESS_COLOR = 0x6ec99b;

export interface RenderedDmMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

function unixPair(isoOrMs: string | number | null | undefined): string {
  if (isoOrMs === null || isoOrMs === undefined) return 'Unknown';
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return 'Unknown';
  const sec = Math.floor(ms / 1000);
  return `<t:${sec}:F> (<t:${sec}:R>)`;
}

function str(payload: Record<string, unknown>, key: string, fallback = ''): string {
  const v = payload[key];
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : fallback;
}

function optStr(payload: Record<string, unknown>, key: string): string | null {
  const v = payload[key];
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function num(payload: Record<string, unknown>, key: string, fallback = 0): number {
  const v = payload[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function makeBaseEmbed(
  section: string,
  color: number,
  brand?: EmbedBrandContext
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `${BRAND_NAME} · ${section}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });
}

function linkRow(links: Array<{ label: string; url: string }>): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const valid = links.filter((l) => isValidPublicHttpsUrl(l.url));
  if (valid.length === 0) return [];
  const row = new ActionRowBuilder<ButtonBuilder>();
  for (const link of valid.slice(0, 3)) {
    row.addComponents(
      new ButtonBuilder().setLabel(link.label).setStyle(ButtonStyle.Link).setURL(link.url)
    );
  }
  return [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>];
}

function durationLabel(key: string): string {
  if (key in SUBSCRIPTION_TIER_LABELS) {
    return SUBSCRIPTION_TIER_LABELS[key as SubscriptionDurationKey];
  }
  return key === 'permanent' ? 'Permanent Owner Grant' : key;
}

/**
 * Renders any Teaa~ notification event into a unified Obsidian & Lavender DM payload.
 * Returns null only if required payload details cannot be represented safely.
 */
export function buildNotificationDmPayload(params: {
  eventType: NotificationEventType;
  payload: Record<string, unknown>;
  brand?: EmbedBrandContext;
  supportUrl?: string | null;
}): RenderedDmMessage {
  const { eventType, payload, brand } = params;
  const serverName = str(payload, 'guildName', 'your Discord server');
  const reason = str(payload, 'reason', 'No reason provided');
  const moderatorTag = optStr(payload, 'moderatorTag');
  const moderatorId = optStr(payload, 'moderatorId');
  const moderatorDisplay = moderatorId
    ? moderatorTag
      ? `${moderatorTag} (<@${moderatorId}>)`
      : `<@${moderatorId}>`
    : moderatorTag || 'Server Moderator';
  const occurredAt = optStr(payload, 'occurredAt') ?? new Date().toISOString();

  switch (eventType) {
    // ── Moderation DMs ───────────────────────────────────────────────────────
    case 'mod_kick': {
      const caseNum = num(payload, 'caseNumber', 0);
      const embed = makeBaseEmbed('Moderation Notice', DM_WARN_COLOR, brand)
        .setTitle(`You Were Kicked from ${serverName}`)
        .setDescription(
          `A moderator removed you from **${serverName}**. You may rejoin using a valid server invite link unless otherwise restricted.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          { name: 'Date & Time', value: unixPair(occurredAt), inline: false },
          { name: 'Reason', value: reason, inline: false }
        );
      if (caseNum > 0) {
        embed.setFooter({
          text: `Case #${caseNum} · ${BRAND_NAME} · ${BRAND_TAGLINE}`,
          iconURL: brand?.botAvatarUrl || undefined
        });
      }
      return { embeds: [embed], components: [] };
    }

    case 'mod_ban': {
      const durationMs = num(payload, 'durationMs', 0);
      const expiresAt = optStr(payload, 'expiresAt');
      const appealUrl = optStr(payload, 'banAppealUrl');
      const isTemp = durationMs > 0 && Boolean(expiresAt);
      const caseNum = num(payload, 'caseNumber', 0);

      const embed = makeBaseEmbed('Moderation Notice', DM_DANGER_COLOR, brand)
        .setTitle(`You Were Banned from ${serverName}`)
        .setDescription(
          isTemp
            ? `You received a **temporary server ban** from **${serverName}** for **${formatDurationMs(durationMs)}**.`
            : `You received a **permanent server ban** from **${serverName}**.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Ban Status', value: isTemp ? `Temporary (${formatDurationMs(durationMs)})` : 'Permanent', inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          { name: 'Date & Time', value: unixPair(occurredAt), inline: false },
          ...(isTemp && expiresAt
            ? [{ name: 'Expires', value: unixPair(expiresAt), inline: false }]
            : []),
          { name: 'Reason', value: reason, inline: false },
          {
            name: 'Appeals',
            value: appealUrl
              ? `If you believe this ban was in error, you can submit an appeal using the button below or contact **${serverName}** staff.`
              : `If you wish to appeal this ban, contact a **${serverName}** administrator directly.`,
            inline: false
          }
        );
      if (caseNum > 0) {
        embed.setFooter({
          text: `Case #${caseNum} · ${BRAND_NAME} · ${BRAND_TAGLINE}`,
          iconURL: brand?.botAvatarUrl || undefined
        });
      }
      return {
        embeds: [embed],
        components: appealUrl ? linkRow([{ label: 'Appeal Ban', url: appealUrl }]) : []
      };
    }

    case 'mod_tempban_expiry':
    case 'mod_unban': {
      const isExpiry = eventType === 'mod_tempban_expiry';
      const embed = makeBaseEmbed('Moderation Update', DM_SUCCESS_COLOR, brand)
        .setTitle(isExpiry ? `Temporary Ban Expired in ${serverName}` : `Ban Lifted in ${serverName}`)
        .setDescription(
          isExpiry
            ? `Your temporary ban in **${serverName}** has expired and been lifted.`
            : `Your server ban in **${serverName}** has been removed by staff.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: isExpiry ? 'Lifted' : 'Moderator', value: isExpiry ? unixPair(occurredAt) : moderatorDisplay, inline: true },
          { name: 'Details', value: reason, inline: false }
        );
      return { embeds: [embed], components: [] };
    }

    case 'mod_warn': {
      const caseNum = num(payload, 'caseNumber', 0);
      const activeCount = num(payload, 'activeWarnings', 1);
      const policyNote =
        optStr(payload, 'warnPolicyNote') ??
        'Active warnings stay on your server moderation record; repeated violations may lead to a timeout, kick, or ban per server staff policy.';

      const embed = makeBaseEmbed('Server Warning', DM_WARN_COLOR, brand)
        .setTitle(`Warning Issued in ${serverName}`)
        .setDescription(
          `You received a moderation warning in **${serverName}**.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Warning #', value: caseNum > 0 ? `Case #${caseNum} (${activeCount} active)` : `${activeCount} active`, inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          { name: 'Date & Time', value: unixPair(occurredAt), inline: false },
          { name: 'Reason', value: reason, inline: false },
          { name: 'Escalation Policy', value: policyNote, inline: false }
        );
      return { embeds: [embed], components: [] };
    }

    case 'mod_timeout': {
      const durationMs = num(payload, 'durationMs', 0);
      const expiresAt = optStr(payload, 'expiresAt');
      const caseNum = num(payload, 'caseNumber', 0);
      const embed = makeBaseEmbed('Moderation Notice', DM_WARN_COLOR, brand)
        .setTitle(`Timed Out in ${serverName}`)
        .setDescription(
          `You have been timed out in **${serverName}** for **${formatDurationMs(durationMs)}**. While timed out, you cannot send messages, react, or join voice channels.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Duration', value: formatDurationMs(durationMs), inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          { name: 'Expires', value: unixPair(expiresAt), inline: false },
          { name: 'Reason', value: reason, inline: false }
        );
      if (caseNum > 0) {
        embed.setFooter({
          text: `Case #${caseNum} · ${BRAND_NAME} · ${BRAND_TAGLINE}`,
          iconURL: brand?.botAvatarUrl || undefined
        });
      }
      return { embeds: [embed], components: [] };
    }

    case 'mod_timeout_expiry':
    case 'mod_untimeout': {
      const isNaturalExpiry = eventType === 'mod_timeout_expiry';
      const embed = makeBaseEmbed('Moderation Update', DM_SUCCESS_COLOR, brand)
        .setTitle(`Timeout Ended in ${serverName}`)
        .setDescription(
          isNaturalExpiry
            ? `Your timeout in **${serverName}** has expired. Full messaging and voice participation are restored.`
            : `A moderator lifted your timeout early in **${serverName}**.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: isNaturalExpiry ? 'Ended' : 'Moderator', value: isNaturalExpiry ? unixPair(occurredAt) : moderatorDisplay, inline: true },
          ...(!isNaturalExpiry ? [{ name: 'Reason', value: reason, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'mod_voice_mute':
    case 'mod_voice_unmute': {
      const muted = eventType === 'mod_voice_mute';
      const embed = makeBaseEmbed('Voice Moderation', muted ? DM_WARN_COLOR : DM_SUCCESS_COLOR, brand)
        .setTitle(muted ? `Server Voice Mute Applied in ${serverName}` : `Server Voice Mute Removed in ${serverName}`)
        .setDescription(
          muted
            ? `A moderator applied a **Server Voice Mute** in **${serverName}**. Unlike a server timeout, text channels remain accessible while your voice microphone is muted.`
            : `Your **Server Voice Mute** in **${serverName}** has been removed.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Type', value: 'Voice Mute (Voice Only)', inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          { name: 'Date & Time', value: unixPair(occurredAt), inline: false },
          ...(optStr(payload, 'reason') ? [{ name: 'Reason', value: reason, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'mod_voice_ban':
    case 'mod_voice_unban':
    case 'mod_voice_kick': {
      const chName = str(payload, 'channelName', 'Voice Channel');
      const title =
        eventType === 'mod_voice_ban'
          ? `Voice Channel Restriction in ${serverName}`
          : eventType === 'mod_voice_unban'
            ? `Voice Channel Access Restored in ${serverName}`
            : `Disconnected From Voice in ${serverName}`;
      const desc =
        eventType === 'mod_voice_ban'
          ? `You were restricted from joining voice channel **${chName}** in **${serverName}**. Your server membership and other channels remain unaffected.`
          : eventType === 'mod_voice_unban'
            ? `Your restriction on voice channel **${chName}** in **${serverName}** has been lifted.`
            : `A moderator disconnected you from **${chName}** in **${serverName}**.`;
      const color =
        eventType === 'mod_voice_unban' ? DM_SUCCESS_COLOR : DM_WARN_COLOR;
      const embed = makeBaseEmbed('Voice Moderation', color, brand)
        .setTitle(title)
        .setDescription(desc)
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Voice Channel', value: chName, inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true },
          ...(optStr(payload, 'reason') ? [{ name: 'Reason', value: reason, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'mod_role_change': {
      const roleName = str(payload, 'roleName', 'Role');
      const op = str(payload, 'operation', 'added');
      const embed = makeBaseEmbed('Server Role Update', DM_ACCENT_COLOR, brand)
        .setTitle(`Role ${op === 'added' ? 'Assigned' : 'Removed'} in ${serverName}`)
        .setDescription(
          `A moderator ${op === 'added' ? 'assigned' : 'removed'} the role **${roleName}** in **${serverName}**.`
        )
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Role', value: roleName, inline: true },
          { name: 'Moderator', value: moderatorDisplay, inline: true }
        );
      return { embeds: [embed], components: [] };
    }

    // ── No-Prefix (NP) Subscription & Entitlement DMs ────────────────────────
    case 'np_claimed':
    case 'np_renewed':
    case 'np_granted': {
      const isRenewal = eventType === 'np_renewed';
      const isGrant = eventType === 'np_granted';
      const scope = str(payload, 'scope', 'guild') === 'global' ? 'Global (All Allowed Servers)' : `Server (${serverName})`;
      const durKey = str(payload, 'durationKey', '1m');
      const expiresAt = optStr(payload, 'expiresAt');
      const activatedAt = optStr(payload, 'activatedAt') ?? occurredAt;
      const supportText = params.supportUrl
        ? `Need help? Run \`$help\`, check \`$noprefix check\`, or use Support below.`
        : `Check your status anytime with \`$noprefix check\` or \`$wallet\`. Need help? Run \`$help\`.`;

      const embed = makeBaseEmbed('No-Prefix Entitlement', DM_SUCCESS_COLOR, brand)
        .setTitle(
          isRenewal
            ? 'No-Prefix Access Renewed'
            : isGrant
              ? 'No-Prefix Access Granted'
              : 'No-Prefix Access Activated'
        )
        .setDescription(
          isRenewal
            ? 'Your Teaa~ No-Prefix subscription has been extended. Existing remaining time was preserved seamlessly.'
            : isGrant
              ? 'You have been granted Teaa~ No-Prefix command access.'
              : 'Your Token Shop purchase succeeded and your Teaa~ No-Prefix access is now active.'
        )
        .addFields(
          { name: 'Subscription / Access Type', value: durationLabel(durKey), inline: true },
          { name: 'Scope', value: scope, inline: true },
          { name: 'Activated', value: unixPair(activatedAt), inline: false },
          {
            name: 'Expiration',
            value: expiresAt ? unixPair(expiresAt) : 'Never (Permanent / Lifetime)',
            inline: false
          },
          ...(payload.priceTokens
            ? [
                {
                  name: 'Tokens & Balance',
                  value: `Spent **${num(payload, 'priceTokens').toLocaleString()} tokens** · Balance: **${num(payload, 'balanceAfter').toLocaleString()} tokens**`,
                  inline: false
                }
              ]
            : []),
          {
            name: 'How to Use No-Prefix',
            value:
              'Type registered commands directly without a prefix inside authorized servers — for example: `play after hours`, `queue`, or `np`. Prefix (`$`) and slash (`/`) commands also remain available.',
            inline: false
          },
          { name: 'Status & Support', value: supportText, inline: false }
        );
      return {
        embeds: [embed],
        components: params.supportUrl ? linkRow([{ label: 'Support', url: params.supportUrl }]) : []
      };
    }

    case 'np_expiring_soon': {
      const scope = str(payload, 'scope', 'guild') === 'global' ? 'Global (All Allowed Servers)' : `Server (${serverName})`;
      const durKey = str(payload, 'durationKey', '1m');
      const expiresAt = optStr(payload, 'expiresAt');
      const embed = makeBaseEmbed('Subscription Reminder', DM_WARN_COLOR, brand)
        .setTitle('No-Prefix Access Expiring Soon')
        .setDescription(
          'Your Teaa~ No-Prefix access is approaching expiration. Renew before it ends to keep using commands without a prefix.'
        )
        .addFields(
          { name: 'Plan', value: durationLabel(durKey), inline: true },
          { name: 'Scope', value: scope, inline: true },
          { name: 'Expires', value: unixPair(expiresAt), inline: false },
          {
            name: 'How to Renew',
            value: 'Use `$claim` or visit the Token Shop in your dashboard to extend your subscription without losing any remaining time.',
            inline: false
          }
        );
      return { embeds: [embed], components: [] };
    }

    case 'np_expired': {
      const scope = str(payload, 'scope', 'guild') === 'global' ? 'Global' : `Server (${serverName})`;
      const durKey = str(payload, 'durationKey', '1m');
      const expiredAt = optStr(payload, 'expiredAt') ?? occurredAt;
      const embed = makeBaseEmbed('No-Prefix Expired', DM_SURFACE_COLOR, brand)
        .setTitle('No-Prefix Access Has Ended')
        .setDescription(
          `Your **${durationLabel(durKey)}** (${scope}) no-prefix entitlement has expired. Regular prefix commands (such as \`$play\`, \`$queue\`, or your server prefix) and slash commands (\`/\`) remain completely available.`
        )
        .addFields(
          { name: 'Ended', value: unixPair(expiredAt), inline: false },
          {
            name: 'Renew Anytime',
            value: 'Claim daily tokens with `$daily` and open the Token Shop via `$claim` or `$token shop` to reactivate No-Prefix access.',
            inline: false
          }
        );
      return { embeds: [embed], components: [] };
    }

    case 'np_revoked': {
      const scope = str(payload, 'scope', 'guild') === 'global' ? 'Global' : `Server (${serverName})`;
      const revokeReason = optStr(payload, 'reason');
      const embed = makeBaseEmbed('No-Prefix Update', DM_DANGER_COLOR, brand)
        .setTitle('No-Prefix Access Removed')
        .setDescription(
          `Your **${scope}** No-Prefix entitlement has been removed by an administrator/owner. Regular prefix and slash commands remain available.`
        )
        .addFields(
          { name: 'Scope', value: scope, inline: true },
          { name: 'Updated', value: unixPair(occurredAt), inline: true },
          ...(revokeReason ? [{ name: 'Reason', value: revokeReason, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    // ── Economy & Reward DMs ─────────────────────────────────────────────────
    case 'economy_daily': {
      const amount = num(payload, 'amount');
      const balanceAfter = num(payload, 'balanceAfter');
      const streak = num(payload, 'streak', 1);
      const ref = optStr(payload, 'referenceId');
      const nextClaimAt = optStr(payload, 'nextClaimAt');
      const embed = makeBaseEmbed('Token Economy', DM_SUCCESS_COLOR, brand)
        .setTitle('Daily Token Reward Claimed')
        .setDescription(`You claimed **+${amount.toLocaleString()} tokens** for your daily check-in!`)
        .addFields(
          { name: 'Transaction Type', value: 'Daily Reward Claim', inline: true },
          { name: 'Amount', value: `+${amount.toLocaleString()} tokens`, inline: true },
          { name: 'New Balance', value: `${balanceAfter.toLocaleString()} tokens`, inline: true },
          { name: 'Current Streak', value: `${streak} day(s)`, inline: true },
          ...(nextClaimAt ? [{ name: 'Next Claim', value: unixPair(nextClaimAt), inline: true }] : []),
          ...(ref ? [{ name: 'Reference', value: `\`${ref}\``, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'economy_transfer_sent':
    case 'economy_transfer_received': {
      const sent = eventType === 'economy_transfer_sent';
      const amount = num(payload, 'amount');
      const balanceAfter = num(payload, 'balanceAfter');
      const counterpartyId = optStr(payload, 'counterpartyId');
      const counterpartyName = optStr(payload, 'counterpartyName');
      const txReason = optStr(payload, 'reason');
      const ref = optStr(payload, 'referenceId');
      const peer = counterpartyId
        ? counterpartyName
          ? `${counterpartyName} (<@${counterpartyId}>)`
          : `<@${counterpartyId}>`
        : counterpartyName || 'Member';
      const embed = makeBaseEmbed('Token Transfer', sent ? DM_ACCENT_COLOR : DM_SUCCESS_COLOR, brand)
        .setTitle(sent ? 'Tokens Sent' : 'Tokens Received')
        .setDescription(
          sent
            ? `You sent **${amount.toLocaleString()} tokens** to ${peer}.`
            : `You received **+${amount.toLocaleString()} tokens** from ${peer}!`
        )
        .addFields(
          { name: 'Transaction Type', value: sent ? 'Member Transfer (Out)' : 'Member Transfer (In)', inline: true },
          { name: 'Amount', value: `${sent ? '-' : '+'}${amount.toLocaleString()} tokens`, inline: true },
          { name: 'New Balance', value: `${balanceAfter.toLocaleString()} tokens`, inline: true },
          ...(txReason ? [{ name: 'Note', value: txReason, inline: false }] : []),
          ...(ref ? [{ name: 'Reference', value: `\`${ref}\``, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'economy_admin_adjust': {
      const amount = num(payload, 'amount');
      const balanceAfter = num(payload, 'balanceAfter');
      const action = str(payload, 'action', 'admin_grant');
      const txReason = optStr(payload, 'reason') ?? 'Administrator / Owner adjustment';
      const label =
        action === 'admin_remove'
          ? 'Owner Token Deduction'
          : action === 'admin_set'
            ? 'Balance Updated by Owner'
            : 'Owner Token Grant';
      const color = amount >= 0 ? DM_SUCCESS_COLOR : DM_WARN_COLOR;
      const embed = makeBaseEmbed('Token Economy', color, brand)
        .setTitle(label)
        .setDescription(`Your Teaa~ token balance was updated.`)
        .addFields(
          { name: 'Transaction Type', value: label, inline: true },
          {
            name: 'Change',
            value: `${amount >= 0 ? '+' : ''}${amount.toLocaleString()} tokens`,
            inline: true
          },
          { name: 'Resulting Balance', value: `${balanceAfter.toLocaleString()} tokens`, inline: true },
          { name: 'Details', value: txReason, inline: false }
        );
      return { embeds: [embed], components: [] };
    }

    case 'economy_refund': {
      const amount = num(payload, 'amount');
      const balanceAfter = num(payload, 'balanceAfter');
      const txReason = optStr(payload, 'reason') ?? 'Transaction refund / reversal';
      const ref = optStr(payload, 'referenceId');
      const embed = makeBaseEmbed('Token Refund', DM_SUCCESS_COLOR, brand)
        .setTitle('Token Refund Credited')
        .setDescription(`A refund of **+${amount.toLocaleString()} tokens** has been credited to your wallet.`)
        .addFields(
          { name: 'Transaction Type', value: 'Refund / Reversal', inline: true },
          { name: 'Amount', value: `+${amount.toLocaleString()} tokens`, inline: true },
          { name: 'Resulting Balance', value: `${balanceAfter.toLocaleString()} tokens`, inline: true },
          { name: 'Reason', value: txReason, inline: false },
          ...(ref ? [{ name: 'Reference', value: `\`${ref}\``, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'economy_purchase_failed': {
      const failReason = str(payload, 'error', 'Transaction could not be completed.');
      const tier = optStr(payload, 'durationKey');
      const embed = makeBaseEmbed('Transaction Not Completed', DM_DANGER_COLOR, brand)
        .setTitle('No-Prefix Claim Failed')
        .setDescription(failReason)
        .addFields(
          ...(tier ? [{ name: 'Requested Plan', value: durationLabel(tier), inline: true }] : []),
          { name: 'Balance Safety', value: 'No tokens were deducted from your wallet.', inline: true }
        );
      return { embeds: [embed], components: [] };
    }

    // ── Community, Giveaway & Reminder DMs ───────────────────────────────────
    case 'giveaway_won': {
      const prize = str(payload, 'prize', 'Giveaway Prize');
      const giveawayId = optStr(payload, 'giveawayId');
      const chId = optStr(payload, 'channelId');
      const msgId = optStr(payload, 'messageId');
      const guildId = optStr(payload, 'guildId');
      const jumpUrl =
        guildId && chId && msgId
          ? `https://discord.com/channels/${guildId}/${chId}/${msgId}`
          : null;
      const embed = makeBaseEmbed('Giveaway Winner', DM_SUCCESS_COLOR, brand)
        .setTitle(`Congratulations! You Won in ${serverName}`)
        .setDescription(`You have been selected as a winner for **${prize}**!`)
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Prize', value: prize, inline: true },
          ...(giveawayId ? [{ name: 'Giveaway ID', value: `\`${giveawayId}\``, inline: true }] : [])
        );
      return {
        embeds: [embed],
        components: jumpUrl ? linkRow([{ label: 'View Giveaway', url: jumpUrl }]) : []
      };
    }

    case 'reminder_created':
    case 'reminder_due': {
      const isDue = eventType === 'reminder_due';
      const msg = str(payload, 'message', 'Reminder');
      const dueAt = optStr(payload, 'dueAt');
      const guildId = optStr(payload, 'guildId');
      const channelId = optStr(payload, 'channelId');
      const chUrl = guildId && channelId ? `https://discord.com/channels/${guildId}/${channelId}` : null;
      const embed = makeBaseEmbed(isDue ? 'Reminder Due' : 'Reminder Scheduled', DM_ACCENT_COLOR, brand)
        .setTitle(isDue ? 'Your Reminder Is Due' : 'Reminder Saved')
        .setDescription(msg)
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          ...(dueAt ? [{ name: isDue ? 'Scheduled For' : 'Due At', value: unixPair(dueAt), inline: true }] : [])
        );
      return {
        embeds: [embed],
        components: chUrl ? linkRow([{ label: 'Open Server Channel', url: chUrl }]) : []
      };
    }

    case 'reaction_role': {
      const roleName = str(payload, 'roleName', 'Role');
      const op = str(payload, 'operation', 'added');
      const embed = makeBaseEmbed('Reaction Role Update', DM_ACCENT_COLOR, brand)
        .setTitle(`Role ${op === 'added' ? 'Added' : 'Removed'} in ${serverName}`)
        .setDescription(`Your self-assigned role **${roleName}** was ${op === 'added' ? 'added' : 'removed'}.`)
        .addFields(
          { name: 'Server', value: serverName, inline: true },
          { name: 'Role', value: roleName, inline: true }
        );
      return { embeds: [embed], components: [] };
    }

    case 'rep_received': {
      const giversId = optStr(payload, 'fromUserId');
      const newTotal = num(payload, 'reputationTotal', 1);
      const note = optStr(payload, 'note');
      const embed = makeBaseEmbed('Community Reputation', DM_ACCENT_COLOR, brand)
        .setTitle(`+1 Reputation in ${serverName}`)
        .setDescription(
          `${giversId ? `<@${giversId}>` : 'A server member'} gave you **+1 reputation** in **${serverName}**!`
        )
        .addFields(
          { name: 'Total Reputation', value: `+${newTotal}`, inline: true },
          ...(note ? [{ name: 'Note', value: note, inline: false }] : [])
        );
      return { embeds: [embed], components: [] };
    }

    case 'temp_vc_transfer': {
      const chName = str(payload, 'channelName', 'Voice Room');
      const fromUserId = optStr(payload, 'fromUserId');
      const embed = makeBaseEmbed('Temporary Voice Channel', DM_ACCENT_COLOR, brand)
        .setTitle(`Voice Room Ownership Transferred`)
        .setDescription(
          `${fromUserId ? `<@${fromUserId}> transferred` : 'You were granted'} ownership of temporary voice channel **${chName}** in **${serverName}**.`
        )
        .addFields({
          name: 'Channel Controls',
          value: 'Use `$vc rename`, `$vc limit`, `$vc permit`, `$vc reject`, `$vc lock`, or `$vc unlock` to manage your room.',
          inline: false
        });
      return { embeds: [embed], components: [] };
    }
  }
}
