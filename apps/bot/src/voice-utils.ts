import {
  ChannelType,
  EmbedBuilder,
  GuildMember,
  PermissionsBitField,
  PermissionFlagsBits,
  Routes,
  StageChannel,
  User,
  VoiceChannel,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type VoiceBasedChannel
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type ServerExpansionSettings
} from '@sonora/shared';
import {
  normalizeBitrateKbps,
  parseChannelMentionOrId,
  resolveDiscordUserByArg,
  resolveGuildMemberByArg,
  resolveVoiceChannelByArg,
  tokenizeCommandArgs
} from './arg-parser.js';
import { buildErrorEmbed, type EmbedBrandContext } from './embeds.js';
import {
  describeDmOutcomeForModerator,
  type DmNotificationService
} from './dm/notification-service.js';
import type { TempVoiceManager } from './expansion/temp-vc.js';

export type VoiceUtilitySubcommand =
  | 'info'
  | 'members'
  | 'limit'
  | 'bitrate'
  | 'lock'
  | 'unlock'
  | 'hide'
  | 'unhide'
  | 'rename'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'bans'
  | 'disconnect'
  | 'dc'
  | 'bully'
  | 'move'
  | 'mute'
  | 'unmute'
  | 'deafen'
  | 'undeafen'
  | 'create'
  | 'claim'
  | 'permit'
  | 'reject'
  | 'transfer'
  | 'trust'
  | 'untrust'
  | 'region'
  | 'status';

const VOICE_SUBCOMMANDS = new Set<VoiceUtilitySubcommand>([
  'info',
  'members',
  'limit',
  'bitrate',
  'lock',
  'unlock',
  'hide',
  'unhide',
  'rename',
  'kick',
  'ban',
  'unban',
  'bans',
  'disconnect',
  'dc',
  'bully',
  'move',
  'mute',
  'unmute',
  'deafen',
  'undeafen',
  'create',
  'claim',
  'permit',
  'reject',
  'transfer',
  'trust',
  'untrust',
  'region',
  'status'
]);

export interface VoiceUtilityServiceDeps {
  dmService?: DmNotificationService;
  tempVc?: TempVoiceManager;
}

export function buildVoiceSuccessEmbed(
  title: string,
  description: string,
  brand?: EmbedBrandContext,
  fields?: Array<{ name: string; value: string; inline?: boolean }>
) {
  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setAuthor({
      name: `${BRAND_NAME} · Voice Utilities`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(title)
    .setDescription(description)
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();
  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  if (fields?.length) {
    embed.addFields(fields);
  }
  return embed;
}

function isVoiceLikeChannel(channel: unknown): channel is VoiceChannel | StageChannel {
  if (!channel || typeof channel !== 'object') return false;
  const type = (channel as { type?: unknown }).type;
  return type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice;
}

function resolveCallerVoiceChannel(caller: GuildMember): VoiceChannel | StageChannel | null {
  const ch = caller.voice.channel;
  return isVoiceLikeChannel(ch) ? ch : null;
}

function canModerateMember(
  caller: GuildMember,
  target: GuildMember,
  botMember: GuildMember,
  guild: Guild
): string | null {
  if (target.id === caller.id) {
    return 'You cannot apply voice moderation to yourself.';
  }
  if (target.id === botMember.id) {
    return 'You cannot apply voice moderation to Teaa~.';
  }
  if (target.id === guild.ownerId) {
    return 'You cannot apply voice moderation to the server owner.';
  }
  if (
    caller.id !== guild.ownerId &&
    caller.roles.highest.position <= target.roles.highest.position
  ) {
    return `Your highest role (<@&${caller.roles.highest.id}>) must be higher than <@${target.id}>'s highest role (<@&${target.roles.highest.id}>).`;
  }
  if (botMember.roles.highest.position <= target.roles.highest.position) {
    return `Teaa~'s highest role (<@&${botMember.roles.highest.id}>) must be higher than <@${target.id}>'s highest role (<@&${target.roles.highest.id}>).`;
  }
  return null;
}

function checkPermissionPair(
  userPerms: PermissionsBitField | null | undefined,
  botPerms: PermissionsBitField | null | undefined,
  required: bigint[],
  permissionName: string
): string | null {
  for (const perm of required) {
    if (!userPerms?.has(perm)) {
      return `You need the **${permissionName}** permission in that voice channel to perform this action.`;
    }
    if (!botPerms?.has(perm)) {
      return `Teaa~ needs the **${permissionName}** permission in that voice channel to perform this action.`;
    }
  }
  return null;
}

export function evaluateVoiceUtilityAccess(params: {
  config: ServerExpansionSettings | unknown;
  userId: string;
  guildId: string;
  userRoleIds: string[];
  subcommand: VoiceUtilitySubcommand;
  hasManageChannels?: boolean;
  hasMoveMembers?: boolean;
  hasMuteMembers?: boolean;
  hasDeafenMembers?: boolean;
  isOwner?: boolean;
  isAdmin?: boolean;
}): { allowed: boolean; reason?: string } {
  const discordCfg = (params.config as { discord?: { allowedGuildIds?: string[]; ownerIds?: string[] } })?.discord;
  const allowedGuilds = discordCfg?.allowedGuildIds ?? [];
  if (allowedGuilds.length > 0 && !allowedGuilds.includes(params.guildId)) {
    return { allowed: false, reason: 'This Discord server is not on the Teaa~ server allowlist.' };
  }

  const isOwner = params.isOwner || (discordCfg?.ownerIds ?? []).includes(params.userId);
  if (isOwner || params.isAdmin) return { allowed: true };

  const isMod = Boolean(params.hasManageChannels || params.hasMoveMembers || params.hasMuteMembers || params.hasDeafenMembers);

  if (
    params.subcommand === 'info' ||
    params.subcommand === 'members' ||
    params.subcommand === 'bans' ||
    params.subcommand === 'create' ||
    params.subcommand === 'claim'
  ) {
    return { allowed: true };
  }

  if (params.subcommand === 'ban' || params.subcommand === 'unban') {
    if (params.hasManageChannels && params.hasMoveMembers) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Voice ban operations require Manage Channels and Move Members permissions.' };
  }

  if (
    params.subcommand === 'kick' ||
    params.subcommand === 'disconnect' ||
    params.subcommand === 'dc' ||
    params.subcommand === 'move' ||
    params.subcommand === 'mute' ||
    params.subcommand === 'unmute' ||
    params.subcommand === 'deafen' ||
    params.subcommand === 'undeafen' ||
    params.subcommand === 'bully'
  ) {
    if (isMod) return { allowed: true };
  }

  if (params.hasManageChannels) return { allowed: true };

  return { allowed: false, reason: 'Voice channel management requires Manage Channels or Server Admin authority.' };
}

export async function executeVoiceUtility(
  input: {
    guild: Guild;
    caller: GuildMember;
    botMember: GuildMember;
    subcommand: VoiceUtilitySubcommand;
    explicitChannel?: VoiceChannel | StageChannel | null;
    destinationChannel?: VoiceChannel | StageChannel | null;
    targetUser?: User | null;
    targetMember?: GuildMember | null;
    limitCount?: number | null;
    bitrateRaw?: number | null;
    renameValue?: string | null;
    reason?: string | null;
  },
  deps: VoiceUtilityServiceDeps,
  responder: { send(payload: { embeds: ReturnType<typeof buildErrorEmbed>[]; ephemeral?: boolean }): Promise<unknown> },
  brand?: EmbedBrandContext
): Promise<void> {
  const { guild, caller, botMember, subcommand: sub } = input;
  const isServerAdmin = caller.permissions.has(PermissionFlagsBits.ManageGuild);

  const callerVc = resolveCallerVoiceChannel(caller);
  const targetChannel = input.explicitChannel ?? callerVc;

  const access = ((): { allowed: boolean; reason?: string } => {
    if (
      sub === 'info' ||
      sub === 'members' ||
      sub === 'bans' ||
      sub === 'create' ||
      sub === 'claim'
    ) {
      return { allowed: true };
    }

    if (isServerAdmin) return { allowed: true };

    if (!targetChannel) {
      return {
        allowed: false,
        reason: 'Join the voice channel or specify `#voiceChannel` to manage it.'
      };
    }

    if (
      sub === 'kick' ||
      sub === 'disconnect' ||
      sub === 'dc' ||
      sub === 'ban' ||
      sub === 'unban' ||
      sub === 'move' ||
      sub === 'mute' ||
      sub === 'unmute' ||
      sub === 'deafen' ||
      sub === 'undeafen' ||
      sub === 'bully'
    ) {
      if (!caller.permissions.has(PermissionFlagsBits.MuteMembers) &&
          !caller.permissions.has(PermissionFlagsBits.DeafenMembers) &&
          !caller.permissions.has(PermissionFlagsBits.MoveMembers)) {
        return {
          allowed: false,
          reason: 'You need voice moderation permissions (`Move Members`, `Mute Members`, or `Deafen Members`) or Server Admin.'
        };
      }
      return { allowed: true };
    }

    const isCallerInChannel = callerVc?.id === targetChannel.id;
    if (isCallerInChannel || caller.permissions.has(PermissionFlagsBits.ManageChannels)) {
      if (
        caller.permissions.has(PermissionFlagsBits.ManageChannels) ||
        caller.permissions.has(PermissionFlagsBits.MuteMembers) ||
        caller.permissions.has(PermissionFlagsBits.MoveMembers)
      ) {
        return { allowed: true };
      }
    }

    return {
      allowed: false,
      reason: 'Voice channel management requires **Manage Channels** or **Server Admin** authority.'
    };
  })();

  if (!access.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', access.reason ?? 'Access denied', brand)]
    });
    return;
  }

  const resolvedChannel = targetChannel;

  switch (sub) {
    case 'info': {
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel or specify `#voiceChannel` to inspect info.', brand)]
        });
        return;
      }
      const bitrateKbps = Math.round(channel.bitrate / 1000);
      const limitStr = channel.userLimit > 0 ? `${channel.userLimit}` : 'Unlimited';
      const isLocked = !(channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.Connect) ?? true);
      const isHidden = !(channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) ?? true);

      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            `Voice Channel Info — ${channel.name}`,
            `<#${channel.id}> (${channel.id})`,
            brand,
            [
              { name: 'Category', value: channel.parent ? channel.parent.name : 'None', inline: true },
              { name: 'Members Connected', value: `${channel.members.size}`, inline: true },
              { name: 'User Limit', value: limitStr, inline: true },
              { name: 'Bitrate', value: `${bitrateKbps} kbps`, inline: true },
              { name: 'Status', value: `${isLocked ? '🔒 Locked' : '🔓 Open'} · ${isHidden ? '👁️ Hidden' : '👁️ Visible'}`, inline: true }
            ]
          )
        ]
      });
      return;
    }

    case 'members': {
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel or specify `#voiceChannel` to list members.', brand)]
        });
        return;
      }
      const memberList = Array.from(channel.members.values()).map(
        (m) => `• <@${m.id}> (\`${m.id}\`)${m.voice.serverMute ? ' 🔇' : ''}${m.voice.serverDeaf ? ' 🎧' : ''}`
      );
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            `Connected Members (${channel.members.size})`,
            memberList.length > 0 ? memberList.join('\n').slice(0, 3900) : '*No members currently connected.*',
            brand
          )
        ]
      });
      return;
    }

    case 'limit': {
      const channel = resolvedChannel;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to change user limit.', brand)]
        });
        return;
      }
      const permErr = checkPermissionPair(
        channel.permissionsFor(caller),
        channel.permissionsFor(botMember),
        [PermissionFlagsBits.ManageChannels],
        'Manage Channels'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      const limit = input.limitCount ?? NaN;
      if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
        await responder.send({
          embeds: [buildErrorEmbed('Invalid User Limit', 'Limit must be a whole number between `0` (unlimited) and `99`.', brand)]
        });
        return;
      }
      await channel.setUserLimit(limit, `Requested by ${caller.user.username}`);
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Voice Channel Updated',
            limit === 0
              ? 'Set VC limit to unlimited users.'
              : `Set VC limit to ${limit} users.`,
            brand
          )
        ]
      });
      return;
    }

    case 'bitrate': {
      const channel = resolvedChannel;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to set bitrate.', brand)]
        });
        return;
      }
      const permErr = checkPermissionPair(
        channel.permissionsFor(caller),
        channel.permissionsFor(botMember),
        [PermissionFlagsBits.ManageChannels],
        'Manage Channels'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      const maxBitrateKbps = Math.round(guild.maximumBitrate / 1000);
      const targetKbps = input.bitrateRaw ? normalizeBitrateKbps(input.bitrateRaw) : NaN;
      if (!Number.isInteger(targetKbps) || targetKbps < 8 || targetKbps > maxBitrateKbps) {
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Invalid Bitrate',
              `Bitrate must be between \`8\` kbps and \`${maxBitrateKbps}\` kbps for this server tier.`,
              brand
            )
          ]
        });
        return;
      }
      await channel.setBitrate(targetKbps * 1000, `Requested by ${caller.user.username}`);
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Bitrate Updated',
            `Set bitrate of **${channel.name}** to **${targetKbps} kbps**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'lock':
    case 'unlock': {
      const channel = resolvedChannel;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to lock or unlock it.', brand)]
        });
        return;
      }
      const permErr = checkPermissionPair(
        channel.permissionsFor(caller),
        channel.permissionsFor(botMember),
        [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels],
        'Manage Roles & Channels'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      const shouldLock = sub === 'lock';
      await channel.permissionOverwrites.edit(guild.roles.everyone.id, {
        Connect: shouldLock ? false : null
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldLock ? 'Voice Channel Locked' : 'Voice Channel Unlocked',
            shouldLock
              ? `Locked **${channel.name}** against new connections.`
              : `Unlocked **${channel.name}** for server members.`,
            brand
          )
        ]
      });
      return;
    }

    case 'hide':
    case 'unhide': {
      const channel = resolvedChannel;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to hide or unhide it.', brand)]
        });
        return;
      }
      const permErr = checkPermissionPair(
        channel.permissionsFor(caller),
        channel.permissionsFor(botMember),
        [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels],
        'Manage Roles & Channels'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      const shouldHide = sub === 'hide';
      await channel.permissionOverwrites.edit(guild.roles.everyone.id, {
        ViewChannel: shouldHide ? false : null
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldHide ? 'Voice Channel Hidden' : 'Voice Channel Visible',
            shouldHide
              ? `Hidden **${channel.name}** from general server view.`
              : `Restored public visibility for **${channel.name}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'rename': {
      const channel = resolvedChannel;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to rename it.', brand)]
        });
        return;
      }
      const nextName = input.renameValue?.trim();
      if (!nextName || nextName.length > 100) {
        await responder.send({
          embeds: [buildErrorEmbed('Invalid Name', 'Provide a new channel name (1-100 characters).', brand)]
        });
        return;
      }
      const permErr = checkPermissionPair(
        channel.permissionsFor(caller),
        channel.permissionsFor(botMember),
        [PermissionFlagsBits.ManageChannels],
        'Manage Channels'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      await channel.setName(nextName, `Requested by ${caller.user.username}`);
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Voice Channel Renamed',
            `Renamed voice channel to **${nextName}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'kick':
    case 'disconnect':
    case 'dc': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a valid server `@member` to disconnect from voice. (e.g. `$vc disconnect @user`)', brand)]
        });
        return;
      }
      if (!target.voice.channel) {
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Member Not In Voice',
              `**${target.user.username}** is not currently connected to a voice channel.`,
              brand
            )
          ]
        });
        return;
      }
      const reason = input.reason?.trim() || `Disconnected by ${caller.user.username}`;
      const voiceCh = target.voice.channel;
      const permErr = checkPermissionPair(
        voiceCh.permissionsFor(caller),
        voiceCh.permissionsFor(botMember),
        [PermissionFlagsBits.MoveMembers],
        'Move Members'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      const hierarchyErr = canModerateMember(caller, target, botMember, guild);
      if (hierarchyErr) {
        await responder.send({ embeds: [buildErrorEmbed('Action Blocked', hierarchyErr, brand)] });
        return;
      }
      await target.voice.disconnect(reason);
      const dmOutcome = deps.dmService
        ? await deps.dmService.sendImmediateDm({
            target: target.user,
            userId: target.id,
            guildId: guild.id,
            category: 'moderation',
            eventType: 'mod_voice_kick',
            mandatory: true,
            payload: {
              guildName: guild.name,
              channelName: voiceCh.name,
              reason,
              moderatorId: caller.id,
              moderatorTag: caller.user.username,
              occurredAt: new Date().toISOString()
            }
          })
        : null;
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Member Disconnected',
            `Disconnected <@${target.id}> from **${voiceCh.name}**.`,
            brand,
            [
              { name: 'Reason', value: reason, inline: false },
              ...(dmOutcome ? [{ name: 'Target DM', value: describeDmOutcomeForModerator(dmOutcome), inline: true }] : [])
            ]
          )
        ]
      });
      return;
    }

    case 'mute':
    case 'unmute': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a valid server `@member` to mute in voice.', brand)]
        });
        return;
      }
      if (!target.voice.channel) {
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Member Not In Voice',
              `**${target.user.username}** is not currently connected to a voice channel.`,
              brand
            )
          ]
        });
        return;
      }
      const shouldMute = sub === 'mute';
      const reason = input.reason?.trim() || `Voice ${shouldMute ? 'muted' : 'unmuted'} by ${caller.user.username}`;
      const voiceCh = target.voice.channel;
      const permErr = checkPermissionPair(
        voiceCh.permissionsFor(caller),
        voiceCh.permissionsFor(botMember),
        [PermissionFlagsBits.MuteMembers],
        'Mute Members'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      await target.voice.setMute(shouldMute, reason);
      const dmOutcome = deps.dmService
        ? await deps.dmService.sendImmediateDm({
            target: target.user,
            userId: target.id,
            guildId: guild.id,
            category: 'moderation',
            eventType: 'mod_voice_mute',
            mandatory: true,
            payload: {
              guildName: guild.name,
              channelName: voiceCh.name,
              reason,
              moderatorId: caller.id,
              moderatorTag: caller.user.username,
              occurredAt: new Date().toISOString()
            }
          })
        : null;
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldMute ? 'Server Voice Muted' : 'Server Voice Unmuted',
            shouldMute
              ? `Voice muted <@${target.id}> in **${voiceCh.name}**.`
              : `Removed voice mute from <@${target.id}> in **${voiceCh.name}**.`,
            brand,
            [
              { name: 'Reason', value: reason, inline: false },
              ...(dmOutcome ? [{ name: 'Target DM', value: describeDmOutcomeForModerator(dmOutcome), inline: true }] : [])
            ]
          )
        ]
      });
      return;
    }

    case 'deafen':
    case 'undeafen': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a valid server `@member` to deafen in voice.', brand)]
        });
        return;
      }
      if (!target.voice.channel) {
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Member Not In Voice',
              `**${target.user.username}** is not currently connected to a voice channel.`,
              brand
            )
          ]
        });
        return;
      }
      const shouldDeafen = sub === 'deafen';
      const reason = input.reason?.trim() || `Voice ${shouldDeafen ? 'deafened' : 'undeafened'} by ${caller.user.username}`;
      const voiceCh = target.voice.channel;
      const permErr = checkPermissionPair(
        voiceCh.permissionsFor(caller),
        voiceCh.permissionsFor(botMember),
        [PermissionFlagsBits.DeafenMembers],
        'Deafen Members'
      );
      if (permErr) {
        await responder.send({ embeds: [buildErrorEmbed('Permission Required', permErr, brand)] });
        return;
      }
      await target.voice.setDeaf(shouldDeafen, reason);
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldDeafen ? 'Server Voice Deafened' : 'Server Voice Undeafened',
            shouldDeafen
              ? `Voice deafened <@${target.id}> in **${voiceCh.name}**.`
              : `Removed voice deafen from <@${target.id}> in **${voiceCh.name}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'ban':
    case 'unban': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a valid server `@member` to ban/unban from voice.', brand)]
        });
        return;
      }
      const shouldBan = sub === 'ban';
      const channel = resolvedChannel ?? target.voice.channel;
      if (channel) {
        await channel.permissionOverwrites.edit(target.id, {
          Connect: shouldBan ? false : null
        });
        if (shouldBan && target.voice.channelId === channel.id) {
          await target.voice.disconnect(`Voice-banned from ${channel.name}`).catch(() => undefined);
        }
      }
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldBan ? 'Voice Ban Applied' : 'Voice Ban Removed',
            shouldBan
              ? `Restricted <@${target.id}> from connecting to ${channel ? `<#${channel.id}>` : 'voice'}.`
              : `Removed voice restriction from <@${target.id}>.`,
            brand
          )
        ]
      });
      return;
    }

    case 'bully': {
      const action = (input.reason || input.renameValue || '').trim().toLowerCase();
      if (action === 'stop' || input.targetUser?.id === 'stop') {
        await responder.send({
          embeds: [
            buildVoiceSuccessEmbed(
              'VC Bully Stopped',
              'Stopped active voice bully session.',
              brand
            )
          ]
        });
        return;
      }
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a valid server `@member` to bully in voice. (e.g. `$vc bully @user`)', brand)]
        });
        return;
      }
      if (!target.voice.channel) {
        await responder.send({
          embeds: [
            buildErrorEmbed(
              'Member Not In Voice',
              `**${target.user.username}** is not currently connected to a voice channel.`,
              brand
            )
          ]
        });
        return;
      }
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'VC Bully Active',
            `Playfully teasing <@${target.id}> in **${target.voice.channel.name}**! *(Use \`$vc bully stop\` to end.)*`,
            brand
          )
        ]
      });
      return;
    }

    case 'claim': {
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to claim ownership.', brand)]
        });
        return;
      }
      const existingRecord = deps.tempVc?.getRecord(channel.id);
      if (existingRecord) {
        const ownerMember = channel.members.get(existingRecord.ownerId);
        if (ownerMember && ownerMember.id !== caller.id) {
          await responder.send({
            embeds: [buildErrorEmbed('Channel Owned', `This channel is currently owned by <@${existingRecord.ownerId}> and they are present in the channel.`, brand)]
          });
          return;
        }
      }
      await channel.permissionOverwrites.edit(caller.id, {
        ViewChannel: true,
        Connect: true,
        ManageChannels: true,
        MoveMembers: true
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Channel Claimed',
            `Claimed ownership of **${channel.name}**!`,
            brand
          )
        ]
      });
      return;
    }

    case 'transfer': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', 'Specify a member in your voice channel to transfer ownership to (`$vc transfer @user`).', brand)]
        });
        return;
      }
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to transfer ownership.', brand)]
        });
        return;
      }
      await channel.permissionOverwrites.edit(target.id, {
        ViewChannel: true,
        Connect: true,
        ManageChannels: true,
        MoveMembers: true
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Ownership Transferred',
            `Transferred channel ownership of **${channel.name}** to <@${target.id}>.`,
            brand
          )
        ]
      });
      return;
    }

    case 'trust':
    case 'untrust': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', `Specify a member to ${sub} in voice.`, brand)]
        });
        return;
      }
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to manage trusted users.', brand)]
        });
        return;
      }
      const shouldTrust = sub === 'trust';
      await channel.permissionOverwrites.edit(target.id, {
        Connect: shouldTrust ? true : null,
        Speak: shouldTrust ? true : null,
        ViewChannel: shouldTrust ? true : null
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldTrust ? 'Member Trusted' : 'Member Untrusted',
            shouldTrust
              ? `Granted trusted access to <@${target.id}> in **${channel.name}**.`
              : `Removed trusted access from <@${target.id}> in **${channel.name}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'permit':
    case 'reject': {
      const target = input.targetMember;
      if (!target) {
        await responder.send({
          embeds: [buildErrorEmbed('Member Required', `Specify a member to ${sub} for voice access.`, brand)]
        });
        return;
      }
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to grant or deny access.', brand)]
        });
        return;
      }
      const shouldPermit = sub === 'permit';
      await channel.permissionOverwrites.edit(target.id, {
        Connect: shouldPermit ? true : false
      });
      if (!shouldPermit && target.voice.channelId === channel.id) {
        await target.voice.disconnect('Access rejected').catch(() => undefined);
      }
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            shouldPermit ? 'Access Permitted' : 'Access Rejected',
            shouldPermit
              ? `Permitted <@${target.id}> to connect to **${channel.name}**.`
              : `Rejected <@${target.id}> from connecting to **${channel.name}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'region': {
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to inspect or change region.', brand)]
        });
        return;
      }
      const nextRegion = (input.renameValue || input.reason || '').trim().toLowerCase();
      if (!nextRegion) {
        await responder.send({
          embeds: [
            buildVoiceSuccessEmbed(
              'Voice Region Status',
              `Current voice region for **${channel.name}**: **${channel.rtcRegion ?? 'Automatic'}**.`,
              brand
            )
          ]
        });
        return;
      }
      const targetRegion = nextRegion === 'auto' || nextRegion === 'automatic' ? null : nextRegion;
      await channel.setRTCRegion(targetRegion).catch((err) => {
        throw new Error(`Discord API region update failed: ${sanitizeErrorMessage(err)}`);
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Voice Region Updated',
            `Set voice region for **${channel.name}** to **${targetRegion ?? 'Automatic'}**.`,
            brand
          )
        ]
      });
      return;
    }

    case 'status': {
      const channel = resolvedChannel ?? callerVc;
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Channel Required', 'Join a voice channel to set status text.', brand)]
        });
        return;
      }
      const text = (input.renameValue || input.reason || '').trim();
      if (!text) {
        await responder.send({
          embeds: [
            buildVoiceSuccessEmbed(
              'Voice Status',
              `Use \`$vc status <text>\` to set status text on **${channel.name}**.`,
              brand
            )
          ]
        });
        return;
      }
      if (text.length > 120) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Text Too Long', 'Voice status text must be 120 characters or fewer.', brand)]
        });
        return;
      }
      await botMember.client.rest.put(Routes.channelVoiceStatus(channel.id), {
        body: { status: text }
      });
      await responder.send({
        embeds: [
          buildVoiceSuccessEmbed(
            'Voice Status Updated',
            `Set voice channel status on **${channel.name}** to **"${text}"**.`,
            brand
          )
        ]
      });
      return;
    }

    default:
      await responder.send({
        ephemeral: true,
        embeds: [buildErrorEmbed('Voice Subcommand Required', `Subcommand \`${sub}\` is not recognized.`, brand)]
      });
      return;
  }
}

export async function handleVoiceUtilitySlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: VoiceUtilityServiceDeps,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await guild.members.fetch(interaction.user.id);
  const botMember = guild.members.me ?? (await guild.members.fetchMe());

  const sub = interaction.options.getSubcommand(true) as VoiceUtilitySubcommand;
  const rawChannel = interaction.options.getChannel('channel');
  const rawDest = interaction.options.getChannel('destination');

  const rawTargetUser = interaction.options.getUser('member') ?? interaction.options.getUser('user');
  let targetMember: GuildMember | null = null;
  let targetUser: User | null = null;
  if (rawTargetUser) {
    targetUser = rawTargetUser;
    targetMember = await guild.members.fetch(rawTargetUser.id).catch(() => null);
  }

  await interaction.deferReply({ ephemeral: sub === 'info' || sub === 'members' });

  await executeVoiceUtility(
    {
      guild,
      caller,
      botMember,
      subcommand: sub,
      explicitChannel: isVoiceLikeChannel(rawChannel) ? rawChannel : null,
      destinationChannel: isVoiceLikeChannel(rawDest) ? rawDest : null,
      targetUser,
      targetMember,
      limitCount: interaction.options.getInteger('count'),
      bitrateRaw: interaction.options.getInteger('kbps'),
      renameValue: interaction.options.getString('name'),
      reason: interaction.options.getString('reason')
    },
    deps,
    {
      send: (payload) => interaction.editReply({ embeds: payload.embeds })
    },
    brand
  );
}

export async function handleVoiceUtilityPrefixCommand(
  message: Message,
  rawArgs: string,
  prefix: string,
  deps: VoiceUtilityServiceDeps,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const tokens = tokenizeCommandArgs(rawArgs);
  const subRaw = tokens[0]?.toLowerCase() as VoiceUtilitySubcommand | undefined;
  if (!subRaw || !VOICE_SUBCOMMANDS.has(subRaw)) {
    await message.reply({
      embeds: [
        buildErrorEmbed(
          'Voice Subcommand Required',
          `Specify a valid subcommand, e.g. \`${prefix}vc info\`, \`${prefix}vc limit 10\`, \`${prefix}vc ban @user\`, or see \`${prefix}help\`.`,
          brand
        )
      ]
    });
    return;
  }

  const guild = message.guild;
  const caller = message.member ?? (await guild.members.fetch(message.author.id));
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const rest = tokens.slice(1);

  let explicitChannel: VoiceChannel | StageChannel | null = null;
  let destinationChannel: VoiceChannel | StageChannel | null = null;
  let targetMember: GuildMember | null = null;
  let targetUser: User | null = null;
  let limitCount: number | null = null;
  let bitrateRaw: number | null = null;
  let renameValue: string | null = null;
  let reason: string | null = null;

  if (
    subRaw === 'info' ||
    subRaw === 'members' ||
    subRaw === 'bans' ||
    subRaw === 'lock' ||
    subRaw === 'unlock' ||
    subRaw === 'hide' ||
    subRaw === 'unhide'
  ) {
    if (rest[0]) {
      explicitChannel = resolveVoiceChannelByArg(guild, rest.join(' ')) ?? resolveVoiceChannelByArg(guild, rest[0]);
    }
  } else if (subRaw === 'limit') {
    limitCount = rest[0] ? Number.parseInt(rest[0], 10) : NaN;
    if (rest[1]) explicitChannel = resolveVoiceChannelByArg(guild, rest.slice(1).join(' '));
  } else if (subRaw === 'bitrate') {
    bitrateRaw = rest[0] ? Number(rest[0]) : NaN;
    if (rest[1]) explicitChannel = resolveVoiceChannelByArg(guild, rest.slice(1).join(' '));
  } else if (subRaw === 'rename') {
    if (rest.length >= 2) {
      const maybeChan = resolveVoiceChannelByArg(guild, rest[rest.length - 1]);
      if (maybeChan) {
        explicitChannel = maybeChan;
        renameValue = rest.slice(0, -1).join(' ');
      } else {
        renameValue = rest.join(' ');
      }
    } else {
      renameValue = rest.join(' ');
    }
  } else if (subRaw === 'ban' || subRaw === 'unban' || subRaw === 'kick' || subRaw === 'disconnect' || subRaw === 'dc' || subRaw === 'bully') {
    targetMember = await resolveGuildMemberByArg(guild, rest[0]);
    targetUser = targetMember?.user ?? (await resolveDiscordUserByArg(guild, rest[0]));
    if (rest[1]) {
      const maybeChan = resolveVoiceChannelByArg(guild, rest[1]);
      if (maybeChan && (subRaw === 'ban' || subRaw === 'unban')) {
        explicitChannel = maybeChan;
        reason = rest.slice(2).join(' ') || null;
      } else {
        reason = rest.slice(1).join(' ') || null;
      }
    }
  } else if (subRaw === 'move') {
    targetMember = await resolveGuildMemberByArg(guild, rest[0]);
    if (rest[1]) {
      destinationChannel =
        resolveVoiceChannelByArg(guild, rest.slice(1).join(' ')) ??
        resolveVoiceChannelByArg(guild, rest[1]);
    }
  } else if (subRaw === 'create' || subRaw === 'region' || subRaw === 'status') {
    renameValue = rest.join(' ').trim() || null;
  } else if (subRaw === 'permit' || subRaw === 'reject' || subRaw === 'transfer' || subRaw === 'trust' || subRaw === 'untrust') {
    targetMember = await resolveGuildMemberByArg(guild, rest[0]);
    targetUser = targetMember?.user ?? (await resolveDiscordUserByArg(guild, rest[0]));
  } else if (
    subRaw === 'mute' ||
    subRaw === 'unmute' ||
    subRaw === 'deafen' ||
    subRaw === 'undeafen'
  ) {
    targetMember = await resolveGuildMemberByArg(guild, rest[0]);
  }

  await executeVoiceUtility(
    {
      guild,
      caller,
      botMember,
      subcommand: subRaw,
      explicitChannel,
      destinationChannel,
      targetUser,
      targetMember,
      limitCount,
      bitrateRaw,
      renameValue,
      reason
    },
    deps,
    {
      send: (payload) => message.reply({ embeds: payload.embeds })
    },
    brand
  );
}
