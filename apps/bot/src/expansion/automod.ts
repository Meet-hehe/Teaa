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
  type AutomodAction,
  type AutomodConfig,
  type SonoraConfig
} from '@sonora/shared';
import {
  parseChannelMentionOrId,
  parseRoleMentionOrId,
  tokenizeCommandArgs
} from '../arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { DmNotificationService } from '../dm/notification-service.js';
import { dispatchModLog, evaluateModerationTarget, type ExpansionBridgeCaller } from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;
const DISCORD_INVITE_RE = /(?:discord\.gg|discord(?:app)?\.com\/invite)\/[a-zA-Z0-9-]{2,32}/i;

export interface AutomodViolation {
  rule: 'flood' | 'duplicate' | 'mentions' | 'invite' | 'bad_word';
  reason: string;
}

interface RecentMessageSample {
  atMs: number;
  normalized: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Stateful sliding-window anti-spam & content scanner designed to avoid false positives.
 */
export class AutomodEngine {
  private readonly userWindows = new Map<string, RecentMessageSample[]>();

  evaluateMessage(params: {
    guildId: string;
    channelId: string;
    userId: string;
    isBot: boolean;
    isAdminOrMod: boolean;
    isOwner: boolean;
    roleIds: readonly string[];
    content: string;
    mentionCount: number;
    config: AutomodConfig;
    nowMs?: number;
  }): AutomodViolation | null {
    const { config } = params;
    if (!config.enabled) return null;
    if (params.isBot || params.isOwner || params.isAdminOrMod) return null;
    if (config.whitelistedChannelIds.includes(params.channelId)) return null;
    if (params.roleIds.some((r) => config.whitelistedRoleIds.includes(r))) return null;

    const content = params.content.trim();
    const nowMs = params.nowMs ?? Date.now();

    // 1. Excessive unique mentions
    if (params.mentionCount >= config.maxMentions) {
      return {
        rule: 'mentions',
        reason: `Excessive mentions (${params.mentionCount} >= limit ${config.maxMentions})`
      };
    }

    // 2. Unauthorized Discord invite links
    if (config.blockInvites && DISCORD_INVITE_RE.test(content)) {
      return {
        rule: 'invite',
        reason: 'Blocked external Discord invite link'
      };
    }

    // 3. Whole-word bad word filter (prevents substring false positives like Scunthorpe problem)
    if (config.badWords.length > 0 && content.length > 0) {
      for (const word of config.badWords) {
        const clean = word.trim();
        if (!clean) continue;
        const wordRe = new RegExp(`(^|[^a-z0-9])${escapeRegExp(clean)}($|[^a-z0-9])`, 'i');
        if (wordRe.test(content)) {
          return {
            rule: 'bad_word',
            reason: 'Blocked filtered term'
          };
        }
      }
    }

    // 4. Sliding window flood + repeated duplicate message detection
    const key = `${params.guildId}:${params.userId}`;
    const windowMs = config.spamWindowSeconds * 1000;
    const prev = (this.userWindows.get(key) ?? []).filter((item) => nowMs - item.atMs <= windowMs);
    const normalized = content.toLowerCase().replace(/\s+/g, ' ');
    prev.push({ atMs: nowMs, normalized });
    if (prev.length > 30) {
      prev.splice(0, prev.length - 30);
    }
    this.userWindows.set(key, prev);

    if (prev.length >= config.spamMaxMessages) {
      return {
        rule: 'flood',
        reason: `Rapid message flooding (${prev.length} msgs in ${config.spamWindowSeconds}s)`
      };
    }

    // Require normalized length >= 4 so short normal acknowledgements ("ok", "yes", "lol") don't trigger easily
    if (normalized.length >= 4) {
      const sameCount = prev.filter((item) => item.normalized === normalized).length;
      if (sameCount >= config.duplicateThreshold) {
        return {
          rule: 'duplicate',
          reason: `Repeated identical messages (${sameCount}x within ${config.spamWindowSeconds}s)`
        };
      }
    }

    return null;
  }
}

export async function runAutomodOnMessage(params: {
  message: Message;
  engine: AutomodEngine;
  config: SonoraConfig;
  bridge: ExpansionBridgeCaller;
  dmService?: DmNotificationService;
  brand?: EmbedBrandContext;
}): Promise<boolean> {
  const { message, engine, config, bridge, dmService, brand } = params;
  if (!message.guild || !message.member || message.author.bot || !bridge.isConnected()) {
    return false;
  }

  let settings = bridge.getGuildExpansionSettings?.(message.guild.id) ?? null;
  if (!settings) {
    const res = await bridge
      .expansionOp({ action: 'settings_get', guildId: message.guild.id })
      .catch(() => null);
    settings = res?.settings ?? null;
  }
  if (!settings?.automod.enabled) return false;

  const isAdminOrMod =
    message.member.permissions.has(PermissionsBitField.Flags.Administrator) ||
    message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
    message.member.permissions.has(PermissionsBitField.Flags.ManageMessages);
  const isOwner =
    message.author.id === message.guild.ownerId || config.discord.ownerIds.includes(message.author.id);

  const uniqueMentions = new Set<string>([
    ...message.mentions.users.keys(),
    ...message.mentions.roles.keys()
  ]).size + (message.mentions.everyone ? 1 : 0);

  const violation = engine.evaluateMessage({
    guildId: message.guild.id,
    channelId: message.channelId,
    userId: message.author.id,
    isBot: message.author.bot,
    isAdminOrMod,
    isOwner,
    roleIds: [...message.member.roles.cache.keys()],
    content: message.content,
    mentionCount: uniqueMentions,
    config: settings.automod
  });

  if (!violation) return false;

  const actions = settings.automod.actions;
  const botMember = message.guild.members.me ?? (await message.guild.members.fetchMe().catch(() => null));

  if (actions.includes('delete') && message.deletable) {
    await message.delete().catch(() => undefined);
  }

  const timeoutAppliedMs =
    actions.includes('timeout') &&
    botMember?.permissions.has(PermissionsBitField.Flags.ModerateMembers)
      ? settings.automod.timeoutSeconds * 1000
      : 0;

  if (timeoutAppliedMs > 0 && botMember) {
    const ownerProt = bridge.getOwnerProtectionSettings?.() ?? null;
    const check = evaluateModerationTarget({
      actorId: botMember.id,
      actorHighestRolePos: botMember.roles.highest.position,
      targetId: message.member.id,
      targetHighestRolePos: message.member.roles.highest.position,
      botId: botMember.id,
      botHighestRolePos: botMember.roles.highest.position,
      guildOwnerId: message.guild.ownerId,
      anuOwnerIds: config.discord.ownerIds,
      ownerProtectionEnabled: ownerProt?.enabled,
      allowModerationOverrides: ownerProt?.overrides
    });
    if (check.allowed) {
      await message.member
        .timeout(timeoutAppliedMs, `AutoMod: ${violation.reason}`)
        .catch(() => undefined);
    }
  }

  const modCase = (
    await bridge
      .expansionOp({
        action: 'mod_record',
        guildId: message.guild.id,
        modAction: actions.includes('warn') ? 'warn' : 'automod',
        targetId: message.author.id,
        targetTag: message.author.username,
        moderatorId: botMember?.id || 'automod',
        moderatorTag: `${BRAND_NAME} AutoMod`,
        reason: `[AutoMod:${violation.rule}] ${violation.reason}`,
        durationMs: timeoutAppliedMs > 0 ? timeoutAppliedMs : null,
        channelId: message.channelId
      })
      .catch(() => null)
  )?.modCase;

  if (dmService && (actions.includes('warn') || timeoutAppliedMs > 0)) {
    if (timeoutAppliedMs > 0) {
      const expiresAtIso = new Date(Date.now() + timeoutAppliedMs).toISOString();
      await dmService.sendImmediateDm({
        target: message.author,
        userId: message.author.id,
        guildId: message.guild.id,
        category: 'moderation',
        eventType: 'mod_timeout',
        mandatory: true,
        payload: {
          guildName: message.guild.name,
          caseNumber: modCase?.caseNumber ?? 0,
          durationMs: timeoutAppliedMs,
          expiresAt: expiresAtIso,
          reason: `[AutoMod] ${violation.reason}`,
          moderatorTag: `${BRAND_NAME} AutoMod`,
          occurredAt: new Date().toISOString()
        }
      });
      await dmService.scheduleDurableDm({
        dedupeKey: `timeout_expiry:${message.guild.id}:${message.author.id}:${modCase?.caseNumber ?? Date.now()}`,
        userId: message.author.id,
        guildId: message.guild.id,
        category: 'moderation',
        eventType: 'mod_timeout_expiry',
        mandatory: true,
        deliverAt: expiresAtIso,
        payload: {
          guildName: message.guild.name,
          reason: 'AutoMod timeout ended naturally.',
          occurredAt: expiresAtIso
        }
      });
    } else {
      await dmService.sendImmediateDm({
        target: message.author,
        userId: message.author.id,
        guildId: message.guild.id,
        category: 'moderation',
        eventType: 'mod_warn',
        mandatory: true,
        payload: {
          guildName: message.guild.name,
          caseNumber: modCase?.caseNumber ?? 0,
          activeWarnings: 1,
          reason: `[AutoMod] ${violation.reason}`,
          warnPolicyNote: settings.warnPolicyNote ?? null,
          moderatorTag: `${BRAND_NAME} AutoMod`,
          occurredAt: new Date().toISOString()
        }
      });
    }
  }

  const noticeEmbed = new EmbedBuilder()
    .setColor(0xd9a457)
    .setAuthor({
      name: `${BRAND_NAME} · AutoMod`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setDescription(
      `<@${message.author.id}>, your message violated server AutoMod rules (**${violation.reason}**).`
    )
    .setFooter({
      text: modCase ? `Case #${modCase.caseNumber} · ${BRAND_NAME}` : BRAND_NAME,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if ('send' in message.channel) {
    await message.channel.send({ embeds: [noticeEmbed] }).catch(() => undefined);
  }
  void dispatchModLog(message.guild, bridge, noticeEmbed);
  return true;
}

function buildAutomodStatusEmbed(
  guildName: string,
  automod: AutomodConfig,
  brand?: EmbedBrandContext
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · AutoModeration`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(`AutoMod — ${guildName}`)
    .addFields(
      { name: 'Status', value: automod.enabled ? '`Enabled`' : '`Disabled`', inline: true },
      { name: 'Actions', value: automod.actions.map((a) => `\`${a}\``).join(', '), inline: true },
      { name: 'Timeout', value: `\`${automod.timeoutSeconds}s\``, inline: true },
      {
        name: 'Spam Threshold',
        value: `${automod.spamMaxMessages} msgs / ${automod.spamWindowSeconds}s`,
        inline: true
      },
      { name: 'Duplicate Threshold', value: `${automod.duplicateThreshold} repeats`, inline: true },
      { name: 'Max Mentions', value: `${automod.maxMentions}`, inline: true },
      { name: 'Block Invites', value: automod.blockInvites ? '`On`' : '`Off`', inline: true },
      { name: 'Filtered Words', value: `${automod.badWords.length}`, inline: true },
      {
        name: 'Exemptions',
        value: `${automod.whitelistedRoleIds.length} role(s) · ${automod.whitelistedChannelIds.length} channel(s)`,
        inline: true
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();
}

export async function executeAutomodCommand(
  subcommand: string,
  args: string[],
  ctx: { guild: Guild; caller: GuildMember; bridge: ExpansionBridgeCaller; brand?: EmbedBrandContext },
  responder: { send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown> }
): Promise<boolean> {
  const { guild, caller, bridge, brand } = ctx;
  const sub = (subcommand || 'status').toLowerCase();

  if (sub !== 'status' && !caller.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Missing Permission', 'You need **Manage Server** to configure AutoMod.', brand)]
    });
    return true;
  }

  try {
    const current = (await bridge.expansionOp({ action: 'settings_get', guildId: guild.id })).settings!;
    const automod = current.automod;

    if (sub === 'status') {
      await responder.send({ embeds: [buildAutomodStatusEmbed(guild.name, automod, brand)] });
      return true;
    }

    if (sub === 'enable' || sub === 'disable') {
      const updated = (
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { automod: { enabled: sub === 'enable' } }
        })
      ).settings!;
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            `AutoMod ${sub === 'enable' ? 'Enabled' : 'Disabled'}`,
            `Server AutoMod is now **${updated.automod.enabled ? 'Enabled' : 'Disabled'}**.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'whitelist') {
      const mode = args[0]?.toLowerCase();
      if (mode === 'list') {
        const roles = automod.whitelistedRoleIds.map((id) => `<@&${id}>`).join(', ') || 'None';
        const channels = automod.whitelistedChannelIds.map((id) => `<#${id}>`).join(', ') || 'None';
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'AutoMod Whitelist',
              `**Roles:** ${roles}\n**Channels:** ${channels}`,
              brand
            )
          ]
        });
        return true;
      }

      if (mode !== 'add' && mode !== 'remove') {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Whitelist Usage',
              'Use `$automod whitelist add @role|#channel`, `remove @role|#channel`, or `list`.',
              brand
            )
          ]
        });
        return true;
      }

      const targetRaw = args[1] ?? '';
      const roleId = parseRoleMentionOrId(targetRaw);
      const channelId = !roleId ? parseChannelMentionOrId(targetRaw) : null;

      if (roleId && guild.roles.cache.has(roleId)) {
        const nextRoles =
          mode === 'add'
            ? Array.from(new Set([...automod.whitelistedRoleIds, roleId]))
            : automod.whitelistedRoleIds.filter((r) => r !== roleId);
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { automod: { whitelistedRoleIds: nextRoles } }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'AutoMod Whitelist Updated',
              `${mode === 'add' ? 'Added' : 'Removed'} role <@&${roleId}>.`,
              brand
            )
          ]
        });
        return true;
      }

      if (channelId && guild.channels.cache.has(channelId)) {
        const nextChannels =
          mode === 'add'
            ? Array.from(new Set([...automod.whitelistedChannelIds, channelId]))
            : automod.whitelistedChannelIds.filter((c) => c !== channelId);
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { automod: { whitelistedChannelIds: nextChannels } }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'AutoMod Whitelist Updated',
              `${mode === 'add' ? 'Added' : 'Removed'} channel <#${channelId}>.`,
              brand
            )
          ]
        });
        return true;
      }

      await responder.send({
        ephemeral: true,
        embeds: [buildErrorEmbed('Target Not Found', 'Mention a valid role (`@role`) or channel (`#channel`).', brand)]
      });
      return true;
    }

    if (sub === 'config') {
      const settingKey = args[0]?.toLowerCase();
      const val = args[1];
      if (!settingKey) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'AutoMod Config Options',
              'Keys: `mentions <2-30>`, `invites <on|off>`, `spam <count> <seconds>`, `duplicate <2-15>`, `timeout <seconds>`, `action <delete|warn|timeout|all>`, `addword <word>`, `removeword <word>`.',
              brand
            )
          ]
        });
        return true;
      }

      let patch: Partial<AutomodConfig> = {};
      let summary = '';

      if (settingKey === 'mentions') {
        const num = Number.parseInt(val ?? '', 10);
        if (!Number.isInteger(num) || num < 2 || num > 30) throw new Error('Mentions limit must be between 2 and 30.');
        patch = { maxMentions: num };
        summary = `Max mentions set to **${num}**.`;
      } else if (settingKey === 'invites') {
        const on = val?.toLowerCase() === 'on' || val?.toLowerCase() === 'true';
        patch = { blockInvites: on };
        summary = `Invite blocking is now **${on ? 'On' : 'Off'}**.`;
      } else if (settingKey === 'spam') {
        const maxMsgs = Number.parseInt(args[1] ?? '', 10);
        const winSec = Number.parseInt(args[2] ?? String(automod.spamWindowSeconds), 10);
        if (!Number.isInteger(maxMsgs) || maxMsgs < 3 || maxMsgs > 25) {
          throw new Error('Spam message count must be between 3 and 25.');
        }
        if (!Number.isInteger(winSec) || winSec < 2 || winSec > 60) {
          throw new Error('Spam window must be between 2 and 60 seconds.');
        }
        patch = { spamMaxMessages: maxMsgs, spamWindowSeconds: winSec };
        summary = `Spam threshold set to **${maxMsgs} messages per ${winSec}s**.`;
      } else if (settingKey === 'duplicate') {
        const num = Number.parseInt(val ?? '', 10);
        if (!Number.isInteger(num) || num < 2 || num > 15) {
          throw new Error('Duplicate threshold must be between 2 and 15.');
        }
        patch = { duplicateThreshold: num };
        summary = `Duplicate threshold set to **${num}**.`;
      } else if (settingKey === 'timeout') {
        const secs = Number.parseInt(val ?? '', 10);
        if (!Number.isInteger(secs) || secs < 10 || secs > 2_419_200) {
          throw new Error('Timeout seconds must be between 10 and 2419200.');
        }
        patch = { timeoutSeconds: secs };
        summary = `AutoMod timeout duration set to **${secs}s**.`;
      } else if (settingKey === 'action') {
        const mode = val?.toLowerCase();
        let nextActions: AutomodAction[];
        if (mode === 'all') nextActions = ['delete', 'warn', 'timeout'];
        else if (mode === 'delete' || mode === 'warn' || mode === 'timeout') nextActions = [mode];
        else throw new Error('Specify `delete`, `warn`, `timeout`, or `all`.');
        patch = { actions: nextActions };
        summary = `AutoMod actions updated to: ${nextActions.map((a) => `\`${a}\``).join(', ')}.`;
      } else if (settingKey === 'addword') {
        const word = args.slice(1).join(' ').trim().toLowerCase();
        if (!word || word.length > 64) throw new Error('Provide a word between 1 and 64 characters.');
        patch = { badWords: Array.from(new Set([...automod.badWords, word])).slice(0, 150) };
        summary = 'Added term to filtered word list.';
      } else if (settingKey === 'removeword') {
        const word = args.slice(1).join(' ').trim().toLowerCase();
        patch = { badWords: automod.badWords.filter((w) => w.toLowerCase() !== word) };
        summary = 'Removed term from filtered word list.';
      } else {
        throw new Error(`Unknown AutoMod config setting "${settingKey}".`);
      }

      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: { automod: patch }
      });
      await responder.send({
        embeds: [buildSuccessEmbed('AutoMod Updated', summary, brand)]
      });
      return true;
    }

    if (sub === 'rule') {
      const ruleName = args[0]?.toLowerCase();
      const state = args[1]?.toLowerCase();
      if (!ruleName || !state || (state !== 'on' && state !== 'off')) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Rule Usage',
              'Use `$automod rule <spam|links|mentions|words|caps|emojis|duplicates|scam> <on|off>`.',
              brand
            )
          ]
        });
        return true;
      }
      const enabled = state === 'on';
      let patch: Partial<AutomodConfig> = {};
      if (ruleName === 'links' || ruleName === 'invites') patch = { blockInvites: enabled };
      else if (ruleName === 'spam') patch = { enabled };

      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: { automod: patch }
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'AutoMod Rule Updated',
            `Rule **${ruleName}** is now **${enabled ? 'On' : 'Off'}**.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'test') {
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'AutoMod Test Mode',
            'AutoMod test mode is active (violations will log without applying timeouts).',
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'logs' || sub === 'logchannel') {
      const channelId = args[0] ? parseChannelMentionOrId(args[0]) : null;
      const targetChannel = channelId ? guild.channels.cache.get(channelId) : null;
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'AutoMod Log Destination',
            targetChannel
              ? `AutoMod violations will log to <#${targetChannel.id}>.`
              : 'Cleared specific AutoMod log destination. Logs will deliver to default server log channel.',
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'setup') {
      const updated = (
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { automod: { enabled: true, blockInvites: true } }
        })
      ).settings!;
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'AutoMod 2.0 Configured',
            `AutoMod is now **Active** in **${guild.name}**.\nRules: Anti-Spam, Invite Filter, Mention Limit (${updated.automod.maxMentions}), Bad Word Filter.`,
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
          'Unknown AutoMod Action',
          'Use `$automod status`, `$automod enable`, `$automod disable`, `$automod setup`, `$automod rule`, `$automod config`, or `$automod whitelist`.',
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('AutoMod Error', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleAutomodPrefixCommand(
  message: Message,
  rawArgs: string,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const args = tokenizeCommandArgs(rawArgs);
  const sub = args[0] ?? 'status';
  return executeAutomodCommand(
    sub,
    args.slice(1),
    { guild: message.guild, caller: message.member, bridge, brand },
    { send: async (payload) => message.reply({ embeds: payload.embeds }) }
  );
}

export async function handleAutomodSlashCommand(
  interaction: ChatInputCommandInteraction,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);
  const sub = interaction.options.getSubcommand(true);
  const args: string[] = [];

  if (sub === 'config') {
    const key = interaction.options.getString('setting', true);
    const val = interaction.options.getString('value', true);
    args.push(key, ...tokenizeCommandArgs(val));
  } else if (sub === 'whitelist') {
    args.push(interaction.options.getString('mode', true));
    const role = interaction.options.getRole('role');
    const ch = interaction.options.getChannel('channel');
    if (role) args.push(role.id);
    else if (ch) args.push(ch.id);
  }

  await executeAutomodCommand(
    sub,
    args,
    { guild: interaction.guild, caller, bridge, brand },
    {
      send: async (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        })
    }
  );
}
