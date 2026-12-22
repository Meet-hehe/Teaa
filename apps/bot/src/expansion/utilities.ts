import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type Message,
  type MessageActionRowComponentBuilder,
  type TextChannel
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type Giveaway,
  type SonoraConfig
} from '@sonora/shared';
import {
  parseChannelMentionOrId,
  tokenizeCommandArgs
} from '../arg-parser.js';
import { isExpiredDiscordInteractionError } from '../controls.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { DmNotificationService } from '../dm/notification-service.js';
import { parseReminderDurationMs } from '../general-commands.js';
import type { ExpansionBridgeCaller } from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

const SNIPE_MAX_PER_CHANNEL = 10;
const SNIPE_TTL_MS = 15 * 60_000;

export interface SnipedDeletedMessage {
  channelId: string;
  guildId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl: string | null;
  content: string;
  attachmentCount: number;
  deletedAtMs: number;
}

export interface SnipedEditedMessage {
  channelId: string;
  guildId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl: string | null;
  beforeContent: string;
  afterContent: string;
  editedAtMs: number;
}

/**
 * Redacts potential secrets/tokens/credentials before retaining any snipe preview in memory.
 */
export function sanitizeSnipeContent(text: string): string {
  if (!text) return '';
  return text
    .replace(/[A-Za-z\d]{20,}\.[A-Za-z\d_-]{6,}\.[A-Za-z\d_-]{20,}/g, '[REDACTED_TOKEN]')
    .replace(/https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/gi, '[REDACTED_WEBHOOK]')
    .replace(/\b(?:sk|pk|ghp|gho|xoxb|xoxp|AIza)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/(?:password|passcode|secret|token)\s*[:=]\s*\S+/gi, '[REDACTED_SECRET]')
    .slice(0, 1500);
}

/**
 * Bounded per-channel ring buffer with automatic 15-minute TTL eviction.
 */
export class SnipeStore {
  private readonly deleted = new Map<string, SnipedDeletedMessage[]>();
  private readonly edited = new Map<string, SnipedEditedMessage[]>();

  constructor(private readonly nowFn: () => number = () => Date.now()) {}

  recordDeleted(entry: Omit<SnipedDeletedMessage, 'deletedAtMs'>): void {
    const cleaned = sanitizeSnipeContent(entry.content);
    if (!cleaned && entry.attachmentCount === 0) return;
    const now = this.nowFn();
    const list = this.pruneDeleted(entry.channelId, now);
    list.unshift({
      ...entry,
      content: cleaned,
      deletedAtMs: now
    });
    if (list.length > SNIPE_MAX_PER_CHANNEL) {
      list.length = SNIPE_MAX_PER_CHANNEL;
    }
    this.deleted.set(entry.channelId, list);
  }

  recordEdited(entry: Omit<SnipedEditedMessage, 'editedAtMs'>): void {
    const beforeClean = sanitizeSnipeContent(entry.beforeContent);
    const afterClean = sanitizeSnipeContent(entry.afterContent);
    if (!beforeClean || beforeClean === afterClean) return;
    const now = this.nowFn();
    const list = this.pruneEdited(entry.channelId, now);
    list.unshift({
      ...entry,
      beforeContent: beforeClean,
      afterContent: afterClean,
      editedAtMs: now
    });
    if (list.length > SNIPE_MAX_PER_CHANNEL) {
      list.length = SNIPE_MAX_PER_CHANNEL;
    }
    this.edited.set(entry.channelId, list);
  }

  getDeleted(channelId: string, index = 0): SnipedDeletedMessage | null {
    const list = this.pruneDeleted(channelId, this.nowFn());
    return list[index] ?? null;
  }

  getEdited(channelId: string, index = 0): SnipedEditedMessage | null {
    const list = this.pruneEdited(channelId, this.nowFn());
    return list[index] ?? null;
  }

  clearChannel(channelId: string): void {
    this.deleted.delete(channelId);
    this.edited.delete(channelId);
  }

  private pruneDeleted(channelId: string, now: number): SnipedDeletedMessage[] {
    const existing = this.deleted.get(channelId) ?? [];
    const filtered = existing.filter((e) => now - e.deletedAtMs <= SNIPE_TTL_MS);
    if (filtered.length === 0) {
      this.deleted.delete(channelId);
    } else {
      this.deleted.set(channelId, filtered);
    }
    return filtered;
  }

  private pruneEdited(channelId: string, now: number): SnipedEditedMessage[] {
    const existing = this.edited.get(channelId) ?? [];
    const filtered = existing.filter((e) => now - e.editedAtMs <= SNIPE_TTL_MS);
    if (filtered.length === 0) {
      this.edited.delete(channelId);
    } else {
      this.edited.set(channelId, filtered);
    }
    return filtered;
  }
}

export function buildGiveawayEmbed(
  giveaway: Giveaway,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const endUnix = Math.floor(new Date(giveaway.endsAt).getTime() / 1000);
  const isEnded = giveaway.status !== 'active';
  const winnerList =
    giveaway.winners.length > 0
      ? giveaway.winners.map((id) => `<@${id}>`).join(', ')
      : isEnded
        ? 'No eligible entries were recorded.'
        : 'Pending draw';

  const embed = new EmbedBuilder()
    .setColor(isEnded ? SURFACE_COLOR : ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Giveaway`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(giveaway.prize)
    .setDescription(
      giveaway.description ||
        (isEnded ? 'This giveaway has concluded.' : 'Click **Enter Giveaway** below to participate!')
    )
    .addFields(
      { name: 'Host', value: `<@${giveaway.hostId}>`, inline: true },
      { name: 'Entries', value: `${giveaway.entryCount}`, inline: true },
      { name: 'Winners', value: `${giveaway.winnerCount}`, inline: true },
      {
        name: isEnded ? 'Result' : 'Ends',
        value: isEnded ? winnerList : `<t:${endUnix}:R> (<t:${endUnix}:f>)`,
        inline: false
      }
    )
    .setFooter({
      text: `ID: ${giveaway.id} · ${BRAND_NAME}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  return embed;
}

export function buildGiveawayComponents(
  giveaway: Giveaway
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const isEnded = giveaway.status !== 'active';
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`anu:gw:enter:${giveaway.id}`)
        .setLabel(isEnded ? `Ended (${giveaway.entryCount} entries)` : `Enter Giveaway (${giveaway.entryCount})`)
        .setEmoji('🎉')
        .setStyle(isEnded ? ButtonStyle.Secondary : ButtonStyle.Primary)
        .setDisabled(isEnded)
    ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
  ];
}

/**
 * Periodically ends expired persistent giveaways across restarts and edits their Discord messages.
 */
export class GiveawayScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private polling = false;

  constructor(
    private readonly bridge: ExpansionBridgeCaller,
    private readonly onGiveawayFinalized: (giveaway: Giveaway) => Promise<void>,
    private readonly logWarn: (msg: string) => void = (msg) => console.warn(`[ANU GIVEAWAY] ${msg}`)
  ) {}

  start(intervalMs = 10_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(now = new Date()): Promise<number> {
    if (this.polling || !this.bridge.isConnected()) return 0;
    this.polling = true;
    try {
      const dueRes = await this.bridge.expansionOp({
        action: 'giveaway_list_due',
        nowIso: now.toISOString()
      });
      const dueList = dueRes.giveaways ?? [];
      let finalized = 0;
      for (const gw of dueList) {
        const endedRes = await this.bridge.expansionOp({
          action: 'giveaway_end',
          giveawayId: gw.id,
          reroll: false
        });
        if (endedRes.giveaway) {
          await this.onGiveawayFinalized(endedRes.giveaway).catch((err) => {
            this.logWarn(`Could not publish giveaway ${gw.id} winner message: ${sanitizeErrorMessage(err)}`);
          });
          finalized += 1;
        }
      }
      return finalized;
    } catch {
      return 0;
    } finally {
      this.polling = false;
    }
  }
}

export async function syncGiveawayMessageOnDiscord(
  client: Client,
  giveaway: Giveaway,
  brand?: EmbedBrandContext,
  announceWinners = false,
  dmService?: DmNotificationService
): Promise<void> {
  const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
  const guildName =
    channel && 'guild' in channel && channel.guild ? channel.guild.name : null;

  if (channel && channel.isTextBased() && 'messages' in channel) {
    if (giveaway.messageId) {
      const msg = await channel.messages.fetch(giveaway.messageId).catch(() => null);
      if (msg) {
        await msg
          .edit({
            embeds: [buildGiveawayEmbed(giveaway, brand)],
            components: buildGiveawayComponents(giveaway)
          })
          .catch(() => undefined);
      }
    }

    if (announceWinners && 'send' in channel) {
      const winText =
        giveaway.winners.length > 0
          ? `Congratulations ${giveaway.winners.map((id) => `<@${id}>`).join(', ')}! You won **${giveaway.prize}**.`
          : `Giveaway for **${giveaway.prize}** ended with no eligible entries.`;
      await channel
        .send({
          embeds: [buildSuccessEmbed('Giveaway Concluded', winText, brand)]
        })
        .catch(() => undefined);
    }
  }

  if (announceWinners && dmService && giveaway.winners.length > 0) {
    for (const winnerId of giveaway.winners) {
      void dmService.sendImmediateDm({
        userId: winnerId,
        guildId: giveaway.guildId,
        category: 'community',
        eventType: 'giveaway_won',
        mandatory: false,
        dedupeKey: `giveaway_win:${giveaway.id}:${winnerId}`,
        payload: {
          giveawayId: giveaway.id,
          prize: giveaway.prize,
          guildName,
          channelId: giveaway.channelId,
          messageId: giveaway.messageId
        }
      });
    }
  }
}

/**
 * Checks whether a spoken message should clear caller AFK or notify about mentioned AFK users.
 */
export async function handleAfkMessageHook(
  message: Message,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext,
  prefix = '$'
): Promise<void> {
  if (!message.guild || message.author.bot || !bridge.isConnected()) return;

  // Do not immediately clear AFK on the exact `$afk` invocation itself
  const trimmed = message.content.trim().toLowerCase();
  const isSettingAfk =
    trimmed === `${prefix.toLowerCase()}afk` ||
    trimmed.startsWith(`${prefix.toLowerCase()}afk `) ||
    trimmed === 'afk' ||
    trimmed.startsWith('afk ');

  if (!isSettingAfk) {
    const cleared = await bridge
      .expansionOp({
        action: 'afk_clear',
        guildId: message.guild.id,
        userId: message.author.id
      })
      .catch(() => null);

    if (cleared?.afkList && cleared.afkList.length > 0) {
      const awaySince = Math.floor(new Date(cleared.afkList[0]!.setAt).getTime() / 1000);
      await message
        .reply({
          embeds: [
            buildSuccessEmbed(
              'Welcome Back',
              `Cleared your AFK status (set <t:${awaySince}:R>).`,
              brand
            )
          ]
        })
        .catch(() => undefined);
    }
  }

  const mentionedIds = [...message.mentions.users.keys()].filter((id) => id !== message.author.id);
  if (mentionedIds.length === 0) return;

  const afkRes = await bridge
    .expansionOp({
      action: 'afk_get_many',
      guildId: message.guild.id,
      userIds: mentionedIds
    })
    .catch(() => null);
  const activeAfk = afkRes?.afkList ?? [];
  if (activeAfk.length === 0) return;

  const lines = activeAfk.slice(0, 4).map((item) => {
    const ts = Math.floor(new Date(item.setAt).getTime() / 1000);
    return `<@${item.userId}> is AFK (<t:${ts}:R>): **${item.reason}**`;
  });
  await message
    .reply({
      embeds: [
        new EmbedBuilder()
          .setColor(SURFACE_COLOR)
          .setAuthor({ name: `${BRAND_NAME} · AFK Notice`, iconURL: brand?.botAvatarUrl || undefined })
          .setDescription(lines.join('\n'))
      ]
    })
    .catch(() => undefined);
}

export async function handleGiveawayButtonInteraction(
  interaction: ButtonInteraction,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!interaction.customId.startsWith('anu:gw:enter:')) return false;
  const giveawayId = interaction.customId.slice('anu:gw:enter:'.length);
  try {
    const res = await bridge.expansionOp({
      action: 'giveaway_toggle_entry',
      giveawayId,
      userId: interaction.user.id
    });
    if (!res.giveaway) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Giveaway Unavailable', 'This giveaway was not found or has ended.', brand)]
      });
      return true;
    }

    await interaction.update({
      embeds: [buildGiveawayEmbed(res.giveaway, brand)],
      components: buildGiveawayComponents(res.giveaway)
    });
    await interaction.followUp({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildSuccessEmbed(
          res.entered ? 'Entry Recorded' : 'Entry Removed',
          res.entered
            ? `You are entered to win **${res.giveaway.prize}**!`
            : `Removed your entry from **${res.giveaway.prize}**.`,
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) return true;
    await interaction
      .reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Giveaway Error', sanitizeErrorMessage(error), brand)]
      })
      .catch(() => undefined);
    return true;
  }
}

export interface UtilityExecutionContext {
  guild: Guild;
  caller: GuildMember;
  channel: TextChannel | null;
  bridge: ExpansionBridgeCaller;
  snipes: SnipeStore;
  client: Client;
  dmService?: DmNotificationService;
  brand?: EmbedBrandContext;
}

export interface UtilityResponder {
  send(payload: {
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
    ephemeral?: boolean;
  }): Promise<unknown>;
}

export async function executeUtilityCommand(
  cmd: string,
  args: string[],
  rawArgs: string,
  ctx: UtilityExecutionContext,
  responder: UtilityResponder
): Promise<boolean> {
  const { guild, caller, channel, bridge, snipes, client, dmService, brand } = ctx;
  const fail = async (title: string, msg: string) => {
    await responder.send({ ephemeral: true, embeds: [buildErrorEmbed(title, msg, brand)] });
    return true;
  };

  try {
    switch (cmd) {
      case 'afk': {
        const reason = (rawArgs.trim() || 'AFK').slice(0, 200);
        await bridge.expansionOp({
          action: 'afk_set',
          guildId: guild.id,
          userId: caller.id,
          username: caller.user.username,
          reason
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'AFK Status Enabled',
              `Set your AFK status: **${reason}**. It clears automatically when you speak again.`,
              brand
            )
          ]
        });
        return true;
      }

      case 'snipe': {
        if (!channel) return fail('Channel Required', 'Run snipe inside a server text channel.');
        const entry = snipes.getDeleted(channel.id, 0);
        if (!entry) {
          return fail(
            'Nothing to Snipe',
            'No recently deleted messages are stored for this channel (15-minute retention).'
          );
        }
        const ts = Math.floor(entry.deletedAtMs / 1000);
        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({
            name: entry.authorName,
            iconURL: entry.authorAvatarUrl || brand?.botAvatarUrl || undefined
          })
          .setDescription(entry.content || '*Message had attachments only.*')
          .setFooter({
            text: `Deleted <t:${ts}:R> · Short-lived memory buffer · ${BRAND_NAME}`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTimestamp(entry.deletedAtMs);
        if (entry.attachmentCount > 0) {
          embed.addFields({
            name: 'Attachments',
            value: `${entry.attachmentCount} attachment(s)`,
            inline: true
          });
        }
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'editsnipe': {
        if (!channel) return fail('Channel Required', 'Run editsnipe inside a server text channel.');
        const entry = snipes.getEdited(channel.id, 0);
        if (!entry) {
          return fail(
            'Nothing to Snipe',
            'No recently edited messages are stored for this channel (15-minute retention).'
          );
        }
        const embed = new EmbedBuilder()
          .setColor(SURFACE_COLOR)
          .setAuthor({
            name: `${entry.authorName} · Edited Message`,
            iconURL: entry.authorAvatarUrl || brand?.botAvatarUrl || undefined
          })
          .addFields(
            { name: 'Before', value: entry.beforeContent.slice(0, 1000), inline: false },
            { name: 'After', value: entry.afterContent.slice(0, 1000), inline: false }
          )
          .setFooter({
            text: `${BRAND_NAME} · Short-lived edit buffer`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTimestamp(entry.editedAtMs);
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'firstmessage': {
        const targetCh =
          (args[0] && parseChannelMentionOrId(args[0])
            ? (guild.channels.cache.get(parseChannelMentionOrId(args[0])!) as TextChannel | undefined)
            : null) ?? channel;
        if (!targetCh || targetCh.type !== ChannelType.GuildText) {
          return fail('Text Channel Required', 'Target a valid text channel.');
        }
        const batch = await targetCh.messages.fetch({ after: '0', limit: 1 });
        const first = batch.first();
        if (!first) {
          return fail('Empty Channel', `No messages exist in <#${targetCh.id}>.`);
        }
        const preview = sanitizeSnipeContent(first.content || '*Embed or attachment*');
        const createdUnix = Math.floor(first.createdTimestamp / 1000);
        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({
            name: `${BRAND_NAME} · First Message`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTitle(`First Message in #${targetCh.name}`)
          .setDescription(preview.slice(0, 1000))
          .addFields(
            { name: 'Author', value: `<@${first.author.id}>`, inline: true },
            { name: 'Sent', value: `<t:${createdUnix}:f>`, inline: true },
            { name: 'Jump', value: `[Open Original Message](${first.url})`, inline: true }
          )
          .setFooter({
            text: `${BRAND_NAME} · ${guild.name}`,
            iconURL: brand?.botAvatarUrl || undefined
          });
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'serverstats': {
        const totalMembers = guild.memberCount;
        const cachedHumans = guild.members.cache.filter((m) => !m.user.bot).size;
        const cachedBots = guild.members.cache.filter((m) => m.user.bot).size;
        const textCount = guild.channels.cache.filter((c) => c.type === ChannelType.GuildText).size;
        const voiceCount = guild.channels.cache.filter(
          (c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice
        ).size;
        const modRes = bridge.isConnected()
          ? await bridge
              .expansionOp({ action: 'mod_logs_list', guildId: guild.id, limit: 50 })
              .catch(() => null)
          : null;
        const lbRes = bridge.isConnected()
          ? await bridge
              .expansionOp({ action: 'xp_leaderboard', guildId: guild.id, limit: 3 })
              .catch(() => null)
          : null;
        const topLeader = lbRes?.xpLeaderboard?.[0];

        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({
            name: `${BRAND_NAME} · Server Statistics`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTitle(guild.name)
          .addFields(
            { name: 'Members', value: `${totalMembers}`, inline: true },
            {
              name: 'Cached Breakdown',
              value: `${cachedHumans} humans · ${cachedBots} bots`,
              inline: true
            },
            {
              name: 'Boost Status',
              value: `Tier ${guild.premiumTier} (${guild.premiumSubscriptionCount ?? 0} boosts)`,
              inline: true
            },
            { name: 'Text / Voice Channels', value: `${textCount} text · ${voiceCount} voice`, inline: true },
            { name: 'Roles', value: `${guild.roles.cache.size}`, inline: true },
            {
              name: 'Mod Cases Logged',
              value: `${modRes?.modCases?.length ?? 0}+`,
              inline: true
            },
            {
              name: 'Top XP Member',
              value: topLeader
                ? `<@${topLeader.userId}> (Lv. ${topLeader.level} · ${topLeader.xp} XP)`
                : 'No XP recorded yet',
              inline: false
            }
          )
          .setFooter({
            text: `${BRAND_NAME} · Created ${new Date(guild.createdTimestamp).toDateString()}`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTimestamp();
        if (guild.iconURL()) {
          embed.setThumbnail(guild.iconURL({ size: 256 })!);
        }
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'giveaway': {
        if (!channel) return fail('Channel Required', 'Run giveaway commands in a server text channel.');
        const sub = args[0]?.toLowerCase();
        if (sub === 'start') {
          if (!caller.permissions.has(PermissionsBitField.Flags.ManageGuild) &&
              !caller.permissions.has(PermissionsBitField.Flags.ManageEvents)) {
            return fail('Missing Permission', 'You need **Manage Server** (or Manage Events) to start a giveaway.');
          }
          const durationMs = args[1] ? parseReminderDurationMs(args[1]) : null;
          if (!durationMs) {
            return fail(
              'Invalid Duration',
              'Usage: `$giveaway start <duration> <winners> <prize>` (e.g. `$giveaway start 1h 2 Nitro Basic`)'
            );
          }
          const winnerCount = Number.parseInt(args[2] ?? '', 10);
          if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 20) {
            return fail('Invalid Winners', 'Specify between `1` and `20` winners.');
          }
          const prize = args.slice(3).join(' ').trim();
          if (!prize) {
            return fail('Prize Required', 'Specify the giveaway prize name.');
          }
          const endsAt = new Date(Date.now() + durationMs).toISOString();
          const created = await bridge.expansionOp({
            action: 'giveaway_create',
            guildId: guild.id,
            channelId: channel.id,
            prize: prize.slice(0, 200),
            winnerCount,
            hostId: caller.id,
            endsAt
          });
          if (!created.giveaway) {
            return fail('Giveaway Failed', created.error || 'Could not create giveaway.');
          }

          const sent = (await responder.send({
            embeds: [buildGiveawayEmbed(created.giveaway, brand)],
            components: buildGiveawayComponents(created.giveaway)
          })) as { id?: string } | null;

          if (sent?.id) {
            await bridge
              .expansionOp({
                action: 'giveaway_set_message',
                giveawayId: created.giveaway.id,
                messageId: sent.id
              })
              .catch(() => undefined);
          }
          return true;
        }

        if (sub === 'end' || sub === 'reroll') {
          if (!caller.permissions.has(PermissionsBitField.Flags.ManageGuild) &&
              !caller.permissions.has(PermissionsBitField.Flags.ManageEvents)) {
            return fail('Missing Permission', 'You need **Manage Server** to end or reroll giveaways.');
          }
          const giveawayId = args[1]?.trim();
          if (!giveawayId) {
            return fail('Giveaway ID Required', `Usage: \`$giveaway ${sub} <giveawayId>\``);
          }
          const res = await bridge.expansionOp({
            action: 'giveaway_end',
            giveawayId,
            reroll: sub === 'reroll'
          });
          if (!res.ok || !res.giveaway) {
            return fail('Giveaway Not Found', res.error || `No giveaway found with ID \`${giveawayId}\`.`);
          }
          await syncGiveawayMessageOnDiscord(client, res.giveaway, brand, true, dmService);
          await responder.send({
            embeds: [
              buildSuccessEmbed(
                sub === 'reroll' ? 'Giveaway Rerolled' : 'Giveaway Ended',
                res.giveaway.winners.length > 0
                  ? `Selected winner(s) for **${res.giveaway.prize}**: ${res.giveaway.winners
                      .map((id) => `<@${id}>`)
                      .join(', ')}`
                  : `Ended **${res.giveaway.prize}** with 0 entries.`,
                brand
              )
            ]
          });
          return true;
        }

        return fail(
          'Giveaway Usage',
          'Use `$giveaway start <duration> <winners> <prize>`, `$giveaway end <id>`, or `$giveaway reroll <id>`.'
        );
      }

      default:
        return false;
    }
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Utility Command Failed', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleUtilityPrefixCommand(
  message: Message,
  cmd: string,
  rawArgs: string,
  deps: {
    bridge: ExpansionBridgeCaller;
    snipes: SnipeStore;
    client: Client;
    dmService?: DmNotificationService;
  },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const args = tokenizeCommandArgs(rawArgs);
  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;
  return executeUtilityCommand(
    cmd,
    args,
    rawArgs,
    {
      guild: message.guild,
      caller: message.member,
      channel,
      bridge: deps.bridge,
      snipes: deps.snipes,
      client: deps.client,
      dmService: deps.dmService,
      brand
    },
    {
      send: async (payload) =>
        message.reply({
          embeds: payload.embeds,
          components: payload.components
        })
    }
  );
}

export async function handleUtilitySlashCommand(
  interaction: ChatInputCommandInteraction,
  cmdName: string,
  deps: {
    bridge: ExpansionBridgeCaller;
    snipes: SnipeStore;
    client: Client;
    dmService?: DmNotificationService;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);
  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  let mappedCmd = cmdName;
  const args: string[] = [];
  if (cmdName === 'afk') {
    const reason = interaction.options.getString('reason');
    if (reason) args.push(reason);
  } else if (cmdName === 'giveaway') {
    const sub = interaction.options.getSubcommand(true);
    args.push(sub);
    if (sub === 'start') {
      args.push(interaction.options.getString('duration', true));
      args.push(String(interaction.options.getInteger('winners', true)));
      args.push(interaction.options.getString('prize', true));
    } else {
      args.push(interaction.options.getString('id', true));
    }
  } else if (cmdName === 'firstmessage') {
    const ch = interaction.options.getChannel('channel');
    if (ch) args.push(ch.id);
  }

  await executeUtilityCommand(
    mappedCmd,
    args,
    args.join(' '),
    {
      guild: interaction.guild,
      caller,
      channel,
      bridge: deps.bridge,
      snipes: deps.snipes,
      client: deps.client,
      dmService: deps.dmService,
      brand
    },
    {
      send: async (payload) => {
        const msgOpts = {
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        };
        if (interaction.replied || interaction.deferred) {
          return interaction.followUp(msgOpts);
        }
        return interaction.reply(msgOpts);
      }
    }
  );
}
