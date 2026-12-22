import crypto from 'node:crypto';
import {
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Guild,
  type Message
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  computeLevelProgress,
  sanitizeErrorMessage,
  type MemberLevel
} from '@sonora/shared';
import { resolveDiscordUserByArg, tokenizeCommandArgs } from '../arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { DmNotificationService } from '../dm/notification-service.js';
import type { ExpansionBridgeCaller } from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export function renderXpProgressBar(currentXp: number, nextXp: number, width = 14): string {
  const ratio = nextXp > 0 ? Math.max(0, Math.min(1, currentXp / nextXp)) : 0;
  const filled = Math.round(ratio * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

export function buildRankCardEmbed(params: {
  username: string;
  avatarUrl: string | null;
  guildName: string;
  memberLevel: MemberLevel;
  rank: number | null;
  brand?: EmbedBrandContext;
}): EmbedBuilder {
  const progress = computeLevelProgress(params.memberLevel.xp);
  const bar = renderXpProgressBar(progress.currentLevelXp, progress.nextLevelXp);
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Member Rank`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(params.username)
    .setDescription(`\`${bar}\` **${progress.currentLevelXp} / ${progress.nextLevelXp} XP**`)
    .addFields(
      { name: 'Level', value: `\`${progress.level}\``, inline: true },
      { name: 'Server Rank', value: params.rank ? `\`#${params.rank}\`` : '`Unranked`', inline: true },
      { name: 'Total XP', value: `\`${progress.totalXp.toLocaleString()}\``, inline: true },
      { name: 'Messages', value: `\`${params.memberLevel.messageCount}\``, inline: true },
      { name: 'Reputation', value: `\`+${params.memberLevel.reputation}\``, inline: true }
    )
    .setFooter({
      text: `${params.guildName} · ${BRAND_TAGLINE}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (params.avatarUrl) {
    embed.setThumbnail(params.avatarUrl);
  }
  return embed;
}

export function buildXpLeaderboardEmbed(
  guildName: string,
  rows: MemberLevel[],
  brand?: EmbedBrandContext
): EmbedBuilder {
  const lines =
    rows.length === 0
      ? ['No XP or reputation activity recorded yet in this server.']
      : rows.map((row, idx) => {
          const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `\`${idx + 1}.\``;
          return `${medal} <@${row.userId}> — **Lv. ${row.level}** · \`${row.xp.toLocaleString()} XP\` · \`+${row.reputation} rep\``;
        });

  return new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Community Leaderboard`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(`${guildName} — Top Members`)
    .setDescription(lines.join('\n'))
    .setFooter({
      text: `${BRAND_NAME} · Earned through real activity & reputation`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();
}

export async function processMessageXp(params: {
  message: Message;
  bridge: ExpansionBridgeCaller;
  prefix: string;
  brand?: EmbedBrandContext;
}): Promise<void> {
  const { message, bridge, prefix, brand } = params;
  if (!message.guild || message.author.bot || !bridge.isConnected()) return;

  const trimmed = message.content.trim();
  if (trimmed.length < 3) return;
  if (prefix && trimmed.startsWith(prefix)) return;

  let settings = bridge.getGuildExpansionSettings?.(message.guild.id) ?? null;
  if (!settings) {
    const res = await bridge
      .expansionOp({ action: 'settings_get', guildId: message.guild.id })
      .catch(() => null);
    settings = res?.settings ?? null;
  }
  if (!settings || !settings.levelingEnabled) return;

  const minXp = Math.max(1, settings.xpPerMessageMin);
  const maxXp = Math.max(minXp, settings.xpPerMessageMax);
  const amount = minXp === maxXp ? minXp : crypto.randomInt(minXp, maxXp + 1);
  const hash = crypto
    .createHash('sha256')
    .update(trimmed.toLowerCase().replace(/\s+/g, ' '))
    .digest('hex')
    .slice(0, 16);

  const res = await bridge
    .expansionOp({
      action: 'xp_award',
      guildId: message.guild.id,
      userId: message.author.id,
      username: message.author.username,
      amount,
      messageHash: hash
    })
    .catch(() => null);

  if (!res?.xpAwarded || !res.leveledUp || !res.memberLevel) return;

  const announceEmbed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Level Up`,
      iconURL: message.author.displayAvatarURL({ size: 128 })
    })
    .setDescription(
      `<@${message.author.id}> advanced to **Level ${res.memberLevel.level}** (\`${res.memberLevel.xp.toLocaleString()} XP\`)!`
    )
    .setFooter({ text: `${message.guild.name} · ${BRAND_TAGLINE}` });

  const targetChannelId = settings.levelUpChannelId;
  if (targetChannelId) {
    const target = await message.guild.channels.fetch(targetChannelId).catch(() => null);
    if (target && target.isTextBased() && 'send' in target) {
      await target.send({ embeds: [announceEmbed] }).catch(() => undefined);
      return;
    }
  }
  if ('send' in message.channel) {
    await message.channel.send({ embeds: [announceEmbed] }).catch(() => undefined);
  }
}

export async function executeLevelingCommand(
  cmd: string,
  args: string[],
  ctx: {
    guild: Guild;
    caller: GuildMember;
    bridge: ExpansionBridgeCaller;
    dmService?: DmNotificationService;
    brand?: EmbedBrandContext;
  },
  responder: { send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown> }
): Promise<boolean> {
  const { guild, caller, bridge, dmService, brand } = ctx;
  try {
    if (cmd === 'rank' || cmd === 'level') {
      if (cmd === 'level' && args[0]?.toLowerCase() === 'top') {
        const res = await bridge.expansionOp({
          action: 'xp_leaderboard',
          guildId: guild.id,
          limit: 10
        });
        await responder.send({
          embeds: [buildXpLeaderboardEmbed(guild.name, res.xpLeaderboard ?? [], brand)]
        });
        return true;
      }

      const target =
        (args[0] ? await resolveDiscordUserByArg(guild, args[0]) : null) ?? caller.user;
      if (target.bot) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Bots Excluded', 'Bots do not earn XP or server ranks.', brand)]
        });
        return true;
      }
      const res = await bridge.expansionOp({
        action: 'xp_get',
        guildId: guild.id,
        userId: target.id
      });
      await responder.send({
        embeds: [
          buildRankCardEmbed({
            username: target.username,
            avatarUrl: target.displayAvatarURL({ size: 256 }),
            guildName: guild.name,
            memberLevel: res.memberLevel!,
            rank: res.rank ?? null,
            brand
          })
        ]
      });
      return true;
    }

    if (cmd === 'top' || cmd === 'xpleaderboard') {
      const res = await bridge.expansionOp({
        action: 'xp_leaderboard',
        guildId: guild.id,
        limit: 10
      });
      await responder.send({
        embeds: [buildXpLeaderboardEmbed(guild.name, res.xpLeaderboard ?? [], brand)]
      });
      return true;
    }

    if (cmd === 'rep' || cmd === 'reputation') {
      const hasExplicitTarget = Boolean(args[0]);
      if (cmd === 'reputation' && !hasExplicitTarget) {
        const res = await bridge.expansionOp({
          action: 'xp_get',
          guildId: guild.id,
          userId: caller.id
        });
        await responder.send({
          embeds: [
            new EmbedBuilder()
              .setColor(SURFACE_COLOR)
              .setAuthor({ name: `${BRAND_NAME} · Reputation`, iconURL: brand?.botAvatarUrl || undefined })
              .setDescription(
                `**${caller.user.username}** currently has **+${res.memberLevel?.reputation ?? 0}** reputation.\nGive reputation to someone else with \`$rep @user [note]\`.`
              )
          ]
        });
        return true;
      }

      if (!args[0]) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Member Required',
              'Specify a member to award reputation to: `$rep @user [note]`, or check yours with `$reputation`.',
              brand
            )
          ]
        });
        return true;
      }

      const target = await resolveDiscordUserByArg(guild, args[0]);
      if (!target) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('User Not Found', 'Mention a valid member or provide their user ID.', brand)]
        });
        return true;
      }
      if (target.bot) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Bots Excluded', 'Bots cannot receive reputation points.', brand)]
        });
        return true;
      }

      // `$reputation @user` without a note inspects target's reputation; `$rep @user [note]` awards +1!
      if (cmd === 'reputation' && args.length === 1) {
        const res = await bridge.expansionOp({
          action: 'xp_get',
          guildId: guild.id,
          userId: target.id
        });
        await responder.send({
          embeds: [
            new EmbedBuilder()
              .setColor(SURFACE_COLOR)
              .setAuthor({
                name: `${BRAND_NAME} · Reputation`,
                iconURL: target.displayAvatarURL({ size: 128 })
              })
              .setDescription(
                `**${target.username}** has **+${res.memberLevel?.reputation ?? 0}** reputation point(s).`
              )
          ]
        });
        return true;
      }

      const note = args.slice(1).join(' ').trim().slice(0, 200) || null;
      const given = await bridge.expansionOp({
        action: 'rep_give',
        guildId: guild.id,
        fromUserId: caller.id,
        toUserId: target.id,
        toUsername: target.username,
        note
      });

      if (!given.ok) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Reputation Cooldown', given.error || 'Cannot award reputation right now.', brand)]
        });
        return true;
      }

      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Reputation Awarded',
            `<@${caller.id}> gave **+1 reputation** to <@${target.id}>! They now have **+${given.memberLevel?.reputation ?? 1}** reputation.${note ? `\nNote: *${note}*` : ''}`,
            brand
          )
        ]
      });
      if (dmService) {
        void dmService.sendImmediateDm({
          target,
          userId: target.id,
          guildId: guild.id,
          category: 'community',
          eventType: 'rep_received',
          mandatory: false,
          payload: {
            guildName: guild.name,
            fromUserId: caller.id,
            reputationTotal: given.memberLevel?.reputation ?? 1,
            note
          }
        });
      }
      return true;
    }

    return false;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Leveling Error', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleLevelingPrefixCommand(
  message: Message,
  cmd: string,
  rawArgs: string,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext,
  dmService?: DmNotificationService
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const args = tokenizeCommandArgs(rawArgs);
  return executeLevelingCommand(
    cmd,
    args,
    { guild: message.guild, caller: message.member, bridge, dmService, brand },
    { send: async (payload) => message.reply({ embeds: payload.embeds }) }
  );
}

export async function handleLevelingSlashCommand(
  interaction: ChatInputCommandInteraction,
  cmdName: string,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext,
  dmService?: DmNotificationService
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);

  const args: string[] = [];
  let mappedCmd = cmdName;
  if (cmdName === 'rank') {
    const sub = interaction.options.getSubcommand(false);
    if (sub === 'top') {
      mappedCmd = 'top';
    } else {
      const user = interaction.options.getUser('user');
      if (user) args.push(user.id);
    }
  } else if (cmdName === 'rep') {
    const user = interaction.options.getUser('user', true);
    const note = interaction.options.getString('note');
    args.push(user.id);
    if (note) args.push(note);
  }

  await executeLevelingCommand(
    mappedCmd,
    args,
    { guild: interaction.guild, caller, bridge, dmService, brand },
    {
      send: async (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        })
    }
  );
}
