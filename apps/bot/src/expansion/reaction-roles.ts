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
  type Role,
  type TextChannel
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type ReactionRoleItem,
  type ReactionRolePanel
} from '@sonora/shared';
import { parseRoleMentionOrId, tokenizeCommandArgs } from '../arg-parser.js';
import { isExpiredDiscordInteractionError } from '../controls.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { DmNotificationService } from '../dm/notification-service.js';
import {
  evaluateRoleAssignmentHierarchy,
  type ExpansionBridgeCaller
} from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;

function buttonStyleFromKey(style: ReactionRoleItem['style']): ButtonStyle {
  switch (style) {
    case 'primary':
      return ButtonStyle.Primary;
    case 'success':
      return ButtonStyle.Success;
    case 'danger':
      return ButtonStyle.Danger;
    default:
      return ButtonStyle.Secondary;
  }
}

export function buildReactionPanelEmbed(
  panel: ReactionRolePanel,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const roleLines =
    panel.items.length === 0
      ? '*No roles attached yet. Admins: use `$reactionrole add ' + panel.id + ' @role [label]`.*'
      : panel.items
          .map((item) => `• ${item.emoji ? `${item.emoji} ` : ''}<@&${item.roleId}> — **${item.label}**`)
          .join('\n');

  return new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Self-Assignable Roles`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(panel.title)
    .setDescription(`${panel.description}\n\n${roleLines}`)
    .setFooter({
      text: `Panel ID: ${panel.id} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();
}

export function buildReactionPanelComponents(
  panel: ReactionRolePanel
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  if (panel.items.length === 0) return [];
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  for (let i = 0; i < panel.items.length && rows.length < 3; i += 5) {
    const slice = panel.items.slice(i, i + 5);
    const row = new ActionRowBuilder<ButtonBuilder>();
    for (const item of slice) {
      const btn = new ButtonBuilder()
        .setCustomId(`anu:rr:${panel.id}:${item.roleId}`)
        .setLabel(item.label.slice(0, 80))
        .setStyle(buttonStyleFromKey(item.style));
      if (item.emoji) {
        btn.setEmoji(item.emoji);
      }
      row.addComponents(btn);
    }
    rows.push(row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
  }
  return rows;
}

async function syncPanelMessageOnDiscord(
  client: Client,
  panel: ReactionRolePanel,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!panel.messageId) return;
  const ch = await client.channels.fetch(panel.channelId).catch(() => null);
  if (!ch || !ch.isTextBased() || !('messages' in ch)) return;
  const msg = await ch.messages.fetch(panel.messageId).catch(() => null);
  if (!msg) return;
  await msg
    .edit({
      embeds: [buildReactionPanelEmbed(panel, brand)],
      components: buildReactionPanelComponents(panel)
    })
    .catch(() => undefined);
}

export async function handleReactionRoleButtonInteraction(
  interaction: ButtonInteraction,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext,
  dmService?: DmNotificationService
): Promise<boolean> {
  if (!interaction.customId.startsWith('anu:rr:')) return false;
  const parts = interaction.customId.split(':');
  const panelId = parts[2];
  const roleId = parts[3];
  if (!panelId || !roleId) return false;

  try {
    if (!interaction.guild) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Server Required', 'Reaction roles only work inside Discord servers.', brand)]
      });
      return true;
    }

    const panelRes = await bridge.expansionOp({ action: 'rr_get', panelId });
    const panel = panelRes.reactionPanel;
    if (!panel || panel.guildId !== interaction.guild.id) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Panel Removed', 'This reaction role panel is no longer active.', brand)]
      });
      return true;
    }

    const configuredItem = panel.items.find((i) => i.roleId === roleId);
    if (!configuredItem) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Role Removed', 'That role option is no longer assigned to this panel.', brand)]
      });
      return true;
    }

    const role =
      interaction.guild.roles.cache.get(roleId) ??
      (await interaction.guild.roles.fetch(roleId).catch(() => null));
    if (!role) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Missing Role', 'That role no longer exists on this server.', brand)]
      });
      return true;
    }

    const botMember =
      interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Bot Permission Missing', 'Teaa~ needs **Manage Roles** permission.', brand)]
      });
      return true;
    }

    const hierarchy = evaluateRoleAssignmentHierarchy({
      actorId: interaction.guild.ownerId,
      actorHighestRolePos: botMember.roles.highest.position,
      botHighestRolePos: botMember.roles.highest.position,
      guildOwnerId: interaction.guild.ownerId,
      rolePosition: role.position,
      roleManaged: role.managed,
      isEveryone: role.id === interaction.guild.id
    });
    if (!hierarchy.allowed) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Role Hierarchy Error', hierarchy.reason || 'Role cannot be managed.', brand)]
      });
      return true;
    }

    const member =
      interaction.member instanceof GuildMember
        ? interaction.member
        : await interaction.guild.members.fetch(interaction.user.id);

    const hasRole = member.roles.cache.has(role.id);
    if (hasRole) {
      await member.roles.remove(role, `Reaction Role panel ${panel.id}`);
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildSuccessEmbed('Role Removed', `Removed <@&${role.id}> from your profile.`, brand)]
      });
    } else {
      await member.roles.add(role, `Reaction Role panel ${panel.id}`);
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildSuccessEmbed('Role Added', `Granted <@&${role.id}> to your profile.`, brand)]
      });
    }
    if (dmService) {
      void dmService.sendImmediateDm({
        target: interaction.user,
        userId: interaction.user.id,
        guildId: interaction.guild.id,
        category: 'community',
        eventType: 'reaction_role',
        mandatory: false,
        payload: {
          guildName: interaction.guild.name,
          roleName: role.name,
          operation: hasRole ? 'removed' : 'added'
        }
      });
    }
    return true;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) return true;
    await interaction
      .reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Role Toggle Failed', sanitizeErrorMessage(error), brand)]
      })
      .catch(() => undefined);
    return true;
  }
}

function resolveGuildRole(guild: Guild, rawArg: string): Role | null {
  const roleId = parseRoleMentionOrId(rawArg);
  if (roleId) return guild.roles.cache.get(roleId) ?? null;
  const lowered = rawArg.trim().toLowerCase();
  return guild.roles.cache.find((r) => r.name.toLowerCase() === lowered) ?? null;
}

export async function executeReactionRoleCommand(
  subcommand: string,
  args: string[],
  rawArgsAfterSub: string,
  ctx: {
    guild: Guild;
    caller: GuildMember;
    botMember: GuildMember;
    channel: TextChannel | null;
    bridge: ExpansionBridgeCaller;
    brand?: EmbedBrandContext;
  },
  responder: {
    send(payload: {
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
      ephemeral?: boolean;
    }): Promise<unknown>;
  }
): Promise<boolean> {
  const { guild, caller, botMember, channel, bridge, brand } = ctx;
  const sub = (subcommand || 'list').toLowerCase();

  if (sub !== 'list' && !caller.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Missing Permission', 'You need **Manage Roles** to configure reaction roles.', brand)]
    });
    return true;
  }

  try {
    if (sub === 'list') {
      const res = await bridge.expansionOp({ action: 'rr_list', guildId: guild.id });
      const panels = res.reactionPanels ?? [];
      const text =
        panels.length === 0
          ? 'No reaction role panels configured yet. Create one with `$reactionrole create Title | Description`.'
          : panels
              .map(
                (p) =>
                  `• **${p.title}** (\`${p.id}\`) in <#${p.channelId}> — ${p.items.length} role(s)`
              )
              .join('\n');
      await responder.send({
        embeds: [buildSuccessEmbed(`Reaction Role Panels (${panels.length})`, text, brand)]
      });
      return true;
    }

    if (sub === 'create') {
      if (!channel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Text Channel Required', 'Create reaction panels in a server text channel.', brand)]
        });
        return true;
      }
      const [rawTitle, rawDesc] = rawArgsAfterSub.split('|').map((s) => s.trim());
      const title = (rawTitle || 'Choose Your Roles').slice(0, 150);
      const description = (
        rawDesc || 'Click any button below to add or remove a role from your profile.'
      ).slice(0, 1500);

      const created = await bridge.expansionOp({
        action: 'rr_create',
        guildId: guild.id,
        channelId: channel.id,
        title,
        description,
        mode: 'buttons',
        createdBy: caller.id
      });
      const panel = created.reactionPanel!;
      const sent = (await responder.send({
        embeds: [buildReactionPanelEmbed(panel, brand)],
        components: buildReactionPanelComponents(panel)
      })) as { id?: string } | null;

      if (sent?.id) {
        await bridge.expansionOp({
          action: 'rr_set_message',
          panelId: panel.id,
          messageId: sent.id
        });
      }
      return true;
    }

    if (sub === 'add') {
      const panelId = args[0]?.trim();
      const roleArg = args[1];
      if (!panelId || !roleArg) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Missing Arguments',
              'Usage: `$reactionrole add <panelId> @role [button label]`',
              brand
            )
          ]
        });
        return true;
      }
      if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Bot Permission Missing', 'Teaa~ needs **Manage Roles** permission.', brand)]
        });
        return true;
      }

      const role = resolveGuildRole(guild, roleArg);
      if (!role) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Role Not Found', 'Mention a valid role or provide its ID/name.', brand)]
        });
        return true;
      }

      const check = evaluateRoleAssignmentHierarchy({
        actorId: caller.id,
        actorHighestRolePos: caller.roles.highest.position,
        botHighestRolePos: botMember.roles.highest.position,
        guildOwnerId: guild.ownerId,
        rolePosition: role.position,
        roleManaged: role.managed,
        isEveryone: role.id === guild.id
      });
      if (!check.allowed) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Role Hierarchy Blocked', check.reason || 'Cannot manage that role.', brand)]
        });
        return true;
      }

      const label = (args.slice(2).join(' ').trim() || role.name).slice(0, 80);
      const updated = await bridge.expansionOp({
        action: 'rr_add_item',
        panelId,
        roleId: role.id,
        roleName: role.name,
        label,
        style: 'secondary'
      });
      if (!updated.ok || !updated.reactionPanel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Panel Not Found', updated.error || `Panel \`${panelId}\` not found.`, brand)]
        });
        return true;
      }

      await syncPanelMessageOnDiscord(guild.client, updated.reactionPanel, brand);
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Reaction Role Added',
            `Bound <@&${role.id}> (**${label}**) to panel \`${panelId}\`.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'remove') {
      const panelId = args[0]?.trim();
      const roleArg = args[1];
      if (!panelId || !roleArg) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Usage', 'Use `$reactionrole remove <panelId> @role`', brand)]
        });
        return true;
      }
      const roleId = parseRoleMentionOrId(roleArg) ?? resolveGuildRole(guild, roleArg)?.id ?? roleArg;
      const updated = await bridge.expansionOp({
        action: 'rr_remove_item',
        panelId,
        roleId
      });
      if (!updated.ok || !updated.reactionPanel) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Panel Not Found', updated.error || `Panel \`${panelId}\` not found.`, brand)]
        });
        return true;
      }
      await syncPanelMessageOnDiscord(guild.client, updated.reactionPanel, brand);
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Reaction Role Removed',
            `Removed <@&${roleId}> from panel \`${panelId}\`.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'delete') {
      const panelId = args[0]?.trim();
      if (!panelId) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Panel ID Required', 'Use `$reactionrole delete <panelId>`.', brand)]
        });
        return true;
      }
      const existing = await bridge.expansionOp({ action: 'rr_get', panelId }).catch(() => null);
      const res = await bridge.expansionOp({ action: 'rr_delete', guildId: guild.id, panelId });
      if (!res.ok) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Panel Not Found', res.error || `Panel \`${panelId}\` not found.`, brand)]
        });
        return true;
      }
      if (existing?.reactionPanel?.messageId) {
        const ch = await guild.channels.fetch(existing.reactionPanel.channelId).catch(() => null);
        if (ch && ch.isTextBased() && 'messages' in ch) {
          const msg = await ch.messages.fetch(existing.reactionPanel.messageId).catch(() => null);
          await msg?.delete().catch(() => undefined);
        }
      }
      await responder.send({
        embeds: [buildSuccessEmbed('Reaction Role Panel Deleted', `Removed panel \`${panelId}\`.`, brand)]
      });
      return true;
    }

    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Reaction Roles Usage',
          'Subcommands: `create <title | desc>`, `add <panelId> @role [label]`, `remove <panelId> @role`, `delete <panelId>`, `list`.',
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Reaction Role Error', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleReactionRolePrefixCommand(
  message: Message,
  rawArgs: string,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const botMember =
    message.guild.members.me ?? (await message.guild.members.fetchMe().catch(() => null));
  if (!botMember) return false;
  const trimmed = rawArgs.trim();
  const spaceIdx = trimmed.search(/\s/);
  const sub = spaceIdx === -1 ? trimmed || 'list' : trimmed.slice(0, spaceIdx);
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
  const args = tokenizeCommandArgs(rest);
  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;

  return executeReactionRoleCommand(
    sub,
    args,
    rest,
    { guild: message.guild, caller: message.member, botMember, channel, bridge, brand },
    { send: async (payload) => message.reply({ embeds: payload.embeds, components: payload.components }) }
  );
}

export async function handleReactionRoleSlashCommand(
  interaction: ChatInputCommandInteraction,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);
  const botMember = interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
  const sub = interaction.options.getSubcommand(true);

  const args: string[] = [];
  let rawRest = '';
  if (sub === 'create') {
    const title = interaction.options.getString('title', true);
    const description =
      interaction.options.getString('description') ??
      'Click any button below to add or remove a role from your profile.';
    rawRest = `${title} | ${description}`;
  } else if (sub === 'add') {
    args.push(interaction.options.getString('panel_id', true));
    args.push(interaction.options.getRole('role', true).id);
    const label = interaction.options.getString('label');
    if (label) args.push(label);
  } else if (sub === 'remove') {
    args.push(interaction.options.getString('panel_id', true));
    args.push(interaction.options.getRole('role', true).id);
  } else if (sub === 'delete') {
    args.push(interaction.options.getString('panel_id', true));
  }

  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  await executeReactionRoleCommand(
    sub,
    args,
    rawRest,
    { guild: interaction.guild, caller, botMember, channel, bridge, brand },
    {
      send: async (payload) => {
        const opts = {
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        };
        if (interaction.replied || interaction.deferred) return interaction.followUp(opts);
        return interaction.reply(opts);
      }
    }
  );
}
