import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type CategoryChannel,
  type Guild,
  type TextChannel
} from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE } from '@sonora/shared';
import type { CommunityPrefixRepo } from './prefix-community-handlers.js';

export interface AutonomousSetupResult {
  summary: string;
  createdResources: string[];
}

export async function runAutonomousConfessSetup(
  guild: Guild,
  repo: CommunityPrefixRepo
): Promise<AutonomousSetupResult> {
  const createdResources: string[] = [];
  const botMember = guild.members.me;
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error('Teaa~ needs **Manage Channels** to set up anonymous confessions.');
  }

  let category = guild.channels.cache.find(
    (c): c is CategoryChannel => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === 'confession access'
  );
  if (!category) {
    category = await guild.channels.create({
      name: 'CONFESSION ACCESS',
      type: ChannelType.GuildCategory
    });
    createdResources.push(`Category: **${category.name}**`);
  }

  let publicChannel = guild.channels.cache.find(
    (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'confessions'
  );
  if (!publicChannel) {
    publicChannel = await guild.channels.create({
      name: 'confessions',
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.SendMessages], allow: [PermissionFlagsBits.ViewChannel] },
        { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
      ]
    });
    createdResources.push(`Public Channel: <#${publicChannel.id}>`);
  }

  let logChannel = guild.channels.cache.find(
    (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'confession-logs'
  );
  if (!logChannel) {
    logChannel = await guild.channels.create({
      name: 'confession-logs',
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
      ]
    });
    createdResources.push(`Log Channel: <#${logChannel.id}>`);
  }

  await repo.upsertConfessionSettings(guild.id, { confessionChannelId: publicChannel.id });

  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setTitle('Teaa~ Confessions')
    .setDescription(
      "A space to share what's on your mind. Submit anonymously and let your words speak for themselves.\n\n• Submissions are reviewed before publication.\n• Your identity is never shown in public embeds."
    )
    .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('teaa:confess:open_modal')
      .setLabel('Submit a Confession')
      .setStyle(ButtonStyle.Primary)
  );
  await publicChannel.send({ embeds: [embed], components: [row] });

  return {
    summary: `Anonymous confessions configured in <#${publicChannel.id}> and staff audit log in <#${logChannel.id}> (owner-only identity protection enabled).`,
    createdResources
  };
}

export async function runAutonomousSuggestSetup(
  guild: Guild,
  repo: CommunityPrefixRepo
): Promise<AutonomousSetupResult> {
  const createdResources: string[] = [];
  const botMember = guild.members.me;
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error('Teaa~ needs **Manage Channels** to set up suggestions.');
  }

  let suggestChannel = guild.channels.cache.find(
    (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'suggestions'
  );
  if (!suggestChannel) {
    suggestChannel = await guild.channels.create({
      name: 'suggestions',
      type: ChannelType.GuildText
    });
    createdResources.push(`Channel: <#${suggestChannel.id}>`);
  }

  await repo.upsertSuggestionSettings(guild.id, { suggestionChannelId: suggestChannel.id });

  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setTitle('Teaa~ Suggestions')
    .setDescription('Have an idea that could make this community better? Click the button below to submit a suggestion.')
    .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('teaa:suggest:open_modal')
      .setLabel('Submit Suggestion')
      .setStyle(ButtonStyle.Primary)
  );
  await suggestChannel.send({ embeds: [embed], components: [row] });

  return {
    summary: `Suggestions configured in <#${suggestChannel.id}>.`,
    createdResources
  };
}

export async function runAutonomousLogsSetup(
  guild: Guild,
  repo: CommunityPrefixRepo
): Promise<AutonomousSetupResult> {
  const createdResources: string[] = [];
  const botMember = guild.members.me;
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error('Teaa~ needs **Manage Channels** to set up server logs.');
  }

  let logChannel = guild.channels.cache.find(
    (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'teaa-logs'
  );
  if (!logChannel) {
    logChannel = await guild.channels.create({
      name: 'teaa-logs',
      type: ChannelType.GuildText,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
      ]
    });
    createdResources.push(`Log Channel: <#${logChannel.id}>`);
  }

  await repo.upsertServerLogSettings(guild.id, { defaultChannelId: logChannel.id, enabled: true });

  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setTitle('Teaa~ Server Logs')
    .setDescription('Private server event logging is active. Use the controls below to manage logging.')
    .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('teaa:logs:enableall')
      .setLabel('Enable All')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('teaa:logs:disableall')
      .setLabel('Disable All')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('teaa:logs:status')
      .setLabel('View Configuration')
      .setStyle(ButtonStyle.Primary)
  );
  await logChannel.send({ embeds: [embed], components: [row] });

  return {
    summary: `Server event logs configured in <#${logChannel.id}>.`,
    createdResources
  };
}
