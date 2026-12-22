import {
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type Role,
  type TextChannel
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  formatDurationMs,
  sanitizeErrorMessage,
  type BotBridgeInbound,
  type BotBridgeOutbound,
  type ModCase,
  type ServerExpansionSettings,
  type SonoraConfig
} from '@sonora/shared';
import {
  parseChannelMentionOrId,
  parseUserMentionOrId,
  resolveGuildMemberByArg,
  tokenizeCommandArgs
} from '../arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import {
  describeDmOutcomeForModerator,
  type DmNotificationService
} from '../dm/notification-service.js';
import { parseReminderDurationMs } from '../general-commands.js';

const ACCENT_COLOR = 0xb9a1d6;
const WARN_COLOR = 0xd9a457;

export type ExpansionBridgeCaller = {
  isConnected(): boolean;
  getGuildExpansionSettings?(guildId: string): ServerExpansionSettings | null;
  getOwnerProtectionSettings?(): { enabled: boolean; overrides: Record<string, boolean> } | null;
  getWarnMessage?(guildId: string): Promise<string>;
  expansionOp(
    payload: Extract<BotBridgeInbound, { type: 'bot_expansion_op' }>['payload']
  ): Promise<Extract<BotBridgeOutbound, { type: 'bot_expansion_result' }>['payload']>;
};

export interface ModerationResponder {
  send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown>;
}

/**
 * Validates whether a moderator & ANU can act upon a target member while strictly protecting
 * ANU owners, the guild owner, the bot itself, and higher/equal roles.
 */
export function evaluateModerationTarget(params: {
  actorId: string;
  actorHighestRolePos: number;
  targetId: string;
  targetHighestRolePos: number;
  botId: string;
  botHighestRolePos: number;
  guildOwnerId: string;
  anuOwnerIds: readonly string[];
  ownerProtectionEnabled?: boolean;
  allowModerationOverrides?: Record<string, boolean>;
}): { allowed: boolean; reason?: string } {
  const {
    actorId,
    actorHighestRolePos,
    targetId,
    targetHighestRolePos,
    botId,
    botHighestRolePos,
    guildOwnerId,
    anuOwnerIds,
    ownerProtectionEnabled = true,
    allowModerationOverrides = {}
  } = params;

  if (targetId === actorId) {
    return { allowed: false, reason: 'You cannot run moderation actions on yourself.' };
  }
  if (targetId === botId) {
    return { allowed: false, reason: 'You cannot run moderation actions on Teaa~.' };
  }
  if (anuOwnerIds.includes(targetId)) {
    const isOwnerAllowedToBeModerated = allowModerationOverrides[targetId] === true || ownerProtectionEnabled === false;
    if (!isOwnerAllowedToBeModerated) {
      return { allowed: false, reason: 'Protected user: configured Teaa~ owners cannot be moderated.' };
    }
  }
  if (targetId === guildOwnerId) {
    return { allowed: false, reason: 'You cannot moderate the server owner.' };
  }
  if (actorId !== guildOwnerId && targetHighestRolePos >= actorHighestRolePos) {
    return {
      allowed: false,
      reason: 'Role hierarchy prevents acting on a member with an equal or higher role than yours.'
    };
  }
  if (targetHighestRolePos >= botHighestRolePos) {
    return {
      allowed: false,
      reason: 'Teaa~ cannot act on this member because their highest role is above or equal to Teaa~.'
    };
  }
  return { allowed: true };
}

export function evaluateRoleAssignmentHierarchy(params: {
  actorId: string;
  actorHighestRolePos: number;
  botHighestRolePos: number;
  guildOwnerId: string;
  rolePosition: number;
  roleManaged: boolean;
  isEveryone: boolean;
}): { allowed: boolean; reason?: string } {
  if (params.isEveryone) {
    return { allowed: false, reason: 'The @everyone role cannot be manually assigned or removed.' };
  }
  if (params.roleManaged) {
    return { allowed: false, reason: 'Managed integration/bot roles cannot be manually toggled.' };
  }
  if (params.actorId !== params.guildOwnerId && params.rolePosition >= params.actorHighestRolePos) {
    return {
      allowed: false,
      reason: 'You cannot manage a role equal to or higher than your highest role.'
    };
  }
  if (params.rolePosition >= params.botHighestRolePos) {
    return {
      allowed: false,
      reason: 'Teaa~ cannot assign or remove a role above or equal to its own highest role.'
    };
  }
  return { allowed: true };
}

function buildModEmbed(
  title: string,
  description: string,
  modCase?: ModCase | null,
  brand?: EmbedBrandContext,
  isWarn = false
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(isWarn ? WARN_COLOR : ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Moderation`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(title)
    .setDescription(description)
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });
  if (modCase) {
    embed.addFields(
      { name: 'Case', value: `#${modCase.caseNumber}`, inline: true },
      { name: 'Action', value: `\`${modCase.action}\``, inline: true },
      { name: 'Moderator', value: `<@${modCase.moderatorId}>`, inline: true }
    );
    if (modCase.reason) {
      embed.addFields({ name: 'Reason', value: modCase.reason.slice(0, 1000), inline: false });
    }
  }
  return embed;
}

export async function dispatchModLog(
  guild: Guild,
  bridge: ExpansionBridgeCaller,
  embed: EmbedBuilder
): Promise<void> {
  try {
    let settings = bridge.getGuildExpansionSettings?.(guild.id) ?? null;
    if (!settings && bridge.isConnected()) {
      const res = await bridge.expansionOp({ action: 'settings_get', guildId: guild.id });
      settings = res.settings ?? null;
    }
    const channelId = settings?.modLogChannelId;
    if (!channelId) return;
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    if (!ch || !ch.isTextBased() || !('send' in ch)) return;
    await ch.send({ embeds: [embed] }).catch(() => undefined);
  } catch {
    // Logging must never crash primary moderation actions
  }
}

function resolveTextChannelArg(guild: Guild, fallbackChannel: unknown, rawArg?: string | null): TextChannel | null {
  if (rawArg) {
    const chId = parseChannelMentionOrId(rawArg);
    if (chId) {
      const found = guild.channels.cache.get(chId);
      if (found && found.type === ChannelType.GuildText) {
        return found as TextChannel;
      }
    }
  }
  if (
    fallbackChannel &&
    typeof fallbackChannel === 'object' &&
    (fallbackChannel as { type?: number }).type === ChannelType.GuildText
  ) {
    return fallbackChannel as TextChannel;
  }
  return null;
}

function resolveRoleArg(guild: Guild, rawArg?: string | null): Role | null {
  if (!rawArg) return null;
  const trimmed = rawArg.trim();
  const idMatch = trimmed.match(/^<@&(\d{15,22})>$/) ?? trimmed.match(/^(\d{15,22})$/);
  if (idMatch?.[1]) {
    return guild.roles.cache.get(idMatch[1]) ?? null;
  }
  const lowered = trimmed.toLowerCase();
  return guild.roles.cache.find((r) => r.name.toLowerCase() === lowered) ?? null;
}

function formatModActionLines(cases: ModCase[]): string {
  if (cases.length === 0) return '*No entries recorded.*';
  return cases
    .slice(0, 12)
    .map((c) => {
      const ts = Math.floor(new Date(c.createdAt).getTime() / 1000);
      const dur = c.durationMs ? ` (${formatDurationMs(c.durationMs)})` : '';
      return `**#${c.caseNumber}** \`${c.action}${dur}\` — ${c.reason || 'No reason provided'} · <@${c.moderatorId}> (<t:${ts}:R>)`;
    })
    .join('\n')
    .slice(0, 3800);
}

export interface ModerationContext {
  guild: Guild;
  caller: GuildMember;
  botMember: GuildMember;
  channel: TextChannel | null;
  config: SonoraConfig;
  bridge: ExpansionBridgeCaller;
  dmService?: DmNotificationService;
  brand?: EmbedBrandContext;
}

async function resolveGuildSettings(
  guildId: string,
  bridge: ExpansionBridgeCaller
): Promise<ServerExpansionSettings | null> {
  const cached = bridge.getGuildExpansionSettings?.(guildId);
  if (cached) return cached;
  if (!bridge.isConnected()) return null;
  const res = await bridge
    .expansionOp({ action: 'settings_get', guildId })
    .catch(() => null);
  return res?.settings ?? null;
}

export async function executeModerationCommand(
  cmd: string,
  args: string[],
  rawArgs: string,
  ctx: ModerationContext,
  responder: ModerationResponder
): Promise<boolean> {
  const { guild, caller, botMember, channel, config, bridge, dmService, brand } = ctx;
  const ownerProt = bridge.getOwnerProtectionSettings?.() ?? null;
  const ownerProtectionEnabled = ownerProt?.enabled ?? true;
  const allowModerationOverrides = ownerProt?.overrides ?? {};

  const fail = async (title: string, msg: string) => {
    await responder.send({ ephemeral: true, embeds: [buildErrorEmbed(title, msg, brand)] });
    return true;
  };

  try {
    switch (cmd) {
      case 'purge': {
        if (!channel) return fail('Text Channel Required', 'Run purge inside a standard text channel.');
        if (!caller.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
          return fail('Missing Permission', 'You need **Manage Messages** to purge messages.');
        }
        if (!channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ManageMessages)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Manage Messages** in this channel.');
        }

        const subOrAmount = args[0]?.toLowerCase() ?? '';
        let filterMode: 'all' | 'bots' | 'links' | 'embeds' | 'user' = 'all';
        let targetUserId: string | null = null;
        let amountRaw = args[0];

        if (subOrAmount === 'bots' || subOrAmount === 'links' || subOrAmount === 'embeds') {
          filterMode = subOrAmount;
          amountRaw = args[1];
        } else if (subOrAmount === 'user') {
          filterMode = 'user';
          targetUserId = args[1] ? parseUserMentionOrId(args[1]) : null;
          if (!targetUserId) {
            return fail('Target Missing', 'Specify a valid user mention or ID: `$purge user @user <amount>`.');
          }
          amountRaw = args[2];
        }

        const amount = Number.parseInt(amountRaw ?? '', 10);
        if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
          return fail('Invalid Count', 'Specify a message count between `1` and `100`.');
        }

        const fetched = await channel.messages.fetch({ limit: 100 });
        const cutoffMs = Date.now() - 14 * 86_400_000 + 60_000;
        const linkRe = /https?:\/\/\S+/i;

        const matching = [...fetched.values()]
          .filter((m) => m.createdTimestamp > cutoffMs && !m.pinned)
          .filter((m) => {
            if (filterMode === 'bots') return m.author.bot;
            if (filterMode === 'links') return linkRe.test(m.content);
            if (filterMode === 'embeds') return m.embeds.length > 0;
            if (filterMode === 'user') return m.author.id === targetUserId;
            return true;
          })
          .slice(0, amount);

        if (matching.length === 0) {
          return fail(
            'Nothing to Purge',
            'No matching unpinned messages under 14 days old were found.'
          );
        }

        const deleted = await channel.bulkDelete(matching, true);
        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'purge',
                targetId: targetUserId || channel.id,
                targetTag: targetUserId ? `User ${targetUserId}` : `#${channel.name}`,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: `Purged ${deleted.size} message(s) [filter=${filterMode}]`,
                channelId: channel.id
              })
            ).modCase
          : null;

        const embed = buildModEmbed(
          'Messages Purged',
          `Deleted **${deleted.size}** message(s) in <#${channel.id}> (${filterMode}).`,
          modCase,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'slowmode': {
        if (!channel) return fail('Text Channel Required', 'Run slowmode inside a standard text channel.');
        if (!caller.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
          return fail('Missing Permission', 'You need **Manage Channels** to change slowmode.');
        }
        if (!channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ManageChannels)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Manage Channels** in this channel.');
        }
        const seconds = Number.parseInt(args[0] ?? '', 10);
        if (!Number.isInteger(seconds) || seconds < 0 || seconds > 21_600) {
          return fail('Invalid Slowmode', 'Specify slowmode seconds between `0` and `21600` (6 hours).');
        }
        await channel.setRateLimitPerUser(seconds, `Set by ${caller.user.username}`);
        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'slowmode',
                targetId: channel.id,
                targetTag: `#${channel.name}`,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: seconds === 0 ? 'Slowmode disabled' : `Slowmode set to ${seconds}s`,
                channelId: channel.id
              })
            ).modCase
          : null;

        const embed = buildModEmbed(
          seconds === 0 ? 'Slowmode Disabled' : 'Slowmode Updated',
          seconds === 0
            ? `Removed slowmode in <#${channel.id}>.`
            : `Set slowmode in <#${channel.id}> to **${seconds} second(s)**.`,
          modCase,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'lock':
      case 'unlock': {
        const isLock = cmd === 'lock';
        const targetChannel = resolveTextChannelArg(guild, channel, args[0]);
        if (!targetChannel) {
          return fail('Channel Not Found', 'Specify a valid text channel or run this inside one.');
        }
        if (!caller.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
          return fail('Missing Permission', 'You need **Manage Channels** to lock or unlock channels.');
        }
        if (!targetChannel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ManageChannels)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Manage Channels** on that channel.');
        }
        await targetChannel.permissionOverwrites.edit(
          guild.roles.everyone,
          { SendMessages: isLock ? false : null },
          { reason: `${isLock ? 'Locked' : 'Unlocked'} by ${caller.user.username}` }
        );
        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: isLock ? 'lock' : 'unlock',
                targetId: targetChannel.id,
                targetTag: `#${targetChannel.name}`,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: `${isLock ? 'Locked' : 'Unlocked'} #${targetChannel.name}`,
                channelId: targetChannel.id
              })
            ).modCase
          : null;

        const embed = buildModEmbed(
          isLock ? 'Channel Locked' : 'Channel Unlocked',
          isLock
            ? `<#${targetChannel.id}> is now locked for \`@everyone\`.`
            : `Restored messaging permissions for \`@everyone\` in <#${targetChannel.id}>.`,
          modCase,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'warn': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to issue warnings.');
        }
        if (!args[0]) {
          return fail('Target Required', 'Usage: `$warn @user <reason>`');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) {
          return fail('Member Not Found', 'Could not find that member in this server.');
        }
        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) {
          return fail('Moderation Blocked', check.reason || 'Permission denied.');
        }

        const suppliedReason = args.slice(1).join(' ').trim();
        const configuredDefaultMsg = bridge.getWarnMessage
          ? await bridge.getWarnMessage(guild.id).catch(() => null)
          : null;
        const reason =
          suppliedReason ||
          configuredDefaultMsg ||
          'OFFICIAL WARNING\n\nYour recent behaviour has violated the server rules and is not acceptable. Consider this a formal warning.\n\nAny further violations may result in stricter disciplinary action, including timeout, kick, or permanent ban, depending on the severity of the offence.\n\nYou are expected to correct your behaviour immediately. Please do not repeat this.';

        const recorded = await bridge.expansionOp({
          action: 'mod_record',
          guildId: guild.id,
          modAction: 'warn',
          targetId: target.id,
          targetTag: target.user.username,
          moderatorId: caller.id,
          moderatorTag: caller.user.username,
          reason: reason.slice(0, 500),
          channelId: channel?.id ?? null
        });
        const warnList = await bridge.expansionOp({
          action: 'mod_warnings_list',
          guildId: guild.id,
          targetId: target.id
        });
        const activeCount = warnList.modCases?.length ?? 1;
        const guildSettings = await resolveGuildSettings(guild.id, bridge);

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: target.user,
              userId: target.id,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_warn',
              mandatory: true,
              payload: {
                guildName: guild.name,
                caseNumber: recorded.modCase?.caseNumber ?? 0,
                activeWarnings: activeCount,
                reason: reason.slice(0, 500),
                warnPolicyNote: guildSettings?.warnPolicyNote ?? null,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        const embed = buildModEmbed(
          'Warning Issued',
          `Warned **${target.user.username}** (<@${target.id}>). They now have **${activeCount}** active warning(s).`,
          recorded.modCase,
          brand,
          true
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'warnings': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to view warnings.');
        }
        const targetArg = args[0];
        const targetId = targetArg ? parseUserMentionOrId(targetArg) : null;
        if (!targetId) {
          return fail('Target Required', 'Usage: `$warnings @user`');
        }
        const res = await bridge.expansionOp({
          action: 'mod_warnings_list',
          guildId: guild.id,
          targetId
        });
        const cases = res.modCases ?? [];
        const embed = buildModEmbed(
          `Active Warnings (${cases.length})`,
          `Member: <@${targetId}>\n\n${formatModActionLines(cases)}`,
          null,
          brand
        );
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'clearwarnings': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to clear warnings.');
        }
        const targetId = args[0] ? parseUserMentionOrId(args[0]) : null;
        if (!targetId) {
          return fail('Target Required', 'Usage: `$clearwarnings @user`');
        }
        const res = await bridge.expansionOp({
          action: 'mod_warnings_clear',
          guildId: guild.id,
          targetId,
          moderatorId: caller.id
        });
        const embed = buildSuccessEmbed(
          'Warnings Cleared',
          `Cleared **${res.clearedCount ?? 0}** active warning(s) for <@${targetId}>.`,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'nick': {
        if (
          !caller.permissions.has(PermissionsBitField.Flags.ManageNicknames) &&
          !caller.permissions.has(PermissionsBitField.Flags.ManageGuild) &&
          !caller.permissions.has(PermissionsBitField.Flags.Administrator)
        ) {
          return fail(
            'Missing Permission',
            'You need **Manage Nicknames** or **Manage Server** permission to change nicknames.'
          );
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ManageNicknames)) {
          return fail(
            'Bot Permission Missing',
            'Teaa~ requires the **Manage Nicknames** permission in this server.'
          );
        }
        if (!args[0]) {
          return fail('Target Required', 'Usage: `$nick @user <NewNickname>`');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) {
          return fail('Member Not Found', 'Could not find that member in this server.');
        }
        const newNick = args.slice(1).join(' ').trim();
        if (!newNick) {
          return fail('Nickname Required', 'Provide a new nickname: `$nick @user <NewNickname>`.');
        }
        if (newNick.length < 1 || newNick.length > 32) {
          return fail(
            'Invalid Nickname Length',
            'Discord member nicknames must be between 1 and 32 characters long.'
          );
        }

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) {
          return fail('Moderation Blocked', check.reason || 'Permission or role hierarchy denied.');
        }

        const oldNick = target.nickname ?? target.user.username;
        try {
          await target.setNickname(newNick, `Nickname changed by ${caller.user.username} (${caller.id})`);
        } catch (err) {
          return fail(
            'Nickname Update Failed',
            `Discord API rejected nickname change: ${sanitizeErrorMessage(err)}`
          );
        }

        const recorded = await bridge
          .expansionOp({
            action: 'mod_record',
            guildId: guild.id,
            modAction: 'nick',
            targetId: target.id,
            targetTag: target.user.username,
            moderatorId: caller.id,
            moderatorTag: caller.user.username,
            reason: `Nickname changed: "${oldNick}" -> "${newNick}"`,
            channelId: channel?.id ?? null
          })
          .catch(() => ({ modCase: null }));

        const embed = buildModEmbed(
          'Nickname Changed',
          `Updated server nickname for <@${target.id}> (**${target.user.username}**).\n\n• **Before:** \`${oldNick}\` \n• **After:** \`${newNick}\``,
          recorded.modCase ?? null,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'nickreset': {
        if (
          !caller.permissions.has(PermissionsBitField.Flags.ManageNicknames) &&
          !caller.permissions.has(PermissionsBitField.Flags.ManageGuild) &&
          !caller.permissions.has(PermissionsBitField.Flags.Administrator)
        ) {
          return fail(
            'Missing Permission',
            'You need **Manage Nicknames** or **Manage Server** permission to reset nicknames.'
          );
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ManageNicknames)) {
          return fail(
            'Bot Permission Missing',
            'Teaa~ requires the **Manage Nicknames** permission in this server.'
          );
        }
        if (!args[0]) {
          return fail('Target Required', 'Usage: `$nickreset @user`');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) {
          return fail('Member Not Found', 'Could not find that member in this server.');
        }

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) {
          return fail('Moderation Blocked', check.reason || 'Permission or role hierarchy denied.');
        }

        if (!target.nickname) {
          await responder.send({
            embeds: [
              buildSuccessEmbed(
                'Nickname Already Reset',
                `Member <@${target.id}> (**${target.user.username}**) does not have a custom server nickname (already using default username).`,
                brand
              )
            ]
          });
          return true;
        }

        const oldNick = target.nickname;
        try {
          await target.setNickname(null, `Nickname reset by ${caller.user.username} (${caller.id})`);
        } catch (err) {
          return fail(
            'Nickname Reset Failed',
            `Discord API rejected nickname reset: ${sanitizeErrorMessage(err)}`
          );
        }

        const recorded = await bridge
          .expansionOp({
            action: 'mod_record',
            guildId: guild.id,
            modAction: 'nickreset',
            targetId: target.id,
            targetTag: target.user.username,
            moderatorId: caller.id,
            moderatorTag: caller.user.username,
            reason: `Nickname reset (was "${oldNick}")`,
            channelId: channel?.id ?? null
          })
          .catch(() => ({ modCase: null }));

        const embed = buildModEmbed(
          'Nickname Reset',
          `Reset server nickname for <@${target.id}> (**${target.user.username}**). Previous nickname was \`${oldNick}\`.`,
          recorded.modCase ?? null,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'timeout': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to timeout members.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Moderate Members** permission.');
        }
        if (!args[0] || !args[1]) {
          return fail('Missing Arguments', 'Usage: `$timeout @user <duration> [reason]` (e.g. `10m`, `1h`)');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');

        const durationMs = parseReminderDurationMs(args[1]);
        const maxTimeoutMs = 28 * 86_400_000;
        if (!durationMs || durationMs > maxTimeoutMs) {
          return fail(
            'Invalid Duration',
            'Provide a timeout duration between `5s` and `28d` (example: `10m`, `2h`, `1d`).'
          );
        }
        const reason = args.slice(2).join(' ').trim() || 'Timed out by moderator';
        const expiresAtIso = new Date(Date.now() + durationMs).toISOString();
        await target.timeout(durationMs, reason);

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'timeout',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason,
                durationMs,
                channelId: channel?.id ?? null
              })
            ).modCase
          : null;

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: target.user,
              userId: target.id,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_timeout',
              mandatory: true,
              payload: {
                guildName: guild.name,
                caseNumber: modCase?.caseNumber ?? 0,
                durationMs,
                expiresAt: expiresAtIso,
                reason,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        if (dmService) {
          await dmService.cancelByDedupePrefix(`timeout_expiry:${guild.id}:${target.id}:`);
          await dmService.scheduleDurableDm({
            dedupeKey: `timeout_expiry:${guild.id}:${target.id}:${modCase?.caseNumber ?? Date.now()}`,
            userId: target.id,
            guildId: guild.id,
            category: 'moderation',
            eventType: 'mod_timeout_expiry',
            mandatory: true,
            deliverAt: expiresAtIso,
            payload: {
              guildName: guild.name,
              reason: 'Timed restriction period ended naturally.',
              occurredAt: expiresAtIso
            }
          });
        }

        const embed = buildModEmbed(
          'Member Timed Out',
          `Timed out **${target.user.username}** (<@${target.id}>) for **${formatDurationMs(durationMs)}**.`,
          modCase,
          brand,
          true
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'stfu': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to use `$stfu`.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Moderate Members** permission.');
        }
        if (!args[0]) {
          return fail('Missing Target', 'Usage: `$stfu @user [duration] [reason]`');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');

        const maxTimeoutMs = 28 * 86_400_000;
        const parsedMs = args[1] ? parseReminderDurationMs(args[1]) : null;
        const validMs = Math.min(parsedMs || 24 * 3600 * 1000, maxTimeoutMs);
        const reason = (parsedMs ? args.slice(2) : args.slice(1)).join(' ').trim() || 'STFU timeout issued';
        const expiresAtIso = new Date(Date.now() + validMs).toISOString();
        await target.timeout(validMs, reason);

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'timeout',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: `[STFU] ${reason}`,
                durationMs: validMs,
                channelId: channel?.id ?? null
              })
            ).modCase
          : null;

        const embed = buildModEmbed(
          'STFU Timeout Issued',
          `Muted <@${target.id}> for **${formatDurationMs(validMs)}**.\nExpires <t:${Math.floor(Date.parse(expiresAtIso) / 1000)}:R>.`,
          modCase,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'bhadmeinja':
      case 'bhad_mein_ja': {
        if (!caller.permissions.has(PermissionsBitField.Flags.KickMembers) && !caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Kick Members** or **Moderate Members** to use this command.');
        }
        if (!args[0]) {
          return fail('Missing Target', 'Usage: `$bhadmeinja @user`');
        }
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');

        const timeoutMs = 1 * 3600 * 1000;
        await target.timeout(timeoutMs, 'Bhad mein ja moderation action');

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'timeout',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: 'Bhad mein ja moderation action',
                durationMs: timeoutMs,
                channelId: channel?.id ?? null
              })
            ).modCase
          : null;

        const embed = buildModEmbed(
          'Bhad Mein Ja Timeout Issued',
          `Sent <@${target.id}> to time out for 1 hour.`,
          modCase,
          brand
        );
        await responder.send({ embeds: [embed] });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'untimeout': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to remove timeouts.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Moderate Members** permission.');
        }
        if (!args[0]) return fail('Target Required', 'Usage: `$untimeout @user`');
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');

        const reason = args.slice(1).join(' ').trim() || 'Timeout removed by moderator';
        await target.timeout(null, reason);
        if (dmService) {
          await dmService.cancelByDedupePrefix(`timeout_expiry:${guild.id}:${target.id}:`);
        }
        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'untimeout',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason
              })
            ).modCase
          : null;

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: target.user,
              userId: target.id,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_untimeout',
              mandatory: true,
              payload: {
                guildName: guild.name,
                reason,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        const embed = buildModEmbed(
          'Timeout Removed',
          `Removed active timeout from **${target.user.username}** (<@${target.id}>).`,
          modCase,
          brand
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'kick': {
        if (!caller.permissions.has(PermissionsBitField.Flags.KickMembers)) {
          return fail('Missing Permission', 'You need **Kick Members** to kick members.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.KickMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Kick Members** permission.');
        }
        if (!args[0]) return fail('Target Required', 'Usage: `$kick @user [reason]`');
        const target = await resolveGuildMemberByArg(guild, args[0]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');

        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: target.id,
          targetHighestRolePos: target.roles.highest.position,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');
        if (!target.kickable) return fail('Cannot Kick', 'Discord role hierarchy prevents kicking that member.');

        const reason = args.slice(1).join(' ').trim() || 'Kicked by moderator';
        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: target.user,
              userId: target.id,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_kick',
              mandatory: true,
              payload: {
                guildName: guild.name,
                reason,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        await target.kick(reason);

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'kick',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason
              })
            ).modCase
          : null;
        const embed = buildModEmbed(
          'Member Kicked',
          `Kicked **${target.user.username}** (<@${target.id}>).`,
          modCase,
          brand,
          true
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'ban': {
        if (!caller.permissions.has(PermissionsBitField.Flags.BanMembers)) {
          return fail('Missing Permission', 'You need **Ban Members** to ban users.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.BanMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Ban Members** permission.');
        }
        if (!args[0]) return fail('Target Required', 'Usage: `$ban @user [reason]`');

        const parsedId = parseUserMentionOrId(args[0]);
        if (!parsedId) return fail('Invalid User', 'Mention a user or supply a valid Discord user ID.');

        const member = await resolveGuildMemberByArg(guild, args[0]);
        const targetHighest = member ? member.roles.highest.position : -1;
        const check = evaluateModerationTarget({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          targetId: parsedId,
          targetHighestRolePos: targetHighest,
          botId: botMember.id,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          anuOwnerIds: config.discord.ownerIds,
          ownerProtectionEnabled,
          allowModerationOverrides
        });
        if (!check.allowed) return fail('Moderation Blocked', check.reason || 'Permission denied.');
        if (member && !member.bannable) {
          return fail('Cannot Ban', 'Discord role hierarchy prevents banning that member.');
        }

        const parsedDurationMs = args[1] ? parseReminderDurationMs(args[1]) : null;
        const reasonStartIdx = parsedDurationMs ? 2 : 1;
        const reason = args.slice(reasonStartIdx).join(' ').trim() || 'Banned by moderator';
        const expiresAtIso = parsedDurationMs
          ? new Date(Date.now() + parsedDurationMs).toISOString()
          : null;
        const guildSettings = await resolveGuildSettings(guild.id, bridge);

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: member?.user ?? null,
              userId: parsedId,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_ban',
              mandatory: true,
              payload: {
                guildName: guild.name,
                durationMs: parsedDurationMs ?? 0,
                expiresAt: expiresAtIso,
                banAppealUrl: guildSettings?.banAppealUrl ?? null,
                reason,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        await guild.members.ban(parsedId, { reason });

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'ban',
                targetId: parsedId,
                targetTag: member?.user.username ?? parsedId,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason,
                durationMs: parsedDurationMs
              })
            ).modCase
          : null;

        if (dmService && parsedDurationMs && expiresAtIso) {
          await dmService.cancelByDedupePrefix(`tempban_expiry:${guild.id}:${parsedId}:`);
          await dmService.scheduleDurableDm({
            dedupeKey: `tempban_expiry:${guild.id}:${parsedId}:${modCase?.caseNumber ?? Date.now()}`,
            userId: parsedId,
            guildId: guild.id,
            category: 'moderation',
            eventType: 'mod_tempban_expiry',
            mandatory: true,
            deliverAt: expiresAtIso,
            payload: {
              guildName: guild.name,
              reason: `Temporary ban (${formatDurationMs(parsedDurationMs)}) expired.`,
              occurredAt: expiresAtIso
            }
          });
        }

        const embed = buildModEmbed(
          parsedDurationMs ? 'User Temporarily Banned' : 'User Banned',
          parsedDurationMs && expiresAtIso
            ? `Banned **${member?.user.username ?? parsedId}** (<@${parsedId}>) for **${formatDurationMs(parsedDurationMs)}** (expires <t:${Math.floor(Date.parse(expiresAtIso) / 1000)}:R>).`
            : `Banned **${member?.user.username ?? parsedId}** (<@${parsedId}>).`,
          modCase,
          brand,
          true
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'unban': {
        if (!caller.permissions.has(PermissionsBitField.Flags.BanMembers)) {
          return fail('Missing Permission', 'You need **Ban Members** to unban users.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.BanMembers)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Ban Members** permission.');
        }
        const targetId = args[0] ? parseUserMentionOrId(args[0]) : null;
        if (!targetId) return fail('User ID Required', 'Usage: `$unban <userID>`');

        const reason = args.slice(1).join(' ').trim() || 'Unbanned by moderator';
        await guild.members.unban(targetId, reason);
        if (dmService) {
          await dmService.cancelByDedupePrefix(`tempban_expiry:${guild.id}:${targetId}:`);
        }

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: 'unban',
                targetId,
                targetTag: targetId,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason
              })
            ).modCase
          : null;

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              userId: targetId,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_unban',
              mandatory: true,
              payload: {
                guildName: guild.name,
                reason,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        const embed = buildModEmbed(
          'User Unbanned',
          `Removed server ban for <@${targetId}> (\`${targetId}\`).`,
          modCase,
          brand
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'modlogs': {
        if (!caller.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
          return fail('Missing Permission', 'You need **Moderate Members** to view moderation logs.');
        }
        const targetId = args[0] ? parseUserMentionOrId(args[0]) : null;
        const res = await bridge.expansionOp({
          action: 'mod_logs_list',
          guildId: guild.id,
          targetId,
          limit: 12
        });
        const cases = res.modCases ?? [];
        const embed = buildModEmbed(
          targetId ? `Moderation History (${cases.length})` : `Recent Server Mod Logs (${cases.length})`,
          `${targetId ? `Target: <@${targetId}>\n\n` : ''}${formatModActionLines(cases)}`,
          null,
          brand
        );
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'role': {
        const sub = args[0]?.toLowerCase();
        if (sub !== 'add' && sub !== 'remove') {
          return fail('Usage', 'Use `$role add @user @role` or `$role remove @user @role`.');
        }
        if (!caller.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
          return fail('Missing Permission', 'You need **Manage Roles** to assign or remove roles.');
        }
        if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
          return fail('Bot Permission Missing', 'Teaa~ needs **Manage Roles** permission.');
        }
        if (!args[1] || !args[2]) {
          return fail('Missing Arguments', `Usage: \`$role ${sub} @user @role\``);
        }

        const target = await resolveGuildMemberByArg(guild, args[1]);
        if (!target) return fail('Member Not Found', 'Could not find that member in this server.');
        const role = resolveRoleArg(guild, args.slice(2).join(' '));
        if (!role) return fail('Role Not Found', 'Mention a role or specify an exact role name/ID.');

        const roleCheck = evaluateRoleAssignmentHierarchy({
          actorId: caller.id,
          actorHighestRolePos: caller.roles.highest.position,
          botHighestRolePos: botMember.roles.highest.position,
          guildOwnerId: guild.ownerId,
          rolePosition: role.position,
          roleManaged: role.managed,
          isEveryone: role.id === guild.id
        });
        if (!roleCheck.allowed) {
          return fail('Role Hierarchy Blocked', roleCheck.reason || 'Cannot modify that role.');
        }

        if (sub === 'add') {
          await target.roles.add(role, `Added by ${caller.user.username}`);
        } else {
          await target.roles.remove(role, `Removed by ${caller.user.username}`);
        }

        const modCase = bridge.isConnected()
          ? (
              await bridge.expansionOp({
                action: 'mod_record',
                guildId: guild.id,
                modAction: sub === 'add' ? 'role_add' : 'role_remove',
                targetId: target.id,
                targetTag: target.user.username,
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                reason: `${sub === 'add' ? 'Added' : 'Removed'} role ${role.name}`
              })
            ).modCase
          : null;

        const dmOutcome = dmService
          ? await dmService.sendImmediateDm({
              target: target.user,
              userId: target.id,
              guildId: guild.id,
              category: 'moderation',
              eventType: 'mod_role_change',
              mandatory: false,
              payload: {
                guildName: guild.name,
                roleName: role.name,
                operation: sub === 'add' ? 'added' : 'removed',
                moderatorId: caller.id,
                moderatorTag: caller.user.username,
                occurredAt: new Date().toISOString()
              }
            })
          : null;

        const embed = buildModEmbed(
          sub === 'add' ? 'Role Added' : 'Role Removed',
          `${sub === 'add' ? 'Added' : 'Removed'} **${role.name}** (<@&${role.id}>) ${
            sub === 'add' ? 'to' : 'from'
          } <@${target.id}>.`,
          modCase,
          brand
        );
        if (dmOutcome) {
          embed.addFields({
            name: 'Target DM',
            value: describeDmOutcomeForModerator(dmOutcome),
            inline: true
          });
        }
        await responder.send({ embeds: [embed], ephemeral: true });
        void dispatchModLog(guild, bridge, embed);
        return true;
      }

      case 'mod': {
        const sub = args[0]?.toLowerCase();
        if (!sub) {
          return fail(
            'Moderation Commands',
            'Available: `$purge`, `$slowmode`, `$lock`, `$unlock`, `$warn`, `$warnings`, `$clearwarnings`, `$timeout`, `$untimeout`, `$kick`, `$ban`, `$unban`, `$modlogs`, `$role add`, `$role remove`.'
          );
        }
        return executeModerationCommand(sub, args.slice(1), rawArgs, ctx, responder);
      }

      default:
        return false;
    }
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Moderation Failed', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleModerationPrefixCommand(
  message: Message,
  cmd: string,
  rawArgs: string,
  deps: { config: SonoraConfig; bridge: ExpansionBridgeCaller; dmService?: DmNotificationService },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const botMember =
    message.guild.members.me ?? (await message.guild.members.fetchMe().catch(() => null));
  if (!botMember) return false;

  const args = tokenizeCommandArgs(rawArgs);
  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;

  return executeModerationCommand(
    cmd,
    args,
    rawArgs,
    {
      guild: message.guild,
      caller: message.member,
      botMember,
      channel,
      config: deps.config,
      bridge: deps.bridge,
      dmService: deps.dmService,
      brand
    },
    {
      send: async (payload) => message.reply({ embeds: payload.embeds })
    }
  );
}

export async function handleModerationSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: { config: SonoraConfig; bridge: ExpansionBridgeCaller; dmService?: DmNotificationService },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);
  const botMember =
    interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());

  let mappedCmd = interaction.commandName;
  const args: string[] = [];

  if (interaction.commandName === 'nick') {
    const user = interaction.options.getUser('user');
    const nickname = interaction.options.getString('nickname');
    if (user) args.push(user.id);
    if (nickname) args.push(nickname);
  } else if (interaction.commandName === 'nickreset') {
    const user = interaction.options.getUser('user');
    if (user) args.push(user.id);
  } else {
    const sub = interaction.options.getSubcommand(true);
    mappedCmd = sub;

    const user = interaction.options.getUser('user');
    const userIdStr = interaction.options.getString('userid');
    const ch = interaction.options.getChannel('channel');
    const role = interaction.options.getRole('role');
    const amount = interaction.options.getInteger('amount');
    const seconds = interaction.options.getInteger('seconds');
    const duration = interaction.options.getString('duration');
    const filter = interaction.options.getString('filter');
    const reason = interaction.options.getString('reason');

    if (sub === 'purge') {
      if (filter && filter !== 'all') {
        args.push(filter);
        if (filter === 'user' && user) args.push(user.id);
      }
      args.push(String(amount ?? 10));
    } else if (sub === 'slowmode') {
      args.push(String(seconds ?? 0));
    } else if (sub === 'lock' || sub === 'unlock') {
      if (ch) args.push(ch.id);
    } else if (sub === 'timeout') {
      if (user) args.push(user.id);
      if (duration) args.push(duration);
      if (reason) args.push(reason);
    } else if (sub === 'unban') {
      if (userIdStr) args.push(userIdStr);
      if (reason) args.push(reason);
    } else if (sub === 'role_add' || sub === 'role_remove') {
      mappedCmd = 'role';
      args.push(sub === 'role_add' ? 'add' : 'remove');
      if (user) args.push(user.id);
      if (role) args.push(role.id);
    } else if (sub === 'ban') {
      if (user) args.push(user.id);
      if (duration) args.push(duration);
      if (reason) args.push(reason);
    } else {
      if (user) args.push(user.id);
      if (reason) args.push(reason);
    }
  }

  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  await executeModerationCommand(
    mappedCmd,
    args,
    args.join(' '),
    {
      guild: interaction.guild,
      caller,
      botMember,
      channel,
      config: deps.config,
      bridge: deps.bridge,
      dmService: deps.dmService,
      brand
    },
    {
      send: async (payload) => {
        const opts = {
          embeds: payload.embeds,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        };
        if (interaction.replied || interaction.deferred) {
          return interaction.followUp(opts);
        }
        return interaction.reply(opts);
      }
    }
  );
}
