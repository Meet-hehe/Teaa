import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildMember,
  type VoiceBasedChannel,
  type VoiceChannel,
  type VoiceState
} from 'discord.js';
import { sanitizeErrorMessage, type TempVoiceChannel } from '@sonora/shared';
import type { ExpansionBridgeCaller } from './moderation.js';

/**
 * Coordinates join-to-create temporary voice channels, persisted SQLite ownership,
 * strict non-permanent deletion safety, and restart recovery.
 */
export class TempVoiceManager {
  private readonly ownedByChannel = new Map<string, TempVoiceChannel>();
  private readonly pendingCreations = new Set<string>();

  constructor(
    private readonly bridge: ExpansionBridgeCaller,
    private readonly logWarn: (msg: string) => void = (msg) => console.warn(`[ANU TEMPVC] ${msg}`)
  ) {}

  getRecord(channelId: string): TempVoiceChannel | undefined {
    return this.ownedByChannel.get(channelId);
  }

  /**
   * Loads persisted temp voice channel ownership from SQLite and cleans up
   * any persisted temp channels that became empty while the bot was offline.
   * Never touches permanent channels.
   */
  async reconcileOnStartup(client: Client): Promise<number> {
    if (!this.bridge.isConnected()) return 0;
    const res = await this.bridge.expansionOp({ action: 'temp_vc_list' }).catch(() => null);
    const records = res?.tempVcs ?? [];
    this.ownedByChannel.clear();

    let cleanedCount = 0;
    for (const rec of records) {
      const guild = client.guilds.cache.get(rec.guildId);
      if (!guild) {
        this.ownedByChannel.set(rec.channelId, rec);
        continue;
      }
      const ch = await guild.channels.fetch(rec.channelId).catch(() => null);
      if (!ch || ch.type !== ChannelType.GuildVoice) {
        await this.bridge
          .expansionOp({ action: 'temp_vc_unregister', channelId: rec.channelId })
          .catch(() => undefined);
        cleanedCount += 1;
        continue;
      }

      if (ch.members.size === 0) {
        const deleted = await this.deleteTempChannelSafely(ch as VoiceChannel, 'Orphaned empty temporary VC on startup');
        if (deleted) cleanedCount += 1;
      } else {
        this.ownedByChannel.set(rec.channelId, rec);
      }
    }
    return cleanedCount;
  }

  async createPersonalTempChannel(params: {
    guild: Guild;
    owner: GuildMember;
    botMember: GuildMember;
    name?: string;
    categoryId?: string | null;
    userLimit?: number;
    lobbyChannelId?: string | null;
    moveOwner?: boolean;
  }): Promise<VoiceChannel> {
    const { guild, owner, botMember } = params;
    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new Error('Teaa~ needs the **Manage Channels** permission to create temporary voice channels.');
    }

    const baseName = (params.name || `${owner.displayName} Channel`).trim().slice(0, 80);
    const parent =
      params.categoryId && guild.channels.cache.get(params.categoryId)?.type === ChannelType.GuildCategory
        ? params.categoryId
        : owner.voice.channel?.parentId ?? undefined;

    const created = await guild.channels.create({
      name: baseName,
      type: ChannelType.GuildVoice,
      parent,
      userLimit:
        typeof params.userLimit === 'number' && params.userLimit >= 0 && params.userLimit <= 99
          ? params.userLimit
          : 0,
      permissionOverwrites: [
        {
          id: owner.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers
          ]
        },
        {
          id: botMember.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers
          ]
        }
      ],
      reason: `Temporary VC created for ${owner.user.username}`
    });

    const record: TempVoiceChannel = {
      channelId: created.id,
      guildId: guild.id,
      ownerId: owner.id,
      lobbyChannelId: params.lobbyChannelId ?? null,
      createdAt: new Date().toISOString()
    };
    this.ownedByChannel.set(created.id, record);

    if (this.bridge.isConnected()) {
      await this.bridge
        .expansionOp({
          action: 'temp_vc_register',
          guildId: guild.id,
          channelId: created.id,
          ownerId: owner.id,
          lobbyChannelId: params.lobbyChannelId ?? null
        })
        .catch(() => undefined);
    }

    if (
      params.moveOwner !== false &&
      owner.voice.channelId &&
      botMember.permissions.has(PermissionFlagsBits.MoveMembers)
    ) {
      await owner.voice.setChannel(created, 'Moved to personal temporary voice channel').catch(() => undefined);
    }

    return created;
  }

  async transferOwnership(
    guild: Guild,
    channel: VoiceBasedChannel,
    newOwner: GuildMember,
    previousOwnerId?: string
  ): Promise<TempVoiceChannel> {
    if (previousOwnerId && previousOwnerId !== newOwner.id) {
      await channel.permissionOverwrites.delete(previousOwnerId, 'Temp VC ownership transferred').catch(() => undefined);
    }
    await channel.permissionOverwrites.edit(
      newOwner.id,
      {
        ViewChannel: true,
        Connect: true,
        ManageChannels: true,
        MoveMembers: true
      },
      { reason: 'Temp VC owner updated' }
    );

    const existing = this.ownedByChannel.get(channel.id);
    const updated: TempVoiceChannel = {
      channelId: channel.id,
      guildId: guild.id,
      ownerId: newOwner.id,
      lobbyChannelId: existing?.lobbyChannelId ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString()
    };
    this.ownedByChannel.set(channel.id, updated);

    if (this.bridge.isConnected()) {
      await this.bridge
        .expansionOp({
          action: 'temp_vc_register',
          guildId: guild.id,
          channelId: channel.id,
          ownerId: newOwner.id,
          lobbyChannelId: existing?.lobbyChannelId ?? null
        })
        .catch(() => undefined);
    }

    return updated;
  }

  /**
   * Deletes ONLY channels registered in temp_voice_channels when empty; permanently ignores all other channels.
   */
  async deleteTempChannelSafely(channel: VoiceChannel | VoiceBasedChannel, reason: string): Promise<boolean> {
    let known = this.ownedByChannel.get(channel.id);
    if (!known && this.bridge.isConnected()) {
      const res = await this.bridge
        .expansionOp({ action: 'temp_vc_list', guildId: channel.guild.id })
        .catch(() => null);
      known = res?.tempVcs?.find((item) => item.channelId === channel.id);
    }
    if (!known) {
      // Safeguard: never delete a permanent server channel
      return false;
    }

    if (channel.members.size > 0) {
      return false;
    }

    this.ownedByChannel.delete(channel.id);
    if (this.bridge.isConnected()) {
      await this.bridge
        .expansionOp({ action: 'temp_vc_unregister', channelId: channel.id })
        .catch(() => undefined);
    }
    await channel.delete(reason).catch((err) => {
      this.logWarn(`Could not delete empty temp VC ${channel.id}: ${sanitizeErrorMessage(err)}`);
    });
    return true;
  }

  async handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): Promise<void> {
    const guild = newState.guild || oldState.guild;
    const member = newState.member ?? oldState.member;
    if (!guild || !member || member.user.bot || !this.bridge.isConnected()) return;

    // 1. Auto-delete tracked empty Temp VC when a member leaves or switches away
    if (oldState.channelId && oldState.channelId !== newState.channelId && oldState.channel) {
      const leftChannel = oldState.channel;
      if (this.ownedByChannel.has(leftChannel.id) && leftChannel.members.size === 0) {
        await this.deleteTempChannelSafely(leftChannel, 'All members left temporary voice channel');
      }
    }

    // 2. Auto-create personal Temp VC when member joins configured Join-to-Create lobby
    if (newState.channelId && newState.channelId !== oldState.channelId) {
      let settings = this.bridge.getGuildExpansionSettings?.(guild.id) ?? null;
      if (!settings) {
        const res = await this.bridge
          .expansionOp({ action: 'settings_get', guildId: guild.id })
          .catch(() => null);
        settings = res?.settings ?? null;
      }

      if (settings?.tempVcLobbyChannelId && newState.channelId === settings.tempVcLobbyChannelId) {
        const lockKey = `${guild.id}:${member.id}`;
        if (this.pendingCreations.has(lockKey)) return;
        this.pendingCreations.add(lockKey);
        try {
          const botMember = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
          if (!botMember) return;
          const formattedName = settings.tempVcDefaultName
            .replaceAll('{user}', member.displayName)
            .replaceAll('{username}', member.user.username);

          await this.createPersonalTempChannel({
            guild,
            owner: member,
            botMember,
            name: formattedName,
            categoryId: settings.tempVcCategoryId ?? newState.channel?.parentId ?? null,
            userLimit: settings.tempVcDefaultLimit,
            lobbyChannelId: settings.tempVcLobbyChannelId,
            moveOwner: true
          });
        } catch (err) {
          this.logWarn(
            `Failed creating join-to-create temp VC in guild ${guild.id}: ${sanitizeErrorMessage(err)}`
          );
        } finally {
          this.pendingCreations.delete(lockKey);
        }
      }
    }
  }
}
