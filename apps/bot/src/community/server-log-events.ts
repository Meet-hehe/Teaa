import {
  AuditLogEvent,
  ChannelType,
  GuildChannel,
  PermissionFlagsBits,
  Role,
  User,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type TextChannel
} from 'discord.js';
import { ServerLogDispatcher, type ServerLogCategory, type ServerLogSettingsRecord } from './community-service.js';
import type { CommunityPrefixRepo } from './prefix-community-handlers.js';
import { sanitizeErrorMessage } from '@sonora/shared';
import { SERVER_LOG_CHANNEL_SPECS } from '../server-logs-2.js';

const registeredClients = new WeakSet<Client>();

export interface CachedMessageSnapshot {
  guildId: string;
  channelId: string;
  authorId: string | null;
  authorTag: string | null;
  content: string;
  attachments: Array<{ name: string; url: string }>;
  embedCount: number;
  stickerNames: string[];
  cachedAt: number;
}

export class BoundedMessageCache {
  private readonly entries = new Map<string, CachedMessageSnapshot>();

  constructor(
    private readonly maxEntries = 5000,
    private readonly ttlMs = 6 * 60 * 60 * 1000
  ) {}

  set(messageId: string, snapshot: CachedMessageSnapshot): void {
    if (this.entries.has(messageId)) {
      this.entries.delete(messageId);
    }
    this.entries.set(messageId, snapshot);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }

  get(messageId: string, now = Date.now()): CachedMessageSnapshot | null {
    const entry = this.entries.get(messageId);
    if (!entry) return null;
    if (now - entry.cachedAt > this.ttlMs) {
      this.entries.delete(messageId);
      return null;
    }
    return entry;
  }

  get size(): number {
    return this.entries.size;
  }
}

export interface ServerLogDispatchContext {
  guild: Guild;
  category: ServerLogCategory;
  title: string;
  description: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  dedupeKey?: string;
  color?: number;
}

export async function fetchAuditLogAttribution(
  guild: Guild,
  actionType: AuditLogEvent,
  targetId?: string | null,
  maxAgeMs = 7000
): Promise<{ executor: User | null; reason: string | null }> {
  try {
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
      return { executor: null, reason: null };
    }

    const logs = await guild.fetchAuditLogs({ type: actionType, limit: 5 }).catch(() => null);
    if (!logs) return { executor: null, reason: null };

    const now = Date.now();
    for (const entry of logs.entries.values()) {
      if (now - entry.createdTimestamp > maxAgeMs) continue;
      if (targetId && entry.target && 'id' in entry.target && (entry.target as any).id !== targetId) continue;
      return {
        executor: (entry.executor as User | null) ?? null,
        reason: entry.reason ?? null
      };
    }
  } catch {
    // Fail silently without breaking logging
  }
  return { executor: null, reason: null };
}

export async function dispatchServerLog(
  dispatcher: ServerLogDispatcher,
  repo: Pick<CommunityPrefixRepo, 'getServerLogSettings'>,
  ctx: ServerLogDispatchContext
): Promise<boolean> {
  const raw = await Promise.resolve(repo.getServerLogSettings(ctx.guild.id));
  const settings: ServerLogSettingsRecord = {
    enabled: raw.enabled,
    defaultChannelId: raw.defaultChannelId,
    categories: raw.categories ?? {},
    channelOverrides: (raw as Partial<ServerLogSettingsRecord>).channelOverrides ?? {}
  };

  const mappedOrToken = dispatcher.shouldLog(settings, ctx.category, ctx.dedupeKey);
  if (!mappedOrToken) return false; // Disabled or deduplicated!

  let channel: TextChannel | null = null;

  // 1. Priority 1: Valid explicit per-event mapping in current guild
  const explicitChannelId = mappedOrToken !== 'RESOLVE_DISCOVERY' ? mappedOrToken : settings.channelOverrides[ctx.category];
  if (explicitChannelId) {
    const resolved = ctx.guild.channels.cache.get(explicitChannelId) ?? await ctx.guild.channels.fetch(explicitChannelId).catch(() => null);
    if (resolved && resolved.type === ChannelType.GuildText && (!resolved.guildId || resolved.guildId === ctx.guild.id)) {
      channel = resolved as TextChannel;
    }
  }

  // 2. Priority 2: Exact canonical channel-name discovery in current guild
  if (!channel && ctx.guild.channels?.cache) {
    const spec = SERVER_LOG_CHANNEL_SPECS.find((s) => s.eventType === ctx.category);
    if (spec) {
      const cacheObj = ctx.guild.channels.cache as any;
      const items = typeof cacheObj.values === 'function' ? Array.from(cacheObj.values()) : Array.isArray(cacheObj) ? cacheObj : [];
      const exactMatch = items.find(
        (c: any) => c && c.type === ChannelType.GuildText && c.name === spec.channelName
      );
      if (exactMatch && exactMatch.type === ChannelType.GuildText) {
        channel = exactMatch as TextChannel;
      }
    }
  }

  // 3. Priority 3: Fallback to settings.defaultChannelId if set
  if (!channel && settings.defaultChannelId) {
    const resolved = ctx.guild.channels.cache.get(settings.defaultChannelId) ?? await ctx.guild.channels.fetch(settings.defaultChannelId).catch(() => null);
    if (resolved && resolved.type === ChannelType.GuildText && (!resolved.guildId || resolved.guildId === ctx.guild.id)) {
      channel = resolved as TextChannel;
    }
  }

  // 4. Priority 4: Do not send to unrelated channels if no exact match or default channel exists
  if (!channel) {
    console.log(`[Teaa~ Logs 2.0] Event "${ctx.category}" in guild ${ctx.guild.id} skipped: no exact dedicated log channel mapped or found.`);
    return false;
  }

  const me = ctx.guild.members.me ?? await ctx.guild.members.fetchMe().catch(() => null);
  if (me) {
    const perms = channel.permissionsFor(me);
    if (
      !perms?.has(PermissionFlagsBits.ViewChannel) ||
      !perms?.has(PermissionFlagsBits.SendMessages) ||
      !perms?.has(PermissionFlagsBits.EmbedLinks)
    ) {
      console.warn(`[Teaa~ Logs 2.0] Missing ViewChannel/SendMessages/EmbedLinks in #${channel.name} (${ctx.guild.id}) for event "${ctx.category}".`);
      return false;
    }
  }

  const embed = dispatcher.buildLogEmbed(ctx.category, ctx.title, ctx.description, ctx.fields, ctx.color);
  await channel.send({ embeds: [embed] }).catch((err) => {
    console.warn(`[Teaa~ Logs 2.0] Failed to send embed to #${channel.name} in ${ctx.guild.id}: ${sanitizeErrorMessage(err)}`);
  });
  console.log(`[Teaa~ Logs 2.0] Delivered "${ctx.category}" log to #${channel.name} (${channel.id}) in guild ${ctx.guild.id}.`);
  return true;
}

export function registerServerLogListeners(
  client: Client,
  getRepo: () => Pick<CommunityPrefixRepo, 'getServerLogSettings'>
): void {
  if (registeredClients.has(client)) return;
  registeredClients.add(client);
  console.log('[Teaa~ Logs] Registered Discord gateway event listeners (Server Logs 2.0).');

  const dispatcher = new ServerLogDispatcher();
  const messageCache = new BoundedMessageCache();

  const safeDispatch = (ctx: ServerLogDispatchContext) => {
    void dispatchServerLog(dispatcher, getRepo(), ctx).catch((err) => {
      console.warn(`[Teaa~ Logs] Failed to deliver ${ctx.category} log: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  // 1. MESSAGE CREATE CACHE
  client.on('messageCreate', (message) => {
    if (!message.guild || message.author?.bot) return;
    messageCache.set(message.id, {
      guildId: message.guild.id,
      channelId: message.channelId,
      authorId: message.author?.id ?? null,
      authorTag: message.author?.tag ?? null,
      content: message.content ?? '',
      attachments: Array.from(message.attachments.values()).map((a) => ({
        name: a.name ?? 'attachment',
        url: a.url
      })),
      embedCount: message.embeds.length,
      stickerNames: Array.from(message.stickers.values()).map((s) => s.name),
      cachedAt: Date.now()
    });
  });

  // 2. MEMBER JOIN / LEAVE / KICK / BAN
  client.on('guildMemberAdd', (member) => {
    safeDispatch({
      guild: member.guild,
      category: 'member_join',
      title: 'Member Joined',
      description: `<@${member.id}> (**${member.user.username}**) joined the server.`,
      fields: [
        { name: 'User ID', value: `\`${member.id}\``, inline: true },
        { name: 'Account Created', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:D> (<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>)`, inline: true }
      ],
      dedupeKey: `join:${member.guild.id}:${member.id}`
    });
  });

  client.on('guildMemberRemove', async (member) => {
    const audit = await fetchAuditLogAttribution(member.guild, AuditLogEvent.MemberKick, member.id);
    const wasKicked = Boolean(audit.executor);

    safeDispatch({
      guild: member.guild,
      category: wasKicked ? 'kick_logs' : 'member_leave',
      title: wasKicked ? 'Member Kicked' : 'Member Left',
      description: wasKicked
        ? `<@${member.id}> (**${member.user?.username ?? member.id}**) was kicked from the server.`
        : `<@${member.id}> (**${member.user?.username ?? member.id}**) left the server.`,
      fields: [
        { name: 'User ID', value: `\`${member.id}\``, inline: true },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}> (\`${audit.executor.username}\`)` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `leave:${member.guild.id}:${member.id}`
    });
  });

  // 3. MEMBER UPDATES (Nickname, Roles, Timeout)
  client.on('guildMemberUpdate', async (oldMember, newMember) => {
    const guild = newMember.guild;

    // Nickname change
    if (oldMember.nickname !== newMember.nickname) {
      const audit = await fetchAuditLogAttribution(guild, AuditLogEvent.MemberUpdate, newMember.id);
      safeDispatch({
        guild,
        category: 'nickname_changes',
        title: 'Member Nickname Changed',
        description: `Nickname updated for <@${newMember.id}> (**${newMember.user.username}**).`,
        fields: [
          { name: 'Before', value: `\`${oldMember.nickname ?? 'None (Default Username)'}\``, inline: true },
          { name: 'After', value: `\`${newMember.nickname ?? 'None (Default Username)'}\``, inline: true },
          { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true }
        ],
        dedupeKey: `nick:${guild.id}:${newMember.id}:${newMember.nickname ?? ''}`
      });
    }

    // Server Avatar change
    if (oldMember.avatar !== newMember.avatar) {
      safeDispatch({
        guild,
        category: 'member_avatar_changes',
        title: 'Member Server Avatar Changed',
        description: `Server-specific avatar updated for <@${newMember.id}> (**${newMember.user.username}**).`,
        dedupeKey: `av:${guild.id}:${newMember.id}:${newMember.avatar ?? ''}`
      });
    }

    // Role Changes
    const oldRoles = new Set(oldMember.roles.cache.keys());
    const newRoles = new Set(newMember.roles.cache.keys());
    const addedRoles = [...newRoles].filter((r) => !oldRoles.has(r) && r !== guild.id);
    const removedRoles = [...oldRoles].filter((r) => !newRoles.has(r) && r !== guild.id);

    if (addedRoles.length > 0 || removedRoles.length > 0) {
      const audit = await fetchAuditLogAttribution(guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
      const changes: string[] = [];
      if (addedRoles.length > 0) {
        changes.push(`**Added:** ${addedRoles.map((r) => `<@&${r}>`).join(', ')}`);
      }
      if (removedRoles.length > 0) {
        changes.push(`**Removed:** ${removedRoles.map((r) => `<@&${r}>`).join(', ')}`);
      }

      safeDispatch({
        guild,
        category: 'member_role_changes',
        title: 'Member Roles Updated',
        description: `Roles modified for <@${newMember.id}> (**${newMember.user.username}**).`,
        fields: [
          { name: 'Changes', value: changes.join('\n'), inline: false },
          { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
          ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
        ],
        dedupeKey: `mrole:${guild.id}:${newMember.id}:${addedRoles.join(',')}:${removedRoles.join(',')}`
      });
    }

    // Timeout Changes
    if (oldMember.communicationDisabledUntilTimestamp !== newMember.communicationDisabledUntilTimestamp) {
      const audit = await fetchAuditLogAttribution(guild, AuditLogEvent.MemberUpdate, newMember.id);
      const isTimedOut = Boolean(newMember.communicationDisabledUntilTimestamp && newMember.communicationDisabledUntilTimestamp > Date.now());

      safeDispatch({
        guild,
        category: 'timeout_logs',
        title: isTimedOut ? 'Member Timed Out' : 'Member Timeout Removed',
        description: isTimedOut
          ? `<@${newMember.id}> (**${newMember.user.username}**) was put in timeout.`
          : `Timeout removed for <@${newMember.id}> (**${newMember.user.username}**).`,
        fields: [
          ...(isTimedOut && newMember.communicationDisabledUntilTimestamp
            ? [{ name: 'Expires', value: `<t:${Math.floor(newMember.communicationDisabledUntilTimestamp / 1000)}:F> (<t:${Math.floor(newMember.communicationDisabledUntilTimestamp / 1000)}:R>)`, inline: false }]
            : []),
          { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
          ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
        ],
        dedupeKey: `timeout:${guild.id}:${newMember.id}:${newMember.communicationDisabledUntilTimestamp ?? 0}`
      });
    }
  });

  // 4. MESSAGE DELETE / EDIT / BULK DELETE
  client.on('messageDelete', async (message) => {
    const cached = messageCache.get(message.id);
    let guild = message.guild;
    if (!guild && message.channelId) {
      const ch = client.channels.cache.get(message.channelId) ?? await client.channels.fetch(message.channelId).catch(() => null);
      if (ch && 'guild' in ch && ch.guild) {
        guild = ch.guild;
      }
    }
    if (!guild) return;

    let resolvedContent = message.content ?? '';
    let resolvedAuthorId = message.author?.id ?? cached?.authorId ?? null;
    let resolvedAttachments = Array.from(message.attachments?.values() ?? []).map((a) => ({
      name: a.name ?? 'attachment',
      url: a.url
    }));
    let embedCount = message.embeds?.length ?? cached?.embedCount ?? 0;
    let stickerNames = Array.from(message.stickers?.values() ?? []).map((s) => s.name);

    if (message.partial) {
      const fetched = await message.fetch().catch(() => null);
      if (fetched) {
        resolvedContent = fetched.content || resolvedContent;
        resolvedAuthorId = fetched.author?.id ?? resolvedAuthorId;
      }
    }

    if (!resolvedContent && cached?.content) {
      resolvedContent = cached.content;
    }
    if (resolvedAttachments.length === 0 && cached?.attachments.length) {
      resolvedAttachments = cached.attachments;
    }
    if (stickerNames.length === 0 && cached?.stickerNames.length) {
      stickerNames = cached.stickerNames;
    }
    if (message.author?.bot || resolvedAuthorId === client.user?.id) return;

    const audit = await fetchAuditLogAttribution(guild, AuditLogEvent.MessageDelete, message.id);

    const fields: Array<{ name: string; value: string; inline?: boolean }> = [
      {
        name: 'Content',
        value: resolvedContent.trim()
          ? `\`\`\`${resolvedContent.trim().slice(0, 950)}\`\`\``
          : '*Content unavailable in memory cache*'
      },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Self / Unavailable', inline: true }
    ];

    if (resolvedAttachments.length > 0) {
      fields.push({
        name: 'Attachments',
        value: resolvedAttachments
          .slice(0, 5)
          .map((a) => `• [${a.name}](${a.url})`)
          .join('\n')
          .slice(0, 1000)
      });
    }

    safeDispatch({
      guild,
      category: 'message_delete',
      title: 'Message Deleted',
      description: `Message by ${resolvedAuthorId ? `<@${resolvedAuthorId}>` : 'Unknown User'} deleted in <#${message.channelId}>.`,
      fields,
      dedupeKey: `msgdel:${message.id}`
    });
  });

  client.on('messageUpdate', (oldMessage, newMessage) => {
    if (!newMessage.guild || newMessage.author?.bot) return;
    if (oldMessage.content === newMessage.content) return;

    const beforeText = oldMessage.content?.trim() || '*Original text not in cache*';
    const afterText = newMessage.content?.trim() || '*Empty content*';

    safeDispatch({
      guild: newMessage.guild,
      category: 'message_edit',
      title: 'Message Edited',
      description: `Message by <@${newMessage.author.id}> edited in <#${newMessage.channelId}>.`,
      fields: [
        { name: 'Before', value: `\`\`\`${beforeText.slice(0, 900)}\`\`\``, inline: false },
        { name: 'After', value: `\`\`\`${afterText.slice(0, 900)}\`\`\``, inline: false },
        { name: 'Jump Link', value: `[Open Message](${newMessage.url})`, inline: true }
      ],
      dedupeKey: `msgedit:${newMessage.id}:${newMessage.editedTimestamp ?? Date.now()}`
    });
  });

  client.on('messageDeleteBulk', (messages, channel) => {
    if (!('guild' in channel) || !channel.guild) return;
    safeDispatch({
      guild: channel.guild,
      category: 'message_bulk_delete',
      title: 'Bulk Messages Deleted',
      description: `**${messages.size} messages** deleted in <#${channel.id}>.`,
      dedupeKey: `bulkdel:${channel.id}:${messages.size}`
    });
  });

  // 5. VOICE EVENTS (Join, Leave, Move, Server Mute/Deafen Disambiguated)
  client.on('voiceStateUpdate', (oldState, newState) => {
    const guild = newState.guild ?? oldState.guild;
    if (!guild || newState.member?.user.bot) return;
    const userId = newState.id;

    if (!oldState.channelId && newState.channelId) {
      safeDispatch({
        guild,
        category: 'voice_join_leave',
        title: 'Voice Channel Joined',
        description: `<@${userId}> joined <#${newState.channelId}>.`,
        dedupeKey: `vjoin:${guild.id}:${userId}:${newState.channelId}`
      });
    } else if (oldState.channelId && !newState.channelId) {
      safeDispatch({
        guild,
        category: 'voice_join_leave',
        title: 'Voice Channel Left',
        description: `<@${userId}> left <#${oldState.channelId}>.`,
        dedupeKey: `vleave:${guild.id}:${userId}:${oldState.channelId}`
      });
    } else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
      safeDispatch({
        guild,
        category: 'voice_move',
        title: 'Voice Channel Moved',
        description: `<@${userId}> moved from <#${oldState.channelId}> to <#${newState.channelId}>.`,
        dedupeKey: `vmove:${guild.id}:${userId}:${newState.channelId}`
      });
    }

    const serverMuteChanged = Boolean(oldState.serverMute) !== Boolean(newState.serverMute);
    const serverDeafChanged = Boolean(oldState.serverDeaf) !== Boolean(newState.serverDeaf);

    if (serverMuteChanged || serverDeafChanged) {
      const changes: string[] = [];
      if (serverMuteChanged) {
        changes.push(
          `• **Server Mute:** ${oldState.serverMute ? '`Muted`' : '`Unmuted`'} → ${newState.serverMute ? '`Muted`' : '`Unmuted`'}`
        );
      }
      if (serverDeafChanged) {
        changes.push(
          `• **Server Deafen:** ${oldState.serverDeaf ? '`Deafened`' : '`Undeafened`'} → ${newState.serverDeaf ? '`Deafened`' : '`Undeafened`'}`
        );
      }

      safeDispatch({
        guild,
        category: 'voice_state_changes',
        title: 'Voice Server Mute / Deafen Updated',
        description: `Voice state modified for <@${userId}> in <#${newState.channelId ?? oldState.channelId}>.`,
        fields: [{ name: 'Changes', value: changes.join('\n'), inline: false }],
        dedupeKey: `vmute:${guild.id}:${userId}:${String(newState.serverMute)}:${String(newState.serverDeaf)}`
      });
    }
  });

  // 6. ROLE EVENTS (Create, Delete, Update with Detailed Diffs)
  client.on('roleCreate', async (role) => {
    const audit = await fetchAuditLogAttribution(role.guild, AuditLogEvent.RoleCreate, role.id);
    safeDispatch({
      guild: role.guild,
      category: 'role_create_delete',
      title: 'Role Created',
      description: `Role **${role.name}** (<@&${role.id}>) was created.`,
      fields: [
        { name: 'Role ID', value: `\`${role.id}\``, inline: true },
        { name: 'Color', value: `\`${role.hexColor}\``, inline: true },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `rcreate:${role.id}`
    });
  });

  client.on('roleDelete', async (role) => {
    const audit = await fetchAuditLogAttribution(role.guild, AuditLogEvent.RoleDelete, role.id);
    safeDispatch({
      guild: role.guild,
      category: 'role_create_delete',
      title: 'Role Deleted',
      description: `Role **${role.name}** (\`${role.id}\`) was deleted.`,
      fields: [
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `rdel:${role.id}`
    });
  });

  client.on('roleUpdate', async (oldRole, newRole) => {
    const changes: string[] = [];

    if (oldRole.name !== newRole.name) {
      changes.push(`• **Name:** \`${oldRole.name}\` → \`${newRole.name}\``);
    }
    if (oldRole.hexColor !== newRole.hexColor) {
      changes.push(`• **Color:** \`${oldRole.hexColor}\` → \`${newRole.hexColor}\``);
    }
    if (oldRole.hoist !== newRole.hoist) {
      changes.push(`• **Hoisted:** ${oldRole.hoist ? 'Enabled' : 'Disabled'} → ${newRole.hoist ? 'Enabled' : 'Disabled'}`);
    }
    if (oldRole.mentionable !== newRole.mentionable) {
      changes.push(`• **Mentionable:** ${oldRole.mentionable ? 'Enabled' : 'Disabled'} → ${newRole.mentionable ? 'Enabled' : 'Disabled'}`);
    }
    if (oldRole.position !== newRole.position) {
      changes.push(`• **Position:** ${oldRole.position} → ${newRole.position}`);
    }

    const oldPerms = new Set(oldRole.permissions.toArray());
    const newPerms = new Set(newRole.permissions.toArray());
    const addedPerms = [...newPerms].filter((p) => !oldPerms.has(p));
    const removedPerms = [...oldPerms].filter((p) => !newPerms.has(p));

    if (addedPerms.length > 0) {
      changes.push(`• **Permissions Added:** ${addedPerms.map((p) => `\`${p}\``).join(', ')}`);
    }
    if (removedPerms.length > 0) {
      changes.push(`• **Permissions Removed:** ${removedPerms.map((p) => `\`${p}\``).join(', ')}`);
    }

    if (changes.length === 0) return; // Do not send empty role updates

    const audit = await fetchAuditLogAttribution(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);

    safeDispatch({
      guild: newRole.guild,
      category: 'role_updates',
      title: 'Role Updated',
      description: `Role <@&${newRole.id}> (**${newRole.name}**) was modified.`,
      fields: [
        { name: 'Changes', value: changes.join('\n').slice(0, 1000), inline: false },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}> (\`${audit.executor.tag}\`)` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `rupd:${newRole.id}:${changes.length}`
    });
  });

  // 7. CHANNEL EVENTS (Create, Delete, Update & Category Movement)
  client.on('channelCreate', async (channel) => {
    if (!('guild' in channel) || !channel.guild) return;
    const audit = await fetchAuditLogAttribution(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    safeDispatch({
      guild: channel.guild,
      category: 'channel_create_delete',
      title: 'Channel Created',
      description: `Channel <#${channel.id}> (**${channel.name}**) was created.`,
      fields: [
        { name: 'Type', value: `\`${ChannelType[channel.type]}\``, inline: true },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true }
      ],
      dedupeKey: `ccreate:${channel.id}`
    });
  });

  client.on('channelDelete', async (channel) => {
    if (!('guild' in channel) || !channel.guild) return;
    const audit = await fetchAuditLogAttribution(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    safeDispatch({
      guild: channel.guild,
      category: 'channel_create_delete',
      title: 'Channel Deleted',
      description: `Channel **${channel.name}** (\`${channel.id}\`) was deleted.`,
      fields: [
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true }
      ],
      dedupeKey: `cdel:${channel.id}`
    });
  });

  client.on('channelUpdate', async (oldCh, newCh) => {
    if (!('guild' in newCh) || !newCh.guild) return;
    const changes: string[] = [];

    if ('name' in oldCh && 'name' in newCh && oldCh.name !== newCh.name) {
      changes.push(`• **Name:** \`#${oldCh.name}\` → \`#${newCh.name}\``);
    }
    if ('topic' in oldCh && 'topic' in newCh && oldCh.topic !== newCh.topic) {
      changes.push(`• **Topic:** \`${oldCh.topic || 'None'}\` → \`${newCh.topic || 'None'}\``);
    }
    if ('rateLimitPerUser' in oldCh && 'rateLimitPerUser' in newCh && oldCh.rateLimitPerUser !== newCh.rateLimitPerUser) {
      changes.push(`• **Slowmode:** \`${oldCh.rateLimitPerUser || 0}s\` → \`${newCh.rateLimitPerUser || 0}s\``);
    }
    if ('parentId' in oldCh && 'parentId' in newCh && oldCh.parentId !== newCh.parentId) {
      const oldCat = oldCh.parent ? `#${oldCh.parent.name}` : 'None';
      const newCat = newCh.parent ? `#${newCh.parent.name}` : 'None';
      changes.push(`• **Category:** \`${oldCat}\` → \`${newCat}\``);
    }

    if (changes.length === 0) return;

    const audit = await fetchAuditLogAttribution(newCh.guild, AuditLogEvent.ChannelUpdate, newCh.id);

    safeDispatch({
      guild: newCh.guild,
      category: 'channel_updates',
      title: 'Channel Updated',
      description: `Channel <#${newCh.id}> was modified.`,
      fields: [
        { name: 'Changes', value: changes.join('\n').slice(0, 1000), inline: false },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true }
      ],
      dedupeKey: `cupd:${newCh.id}:${changes.length}`
    });
  });

  // 8. BAN & UNBAN LOGS
  client.on('guildBanAdd', async (ban) => {
    const audit = await fetchAuditLogAttribution(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    safeDispatch({
      guild: ban.guild,
      category: 'ban_logs',
      title: 'Member Banned',
      description: `<@${ban.user.id}> (**${ban.user.tag}**) was banned.`,
      fields: [
        { name: 'User ID', value: `\`${ban.user.id}\``, inline: true },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `ban:${ban.guild.id}:${ban.user.id}`
    });
  });

  client.on('guildBanRemove', async (ban) => {
    const audit = await fetchAuditLogAttribution(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    safeDispatch({
      guild: ban.guild,
      category: 'unban_logs',
      title: 'Member Unbanned',
      description: `<@${ban.user.id}> (**${ban.user.tag}**) was unbanned.`,
      fields: [
        { name: 'User ID', value: `\`${ban.user.id}\``, inline: true },
        { name: 'Executor', value: audit.executor ? `<@${audit.executor.id}>` : 'Unavailable', inline: true },
        ...(audit.reason ? [{ name: 'Reason', value: audit.reason, inline: false }] : [])
      ],
      dedupeKey: `unban:${ban.guild.id}:${ban.user.id}`
    });
  });

  // 9. GLOBAL USER UPDATES (Username / Tag & Avatar)
  client.on('userUpdate', (oldUser, newUser) => {
    if (oldUser.username === newUser.username && oldUser.avatar === newUser.avatar) return;

    for (const guild of client.guilds.cache.values()) {
      if (!guild.members.cache.has(newUser.id)) continue;

      if (oldUser.username !== newUser.username) {
        safeDispatch({
          guild,
          category: 'member_username_changes',
          title: 'Discord Username Changed',
          description: `Global username changed for <@${newUser.id}> (**${newUser.username}**).`,
          fields: [
            { name: 'Before', value: `\`${oldUser.username}\``, inline: true },
            { name: 'After', value: `\`${newUser.username}\``, inline: true }
          ],
          dedupeKey: `uname:${guild.id}:${newUser.id}:${newUser.username}`
        });
      }

      if (oldUser.avatar !== newUser.avatar) {
        safeDispatch({
          guild,
          category: 'member_avatar_changes',
          title: 'Discord Global Avatar Changed',
          description: `Global avatar updated for <@${newUser.id}> (**${newUser.username}**).`,
          dedupeKey: `gavatar:${guild.id}:${newUser.id}:${newUser.avatar ?? ''}`
        });
      }
    }
  });
}

export function dispatchModerationOrWarningLog(
  client: Client,
  getRepo: () => Pick<CommunityPrefixRepo, 'getServerLogSettings'>,
  params: {
    guild: Guild;
    category: 'warning_logs' | 'moderation_actions' | 'kick_logs' | 'ban_logs' | 'timeout_logs';
    title: string;
    description: string;
    fields?: Array<{ name: string; value: string; inline?: boolean }>;
    color?: number;
    dedupeKey?: string;
  }
): void {
  const dispatcher = new ServerLogDispatcher();
  void dispatchServerLog(dispatcher, getRepo(), {
    guild: params.guild,
    category: params.category,
    title: params.title,
    description: params.description,
    fields: params.fields,
    color: params.color,
    dedupeKey: params.dedupeKey
  }).catch((err) => {
    console.warn(`[Teaa~ Logs 2.0] Failed to deliver ${params.category} log: ${err instanceof Error ? err.message : String(err)}`);
  });
}
