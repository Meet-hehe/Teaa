import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type Message,
  type MessageActionRowComponentBuilder,
  type User
} from 'discord.js';
import {
  PERMISSION_ERRORS,
  evaluateAdminPermission,
  evaluatePermission,
  evaluatePlaybackPermission,
  evaluateServerAdminPermission
} from '@sonora/music-core';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  DEFAULT_COMMAND_PREFIX,
  sanitizeErrorMessage,
  validateCustomPrefix,
  type ApprovedUser,
  type NoPrefixGrant,
  type SonoraConfig
} from '@sonora/shared';
import { resolveDiscordUserByArg, tokenizeCommandArgs } from './arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from './embeds.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export interface PrefixNoPrefixStore {
  getGuildPrefix(guildId: string): string;
  prefixOp(
    payload:
      | { action: 'get'; guildId: string; guildName?: string }
      | { action: 'set'; guildId: string; guildName: string; actorId: string; prefix: string }
      | { action: 'reset'; guildId: string; guildName: string; actorId: string }
  ): Promise<{ guildId?: string; prefix?: string }>;
  noprefixOp(
    payload:
      | {
          action: 'grant';
          guildId: string;
          userId: string;
          username: string | null;
          grantedBy: string;
          note: string | null;
        }
      | { action: 'revoke'; guildId: string; userId: string; revokedBy: string }
      | { action: 'list'; guildId?: string }
      | { action: 'check'; guildId: string; userId: string }
  ): Promise<{
    hasAccess?: boolean;
    removed?: boolean;
    grant?: NoPrefixGrant | null;
    grants: NoPrefixGrant[];
  }>;
  getEffectiveAllowedUserIds?(guildId?: string | null): string[];
}

export interface UserAccessStore {
  getEffectiveAllowedUserIds?(guildId?: string | null): string[];
  accessOp(
    payload:
      | {
          action: 'add';
          guildId: string;
          userId: string;
          username: string | null;
          addedBy: string;
          note: string | null;
        }
      | { action: 'remove'; guildId: string; userId: string; removedBy: string }
      | { action: 'list'; guildId?: string }
      | { action: 'check'; guildId: string; userId: string }
      | {
          action: 'admin_add';
          userId: string;
          username: string | null;
          addedBy: string;
          note: string | null;
        }
      | { action: 'admin_remove'; userId: string; removedBy: string }
      | { action: 'admin_list' }
  ): Promise<{
    ok?: boolean;
    hasAccess?: boolean;
    removed?: boolean;
    approval?: ApprovedUser | null;
    approvedUsers?: ApprovedUser[];
    admin?: { userId: string; username: string | null };
    admins?: Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>;
    error?: string;
  }>;
  noprefixOp?: PrefixNoPrefixStore['noprefixOp'];
}

export function canManageApprovedUsers(params: {
  config: SonoraConfig;
  userId: string;
  guildId: string;
  userRoleIds: string[];
  allowedUserIds?: string[];
  djRoleId?: string | null;
}): { allowed: boolean; reason?: string } {
  const decision = evaluateAdminPermission({
    userId: params.userId,
    guildId: params.guildId,
    userRoleIds: params.userRoleIds,
    ownerIds: params.config.discord.ownerIds,
    allowedUserIds: params.allowedUserIds ?? params.config.discord.allowedUserIds,
    allowedGuildIds: params.config.discord.allowedGuildIds,
    djRoleId: params.djRoleId ?? null
  });
  return decision.allowed ? { allowed: true } : { allowed: false, reason: decision.reason };
}

export function canManageServerPrefix(params: {
  config: SonoraConfig;
  userId: string;
  guildId: string;
  userRoleIds: string[];
  hasManageGuild: boolean;
  allowedUserIds?: string[];
  djRoleId?: string | null;
}): { allowed: boolean; isOwner: boolean; reason?: string } {
  const decision = evaluateServerAdminPermission({
    userId: params.userId,
    guildId: params.guildId,
    userRoleIds: params.userRoleIds,
    ownerIds: params.config.discord.ownerIds,
    allowedUserIds: params.allowedUserIds ?? params.config.discord.allowedUserIds,
    allowedGuildIds: params.config.discord.allowedGuildIds,
    djRoleId: params.djRoleId ?? null,
    isServerAdmin: params.hasManageGuild
  });
  if (!decision.allowed) {
    return { allowed: false, isOwner: false, reason: decision.reason };
  }
  return { allowed: true, isOwner: decision.role === 'owner' };
}

export function canManageNoPrefixAccess(params: {
  config: SonoraConfig;
  userId: string;
  guildId: string;
  userRoleIds: string[];
  allowedUserIds?: string[];
  djRoleId?: string | null;
}): { allowed: boolean; reason?: string } {
  const decision = evaluateAdminPermission({
    userId: params.userId,
    guildId: params.guildId,
    userRoleIds: params.userRoleIds,
    ownerIds: params.config.discord.ownerIds,
    allowedUserIds: params.allowedUserIds ?? params.config.discord.allowedUserIds,
    allowedGuildIds: params.config.discord.allowedGuildIds,
    djRoleId: params.djRoleId ?? null
  });
  return decision.allowed ? { allowed: true } : { allowed: false, reason: decision.reason };
}

function buildPrefixOverviewEmbed(params: {
  guildName: string;
  prefix: string;
  title: string;
  description: string;
  brand?: EmbedBrandContext;
}): EmbedBuilder {
  const { guildName, prefix, title, description, brand } = params;
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `Teaa~ · Server Prefix`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(title)
    .setDescription(description)
    .addFields(
      { name: 'Active Prefix', value: `\`${prefix}\``, inline: true },
      { name: 'Default Prefix', value: `\`${DEFAULT_COMMAND_PREFIX}\``, inline: true },
      {
        name: 'Quick Examples',
        value: `\`${prefix}play <song>\` · \`${prefix}join\` · \`${prefix}queue\` · \`${prefix}help\``,
        inline: false
      }
    )
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guildName}`,
      iconURL: brand?.botAvatarUrl || undefined
    });
  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  return embed;
}

function buildPrefixControlsRow(
  prefix: string,
  canReset: boolean
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:cfg:prefix:reset')
      .setLabel(`Reset to ${DEFAULT_COMMAND_PREFIX}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canReset || prefix === DEFAULT_COMMAND_PREFIX),
    new ButtonBuilder()
      .setCustomId('sonora:help:cat:access:home')
      .setLabel('Access & Prefix Help')
      .setStyle(ButtonStyle.Primary)
  ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;
}

function extractMemberRolesAndManageGuild(
  member: GuildMember | null,
  interaction: ChatInputCommandInteraction | ButtonInteraction
): { roleIds: string[]; hasManageGuild: boolean } {
  if (member) {
    return {
      roleIds: [...member.roles.cache.keys()],
      hasManageGuild: member.permissions.has(PermissionFlagsBits.ManageGuild)
    };
  }
  const fallbackRoles =
    interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
      ? interaction.member.roles
      : [];
  const hasManageGuild = Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
  );
  return { roleIds: fallbackRoles, hasManageGuild };
}

export interface AccessPrefixResponder {
  send(payload: {
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
    ephemeral?: boolean;
  }): Promise<unknown>;
}

/**
 * Shared executor used identically by `/settings prefix ...` and `$settings prefix ...`.
 */
export async function executeSettingsPrefix(
  input: {
    guild: Guild;
    userId: string;
    roleIds: string[];
    hasManageGuild: boolean;
    subcommand: 'show' | 'set' | 'reset';
    prefixValue?: string;
  },
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  responder: AccessPrefixResponder,
  brand?: EmbedBrandContext
): Promise<void> {
  const { guild, userId, roleIds, hasManageGuild, subcommand: sub } = input;

  const allowedUserIds =
    deps.store.getEffectiveAllowedUserIds?.(guild.id) ?? deps.config.discord.allowedUserIds;

  const basePerm = evaluatePlaybackPermission({
    userId,
    guildId: guild.id,
    userRoleIds: roleIds,
    ownerIds: deps.config.discord.ownerIds,
    allowedUserIds,
    allowedGuildIds: deps.config.discord.allowedGuildIds,
    djRoleId: deps.getDjRoleId?.(guild.id) ?? null
  });
  if (!basePerm.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', basePerm.reason, brand)]
    });
    return;
  }

  try {
    if (sub === 'show') {
      const res = await deps.store.prefixOp({
        action: 'get',
        guildId: guild.id,
        guildName: guild.name
      });
      const activePrefix = res.prefix || deps.store.getGuildPrefix(guild.id);
      const canReset = basePerm.role === 'owner' || hasManageGuild;
      await responder.send({
        embeds: [
          buildPrefixOverviewEmbed({
            guildName: guild.name,
            prefix: activePrefix,
            title: `${guild.name} · Command Prefix`,
            description:
              'Commands in this server respond to the active prefix below. Slash commands (`/`) and approved no-prefix access continue working independently.',
            brand
          })
        ],
        components: [buildPrefixControlsRow(activePrefix, canReset)]
      });
      return;
    }

    const managePerm = canManageServerPrefix({
      config: deps.config,
      userId,
      guildId: guild.id,
      userRoleIds: roleIds,
      hasManageGuild,
      allowedUserIds,
      djRoleId: deps.getDjRoleId?.(guild.id) ?? null
    });
    if (!managePerm.allowed) {
      await responder.send({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Permission Required',
            managePerm.reason || 'Manage Server permission is required.',
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'set') {
      const candidate = input.prefixValue ?? '';
      const validation = validateCustomPrefix(candidate);
      if (!validation.ok) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Prefix', validation.reason, brand)]
        });
        return;
      }

      const result = await deps.store.prefixOp({
        action: 'set',
        guildId: guild.id,
        guildName: guild.name,
        actorId: userId,
        prefix: validation.prefix
      });
      const updatedPrefix = result.prefix || validation.prefix;
      await responder.send({
        embeds: [
          buildPrefixOverviewEmbed({
            guildName: guild.name,
            prefix: updatedPrefix,
            title: 'Server Prefix Updated',
            description: `Custom command prefix for **${guild.name}** is now \`${updatedPrefix}\`.`,
            brand
          })
        ],
        components: [buildPrefixControlsRow(updatedPrefix, true)]
      });
      return;
    }

    if (sub === 'reset') {
      const result = await deps.store.prefixOp({
        action: 'reset',
        guildId: guild.id,
        guildName: guild.name,
        actorId: userId
      });
      const resetPrefix = result.prefix || DEFAULT_COMMAND_PREFIX;
      await responder.send({
        embeds: [
          buildPrefixOverviewEmbed({
            guildName: guild.name,
            prefix: resetPrefix,
            title: 'Server Prefix Reset',
            description: `Restored the command prefix for **${guild.name}** to default \`${resetPrefix}\`.`,
            brand
          })
        ],
        components: [buildPrefixControlsRow(resetPrefix, true)]
      });
    }
  } catch (err) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Prefix Update Failed', sanitizeErrorMessage(err), brand)]
    });
  }
}

export async function handleSettingsSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild || !interaction.guildId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Server Required',
          'Server prefix settings are scoped to an approved Discord server.',
          brand
        )
      ]
    });
    return;
  }

  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(true);
  if (group !== 'prefix' || (sub !== 'show' && sub !== 'set' && sub !== 'reset')) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Unsupported Option', 'Use `/settings prefix show|set|reset`.', brand)]
    });
    return;
  }

  const guild = interaction.guild;
  const member = await guild.members.fetch(interaction.user.id).catch(() => null);
  const { roleIds, hasManageGuild } = extractMemberRolesAndManageGuild(member, interaction);

  await executeSettingsPrefix(
    {
      guild,
      userId: interaction.user.id,
      roleIds,
      hasManageGuild,
      subcommand: sub,
      prefixValue: sub === 'set' ? interaction.options.getString('value', true) : undefined
    },
    deps,
    {
      send: (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        })
    },
    brand
  );
}

export async function handleSettingsPrefixCommand(
  message: Message,
  rawArgs: string,
  prefix: string,
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const tokens = tokenizeCommandArgs(rawArgs);
  const group = tokens[0]?.toLowerCase();
  if (group !== 'prefix') {
    await message.reply({
      embeds: [
        buildErrorEmbed(
          'Settings Usage',
          `Use \`${prefix}settings prefix show\`, \`${prefix}settings prefix set <prefix>\`, or \`${prefix}settings prefix reset\`.`,
          brand
        )
      ]
    });
    return;
  }

  const subRaw = (tokens[1]?.toLowerCase() ?? 'show') as 'show' | 'set' | 'reset';
  if (subRaw !== 'show' && subRaw !== 'set' && subRaw !== 'reset') {
    await message.reply({
      embeds: [
        buildErrorEmbed(
          'Invalid Prefix Action',
          `Use \`${prefix}settings prefix show\`, \`${prefix}settings prefix set <prefix>\`, or \`${prefix}settings prefix reset\`.`,
          brand
        )
      ]
    });
    return;
  }

  const guild = message.guild;
  const member = message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member ? [...member.roles.cache.keys()] : [];
  const hasManageGuild = Boolean(member?.permissions.has(PermissionFlagsBits.ManageGuild));
  // Preserve raw remainder after `prefix set ` so whitespace inside invalid prefix attempts like `$settings prefix set ! ` is rejected properly rather than stripped
  const setRemainderMatch =
    subRaw === 'set' ? rawArgs.trim().match(/^prefix\s+set\s*([\s\S]*)$/i) : null;
  const prefixValue = setRemainderMatch ? setRemainderMatch[1] : tokens[2] ?? '';

  await executeSettingsPrefix(
    {
      guild,
      userId: message.author.id,
      roleIds,
      hasManageGuild,
      subcommand: subRaw,
      prefixValue
    },
    deps,
    {
      send: (payload) =>
        message.reply({
          embeds: payload.embeds,
          components: payload.components
        })
    },
    brand
  );
}

export async function handlePrefixButtonInteraction(
  interaction: ButtonInteraction,
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (interaction.customId !== 'sonora:cfg:prefix:reset') return false;

  if (!interaction.guild || !interaction.guildId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Server Required', 'This control must be used inside a server.', brand)]
    });
    return true;
  }

  const allowedUserIds =
    deps.store.getEffectiveAllowedUserIds?.(interaction.guildId) ?? deps.config.discord.allowedUserIds;

  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  const { roleIds, hasManageGuild } = extractMemberRolesAndManageGuild(member, interaction);
  const perm = canManageServerPrefix({
    config: deps.config,
    userId: interaction.user.id,
    guildId: interaction.guildId,
    userRoleIds: roleIds,
    hasManageGuild,
    allowedUserIds,
    djRoleId: deps.getDjRoleId?.(interaction.guildId) ?? null
  });

  if (!perm.allowed) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Permission Required',
          perm.reason || 'Manage Server permission is required to reset the prefix.',
          brand
        )
      ]
    });
    return true;
  }

  try {
    const result = await deps.store.prefixOp({
      action: 'reset',
      guildId: interaction.guildId,
      guildName: interaction.guild.name,
      actorId: interaction.user.id
    });
    const resetPrefix = result.prefix || DEFAULT_COMMAND_PREFIX;
    await interaction.update({
      embeds: [
        buildPrefixOverviewEmbed({
          guildName: interaction.guild.name,
          prefix: resetPrefix,
          title: 'Server Prefix Reset',
          description: `Restored the command prefix for **${interaction.guild.name}** to \`${resetPrefix}\`.`,
          brand
        })
      ],
      components: [buildPrefixControlsRow(resetPrefix, true)]
    });
  } catch (err) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Reset Failed', sanitizeErrorMessage(err), brand)]
    });
  }
  return true;
}

/**
 * Shared executor used identically by `/noprefix ...` and `$noprefix ...`.
 */
export async function executeNoPrefixAction(
  input: {
    guild: Guild;
    userId: string;
    roleIds: string[];
    subcommand: 'add' | 'remove' | 'grant' | 'revoke' | 'list' | 'check' | 'status' | 'claim' | 'requirements' | 'reqs';
    targetUser?: User | null;
    scope?: 'guild' | 'global';
    note?: string | null;
  },
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  responder: AccessPrefixResponder,
  brand?: EmbedBrandContext
): Promise<void> {
  const { guild, userId, roleIds } = input;
  const sub: 'grant' | 'revoke' | 'list' | 'check' | 'claim' | 'requirements' | 'reqs' =
    input.subcommand === 'add'
      ? 'grant'
      : input.subcommand === 'remove'
        ? 'revoke'
        : input.subcommand === 'status'
          ? 'check'
          : input.subcommand;

  const allowedUserIds =
    deps.store.getEffectiveAllowedUserIds?.(guild.id) ?? deps.config.discord.allowedUserIds;

  const basePerm = evaluatePlaybackPermission({
    userId,
    guildId: guild.id,
    userRoleIds: roleIds,
    ownerIds: deps.config.discord.ownerIds,
    allowedUserIds,
    allowedGuildIds: deps.config.discord.allowedGuildIds,
    djRoleId: deps.getDjRoleId?.(guild.id) ?? null
  });

  if (!basePerm.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', basePerm.reason, brand)]
    });
    return;
  }

  if ((sub as string) === 'requirements' || (sub as string) === 'reqs') {
    const reqEmbed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: 'Teaa~ · No-Prefix Eligibility', iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('No-Prefix Requirements & Qualification')
      .setDescription(
        'Members can qualify for prefixless command access in **' + guild.name + '** through community eligibility or Token Shop subscriptions.'
      )
      .addFields(
        {
          name: 'Community Criteria',
          value: '• Discord account age: **7+ days**\n• Server membership: **Active in ' + guild.name + '**\n• Standing: **Good (no active timeouts)**',
          inline: false
        },
        {
          name: 'Token Shop Subscriptions',
          value: '• 1 Month No-Prefix: `$claim 1m` (Token Shop)\n• 3 Months No-Prefix: `$claim 3m` (Token Shop)\n• 5 Months No-Prefix: `$claim 5m` (Token Shop)',
          inline: false
        },
        {
          name: 'Owner Grants',
          value: '• Lifetime global/server grants assigned by Teaa~ owners.',
          inline: false
        }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`, iconURL: brand?.botAvatarUrl || undefined })
      .setTimestamp();

    await responder.send({ embeds: [reqEmbed] });
    return;
  }

  if ((sub as string) === 'claim') {
    const res = await deps.store.noprefixOp({
      action: 'check',
      guildId: guild.id,
      userId
    });
    const isOwner = deps.config.discord.ownerIds.includes(userId);
    if (isOwner || res.hasAccess) {
      await responder.send({
        embeds: [
          buildErrorEmbed(
            'Already Active',
            'You already have active no-prefix command access in **' + guild.name + '**. Use `$noprefix status` to view details.',
            brand
          )
        ]
      });
      return;
    }

    const member = await guild.members.fetch(userId).catch(() => null);
    const createdTimestamp = member?.user.createdTimestamp ?? 0;
    const accountAgeDays = Math.floor((Date.now() - createdTimestamp) / (1000 * 60 * 60 * 24));
    const isTimedOut = member?.isCommunicationDisabled() ?? false;

    if (accountAgeDays < 7) {
      await responder.send({
        embeds: [
          buildErrorEmbed(
            'Eligibility Requirements Not Met',
            `Your Discord account age (${accountAgeDays} day(s)) is below the required 7 days.`,
            brand
          )
        ]
      });
      return;
    }

    if (isTimedOut) {
      await responder.send({
        embeds: [
          buildErrorEmbed(
            'Ineligible Standing',
            'You currently have an active server timeout and cannot claim no-prefix access.',
            brand
          )
        ]
      });
      return;
    }

    const claimEmbed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: 'Teaa~ · No-Prefix Claim', iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('Claim Status & Progress')
      .setDescription('Your community standing meets no-prefix criteria in **' + guild.name + '**!')
      .addFields(
        { name: 'Account Age', value: `\`${accountAgeDays} days\` (Passed >= 7 days)`, inline: true },
        { name: 'Server Standing', value: '`Good (No Timeouts)`', inline: true },
        {
          name: 'Next Steps',
          value: 'Use `$claim 1m`, `$claim 3m`, or `$claim 5m` in Token Shop (`$claim`) to activate instant no-prefix, or request owner/staff approval.',
          inline: false
        }
      )
      .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`, iconURL: brand?.botAvatarUrl || undefined })
      .setTimestamp();

    await responder.send({ embeds: [claimEmbed] });
    return;
  }

  if (sub === 'check') {
    const targetUser = input.targetUser;
    if (!targetUser) {
      await responder.send({
        ephemeral: true,
        embeds: [buildErrorEmbed('User Required', 'Specify a valid `@user` or user ID to check.', brand)]
      });
      return;
    }
    if (basePerm.role !== 'owner' && targetUser.id !== userId) {
      await responder.send({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Owner Required',
            PERMISSION_ERRORS.botOwnerRequired,
            brand
          )
        ]
      });
      return;
    }

    const res = await deps.store.noprefixOp({
      action: 'check',
      guildId: guild.id,
      userId: targetUser.id
    });
    const isTargetOwner = deps.config.discord.ownerIds.includes(targetUser.id);
    const hasEffectiveAccess = isTargetOwner || Boolean(res.hasAccess);
    const grant = res.grant ?? null;
    const scopeText = isTargetOwner
      ? 'Global (all allowed servers)'
      : grant
        ? grant.guildId === '*'
          ? 'Global (all allowed servers)'
          : `This Server (${guild.name})`
        : 'None';
    const expiryText = isTargetOwner
      ? 'Owner Access · Global · Always Enabled'
      : grant
        ? grant.expiresAt
          ? `Expires <t:${Math.floor(Date.parse(grant.expiresAt) / 1000)}:F> (<t:${Math.floor(Date.parse(grant.expiresAt) / 1000)}:R>)`
          : `Permanent (${grant.durationKey === 'lifetime' ? 'Lifetime Shop' : 'Owner Grant'})`
        : '—';

    const embed = new EmbedBuilder()
      .setColor(hasEffectiveAccess ? ACCENT_COLOR : SURFACE_COLOR)
      .setAuthor({
        name: 'Teaa~ · No-Prefix Access',
        iconURL: brand?.botAvatarUrl || undefined
      })
      .setTitle(targetUser.username)
      .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
      .setDescription(
        hasEffectiveAccess
          ? `<@${targetUser.id}> is approved to run registered commands without a prefix.`
          : `<@${targetUser.id}> does not currently have no-prefix access in **${guild.name}**.`
      )
      .addFields(
        { name: 'Status', value: hasEffectiveAccess ? 'Approved' : 'Not Granted', inline: true },
        { name: 'Scope', value: scopeText, inline: true },
        ...(isTargetOwner || grant
          ? [
              { name: 'Entitlement', value: expiryText, inline: false },
              ...(grant
                ? [
                    {
                      name: 'Granted By',
                      value: `<@${grant.grantedBy}> (<t:${Math.floor(new Date(grant.createdAt).getTime() / 1000)}:R>)`,
                      inline: false
                    }
                  ]
                : [])
            ]
          : [])
      )
      .setTimestamp()
      .setFooter({
        text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
        iconURL: brand?.botAvatarUrl || undefined
      });

    await responder.send({ embeds: [embed], ephemeral: true });
    return;
  }

  // grant, revoke, list require strict SONORA owner authorization
  const ownerPerm = canManageNoPrefixAccess({
    config: deps.config,
    userId,
    guildId: guild.id,
    userRoleIds: roleIds,
    allowedUserIds,
    djRoleId: deps.getDjRoleId?.(guild.id) ?? null
  });
  if (!ownerPerm.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Owner Only', ownerPerm.reason || 'Teaa~ owner access required.', brand)]
    });
    return;
  }

  try {
    if (sub === 'grant') {
      const targetUser = input.targetUser;
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('User Required', 'Mention a user to grant no-prefix access (`noprefix grant @user [global]`).', brand)]
        });
        return;
      }
      if (targetUser.bot) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Target',
              'Bots cannot be granted no-prefix command access.',
              brand
            )
          ]
        });
        return;
      }

      const scope = input.scope ?? 'guild';
      const note = input.note?.trim() || null;
      const scopeGuildId = scope === 'global' ? '*' : guild.id;

      await deps.store.noprefixOp({
        action: 'grant',
        guildId: scopeGuildId,
        userId: targetUser.id,
        username: targetUser.username,
        grantedBy: userId,
        note
      });

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: 'Teaa~ · No-Prefix Access', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('No-Prefix Access Granted')
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(
          `<@${targetUser.id}> can now use registered commands without typing a prefix in ${
            scope === 'global' ? '**all allowed servers**' : `**${guild.name}**`
          }.`
        )
        .addFields(
          {
            name: 'Scope',
            value: scope === 'global' ? 'Global (`*`)' : `Server (${guild.name})`,
            inline: true
          },
          { name: 'Granted By', value: `<@${userId}>`, inline: true },
          ...(note ? [{ name: 'Note', value: note, inline: false }] : [])
        )
        .setTimestamp()
        .setFooter({
          text: 'Private allowlist & server security rules remain enforced.',
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return;
    }

    if (sub === 'revoke') {
      const targetUser = input.targetUser;
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'User Required',
              'Mention a user to revoke no-prefix access (`noprefix remove @user [global]`).',
              brand
            )
          ]
        });
        return;
      }
      if (deps.config.discord.ownerIds.includes(targetUser.id)) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Protected Owner Access',
              `<@${targetUser.id}> is a configured Teaa~ owner whose no-prefix access is protected from removal.`,
              brand
            )
          ]
        });
        return;
      }
      const scope = input.scope ?? 'guild';
      const scopeGuildId = scope === 'global' ? '*' : guild.id;

      const res = await deps.store.noprefixOp({
        action: 'revoke',
        guildId: scopeGuildId,
        userId: targetUser.id,
        revokedBy: userId
      });

      if (!res.removed) {
        const alternate = await deps.store
          .noprefixOp({ action: 'check', guildId: guild.id, userId: targetUser.id })
          .catch(() => null);
        const hint =
          alternate?.hasAccess && alternate.grant
            ? alternate.grant.guildId === '*' && scope === 'guild'
              ? ` This user holds a **Global** grant — run \`noprefix remove <@${targetUser.id}> global\` to remove it.`
              : alternate.grant.guildId !== '*' && scope === 'global'
                ? ` This user holds a **Server** grant — run \`noprefix remove <@${targetUser.id}>\` to remove it.`
                : ''
            : '';
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'No Matching Grant',
              `<@${targetUser.id}> does not have an active ${
                scope === 'global' ? 'global' : 'server-scoped'
              } no-prefix grant.${hint}`,
              brand
            )
          ]
        });
        return;
      }

      const embed = new EmbedBuilder()
        .setColor(SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · No-Prefix Access', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('No-Prefix Access Revoked')
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(
          `Removed ${
            scope === 'global' ? 'global' : `**${guild.name}**`
          } no-prefix access for <@${targetUser.id}>. Prefix or slash commands remain required.`
        )
        .setTimestamp()
        .setFooter({
          text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return;
    }

    if (sub === 'list') {
      const res = await deps.store.noprefixOp({
        action: 'list',
        guildId: guild.id
      });

      const ownerIds = deps.config.discord.ownerIds;
      const ownerSet = new Set(ownerIds);
      const ownerLines =
        ownerIds.length > 0
          ? ownerIds.map((id) => `<@${id}> · Global · Always Enabled`).join('\n')
          : 'No `DISCORD_OWNER_IDS` configured.';

      const nonOwnerGrants = res.grants.filter((entry) => !ownerSet.has(entry.userId));
      const globalGrants = nonOwnerGrants.filter((entry) => entry.guildId === '*');
      const serverGrants = nonOwnerGrants.filter((entry) => entry.guildId !== '*');
      const uniqueAdditionalUserIds = Array.from(new Set(nonOwnerGrants.map((g) => g.userId)));
      const totalAuthorizedCount = ownerIds.length + uniqueAdditionalUserIds.length;
      const summaryLine = `**${totalAuthorizedCount} ${
        totalAuthorizedCount === 1 ? 'authorized user' : 'authorized users'
      }** active for **${guild.name}**.`;

      const formatGrantLine = (entry: (typeof nonOwnerGrants)[number], idx: number): string => {
        const expTag = entry.expiresAt
          ? `expires <t:${Math.floor(Date.parse(entry.expiresAt) / 1000)}:R>`
          : entry.durationKey === 'lifetime'
            ? 'Lifetime'
            : 'Permanent';
        return `\`${String(idx + 1).padStart(2, '0')}\` <@${entry.userId}> · \`${expTag}\``;
      };

      const authorizedUsersValue =
        uniqueAdditionalUserIds.length === 0
          ? 'No additional users have been granted no-prefix access yet.'
          : `${uniqueAdditionalUserIds.length} additional ${
              uniqueAdditionalUserIds.length === 1 ? 'user' : 'users'
            }: ${uniqueAdditionalUserIds
              .slice(0, 20)
              .map((id) => `<@${id}>`)
              .join(', ')}`;

      const globalGrantsValue =
        globalGrants.length === 0
          ? '_No additional global grants._'
          : globalGrants.slice(0, 15).map(formatGrantLine).join('\n');

      const serverGrantsValue =
        serverGrants.length === 0
          ? '_No server-specific grants in this server._'
          : serverGrants.slice(0, 15).map(formatGrantLine).join('\n');

      const embed = new EmbedBuilder()
        .setColor(SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · Access Registry', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('Teaa~ No-Prefix Access')
        .setDescription(summaryLine)
        .addFields(
          { name: 'Owner Access', value: ownerLines, inline: false },
          { name: 'Authorized Users', value: authorizedUsersValue, inline: false },
          { name: 'Global Grants', value: globalGrantsValue, inline: false },
          { name: `Server Grants (${guild.name})`, value: serverGrantsValue, inline: false }
        )
        .setTimestamp()
        .setFooter({
          text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed], ephemeral: true });
    }
  } catch (err) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('No-Prefix Command Failed', sanitizeErrorMessage(err), brand)]
    });
  }
}

export async function handleNoPrefixSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild || !interaction.guildId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Server Required',
          'No-prefix management can only be used inside an approved Discord server.',
          brand
        )
      ]
    });
    return;
  }

  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand(true) as
    | 'add'
    | 'remove'
    | 'grant'
    | 'revoke'
    | 'list'
    | 'check';
  const member = await guild.members.fetch(interaction.user.id).catch(() => null);
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  await executeNoPrefixAction(
    {
      guild,
      userId: interaction.user.id,
      roleIds,
      subcommand: sub,
      targetUser: sub === 'list' ? null : interaction.options.getUser('user', true),
      scope:
        sub === 'grant' || sub === 'revoke' || sub === 'add' || sub === 'remove'
          ? ((interaction.options.getString('scope') ?? 'guild') as 'guild' | 'global')
          : 'guild',
      note: sub === 'grant' || sub === 'add' ? interaction.options.getString('note') : null
    },
    deps,
    {
      send: (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        })
    },
    brand
  );
}

export async function handleNoPrefixPrefixCommand(
  message: Message,
  rawArgs: string,
  prefix: string,
  deps: {
    config: SonoraConfig;
    store: PrefixNoPrefixStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const tokens = tokenizeCommandArgs(rawArgs);
  const rawSub = tokens[0]?.toLowerCase();
  const sub =
    !rawSub || rawSub === 'status' || rawSub === 'check'
      ? 'check'
      : rawSub === 'add' || rawSub === 'grant'
        ? 'grant'
        : rawSub === 'remove' || rawSub === 'revoke'
          ? 'revoke'
          : rawSub === 'list' || rawSub === 'claim' || rawSub === 'requirements' || rawSub === 'reqs'
            ? rawSub
            : undefined;

  if (!sub) {
    await message.reply({
      embeds: [
        buildErrorEmbed(
          'No-Prefix Usage',
          [
            `• \`${prefix}noprefix status\` (or \`${prefix}noprefix check [@user]\`)`,
            `• \`${prefix}noprefix claim\` (Check eligibility & submit claim)`,
            `• \`${prefix}noprefix requirements\` (View qualification criteria)`,
            `• \`${prefix}noprefix list\` (Owner/Admin: list active grants)`,
            `• \`${prefix}noprefix grant @user [global] [note]\` (Owner/Admin)`,
            `• \`${prefix}noprefix revoke @user [global]\` (Owner/Admin)`
          ].join('\n'),
          brand
        )
      ]
    });
    return;
  }

  const guild = message.guild;
  const member = message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member ? [...member.roles.cache.keys()] : [];
  const rest = tokens.slice(1);

  const targetUser =
    sub === 'list' || sub === 'claim' || sub === 'requirements' || sub === 'reqs'
      ? null
      : await resolveDiscordUserByArg(guild, rest[0] ?? (sub === 'check' ? message.author.id : undefined));

  let scope: 'guild' | 'global' = 'guild';
  let note: string | null = null;
  if ((sub === 'grant' || sub === 'revoke') && rest[1]) {
    if (rest[1].toLowerCase() === 'global') {
      scope = 'global';
      note = rest.slice(2).join(' ') || null;
    } else if (rest[1].toLowerCase() === 'guild' || rest[1].toLowerCase() === 'server') {
      scope = 'guild';
      note = rest.slice(2).join(' ') || null;
    } else if (sub === 'grant') {
      note = rest.slice(1).join(' ') || null;
    }
  }

  await executeNoPrefixAction(
    {
      guild,
      userId: message.author.id,
      roleIds,
      subcommand: sub,
      targetUser,
      scope,
      note
    },
    deps,
    {
      send: (payload) => message.reply({ embeds: payload.embeds })
    },
    brand
  );
}

/**
 * Shared owner-only executor used identically by `/access ...` and `$access ...`.
 */
export async function executeAccessAction(
  input: {
    guild: Guild;
    userId: string;
    roleIds: string[];
    subcommand: 'add' | 'remove' | 'list' | 'check';
    targetUser?: User | null;
    scope?: 'guild' | 'global';
    note?: string | null;
  },
  deps: {
    config: SonoraConfig;
    store: UserAccessStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  responder: AccessPrefixResponder,
  brand?: EmbedBrandContext
): Promise<void> {
  const { guild, userId, roleIds, subcommand: sub } = input;
  const djRoleId = deps.getDjRoleId?.(guild.id) ?? null;
  const allowedUserIds =
    deps.store.getEffectiveAllowedUserIds?.(guild.id) ?? deps.config.discord.allowedUserIds;

  const ownerPerm = canManageApprovedUsers({
    config: deps.config,
    userId,
    guildId: guild.id,
    userRoleIds: roleIds,
    allowedUserIds,
    djRoleId
  });

  if (!ownerPerm.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Owner Only', ownerPerm.reason || 'Teaa~ owner access required.', brand)]
    });
    return;
  }

  try {
    if (sub === 'add') {
      const targetUser = input.targetUser;
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'User Required',
              'Mention a user or provide a Discord user ID (`access add @user [global]`).',
              brand
            )
          ]
        });
        return;
      }
      if (targetUser.bot) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Target',
              'Bots cannot be added to Teaa~ approved user access.',
              brand
            )
          ]
        });
        return;
      }
      if (deps.config.discord.ownerIds.includes(targetUser.id)) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Already Teaa~ Owner',
              `<@${targetUser.id}> is already a configured Teaa~ owner with permanent full access.`,
              brand
            )
          ]
        });
        return;
      }

      const scope = input.scope ?? 'guild';
      const note = input.note?.trim() || null;
      const scopeGuildId = scope === 'global' ? '*' : guild.id;

      await deps.store.accessOp({
        action: 'add',
        guildId: scopeGuildId,
        userId: targetUser.id,
        username: targetUser.username,
        addedBy: userId,
        note
      });

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: 'Teaa~ · User Access', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('Approved User Added')
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(
          `<@${targetUser.id}> is now approved to use Teaa~ commands (music, games, utilities, and permitted features) in ${
            scope === 'global' ? '**all allowed servers**' : `**${guild.name}**`
          }.`
        )
        .addFields(
          {
            name: 'Scope',
            value: scope === 'global' ? 'Global (`*`)' : `Server (${guild.name})`,
            inline: true
          },
          { name: 'Added By', value: `<@${userId}>`, inline: true },
          {
            name: 'Boundaries',
            value:
              'Does **not** grant no-prefix (`$noprefix`), DJ-specific privileges, server moderation, or owner controls.',
            inline: false
          },
          ...(note ? [{ name: 'Note', value: note, inline: false }] : [])
        )
        .setTimestamp()
        .setFooter({
          text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return;
    }

    if (sub === 'remove') {
      const targetUser = input.targetUser;
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'User Required',
              'Mention a user or provide a Discord user ID (`access remove @user [global]`).',
              brand
            )
          ]
        });
        return;
      }
      if (deps.config.discord.ownerIds.includes(targetUser.id)) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Protected Owner Access',
              `<@${targetUser.id}> is a configured Teaa~ owner whose access is protected and cannot be removed.`,
              brand
            )
          ]
        });
        return;
      }

      const scope = input.scope ?? 'guild';
      const scopeGuildId = scope === 'global' ? '*' : guild.id;
      const res = await deps.store.accessOp({
        action: 'remove',
        guildId: scopeGuildId,
        userId: targetUser.id,
        removedBy: userId
      });

      if (!res.removed) {
        const alternate = await deps.store
          .accessOp({ action: 'check', guildId: guild.id, userId: targetUser.id })
          .catch(() => null);
        const isStaticEnv = deps.config.discord.allowedUserIds.includes(targetUser.id);
        let detail = `<@${targetUser.id}> does not have a ${
          scope === 'global' ? 'global' : 'server-scoped'
        } SQLite access entry.`;
        if (alternate?.approval) {
          if (alternate.approval.guildId === '*' && scope === 'guild') {
            detail += ` This user has a **Global** access entry — run \`access remove <@${targetUser.id}> global\` to remove it.`;
          } else if (alternate.approval.guildId !== '*' && scope === 'global') {
            detail += ` This user has a **Server** access entry — run \`access remove <@${targetUser.id}>\` to remove it.`;
          }
        } else if (isStaticEnv) {
          detail += ' This user is listed statically in `.env` (`ALLOWED_USER_IDS`).';
        }
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('No Matching Access Entry', detail, brand)]
        });
        return;
      }

      const embed = new EmbedBuilder()
        .setColor(SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · User Access', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('Approved User Removed')
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(
          `Removed ${
            scope === 'global' ? 'global' : `**${guild.name}**`
          } Teaa~ command access for <@${targetUser.id}>.`
        )
        .setTimestamp()
        .setFooter({
          text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return;
    }

    if (sub === 'check') {
      const targetUser = input.targetUser;
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('User Required', 'Specify a `@user` or user ID to check.', brand)]
        });
        return;
      }

      const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);
      const targetRoleIds = targetMember ? [...targetMember.roles.cache.keys()] : [];
      const [accessRes, noPrefixRes] = await Promise.all([
        deps.store.accessOp({
          action: 'check',
          guildId: guild.id,
          userId: targetUser.id
        }),
        deps.store.noprefixOp
          ? deps.store.noprefixOp({ action: 'check', guildId: guild.id, userId: targetUser.id }).catch(() => null)
          : Promise.resolve(null)
      ]);

      const approval = accessRes.approval ?? null;
      const isTargetOwner = deps.config.discord.ownerIds.includes(targetUser.id);
      const isStaticEnv = deps.config.discord.allowedUserIds.includes(targetUser.id);
      const effectiveAllowed = Array.from(
        new Set([...allowedUserIds, ...(approval ? [targetUser.id] : [])])
      );
      const decision = evaluatePlaybackPermission({
        userId: targetUser.id,
        guildId: guild.id,
        userRoleIds: targetRoleIds,
        ownerIds: deps.config.discord.ownerIds,
        allowedUserIds: effectiveAllowed,
        allowedGuildIds: deps.config.discord.allowedGuildIds,
        djRoleId
      });

      const statusLabel = isTargetOwner
        ? 'Owner · Always Enabled'
        : approval
          ? 'Approved (SQLite)'
          : isStaticEnv
            ? 'Approved (.env Allowlist)'
            : decision.role === 'dj'
              ? 'Authorized (DJ Role)'
              : 'Denied';
      const scopeLabel = isTargetOwner || isStaticEnv
        ? 'Global (all allowed servers)'
        : approval
          ? approval.guildId === '*'
            ? 'Global (all allowed servers)'
            : `This Server (${guild.name})`
          : decision.role === 'dj'
            ? `This Server (${guild.name} DJ Role)`
            : 'None';
      const noPrefixLabel = isTargetOwner
        ? 'Owner · Always Enabled'
        : noPrefixRes?.hasAccess
          ? noPrefixRes.grant?.guildId === '*'
            ? 'Granted (Global)'
            : `Granted (${guild.name})`
          : 'Not Granted (`$noprefix` separate)';

      const embed = new EmbedBuilder()
        .setColor(decision.allowed ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · User Access', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(targetUser.username)
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(
          decision.allowed
            ? `<@${targetUser.id}> is authorized to use permitted Teaa~ commands in **${guild.name}**.`
            : `<@${targetUser.id}> does not currently have Teaa~ access in **${guild.name}**.`
        )
        .addFields(
          { name: 'Access Tier', value: statusLabel, inline: true },
          { name: 'Scope', value: scopeLabel, inline: true },
          { name: 'No-Prefix Access', value: noPrefixLabel, inline: false },
          ...(approval
            ? [
                {
                  name: 'Approved By',
                  value: `<@${approval.addedBy}> (<t:${Math.floor(new Date(approval.createdAt).getTime() / 1000)}:R>)`,
                  inline: false
                }
              ]
            : [])
        )
        .setTimestamp()
        .setFooter({
          text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed], ephemeral: true });
      return;
    }

  // sub === 'list'
    const res = await deps.store.accessOp({
      action: 'list',
      guildId: guild.id
    });

    const ownerIds = deps.config.discord.ownerIds;
    const ownerSet = new Set(ownerIds);
    const nonOwnerEntries = (res.approvedUsers ?? []).filter((entry) => !ownerSet.has(entry.userId));

    const ownerLines =
      ownerIds.length > 0
        ? ownerIds.map((id) => `<@${id}> · Global · \`BOT_OWNER\``).join('\n')
        : 'No `DISCORD_OWNER_IDS` configured.';

    const legacyText =
      nonOwnerEntries.length === 0
        ? '_No legacy individual entries (not required under Public-by-Default)._'
        : nonOwnerEntries
            .slice(0, 12)
            .map(
              (entry, idx) =>
                `\`${String(idx + 1).padStart(2, '0')}\` <@${entry.userId}> (${entry.guildId === '*' ? 'Global' : entry.guildId})`
            )
            .join('\n');

    const embed = new EmbedBuilder()
      .setColor(SURFACE_COLOR)
      .setAuthor({ name: 'Teaa~ · Permission Policy', iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('Teaa~ Public-by-Default Permissions')
      .setDescription(
        `Everyone in **${guild.name}** can use public Teaa~ commands automatically without individual approval.`
      )
      .addFields(
        {
          name: '4-Tier Permission Model',
          value: [
            '• **PUBLIC** — Everyone: music, games, help, profiles, utilities, library & personal economy.',
            `• **DJ** — ${djRoleId ? `<@&${djRoleId}>` : '_Not configured_'} (separate DJ permissions / optional DJ-only playback).`,
            '• **SERVER_ADMIN** — Discord server admins (`Administrator` / `Manage Server` / mod perms).',
            '• **BOT_OWNER** — Configured `DISCORD_OWNER_IDS` only.'
          ].join('\n'),
          inline: false
        },
        { name: 'Bot Owners (`BOT_OWNER`)', value: ownerLines, inline: false },
        {
          name: 'Legacy Approved List (Deprecated)',
          value: legacyText,
          inline: false
        },
        {
          name: 'No-Prefix Separation',
          value: 'No-prefix remains a separate convenience grant managed via `$noprefix` or Token Shop.',
          inline: false
        }
      )
      .setTimestamp()
      .setFooter({
        text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
        iconURL: brand?.botAvatarUrl || undefined
      });

    await responder.send({ embeds: [embed], ephemeral: true });
  } catch (err) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Command Failed', sanitizeErrorMessage(err), brand)]
    });
  }
}

export async function handleAccessSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: {
    config: SonoraConfig;
    store: UserAccessStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild || !interaction.guildId) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Server Required',
          'User access management can only be used inside an approved Discord server.',
          brand
        )
      ]
    });
    return;
  }

  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand(true) as 'add' | 'remove' | 'list' | 'check';
  const member = await guild.members.fetch(interaction.user.id).catch(() => null);
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  await executeAccessAction(
    {
      guild,
      userId: interaction.user.id,
      roleIds,
      subcommand: sub,
      targetUser: sub === 'list' ? null : interaction.options.getUser('user', true),
      scope:
        sub === 'add' || sub === 'remove'
          ? ((interaction.options.getString('scope') ?? 'guild') as 'guild' | 'global')
          : 'guild',
      note: sub === 'add' ? interaction.options.getString('note') : null
    },
    deps,
    {
      send: (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        })
    },
    brand
  );
}

export async function handleAccessPrefixCommand(
  message: Message,
  rawArgs: string,
  prefix: string,
  deps: {
    config: SonoraConfig;
    store: UserAccessStore;
    getDjRoleId?: (guildId: string) => string | null;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const tokens = tokenizeCommandArgs(rawArgs);
  const rawSub = tokens[0]?.toLowerCase();
  const sub =
    rawSub === 'add' || rawSub === 'remove' || rawSub === 'list' || rawSub === 'check'
      ? rawSub
      : undefined;

  if (!sub) {
    await message.reply({
      embeds: [
        buildErrorEmbed(
          'User Access Usage',
          [
            `• \`${prefix}access list\``,
            `• \`${prefix}access add @user [global] [note]\``,
            `• \`${prefix}access remove @user [global]\``,
            `• \`${prefix}access check @user\``
          ].join('\n'),
          brand
        )
      ]
    });
    return;
  }

  const guild = message.guild;
  const member = message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member ? [...member.roles.cache.keys()] : [];
  const rest = tokens.slice(1);

  const targetUser =
    sub === 'list'
      ? null
      : await resolveDiscordUserByArg(guild, rest[0] ?? (sub === 'check' ? message.author.id : undefined));

  let scope: 'guild' | 'global' = 'guild';
  let note: string | null = null;
  if ((sub === 'add' || sub === 'remove') && rest[1]) {
    const second = rest[1].toLowerCase();
    if (second === 'global') {
      scope = 'global';
      note = rest.slice(2).join(' ') || null;
    } else if (second === 'guild' || second === 'server') {
      scope = 'guild';
      note = rest.slice(2).join(' ') || null;
    } else if (sub === 'add') {
      note = rest.slice(1).join(' ') || null;
    }
  }

  await executeAccessAction(
    {
      guild,
      userId: message.author.id,
      roleIds,
      subcommand: sub,
      targetUser,
      scope,
      note
    },
    deps,
    {
      send: (payload) => message.reply({ embeds: payload.embeds })
    },
    brand
  );
}

export async function executeAdminManagementAction(
  input: {
    guild: Guild;
    userId: string;
    subcommand: 'add' | 'remove' | 'list';
    targetUser?: User | null;
    note?: string | null;
  },
  deps: {
    config: SonoraConfig;
    store: {
      addAdmin?: (targetUserId: string, username?: string, addedBy?: string, note?: string) => Promise<any>;
      removeAdmin?: (targetUserId: string, removedBy?: string) => Promise<boolean>;
      listAdmins?: () => Promise<any[]>;
    };
  },
  responder: AccessPrefixResponder,
  brand?: EmbedBrandContext
): Promise<void> {
  const { guild, userId, subcommand: sub, targetUser } = input;
  const isOwner = deps.config.discord.ownerIds.includes(userId);

  if (sub === 'list') {
    const adminList = deps.store.listAdmins ? await deps.store.listAdmins() : [];
    const ownerList = deps.config.discord.ownerIds;

    const ownerItems = ownerList.map((id) => `• <@${id}> (\`${id}\`) — **Bot Owner**`);
    const adminItems = adminList.map((a) => `• <@${a.userId}> (\`${a.userId}\`) — **Bot Admin** (added by <@${a.addedBy}>)`);

    const embed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: `${BRAND_NAME} · Bot Administrators`, iconURL: brand?.botAvatarUrl || undefined })
      .setTitle('Registered Bot Administrators')
      .addFields(
        { name: 'Top-Level Owners', value: ownerItems.join('\n') || 'None', inline: false },
        { name: 'Bot Administrators', value: adminItems.join('\n') || 'No additional bot admins registered.', inline: false }
      )
      .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` })
      .setTimestamp();

    await responder.send({ embeds: [embed] });
    return;
  }

  if (!isOwner) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Owner Only', 'Only configured Teaa~ bot owners can add or remove bot administrators.', brand)]
    });
    return;
  }

  if (!targetUser) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Target Required', `Usage: \`$${sub}admin @user [note]\``, brand)]
    });
    return;
  }

  if (sub === 'add') {
    if (deps.store.addAdmin) {
      try {
        await deps.store.addAdmin(targetUser.id, targetUser.username, userId, input.note ?? undefined);
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Bot Admin Registered',
              `Registered <@${targetUser.id}> as a Teaa~ Bot Administrator.`,
              brand
            )
          ]
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Admin Registration Failed', msg, brand)]
        });
      }
    }
    return;
  }

  if (sub === 'remove') {
    if (deps.config.discord.ownerIds.includes(targetUser.id)) {
      await responder.send({
        ephemeral: true,
        embeds: [buildErrorEmbed('Cannot Remove Owner', `User <@${targetUser.id}> is a top-level .env bot owner and cannot be removed.`, brand)]
      });
      return;
    }
    if (deps.store.removeAdmin) {
      try {
        await deps.store.removeAdmin(targetUser.id, userId);
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Bot Admin Removed',
              `Removed <@${targetUser.id}> from Teaa~ Bot Administrators.`,
              brand
            )
          ]
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Admin Removal Failed', msg, brand)]
        });
      }
    }
    return;
  }
}

export async function handleAdminManagementPrefixCommand(
  message: Message,
  command: 'addadmin' | 'removeadmin' | 'adminlist' | 'admins',
  rawArgs: string,
  deps: {
    config: SonoraConfig;
    store: {
      addAdmin?: (targetUserId: string, username?: string, addedBy?: string, note?: string) => Promise<any>;
      removeAdmin?: (targetUserId: string) => Promise<boolean>;
      listAdmins?: () => Promise<any[]>;
    };
  },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const tokens = tokenizeCommandArgs(rawArgs);
  const sub: 'add' | 'remove' | 'list' =
    command === 'addadmin' ? 'add' : command === 'removeadmin' ? 'remove' : 'list';
  const targetUser = sub === 'list' ? null : await resolveDiscordUserByArg(message.guild, tokens[0]);
  const note = tokens.slice(1).join(' ').trim() || null;

  await executeAdminManagementAction(
    {
      guild: message.guild,
      userId: message.author.id,
      subcommand: sub,
      targetUser,
      note
    },
    deps,
    {
      send: (payload) => message.reply({ embeds: payload.embeds })
    },
    brand
  );
}
