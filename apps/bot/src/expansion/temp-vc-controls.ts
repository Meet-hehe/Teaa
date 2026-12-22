import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Guild,
  GuildMember,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
  VoiceChannel,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage } from '@sonora/shared';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { TempVoiceManager } from './temp-vc.js';

export interface TempVcEmojiSpec {
  name: string;
  unicodeFallback: string;
}

export const TEMP_VC_EMOJI_CONFIG: Record<string, TempVcEmojiSpec> = {
  lock: { name: 'j2c_lock', unicodeFallback: '🔒' },
  unlock: { name: 'j2c_unlock', unicodeFallback: '🔓' },
  hide: { name: 'j2c_hide', unicodeFallback: '👁️' },
  unhide: { name: 'j2c_unhide', unicodeFallback: '🌐' },
  claim: { name: 'j2c_claim', unicodeFallback: '👑' },
  rename: { name: 'j2c_rename', unicodeFallback: '✏️' },
  limit: { name: 'j2c_limit', unicodeFallback: '🎛️' },
  kick: { name: 'j2c_kick', unicodeFallback: '🚪' },
  info: { name: 'j2c_info', unicodeFallback: 'ℹ️' }
};

export function resolveTempVcButtonEmoji(action: string, brand?: EmbedBrandContext): string | { id: string; name: string } {
  const spec = TEMP_VC_EMOJI_CONFIG[action];
  if (!spec) return '⚡';

  const envKey = `DISCORD_EMOJI_J2C_${action.toUpperCase()}`;
  const customId = process.env[envKey] || brand?.customEmojis?.[spec.name];

  if (customId && typeof customId === 'string' && /^\d{17,20}$/.test(customId.trim())) {
    return { id: customId.trim(), name: spec.name };
  }

  return spec.unicodeFallback;
}

/**
 * Builds the persistent interactive TEAA~ TEMP VC CONTROL PANEL payload.
 */
export function buildTempVcControlPanelPayload(prefix = '$', brand?: EmbedBrandContext): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setAuthor({
      name: `${BRAND_NAME} · Join-to-Create Voice`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle('TEAA~ TEMP VC — Control Panel')
    .setDescription(
      [
        '**Manage your personal temporary voice channel in real time!**',
        '',
        'Join the **`Create VC`** channel to automatically create your personal voice channel.',
        'Use the buttons below to customize and control your voice channel permissions.',
        '',
        '🔒 **Lock / Unlock** · Prevent or allow new members to join',
        '👁️ **Hide / Unhide** · Hide or show your channel in the channel list',
        '✏️ **Rename** · Change your temporary channel name',
        '👥 **Limit** · Set user cap limit (0 - 99)',
        '👑 **Claim** · Claim ownership if the creator leaves',
        '🔨 **Kick** · Disconnect or kick members from your voice channel'
      ].join('\n')
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:lock')
      .setLabel('Lock')
      .setEmoji(resolveTempVcButtonEmoji('lock', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:unlock')
      .setLabel('Unlock')
      .setEmoji(resolveTempVcButtonEmoji('unlock', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:hide')
      .setLabel('Hide')
      .setEmoji(resolveTempVcButtonEmoji('hide', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:unhide')
      .setLabel('Unhide')
      .setEmoji(resolveTempVcButtonEmoji('unhide', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:claim')
      .setLabel('Claim')
      .setEmoji(resolveTempVcButtonEmoji('claim', brand))
      .setStyle(ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:rename')
      .setLabel('Rename')
      .setEmoji(resolveTempVcButtonEmoji('rename', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:limit')
      .setLabel('Limit')
      .setEmoji(resolveTempVcButtonEmoji('limit', brand))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:kick')
      .setLabel('Kick')
      .setEmoji(resolveTempVcButtonEmoji('kick', brand))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('sonora:tempvc:info')
      .setLabel('Info')
      .setEmoji(resolveTempVcButtonEmoji('info', brand))
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row1, row2]
  };
}

/**
 * Executes full automatic setup for Join-to-Create:
 * 1. Creates category `TEAA~ TEMP VC` if missing
 * 2. Creates voice channel `Create VC` (lobby) if missing
 * 3. Creates text channel `create-vc-control` (control panel) if missing with private send permissions
 * 4. Posts/updates the persistent Control Panel embed
 */
export async function setupJoinToCreateTempVc(
  guild: Guild,
  botMember: GuildMember,
  brand?: EmbedBrandContext
): Promise<{
  ok: boolean;
  category: any;
  lobbyChannel: VoiceChannel;
  controlChannel: TextChannel;
  error?: string;
}> {
  const me = guild.members.me ?? botMember ?? await guild.members.fetchMe().catch(() => null);
  const botId = me?.id ?? guild.client.user?.id;

  if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      category: null,
      lobbyChannel: null as any,
      controlChannel: null as any,
      error: `${BRAND_NAME} requires **Manage Channels** permission to set up Join-to-Create.`
    };
  }

  // Fetch all channels upfront so cache is 100% populated
  await guild.channels.fetch().catch(() => undefined);
  const channels = guild.channels.cache;
  let lastError = '';

  // 1. Resolve or create Category TEAA~ TEMP VC
  let category = channels.find(
    (c) => c.type === ChannelType.GuildCategory && c.name.toUpperCase() === 'TEAA~ TEMP VC'
  );

  if (!category) {
    category = await guild.channels.create({
      name: 'TEAA~ TEMP VC',
      type: ChannelType.GuildCategory
    }).catch((err) => {
      lastError = sanitizeErrorMessage(err);
      console.warn(`[Teaa~ TempVC Setup] Failed to create category in ${guild.name}: ${lastError}`);
      return undefined;
    });
  }

  if (!category) {
    return {
      ok: false,
      category: null,
      lobbyChannel: null as any,
      controlChannel: null as any,
      error: lastError ? `Failed to create category: ${lastError}` : 'Failed to create TEAA~ TEMP VC category in Discord.'
    };
  }

  // 2. Resolve or create Voice Channel `Create VC` (Note: Voice channels do NOT support topic property in Discord API)
  let lobbyChannel = channels.find(
    (c) => c.type === ChannelType.GuildVoice && c.parentId === category!.id && c.name === 'Create VC'
  ) as VoiceChannel | undefined;

  if (!lobbyChannel) {
    lobbyChannel = (await guild.channels.create({
      name: 'Create VC',
      type: ChannelType.GuildVoice,
      parent: category.id
    }).catch((err) => {
      lastError = sanitizeErrorMessage(err);
      console.warn(`[Teaa~ TempVC Setup] Failed to create Create VC voice channel in ${guild.name}: ${lastError}`);
      return undefined;
    })) as VoiceChannel | undefined;
  }

  if (!lobbyChannel) {
    return {
      ok: false,
      category,
      lobbyChannel: null as any,
      controlChannel: null as any,
      error: lastError ? `Failed to create Create VC voice channel: ${lastError}` : 'Failed to create `Create VC` voice channel in Discord.'
    };
  }

  // 3. Resolve or create Text Channel `create-vc-control`
  let controlChannel = channels.find(
    (c) => c.type === ChannelType.GuildText && c.parentId === category!.id && c.name === 'create-vc-control'
  ) as TextChannel | undefined;

  const controlOverwrites = [
    {
      id: guild.id, // @everyone role
      deny: [PermissionFlagsBits.SendMessages], // Members cannot type arbitrary messages
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
    },
    ...(botId
      ? [
          {
            id: botId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ManageMessages,
              PermissionFlagsBits.ReadMessageHistory
            ]
          }
        ]
      : [])
  ];

  if (!controlChannel) {
    controlChannel = (await guild.channels.create({
      name: 'create-vc-control',
      type: ChannelType.GuildText,
      parent: category.id,
      topic: 'Teaa~ Temp VC Interactive Control Panel — Manage your voice channel here.',
      permissionOverwrites: controlOverwrites
    }).catch((err) => {
      lastError = sanitizeErrorMessage(err);
      console.warn(`[Teaa~ TempVC Setup] Failed to create create-vc-control channel in ${guild.name}: ${lastError}`);
      return undefined;
    })) as TextChannel | undefined;
  }

  if (!controlChannel) {
    return {
      ok: false,
      category,
      lobbyChannel,
      controlChannel: null as any,
      error: lastError ? `Failed to create create-vc-control channel: ${lastError}` : 'Failed to create `create-vc-control` text channel in Discord.'
    };
  }

  // 4. Post persistent Control Panel embed into controlChannel
  const payload = buildTempVcControlPanelPayload('$', brand);
  await controlChannel.send(payload as any).catch((err) => {
    console.warn(`[Teaa~ TempVC] Failed to send Control Panel to #${controlChannel!.name}: ${sanitizeErrorMessage(err)}`);
  });

  return {
    ok: true,
    category,
    lobbyChannel,
    controlChannel
  };
}

/**
 * Handles all interactive button clicks on the Temp VC Control Panel (`sonora:tempvc:*`).
 */
export async function handleTempVcButtonInteraction(
  interaction: ButtonInteraction,
  tempVcManager: TempVoiceManager,
  brand?: EmbedBrandContext
): Promise<boolean> {
  const customId = interaction.customId;
  if (!customId.startsWith('sonora:tempvc:')) return false;

  const member = interaction.member as GuildMember | null;
  const guild = interaction.guild;
  if (!guild || !member) return false;

  const userVoiceChannelId = member.voice.channelId;
  if (!userVoiceChannelId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Voice Channel Required', 'You must join a temporary voice channel to use the Temp VC Control Panel.', brand)]
    }).catch(() => null);
    return true;
  }

  const rec = tempVcManager.getRecord(userVoiceChannelId);
  if (!rec) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Not a Temp VC', 'Your current voice channel is not a temporary voice channel created by Teaa~.', brand)]
    }).catch(() => null);
    return true;
  }

  const voiceChannel = guild.channels.cache.get(userVoiceChannelId) as VoiceChannel | undefined;
  if (!voiceChannel) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Channel Not Found', 'Could not find your voice channel in Discord.', brand)]
    }).catch(() => null);
    return true;
  }

  const action = customId.replace('sonora:tempvc:', '');
  const isOwner = rec.ownerId === member.id;

  // 1. Claim Ownership
  if (action === 'claim') {
    const ownerStillConnected = voiceChannel.members.has(rec.ownerId);
    if (ownerStillConnected && rec.ownerId !== member.id) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Owner Connected', `The current owner (<@${rec.ownerId}>) is still inside the voice channel. You cannot claim ownership.`, brand)]
      }).catch(() => null);
      return true;
    }

    await tempVcManager.transferOwnership(guild, voiceChannel, member, rec.ownerId);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Ownership Claimed', `👑 You are now the owner of <#${voiceChannel.id}>!`, brand)]
    }).catch(() => null);
    return true;
  }

  // All other actions require channel ownership
  if (!isOwner) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Owner Permission Required', `Only the channel owner (<@${rec.ownerId}>) can use this control. Click **Claim** if the owner left.`, brand)]
    }).catch(() => null);
    return true;
  }

  // 2. Lock / Unlock
  if (action === 'lock') {
    await voiceChannel.permissionOverwrites.edit(guild.id, { Connect: false }).catch(() => null);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Channel Locked', `🔒 Locked <#${voiceChannel.id}>. Members can no longer join.`, brand)]
    }).catch(() => null);
    return true;
  }

  if (action === 'unlock') {
    await voiceChannel.permissionOverwrites.edit(guild.id, { Connect: true }).catch(() => null);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Channel Unlocked', `🔓 Unlocked <#${voiceChannel.id}>. Anyone can now join.`, brand)]
    }).catch(() => null);
    return true;
  }

  // 3. Hide / Unhide
  if (action === 'hide') {
    await voiceChannel.permissionOverwrites.edit(guild.id, { ViewChannel: false }).catch(() => null);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Channel Hidden', `👁️ Hidden <#${voiceChannel.id}> from the channel list.`, brand)]
    }).catch(() => null);
    return true;
  }

  if (action === 'unhide') {
    await voiceChannel.permissionOverwrites.edit(guild.id, { ViewChannel: true }).catch(() => null);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Channel Visible', `👁️‍🗨️ Made <#${voiceChannel.id}> visible to everyone.`, brand)]
    }).catch(() => null);
    return true;
  }

  // 4. Modal Triggers (Rename / Limit)
  if (action === 'rename') {
    const modal = new ModalBuilder()
      .setCustomId('sonora:tempvc:modal:rename')
      .setTitle('Rename Temporary Voice Channel')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('channel_name')
            .setLabel('New Channel Name')
            .setStyle(TextInputStyle.Short)
            .setValue(voiceChannel.name)
            .setMaxLength(80)
            .setRequired(true)
        )
      );
    await interaction.showModal(modal).catch(() => null);
    return true;
  }

  if (action === 'limit') {
    const modal = new ModalBuilder()
      .setCustomId('sonora:tempvc:modal:limit')
      .setTitle('Set User Cap Limit')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('user_limit')
            .setLabel('User Limit (0 for unlimited, max 99)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(voiceChannel.userLimit || 0))
            .setMaxLength(2)
            .setRequired(true)
        )
      );
    await interaction.showModal(modal).catch(() => null);
    return true;
  }

  // 5. Kick / Disconnect Member
  if (action === 'kick') {
    const targets = Array.from(voiceChannel.members.values()).filter((m) => m.id !== member.id && !m.user.bot);
    if (targets.length === 0) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('No Other Members', 'There are no other members inside your voice channel to kick.', brand)]
      }).catch(() => null);
      return true;
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId('sonora:tempvc:select:kick')
      .setPlaceholder('Select a member to disconnect...')
      .addOptions(
        targets.map((t) => ({
          label: t.displayName.slice(0, 25),
          description: `@${t.user.username}`,
          value: t.id
        }))
      );

    const selectRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      content: 'Select a member to kick from your temporary voice channel:',
      components: [selectRow as any]
    }).catch(() => null);
    return true;
  }

  // 6. Channel Info
  if (action === 'info') {
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setTitle(`Temp VC Info — ${voiceChannel.name}`)
      .addFields(
        { name: 'Channel Owner', value: `<@${rec.ownerId}>`, inline: true },
        { name: 'Connected Members', value: `\`${voiceChannel.members.size}\``, inline: true },
        { name: 'User Limit', value: voiceChannel.userLimit > 0 ? `\`${voiceChannel.userLimit}\`` : '`Unlimited`', inline: true }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}` })
      .setTimestamp();

    await interaction.reply({ flags: MessageFlags.Ephemeral, embeds: [embed] }).catch(() => null);
    return true;
  }

  return true;
}

/**
 * Handles Modal Submits for Temp VC Rename and Limit.
 */
export async function handleTempVcModalSubmit(
  interaction: ModalSubmitInteraction,
  tempVcManager: TempVoiceManager,
  brand?: EmbedBrandContext
): Promise<boolean> {
  const customId = interaction.customId;
  if (!customId.startsWith('sonora:tempvc:modal:')) return false;

  const member = interaction.member as GuildMember | null;
  const guild = interaction.guild;
  if (!guild || !member || !member.voice.channelId) return false;

  const voiceChannel = guild.channels.cache.get(member.voice.channelId) as VoiceChannel | undefined;
  if (!voiceChannel) return false;

  if (customId === 'sonora:tempvc:modal:rename') {
    const newName = interaction.fields.getTextInputValue('channel_name').trim().slice(0, 80);
    if (newName) {
      await voiceChannel.setName(newName).catch(() => null);
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildSuccessEmbed('Channel Renamed', `✏️ Renamed channel to **${newName}**.`, brand)]
      }).catch(() => null);
    }
    return true;
  }

  if (customId === 'sonora:tempvc:modal:limit') {
    const rawLimit = interaction.fields.getTextInputValue('user_limit').trim();
    const limit = Number.parseInt(rawLimit, 10);
    if (Number.isInteger(limit) && limit >= 0 && limit <= 99) {
      await voiceChannel.setUserLimit(limit).catch(() => null);
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildSuccessEmbed('User Limit Updated', `👥 User limit set to **${limit === 0 ? 'Unlimited' : limit}**.`, brand)]
      }).catch(() => null);
    } else {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Invalid Limit', 'User limit must be a number between 0 and 99.', brand)]
      }).catch(() => null);
    }
    return true;
  }

  return true;
}

/**
 * Handles String Select Menu for kicking a member from Temp VC.
 */
export async function handleTempVcSelectInteraction(
  interaction: StringSelectMenuInteraction,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (interaction.customId !== 'sonora:tempvc:select:kick') return false;

  const targetId = interaction.values[0];
  const member = interaction.member as GuildMember | null;
  const guild = interaction.guild;
  if (!guild || !member || !member.voice.channelId || !targetId) return false;

  const targetMember = await guild.members.fetch(targetId).catch(() => null);
  if (targetMember && targetMember.voice.channelId === member.voice.channelId) {
    await targetMember.voice.setChannel(null, 'Kicked from Temp VC by channel owner').catch(() => null);
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildSuccessEmbed('Member Kicked', `🔨 Disconnected <@${targetId}> from your temporary voice channel.`, brand)]
    }).catch(() => null);
  } else {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Member Left', 'That member is no longer in your voice channel.', brand)]
    }).catch(() => null);
  }

  return true;
}
