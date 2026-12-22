import {
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type TextChannel
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type CustomAlias,
  type ServerExpansionSettings,
  type SonoraConfig
} from '@sonora/shared';
import {
  handleSettingsPrefixCommand,
  type PrefixNoPrefixStore
} from '../access-and-prefix.js';
import { parseChannelMentionOrId, tokenizeCommandArgs } from '../arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import { setupJoinToCreateTempVc } from './temp-vc-controls.js';
import { executeAutomodCommand } from './automod.js';
import type { ExpansionBridgeCaller } from './moderation.js';
import { executeWelcomeGoodbyeCommand } from './welcome.js';

const ACCENT_COLOR = 0xb9a1d6;

const RESERVED_ALIAS_NAMES = new Set([
  'prefix',
  'settings',
  'noprefix',
  'alias',
  'config',
  'automod',
  'mod',
  'ban',
  'kick',
  'warn',
  'timeout',
  'purge',
  'help',
  'token',
  'claim',
  'grant'
]);

/**
 * Resolves a guild's custom alias safely before normal prefix parsing, returning an expanded command string.
 * Prevents self-recursion and blocked reserved command hijacking.
 */
export function expandGuildCustomAlias(
  rawContent: string,
  prefix: string,
  aliases: readonly CustomAlias[]
): string {
  if (!prefix || !rawContent.startsWith(prefix) || aliases.length === 0) {
    return rawContent;
  }
  const withoutPrefix = rawContent.slice(prefix.length).trimStart();
  if (!withoutPrefix) return rawContent;
  const spaceIdx = withoutPrefix.search(/\s/);
  const head = (spaceIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, spaceIdx)).toLowerCase();
  const tail = spaceIdx === -1 ? '' : withoutPrefix.slice(spaceIdx + 1).trim();

  if (RESERVED_ALIAS_NAMES.has(head)) return rawContent;
  const match = aliases.find((a) => a.aliasName.toLowerCase() === head);
  if (!match) return rawContent;

  const cleanTarget = match.targetCommand.replace(/^\$+/, '').trim();
  if (!cleanTarget) return rawContent;
  return `${prefix}${cleanTarget}${tail ? ` ${tail}` : ''}`;
}

function buildConfigOverviewEmbed(params: {
  guildName: string;
  prefix: string;
  settings: ServerExpansionSettings;
  aliasCount: number;
  brand?: EmbedBrandContext;
}): EmbedBuilder {
  const { guildName, prefix, settings, aliasCount, brand } = params;
  return new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Server Configuration`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(guildName)
    .addFields(
      { name: 'Prefix & Aliases', value: `Prefix: \`${prefix}\` · Custom Aliases: \`${aliasCount}\``, inline: false },
      {
        name: 'Moderation Logs',
        value: settings.modLogChannelId ? `<#${settings.modLogChannelId}>` : 'Not set',
        inline: true
      },
      {
        name: 'Confessions',
        value: settings.confessionChannelId ? `<#${settings.confessionChannelId}>` : 'Not set',
        inline: true
      },
      {
        name: 'AutoMod',
        value: settings.automod.enabled ? `\`Enabled\` (${settings.automod.actions.join(', ')})` : '`Disabled`',
        inline: true
      },
      {
        name: 'Welcome / Goodbye',
        value: `Welcome: ${settings.welcomeEnabled && settings.welcomeChannelId ? `<#${settings.welcomeChannelId}>` : 'Off'} · GIF: ${
          settings.welcomeGifUrl
            ? settings.welcomeGifEnabled
              ? 'Enabled'
              : 'Paused'
            : 'None'
        } · Goodbye: ${
          settings.goodbyeEnabled && settings.goodbyeChannelId ? `<#${settings.goodbyeChannelId}>` : 'Off'
        }`,
        inline: false
      },
      {
        name: 'Leveling',
        value: settings.levelingEnabled
          ? `\`Enabled\` (${settings.xpPerMessageMin}-${settings.xpPerMessageMax} XP · ${settings.xpCooldownSeconds}s cooldown · Announce: ${
              settings.levelUpChannelId ? `<#${settings.levelUpChannelId}>` : 'Current channel'
            })`
          : '`Disabled`',
        inline: false
      },
      {
        name: 'Temporary Voice Channels',
        value: settings.tempVcLobbyChannelId
          ? `Join-to-Create: <#${settings.tempVcLobbyChannelId}> · Template: \`${settings.tempVcDefaultName}\``
          : 'Lobby not set (`$vc create` always available)',
        inline: false
      },
      {
        name: 'Sticky Now Playing',
        value: settings.stickyNowPlaying
          ? '`Enabled` (keeps active controls at channel bottom)'
          : '`Disabled` (updates single card in place)',
        inline: false
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();
}

export async function executeAliasCommand(
  subcommand: string,
  args: string[],
  ctx: { guild: Guild; caller: GuildMember; bridge: ExpansionBridgeCaller; brand?: EmbedBrandContext },
  responder: { send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown> }
): Promise<boolean> {
  const { guild, caller, bridge, brand } = ctx;
  const sub = (subcommand || 'list').toLowerCase();

  if (sub !== 'list' && !caller.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Missing Permission', 'You need **Manage Server** to manage aliases.', brand)]
    });
    return true;
  }

  try {
    if (sub === 'list') {
      const res = await bridge.expansionOp({ action: 'alias_list', guildId: guild.id });
      const aliases = res.aliases ?? [];
      const text =
        aliases.length === 0
          ? 'No custom server aliases defined yet. Create one with `$alias create np2 nowplaying`.'
          : aliases.map((a) => `\`${a.aliasName}\` → \`${a.targetCommand}\``).join('\n');
      await responder.send({
        embeds: [buildSuccessEmbed(`Custom Aliases (${aliases.length})`, text, brand)]
      });
      return true;
    }

    if (sub === 'create' || sub === 'add' || sub === 'set') {
      const aliasName = args[0]?.trim().toLowerCase() ?? '';
      const targetCommand = args.slice(1).join(' ').trim();
      if (!aliasName || !targetCommand) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed('Missing Arguments', 'Usage: `$alias create <alias> <target command>`', brand)
          ]
        });
        return true;
      }
      if (RESERVED_ALIAS_NAMES.has(aliasName)) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Reserved Name',
              `\`${aliasName}\` is a reserved core command name and cannot be overridden by an alias.`,
              brand
            )
          ]
        });
        return true;
      }
      const res = await bridge.expansionOp({
        action: 'alias_set',
        guildId: guild.id,
        aliasName,
        targetCommand: targetCommand.replace(/^\$+/, ''),
        createdBy: caller.id
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Alias Created',
            `Added server alias \`${res.alias?.aliasName}\` → \`${res.alias?.targetCommand}\`.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'delete' || sub === 'remove') {
      const aliasName = args[0]?.trim().toLowerCase() ?? '';
      if (!aliasName) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Alias Required', 'Usage: `$alias delete <alias>`', brand)]
        });
        return true;
      }
      const res = await bridge.expansionOp({
        action: 'alias_delete',
        guildId: guild.id,
        aliasName
      });
      if (!res.ok) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Alias Not Found', res.error || `Alias \`${aliasName}\` not found.`, brand)]
        });
        return true;
      }
      await responder.send({
        embeds: [buildSuccessEmbed('Alias Deleted', `Removed alias \`${aliasName}\`.`, brand)]
      });
      return true;
    }

    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Alias Usage',
          'Use `$alias create <name> <target>`, `$alias delete <name>`, or `$alias list`.',
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Alias Error', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function executeConfigCommand(
  subcommand: string,
  args: string[],
  ctx: {
    guild: Guild;
    caller: GuildMember;
    channel: TextChannel | null;
    prefix: string;
    bridge: ExpansionBridgeCaller;
    brand?: EmbedBrandContext;
  },
  responder: { send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown> }
): Promise<boolean> {
  const { guild, caller, channel, prefix, bridge, brand } = ctx;
  const sub = (subcommand || 'overview').toLowerCase();

  if (sub !== 'overview' && sub !== 'show' && !caller.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Missing Permission', 'You need **Manage Server** to edit server configuration.', brand)]
    });
    return true;
  }

  try {
    if (sub === 'overview' || sub === 'show') {
      const settingsRes = await bridge.expansionOp({ action: 'settings_get', guildId: guild.id });
      const aliasRes = await bridge.expansionOp({ action: 'alias_list', guildId: guild.id });
      await responder.send({
        embeds: [
          buildConfigOverviewEmbed({
            guildName: guild.name,
            prefix,
            settings: settingsRes.settings!,
            aliasCount: aliasRes.aliases?.length ?? 0,
            brand
          })
        ]
      });
      return true;
    }

    if (sub === 'logs' || sub === 'confession') {
      const isLogs = sub === 'logs';
      const first = args[0]?.toLowerCase();
      if (first === 'off' || first === 'disable' || first === 'none') {
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: isLogs ? { modLogChannelId: null } : { confessionChannelId: null }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              isLogs ? 'Mod Logs Disabled' : 'Confessions Disabled',
              `Cleared the configured ${isLogs ? 'moderation log' : 'confessions'} channel.`,
              brand
            )
          ]
        });
        return true;
      }
      const chId = args[0] ? parseChannelMentionOrId(args[0]) : channel?.id ?? null;
      const targetCh = chId ? guild.channels.cache.get(chId) : null;
      if (!targetCh || targetCh.type !== ChannelType.GuildText) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Text Channel Required', `Usage: \`$config ${sub} #channel\` or \`$config ${sub} off\``, brand)]
        });
        return true;
      }
      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: isLogs ? { modLogChannelId: targetCh.id } : { confessionChannelId: targetCh.id }
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            isLogs ? 'Mod Log Channel Set' : 'Confession Channel Set',
            `${isLogs ? 'Moderation cases' : 'Anonymous confessions'} will now post in <#${targetCh.id}>.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'welcome') {
      return executeWelcomeGoodbyeCommand(
        'welcome',
        args[0] ?? 'setup',
        args.slice(1),
        ctx,
        responder
      );
    }

    if (sub === 'goodbye') {
      return executeWelcomeGoodbyeCommand(
        'goodbye',
        args[0] ?? 'setup',
        args.slice(1),
        ctx,
        responder
      );
    }

    if (sub === 'automod') {
      return executeAutomodCommand(
        args[0] ?? 'status',
        args.slice(1),
        { guild, caller, bridge, brand },
        responder
      );
    }

    if (sub === 'leveling') {
      const action = args[0]?.toLowerCase() ?? 'status';
      if (action === 'on' || action === 'enable' || action === 'off' || action === 'disable') {
        const enabled = action === 'on' || action === 'enable';
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { levelingEnabled: enabled }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('Leveling Updated', `Server XP leveling is now **${enabled ? 'Enabled' : 'Disabled'}**.`, brand)]
        });
        return true;
      }
      if (action === 'channel') {
        const rawTarget = args[1]?.toLowerCase();
        const levelUpChannelId =
          rawTarget === 'off' || rawTarget === 'current'
            ? null
            : args[1]
              ? parseChannelMentionOrId(args[1])
              : channel?.id ?? null;
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { levelUpChannelId }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Level-Up Channel Updated',
              levelUpChannelId
                ? `Level-up notices will post in <#${levelUpChannelId}>.`
                : 'Level-up notices will post in the channel where the member leveled up.',
              brand
            )
          ]
        });
        return true;
      }
      if (action === 'cooldown') {
        const sec = Number.parseInt(args[1] ?? '', 10);
        if (!Number.isInteger(sec) || sec < 5 || sec > 3600) {
          throw new Error('XP cooldown must be between 5 and 3600 seconds.');
        }
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { xpCooldownSeconds: sec }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('XP Cooldown Updated', `Set XP cooldown to **${sec}s**.`, brand)]
        });
        return true;
      }
      if (action === 'xp') {
        const minXp = Number.parseInt(args[1] ?? '', 10);
        const maxXp = Number.parseInt(args[2] ?? String(minXp), 10);
        if (!Number.isInteger(minXp) || minXp < 1 || maxXp < minXp || maxXp > 500) {
          throw new Error('Provide valid XP bounds between 1 and 500 (e.g. `$config leveling xp 15 25`).');
        }
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { xpPerMessageMin: minXp, xpPerMessageMax: maxXp }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('XP Rate Updated', `Award **${minXp}–${maxXp} XP** per eligible message.`, brand)]
        });
        return true;
      }
      throw new Error('Use `$config leveling <on|off|channel #ch|cooldown 45|xp 15 25>`.');
    }

    if (sub === 'tempvc') {
      const action = args[0]?.toLowerCase() ?? 'off';
      if (action === 'off' || action === 'disable') {
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { tempVcLobbyChannelId: null }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('Temp VC Lobby Disabled', 'Cleared the Join-to-Create lobby channel.', brand)]
        });
        return true;
      }
      if (action === 'limit') {
        const limit = Number.parseInt(args[1] ?? '', 10);
        if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
          throw new Error('Temp VC default limit must be between 0 and 99.');
        }
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { tempVcDefaultLimit: limit }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('Temp VC Limit Set', `Default Temp VC limit set to **${limit}**.`, brand)]
        });
        return true;
      }
      if (action === 'name') {
        const nameTemplate = args.slice(1).join(' ').trim();
        if (!nameTemplate || nameTemplate.length > 80) {
          throw new Error('Provide a channel name template (e.g. `{user} Lounge`).');
        }
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { tempVcDefaultName: nameTemplate }
        });
        await responder.send({
          embeds: [buildSuccessEmbed('Temp VC Name Set', `Default name template set to \`${nameTemplate}\`.`, brand)]
        });
        return true;
      }

      // Auto-setup or specified channel setup
      const botMember = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
      if (!botMember) {
        throw new Error('Could not resolve bot permissions in this server.');
      }

      const setupRes = await setupJoinToCreateTempVc(guild, botMember, brand);
      if (!setupRes.ok) {
        throw new Error(setupRes.error || 'Failed to auto-configure Join-to-Create Temp VC.');
      }

      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: {
          tempVcLobbyChannelId: setupRes.lobbyChannel.id,
          tempVcCategoryId: setupRes.category.id
        }
      });

      const embed = new EmbedBuilder()
        .setColor(0xb9a1d6)
        .setAuthor({ name: `${BRAND_NAME} · Temp VC Auto-Setup`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle('TEAA~ TEMP VC — Auto-Setup Complete')
        .setDescription(
          [
            `Auto-configured **Join-to-Create** temporary voice channel and Control Panel!`,
            '',
            `• **Category:** \`${setupRes.category.name}\``,
            `• **Join-to-Create VC:** **Create VC** (<#${setupRes.lobbyChannel.id}>)`,
            `• **Control Panel Channel:** **#create-vc-control** (<#${setupRes.controlChannel.id}>)`
          ].join('\n')
        )
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp();

      await responder.send({ embeds: [embed] });
      return true;
    }

    if (sub === 'sticky') {
      const action = args[0]?.toLowerCase() ?? '';
      if (action !== 'on' && action !== 'enable' && action !== 'off' && action !== 'disable') {
        const current = await bridge.expansionOp({ action: 'settings_get', guildId: guild.id });
        const enabled = current.settings?.stickyNowPlaying ?? true;
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Sticky Now Playing Controls',
              `Sticky controls are currently **${enabled ? 'Enabled' : 'Disabled'}** in **${guild.name}**.\nUse \`${prefix}config sticky on\` or \`${prefix}config sticky off\` to change.`,
              brand
            )
          ]
        });
        return true;
      }
      const next = action === 'on' || action === 'enable';
      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: { stickyNowPlaying: next }
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            next ? 'Sticky Controls Enabled' : 'Sticky Controls Disabled',
            next
              ? `${BRAND_NAME} will now keep the latest Now Playing control panel at the bottom of your active music channel.`
              : `${BRAND_NAME} will update Now Playing cards in place instead of reposting at the bottom.`,
            brand
          )
        ]
      });
      return true;
    }

    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Config Sections',
          'Use `$config`, `$config logs #ch`, `$config confession #ch`, `$config sticky <on|off>`, `$config welcome ...`, `$config automod ...`, `$config leveling ...`, or `$config tempvc <lobbyId|off>`.',
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Configuration Error', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleCustomizationPrefixCommand(
  message: Message,
  cmd: 'prefix' | 'alias' | 'config',
  rawArgs: string,
  activePrefix: string,
  deps: { config: SonoraConfig; store: PrefixNoPrefixStore; bridge: ExpansionBridgeCaller },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  if (cmd === 'prefix') {
    const trimmed = rawArgs.trim();
    const first = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '';
    const forwarded =
      first === 'show' || first === 'set' || first === 'reset'
        ? `prefix ${trimmed}`
        : trimmed
          ? `prefix set ${trimmed}`
          : 'prefix show';
    await handleSettingsPrefixCommand(
      message,
      forwarded,
      activePrefix,
      { config: deps.config, store: deps.store },
      brand
    );
    return true;
  }

  const args = tokenizeCommandArgs(rawArgs);
  const sub = args[0] ?? (cmd === 'alias' ? 'list' : 'overview');
  if (cmd === 'alias') {
    return executeAliasCommand(
      sub,
      args.slice(1),
      { guild: message.guild, caller: message.member, bridge: deps.bridge, brand },
      { send: async (payload) => message.reply({ embeds: payload.embeds }) }
    );
  }

  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;
  return executeConfigCommand(
    sub,
    args.slice(1),
    {
      guild: message.guild,
      caller: message.member,
      channel,
      prefix: activePrefix,
      bridge: deps.bridge,
      brand
    },
    { send: async (payload) => message.reply({ embeds: payload.embeds }) }
  );
}

export async function handleCustomizationSlashCommand(
  interaction: ChatInputCommandInteraction,
  cmdName: 'prefix' | 'alias' | 'config',
  deps: { config: SonoraConfig; store: PrefixNoPrefixStore; bridge: ExpansionBridgeCaller; activePrefix: string },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);

  if (cmdName === 'alias') {
    const sub = interaction.options.getSubcommand(true);
    const args: string[] = [];
    const name = interaction.options.getString('name');
    const target = interaction.options.getString('target');
    if (name) args.push(name);
    if (target) args.push(target);
    await executeAliasCommand(
      sub,
      args,
      { guild: interaction.guild, caller, bridge: deps.bridge, brand },
      {
        send: async (payload) =>
          interaction.reply({
            embeds: payload.embeds,
            flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
          })
      }
    );
    return;
  }

  const sub = interaction.options.getSubcommand(true);
  const args: string[] = [];
  const ch = interaction.options.getChannel('channel');
  const val = interaction.options.getString('value');
  if (ch) args.push(ch.id);
  if (val) args.push(...tokenizeCommandArgs(val));

  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  await executeConfigCommand(
    sub,
    args,
    {
      guild: interaction.guild,
      caller,
      channel,
      prefix: deps.activePrefix,
      bridge: deps.bridge,
      brand
    },
    {
      send: async (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        })
    }
  );
}
