import {
  EmbedBuilder,
  Message,
  type ChatInputCommandInteraction
} from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage, type SonoraConfig } from '@sonora/shared';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import { evaluateThreeLevelPermission } from '../permissions-3level.js';
import { setupServerLogs2Categories } from '../server-logs-2.js';

export interface OwnerServerCommandDeps {
  config: SonoraConfig;
  bridge: any;
  communityRepo?: any;
  brand?: EmbedBrandContext;
}

/**
 * Handles Bot Owner ($owner) commands. Strictly Level 1 (BOT_OWNER).
 */
export async function handleBotOwnerPrefixCommand(
  message: Message,
  command: string,
  rawArgs: string,
  deps: OwnerServerCommandDeps
): Promise<boolean> {
  if (!message.guild) return false;
  const brand = deps.brand;

  const auth = evaluateThreeLevelPermission('BOT_OWNER', {
    userId: message.author.id,
    guild: message.guild,
    config: deps.config,
    isEffectiveOwner: (uId) => deps.bridge.isEffectiveOwner?.(uId)
  });

  if (!auth.allowed) {
    await message.reply({
      embeds: [buildErrorEmbed('Bot Owner Only', auth.reason || 'Restricted to Bot Owner.', brand)]
    }).catch(() => null);
    return true;
  }

  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const sub = tokens[0]?.toLowerCase() || 'help';

  if (sub === 'help') {
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setAuthor({ name: `${BRAND_NAME} · Bot Owner Control Center`, iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('Exclusive Bot Owner Commands')
      .setDescription('Centralized global management and security controls for the Teaa~ bot owner.')
      .addFields(
        { name: '`$owner security`', value: 'Inspect global bridge HMAC & session security parameters.', inline: false },
        { name: '`$owner access`', value: 'Manage global bot administrators and secondary owner grants.', inline: false },
        { name: '`$owner diagnostics`', value: 'View real-time API, Lavalink, and WebSocket bridge metrics.', inline: false },
        { name: '`$owner maintenance`', value: 'Manage global no-prefix grants & runtime locks.', inline: false }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
      .setTimestamp();

    await message.reply({ embeds: [embed] }).catch(() => null);
    return true;
  }

  if (sub === 'security') {
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setAuthor({ name: `${BRAND_NAME} · Security Status`, iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('Bot Owner Security Status')
      .addFields(
        { name: 'Primary Owner ID', value: `\`${deps.config.discord.ownerIds[0] || 'Unset'}\``, inline: true },
        { name: 'Bridge Auth', value: deps.bridge.isConnected() ? '`ONLINE (HMAC v1)`' : '`OFFLINE`', inline: true },
        { name: 'Environment', value: `\`${deps.config.nodeEnv.toUpperCase()}\``, inline: true }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}` })
      .setTimestamp();

    await message.reply({ embeds: [embed] }).catch(() => null);
    return true;
  }

  if (sub === 'diagnostics') {
    const isBridgeConnected = Boolean(deps.bridge.isConnected());
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setAuthor({ name: `${BRAND_NAME} · Global Diagnostics`, iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('System Telemetry')
      .addFields(
        { name: 'API Bridge', value: isBridgeConnected ? '`CONNECTED`' : '`DISCONNECTED`', inline: true },
        { name: 'Node Environment', value: `\`${deps.config.nodeEnv}\``, inline: true },
        { name: 'Command Prefix', value: `\`${deps.config.discord.commandPrefix}\``, inline: true }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}` })
      .setTimestamp();

    await message.reply({ embeds: [embed] }).catch(() => null);
    return true;
  }

  return true;
}

/**
 * Handles Server Owner ($serverconfig / $serverlogs) commands. Strictly Level 2 (SERVER_OWNER).
 */
export async function handleServerOwnerPrefixCommand(
  message: Message,
  command: string,
  rawArgs: string,
  deps: OwnerServerCommandDeps
): Promise<boolean> {
  if (!message.guild) return false;
  const brand = deps.brand;

  const auth = evaluateThreeLevelPermission('SERVER_OWNER', {
    userId: message.author.id,
    guild: message.guild,
    config: deps.config,
    isEffectiveOwner: (uId) => deps.bridge.isEffectiveOwner?.(uId)
  });

  if (!auth.allowed) {
    await message.reply({
      embeds: [buildErrorEmbed('Server Owner Only', auth.reason || 'Restricted to Server Owner.', brand)]
    }).catch(() => null);
    return true;
  }

  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const sub = tokens[0]?.toLowerCase() || 'setup';

  if (command === 'serverlogs' || sub === 'setup') {
    const setupResult = await setupServerLogs2Categories(message.guild);
    const allChannels = [
      ...setupResult.createdChannels,
      ...setupResult.reusedChannels
    ];

    if (deps.communityRepo?.saveServerLogs2Channels && message.guild.id) {
      deps.communityRepo.saveServerLogs2Channels(message.guild.id, allChannels);
    }

    const totalConfigured = allChannels.length;
    if (setupResult.ok || totalConfigured > 0) {
      const embed = new EmbedBuilder()
        .setColor(0xb9a1d6)
        .setAuthor({ name: `${BRAND_NAME} · Server Logs 2.0`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('TEAA~ SERVER LOGS — Configuration Complete')
        .setDescription(`Auto-configured category **TEAA~ SERVER LOGS** with private channel permissions.`)
        .addFields(
          { name: 'Total Configured Channels', value: `\`${totalConfigured}/22\` active`, inline: true },
          { name: 'Newly Created', value: `\`${setupResult.createdChannels.length}\``, inline: true },
          { name: 'Reused / Existing', value: `\`${setupResult.reusedChannels.length}\``, inline: true },
          { name: 'Category Permissions', value: '`Private (@everyone ViewChannel: false)`', inline: false }
        )
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp();

      if (setupResult.failedChannels.length > 0) {
        embed.addFields({
          name: 'Failed Channels',
          value: setupResult.failedChannels.map((f) => `\`#${f.eventType}\`: ${f.reason}`).join('\n').slice(0, 1000),
          inline: false
        });
      }

      await message.reply({ embeds: [embed] }).catch(() => null);
    } else {
      const embed = buildErrorEmbed(
        'Server Logs Setup Failed',
        setupResult.error || 'Failed to create logging channels in Discord.',
        brand
      );
      await message.reply({ embeds: [embed] }).catch(() => null);
    }
    return true;
  }

  return true;
}

/**
 * Handles Server Owner slash commands (/serverlogs).
 * Defers the interaction IMMEDIATELY (within < 500ms) to satisfy Discord's 3-second acknowledgement deadline,
 * runs the channel setup, saves SQLite mappings, and edits the deferred reply.
 */
export async function handleServerOwnerSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: OwnerServerCommandDeps
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({
      ephemeral: true,
      embeds: [buildErrorEmbed('Server Required', 'This command can only be run inside a server.', deps.brand)]
    }).catch(() => null);
    return;
  }

  const auth = evaluateThreeLevelPermission('SERVER_OWNER', {
    userId: interaction.user.id,
    guild: interaction.guild,
    config: deps.config,
    isEffectiveOwner: (uId) => deps.bridge.isEffectiveOwner?.(uId)
  });

  if (!auth.allowed) {
    await interaction.reply({
      ephemeral: true,
      embeds: [buildErrorEmbed('Server Owner Only', auth.reason || 'Restricted to Server Owner.', deps.brand)]
    }).catch(() => null);
    return;
  }

  // IMMEDIATELY DEFER REPLY to satisfy Discord 3-second interaction deadline!
  await interaction.deferReply({ ephemeral: false }).catch(() => null);

  try {
    const setupResult = await setupServerLogs2Categories(interaction.guild);
    const allChannels = [
      ...setupResult.createdChannels,
      ...setupResult.reusedChannels
    ];

    if (deps.communityRepo?.saveServerLogs2Channels && interaction.guild.id) {
      deps.communityRepo.saveServerLogs2Channels(interaction.guild.id, allChannels);
    }

    const totalConfigured = allChannels.length;
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setAuthor({ name: `${BRAND_NAME} · Server Logs 2.0`, iconURL: deps.brand?.botAvatarUrl || undefined })
      .setTitle('TEAA~ SERVER LOGS — Configuration Complete')
      .setDescription('Auto-configured category **TEAA~ SERVER LOGS** with private channel permissions.')
      .addFields(
        { name: 'Total Configured Channels', value: `\`${totalConfigured}/22\` active`, inline: true },
        { name: 'Newly Created', value: `\`${setupResult.createdChannels.length}\``, inline: true },
        { name: 'Reused / Existing', value: `\`${setupResult.reusedChannels.length}\``, inline: true },
        { name: 'Category Permissions', value: '`Private (@everyone ViewChannel: false)`', inline: false }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: deps.brand?.botAvatarUrl || undefined })
      .setTimestamp();

    if (setupResult.failedChannels.length > 0) {
      embed.addFields({
        name: 'Failed Channels',
        value: setupResult.failedChannels.map((f) => `\`#${f.eventType}\`: ${f.reason}`).join('\n').slice(0, 1000),
        inline: false
      });
    }

    await interaction.editReply({ embeds: [embed] }).catch(() => null);
  } catch (err) {
    await interaction.editReply({
      embeds: [buildErrorEmbed('Server Logs Setup Error', sanitizeErrorMessage(err), deps.brand)]
    }).catch(() => null);
  }
}
