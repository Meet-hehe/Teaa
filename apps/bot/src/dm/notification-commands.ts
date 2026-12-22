import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type MessageActionRowComponentBuilder,
  type User
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type NotificationPreferences,
  type NotificationPreferencesUpdate
} from '@sonora/shared';
import { tokenizeCommandArgs } from '../arg-parser.js';
import { isExpiredDiscordInteractionError } from '../controls.js';
import { buildErrorEmbed, type EmbedBrandContext } from '../embeds.js';
import type { NotificationBridgeClient } from './notification-service.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export function buildNotificationPreferencesPayload(params: {
  user: { id: string; username: string; avatarUrl?: string | null };
  prefs: NotificationPreferences;
  prefix: string;
  brand?: EmbedBrandContext;
  statusNote?: string | null;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { user, prefs, prefix, brand, statusNote } = params;
  const flag = (v: boolean) => (v ? '`Enabled`' : '`Disabled`');

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · DM Notification Preferences`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(`${user.username}'s Notification Settings`)
    .setDescription(
      [
        statusNote ? `_${statusNote}_\n` : '',
        'Control optional Teaa~ DMs below. Security, moderation, and active No-Prefix entitlement notices remain enabled automatically so important account updates are never missed.'
      ]
        .filter(Boolean)
        .join('\n')
    )
    .addFields(
      {
        name: 'Master Optional DMs',
        value: `${flag(prefs.dmsEnabled)} (\`${prefix}notifications on/off\`)`,
        inline: true
      },
      {
        name: 'Economy & Rewards DMs',
        value: `${flag(prefs.economyDms && prefs.dmsEnabled)} (Daily, transfers, refunds)`,
        inline: true
      },
      {
        name: 'Community & Event DMs',
        value: `${flag(prefs.communityDms && prefs.dmsEnabled)} (Giveaways, reminders, rep, VC)`,
        inline: true
      },
      {
        name: 'Reaction-Role DMs (Opt-In)',
        value: `${flag(prefs.reactionRoleDms && prefs.dmsEnabled)} (Self-role assignments)`,
        inline: true
      },
      {
        name: 'Always Active (Security & Access)',
        value: '`Enabled` — Kicks, bans, warnings, timeouts & No-Prefix claim/renewal/expiry alerts.',
        inline: false
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Prefix: ${prefix}notifications settings`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (user.avatarUrl) {
    embed.setThumbnail(user.avatarUrl);
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`sonora:notif:toggle_all:${user.id}`)
      .setLabel(prefs.dmsEnabled ? 'Mute Optional DMs' : 'Enable Optional DMs')
      .setStyle(prefs.dmsEnabled ? ButtonStyle.Secondary : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`sonora:notif:toggle_economy:${user.id}`)
      .setLabel(`Economy: ${prefs.economyDms ? 'ON' : 'OFF'}`)
      .setStyle(prefs.economyDms ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`sonora:notif:toggle_community:${user.id}`)
      .setLabel(`Community: ${prefs.communityDms ? 'ON' : 'OFF'}`)
      .setStyle(prefs.communityDms ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`sonora:notif:toggle_roles:${user.id}`)
      .setLabel(`Reaction Roles: ${prefs.reactionRoleDms ? 'ON' : 'OFF'}`)
      .setStyle(prefs.reactionRoleDms ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

export async function executeNotificationsCommand(params: {
  caller: User;
  args: string[];
  prefix: string;
  bridge: NotificationBridgeClient;
  brand?: EmbedBrandContext;
  responder: {
    send(payload: {
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
      ephemeral?: boolean;
    }): Promise<unknown>;
  };
}): Promise<boolean> {
  const { caller, args, prefix, bridge, brand, responder } = params;
  if (!bridge.isConnected()) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Backend Offline', 'Teaa~ notification settings require the API bridge.', brand)]
    });
    return true;
  }

  const sub = (args[0] ?? 'settings').toLowerCase();
  const arg2 = (args[1] ?? '').toLowerCase();

  try {
    let patch: NotificationPreferencesUpdate | null = null;
    let statusNote: string | null = null;

    if (sub === 'on' || sub === 'enable') {
      patch = { dmsEnabled: true };
      statusNote = 'Enabled optional DM notifications.';
    } else if (sub === 'off' || sub === 'disable') {
      patch = { dmsEnabled: false };
      statusNote = 'Muted optional economy/community DMs (mandatory security & entitlement notices stay active).';
    } else if (sub === 'economy' && (arg2 === 'on' || arg2 === 'off')) {
      patch = { economyDms: arg2 === 'on', ...(arg2 === 'on' ? { dmsEnabled: true } : {}) };
      statusNote = `Economy DM receipts turned **${arg2.toUpperCase()}**.`;
    } else if (sub === 'community' && (arg2 === 'on' || arg2 === 'off')) {
      patch = { communityDms: arg2 === 'on', ...(arg2 === 'on' ? { dmsEnabled: true } : {}) };
      statusNote = `Community & giveaway DMs turned **${arg2.toUpperCase()}**.`;
    } else if ((sub === 'roles' || sub === 'reactionroles') && (arg2 === 'on' || arg2 === 'off')) {
      patch = { reactionRoleDms: arg2 === 'on', ...(arg2 === 'on' ? { dmsEnabled: true } : {}) };
      statusNote = `Reaction-role DM notices turned **${arg2.toUpperCase()}**.`;
    } else if (sub !== 'settings' && sub !== 'status' && sub !== 'show') {
      await responder.send({
        ephemeral: true,
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setTitle('Notifications Usage')
            .setDescription(
              [
                `• \`${prefix}notifications settings\` — View & toggle DM preferences`,
                `• \`${prefix}notifications on\` / \`${prefix}notifications off\` — Toggle optional DMs`,
                `• \`${prefix}notifications economy on|off\` — Toggle token & daily receipts`,
                `• \`${prefix}notifications community on|off\` — Toggle giveaway, reminder & rep DMs`,
                `• \`${prefix}notifications roles on|off\` — Opt in/out of reaction-role DMs`
              ].join('\n')
            )
        ]
      });
      return true;
    }

    const res = patch
      ? await bridge.notificationOp({ action: 'set_prefs', userId: caller.id, patch })
      : await bridge.notificationOp({ action: 'get_prefs', userId: caller.id });

    if (!res.ok || !res.preferences) {
      throw new Error(res.error || 'Could not load notification preferences.');
    }

    const payload = buildNotificationPreferencesPayload({
      user: {
        id: caller.id,
        username: caller.username,
        avatarUrl: caller.displayAvatarURL({ size: 256 })
      },
      prefs: res.preferences,
      prefix,
      brand,
      statusNote
    });

    await responder.send({
      embeds: payload.embeds,
      components: payload.components,
      ephemeral: true
    });
    return true;
  } catch (err) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Notifications Error', sanitizeErrorMessage(err), brand)]
    });
    return true;
  }
}

export async function handleNotificationsPrefixCommand(
  message: Message,
  rawArgs: string,
  params: { prefix: string; bridge: NotificationBridgeClient; brand?: EmbedBrandContext }
): Promise<boolean> {
  return executeNotificationsCommand({
    caller: message.author,
    args: tokenizeCommandArgs(rawArgs),
    prefix: params.prefix,
    bridge: params.bridge,
    brand: params.brand,
    responder: {
      send: async (payload) =>
        message.reply({ embeds: payload.embeds, components: payload.components })
    }
  });
}

export async function handleNotificationsSlashCommand(
  interaction: ChatInputCommandInteraction,
  params: { prefix: string; bridge: NotificationBridgeClient; brand?: EmbedBrandContext }
): Promise<void> {
  const mode = interaction.options.getString('mode');
  const args = mode ? tokenizeCommandArgs(mode) : ['settings'];
  await executeNotificationsCommand({
    caller: interaction.user,
    args,
    prefix: params.prefix,
    bridge: params.bridge,
    brand: params.brand,
    responder: {
      send: async (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        })
    }
  });
}

export async function handleNotificationsButtonInteraction(
  interaction: ButtonInteraction,
  params: {
    bridge: NotificationBridgeClient;
    getGuildPrefix: (guildId: string) => string;
    brand?: EmbedBrandContext;
  }
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:notif:')) return false;

  try {
    const [, , action, ownerUserId] = interaction.customId.split(':');
    if (!ownerUserId || interaction.user.id !== ownerUserId) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildErrorEmbed(
            'Personal Settings Only',
            'Open your own DM settings using `$notifications`.',
            params.brand
          )
        ]
      });
      return true;
    }

    const currentRes = await params.bridge.notificationOp({
      action: 'get_prefs',
      userId: interaction.user.id
    });
    const current = currentRes.preferences;
    if (!current) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Backend Offline', 'Could not load DM preferences.', params.brand)]
      });
      return true;
    }

    let patch: NotificationPreferencesUpdate = {};
    if (action === 'toggle_all') {
      patch = { dmsEnabled: !current.dmsEnabled };
    } else if (action === 'toggle_economy') {
      patch = { economyDms: !current.economyDms, ...(!current.economyDms ? { dmsEnabled: true } : {}) };
    } else if (action === 'toggle_community') {
      patch = {
        communityDms: !current.communityDms,
        ...(!current.communityDms ? { dmsEnabled: true } : {})
      };
    } else if (action === 'toggle_roles') {
      patch = {
        reactionRoleDms: !current.reactionRoleDms,
        ...(!current.reactionRoleDms ? { dmsEnabled: true } : {})
      };
    }

    const updatedRes = await params.bridge.notificationOp({
      action: 'set_prefs',
      userId: interaction.user.id,
      patch
    });
    if (!updatedRes.preferences) {
      throw new Error('Could not save preferences.');
    }

    const prefix = interaction.guildId ? params.getGuildPrefix(interaction.guildId) : '$';
    const payload = buildNotificationPreferencesPayload({
      user: {
        id: interaction.user.id,
        username: interaction.user.username,
        avatarUrl: interaction.user.displayAvatarURL({ size: 256 })
      },
      prefs: updatedRes.preferences,
      prefix,
      brand: params.brand,
      statusNote: 'Preferences saved.'
    });

    await interaction.update({
      embeds: payload.embeds,
      components: payload.components
    });
  } catch (err) {
    if (!isExpiredDiscordInteractionError(err)) {
      await interaction
        .reply({
          flags: MessageFlags.Ephemeral,
          embeds: [buildErrorEmbed('Notifications Error', sanitizeErrorMessage(err), params.brand)]
        })
        .catch(() => undefined);
    }
  }
  return true;
}
