import {
  ChannelType,
  Client,
  EmbedBuilder,
  Guild,
  GuildMember,
  PermissionFlagsBits,
  TextChannel,
  type CategoryChannel
} from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage } from '@sonora/shared';

export type ServerLogEventType =
  | 'message_delete'
  | 'message_edit'
  | 'member_join'
  | 'member_leave'
  | 'nickname_changes'
  | 'member_role_changes'
  | 'member_username_changes'
  | 'member_avatar_changes'
  | 'ban_logs'
  | 'unban_logs'
  | 'kick_logs'
  | 'timeout_logs'
  | 'warning_logs'
  | 'moderation_actions'
  | 'role_create_delete'
  | 'role_updates'
  | 'channel_create_delete'
  | 'channel_updates'
  | 'channel_permission_changes'
  | 'voice_join_leave'
  | 'voice_move'
  | 'voice_state_changes';

export interface ServerLogChannelSpec {
  eventType: ServerLogEventType;
  channelName: string;
  categoryName: string;
  description: string;
}

export const SERVER_LOG_CHANNEL_SPECS: ServerLogChannelSpec[] = [
  { eventType: 'message_delete', channelName: 'message-delete', categoryName: 'Message Logs', description: 'Deleted Discord messages, content & attachments' },
  { eventType: 'message_edit', channelName: 'message-edit', categoryName: 'Message Logs', description: 'Edited Discord messages with before & after content' },
  { eventType: 'member_join', channelName: 'member-join', categoryName: 'Member Logs', description: 'New member joins & account creation age' },
  { eventType: 'member_leave', channelName: 'member-leave', categoryName: 'Member Logs', description: 'Member leaves and server exits' },
  { eventType: 'nickname_changes', channelName: 'nickname-changes', categoryName: 'Member Logs', description: 'Server nickname changes & updates' },
  { eventType: 'member_role_changes', channelName: 'member-role-changes', categoryName: 'Member Logs', description: 'Roles assigned or removed from members' },
  { eventType: 'member_username_changes', channelName: 'member-username-changes', categoryName: 'Member Logs', description: 'Global Discord username / tag changes' },
  { eventType: 'member_avatar_changes', channelName: 'member-avatar-changes', categoryName: 'Member Logs', description: 'Global or server avatar updates' },
  { eventType: 'ban_logs', channelName: 'ban-logs', categoryName: 'Moderation Logs', description: 'Server member ban records & reasons' },
  { eventType: 'unban_logs', channelName: 'unban-logs', categoryName: 'Moderation Logs', description: 'Server member unban records' },
  { eventType: 'kick_logs', channelName: 'kick-logs', categoryName: 'Moderation Logs', description: 'Member kicks & executor attribution' },
  { eventType: 'timeout_logs', channelName: 'timeout-logs', categoryName: 'Moderation Logs', description: 'Temporary member timeouts & durations' },
  { eventType: 'warning_logs', channelName: 'warning-logs', categoryName: 'Moderation Logs', description: 'Formal warnings issued to members' },
  { eventType: 'moderation_actions', channelName: 'moderation-actions', categoryName: 'Moderation Logs', description: 'AutoMod & server moderation actions' },
  { eventType: 'role_create_delete', channelName: 'role-create-delete', categoryName: 'Role Logs', description: 'Created or deleted server roles' },
  { eventType: 'role_updates', channelName: 'role-updates', categoryName: 'Role Logs', description: 'Role name, color & permission changes' },
  { eventType: 'channel_create_delete', channelName: 'channel-create-delete', categoryName: 'Channel Logs', description: 'Created or deleted text/voice channels' },
  { eventType: 'channel_updates', channelName: 'channel-updates', categoryName: 'Channel Logs', description: 'Channel name, topic & setting updates' },
  { eventType: 'channel_permission_changes', channelName: 'channel-permission-changes', categoryName: 'Channel Logs', description: 'Channel permission overwrites & access edits' },
  { eventType: 'voice_join_leave', channelName: 'voice-join-leave', categoryName: 'Voice Logs', description: 'Voice channel joins & leaves' },
  { eventType: 'voice_move', channelName: 'voice-move', categoryName: 'Voice Logs', description: 'Voice channel transfers & moves' },
  { eventType: 'voice_state_changes', channelName: 'voice-state-changes', categoryName: 'Voice Logs', description: 'Mute, deafen & stage speaking transitions' }
];

export interface ServerLogs2SetupResult {
  ok: boolean;
  categoryId: string;
  createdChannels: Array<{ eventType: ServerLogEventType; channelId: string; channelName: string }>;
  reusedChannels: Array<{ eventType: ServerLogEventType; channelId: string; channelName: string }>;
  failedChannels: Array<{ eventType: ServerLogEventType; reason: string }>;
  error?: string;
}

/**
 * Idempotently creates the `TEAA~ SERVER LOGS` category and 21 individual logging channels
 * with private permissions (@everyone ViewChannel: false) and returns setup mapping result.
 */
export async function setupServerLogs2Categories(
  guild: Guild,
  existingMappings?: Record<string, string>
): Promise<ServerLogs2SetupResult> {
  const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  const botId = me?.id ?? guild.client.user?.id;

  if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      categoryId: '',
      createdChannels: [],
      reusedChannels: [],
      failedChannels: [],
      error: `${BRAND_NAME} requires Manage Channels permission to automatically configure Server Logs 2.0.`
    };
  }

  // Fetch all channels upfront so guild.channels.cache is 100% populated
  await guild.channels.fetch().catch(() => undefined);
  const channels = guild.channels.cache;

  const botOverwrites = botId
    ? [
        {
          id: guild.id, // @everyone role
          deny: [PermissionFlagsBits.ViewChannel] // Private by default
        },
        {
          id: botId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels
          ]
        }
      ]
    : [];

  // 1. Resolve or create TEAA~ SERVER LOGS category
  let category = channels.find(
    (c) => c.type === ChannelType.GuildCategory && c.name.toUpperCase() === 'TEAA~ SERVER LOGS'
  ) as CategoryChannel | undefined;

  if (!category) {
    category = (await guild.channels.create({
      name: 'TEAA~ SERVER LOGS',
      type: ChannelType.GuildCategory,
      permissionOverwrites: botOverwrites
    }).catch((err) => {
      console.warn(`[Teaa~ Logs 2.0] Failed to create category in ${guild.name}: ${sanitizeErrorMessage(err)}`);
      return undefined;
    })) as CategoryChannel | undefined;
  }

  if (!category) {
    return {
      ok: false,
      categoryId: '',
      createdChannels: [],
      reusedChannels: [],
      failedChannels: [],
      error: 'Failed to create TEAA~ SERVER LOGS category channel in Discord.'
    };
  }

  const createdChannels: Array<{ eventType: ServerLogEventType; channelId: string; channelName: string }> = [];
  const reusedChannels: Array<{ eventType: ServerLogEventType; channelId: string; channelName: string }> = [];
  const failedChannels: Array<{ eventType: ServerLogEventType; reason: string }> = [];

  // 2. Process all 22 channel specifications
  for (const spec of SERVER_LOG_CHANNEL_SPECS) {
    const existingId = existingMappings?.[spec.eventType];
    let channel = existingId ? (channels.get(existingId) ?? await guild.channels.fetch(existingId).catch(() => null)) : null;

    if (!channel) {
      channel = channels.find(
        (c) => c.type === ChannelType.GuildText && c.parentId === category!.id && c.name === spec.channelName
      ) ?? null;
    }

    if (channel && channel.type === ChannelType.GuildText) {
      if (botId) {
        await (channel as TextChannel).permissionOverwrites.edit(botId, {
          ViewChannel: true,
          SendMessages: true,
          EmbedLinks: true,
          ReadMessageHistory: true
        }).catch(() => null);
      }
      reusedChannels.push({ eventType: spec.eventType, channelId: channel.id, channelName: spec.channelName });
      continue;
    }

    // Create new channel inside TEAA~ SERVER LOGS category
    try {
      const created = await guild.channels.create({
        name: spec.channelName,
        type: ChannelType.GuildText,
        parent: category.id,
        topic: `Teaa~ Server Logs 2.0 · ${spec.categoryName}: ${spec.description}`,
        permissionOverwrites: botOverwrites
      });
      createdChannels.push({ eventType: spec.eventType, channelId: created.id, channelName: spec.channelName });
    } catch (err) {
      console.warn(`[Teaa~ Logs 2.0] Failed to create #${spec.channelName} in ${guild.name}: ${sanitizeErrorMessage(err)}`);
      failedChannels.push({ eventType: spec.eventType, reason: sanitizeErrorMessage(err) });
    }
  }

  return {
    ok: failedChannels.length === 0,
    categoryId: category.id,
    createdChannels,
    reusedChannels,
    failedChannels
  };
}

/**
 * Dispatches a Server Logs 2.0 event to its assigned channel using direct channel fetch.
 */
export async function dispatchServerLog2(params: {
  guild: Guild;
  channelId: string;
  title: string;
  description: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  color?: number;
  botAvatarUrl?: string;
}): Promise<boolean> {
  const { guild, channelId, title, description, fields, color, botAvatarUrl } = params;
  if (!channelId) return false;

  const channel = guild.channels.cache.get(channelId) ?? await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) {
    return false;
  }

  const me = guild.members.me;
  if (me) {
    const perms = (channel as TextChannel).permissionsFor(me);
    if (
      !perms?.has(PermissionFlagsBits.ViewChannel) ||
      !perms?.has(PermissionFlagsBits.SendMessages) ||
      !perms?.has(PermissionFlagsBits.EmbedLinks)
    ) {
      console.warn(`[Teaa~ Logs 2.0] Missing ViewChannel/SendMessages/EmbedLinks in #${channel.name} (${guild.id})`);
      return false;
    }
  }

  const embed = new EmbedBuilder()
    .setColor(color ?? 0xb9a1d6)
    .setAuthor({ name: `${BRAND_NAME} · Server Logs 2.0`, iconURL: botAvatarUrl })
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: botAvatarUrl })
    .setTimestamp();

  if (fields && fields.length > 0) {
    embed.addFields(fields);
  }

  await (channel as TextChannel).send({ embeds: [embed] }).catch((err) => {
    console.warn(`[Teaa~ Logs 2.0] Failed to send log embed to #${channel.name}: ${sanitizeErrorMessage(err)}`);
  });
  return true;
}
