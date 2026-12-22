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
  getWelcomeGifProviderLabel,
  sanitizeErrorMessage,
  validateWelcomeGifUrl,
  type ServerExpansionSettings
} from '@sonora/shared';
import { parseChannelMentionOrId, tokenizeCommandArgs } from '../arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import type { ExpansionBridgeCaller } from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export function formatWelcomeTemplate(
  template: string,
  vars: {
    userId: string;
    username: string;
    tag: string;
    serverName: string;
    memberCount: number;
  }
): string {
  return template
    .replaceAll('{user}', `<@${vars.userId}>`)
    .replaceAll('{username}', vars.username)
    .replaceAll('{tag}', vars.tag)
    .replaceAll('{server}', vars.serverName)
    .replaceAll('{memberCount}', `${vars.memberCount}`);
}

export async function resolveDirectWelcomeGifUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const checked = validateWelcomeGifUrl(rawUrl);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }

  if (checked.isSharePage && checked.provider === 'tenor') {
    try {
      const oembedEndpoint = `https://tenor.com/oembed?url=${encodeURIComponent(checked.url)}`;
      const res = await fetchImpl(oembedEndpoint, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(3500)
      });
      if (res.ok) {
        const body = (await res.json()) as { url?: unknown };
        if (typeof body.url === 'string') {
          let directUrl = body.url;
          if (/\.(png|jpe?g)$/i.test(directUrl)) {
            directUrl = directUrl.replace(/\.(png|jpe?g)$/i, '.gif');
          }
          const directCheck = validateWelcomeGifUrl(directUrl);
          if (directCheck.ok) {
            return directCheck.url;
          }
        }
      }
    } catch {
      // Fallback to checked URL
    }
  }

  return checked.url;
}

const resolvedWelcomeGifCache = new Map<string, { resolvedUrl: string | null; expiresAtMs: number }>();
const GIF_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour cache TTL

export async function resolveRenderableWelcomeGifUrlAsync(
  settings?: Pick<ServerExpansionSettings, 'welcomeGifEnabled' | 'welcomeGifUrl'> | null
): Promise<string | null> {
  if (!settings || settings.welcomeGifEnabled === false || !settings.welcomeGifUrl) {
    return null;
  }
  const rawUrl = settings.welcomeGifUrl.trim();
  const checked = validateWelcomeGifUrl(rawUrl);
  if (!checked.ok) return null;

  if (!checked.isSharePage) {
    return checked.url;
  }

  const cached = resolvedWelcomeGifCache.get(rawUrl);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.resolvedUrl;
  }

  try {
    const directUrl = await resolveDirectWelcomeGifUrl(rawUrl);
    const directCheck = validateWelcomeGifUrl(directUrl);
    const resultUrl = directCheck.ok && !directCheck.isSharePage ? directUrl : null;
    resolvedWelcomeGifCache.set(rawUrl, {
      resolvedUrl: resultUrl,
      expiresAtMs: Date.now() + GIF_CACHE_TTL_MS
    });
    return resultUrl;
  } catch {
    resolvedWelcomeGifCache.set(rawUrl, {
      resolvedUrl: null,
      expiresAtMs: Date.now() + 5 * 60 * 1000
    });
    return null;
  }
}

export function resolveRenderableWelcomeGifUrl(
  settings?: Pick<ServerExpansionSettings, 'welcomeGifEnabled' | 'welcomeGifUrl'> | null
): string | null {
  if (!settings || settings.welcomeGifEnabled === false || !settings.welcomeGifUrl) {
    return null;
  }
  const checked = validateWelcomeGifUrl(settings.welcomeGifUrl);
  if (!checked.ok || checked.isSharePage) {
    return null;
  }
  return checked.url;
}

export function buildWelcomeOrGoodbyeEmbed(params: {
  kind: 'welcome' | 'goodbye';
  member: {
    id: string;
    username: string;
    tag: string;
    avatarUrl: string | null;
  };
  guildName: string;
  memberCount: number;
  template: string;
  gifUrl?: string | null;
  brand?: EmbedBrandContext;
}): EmbedBuilder {
  const rendered = formatWelcomeTemplate(params.template, {
    userId: params.member.id,
    username: params.member.username,
    tag: params.member.tag,
    serverName: params.guildName,
    memberCount: params.memberCount
  });
  const isWelcome = params.kind === 'welcome';

  const embed = new EmbedBuilder()
    .setColor(isWelcome ? ACCENT_COLOR : SURFACE_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · ${isWelcome ? 'Welcome' : 'Farewell'}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(isWelcome ? `Welcome to ${params.guildName}` : `${params.member.username} Left`)
    .setDescription(rendered)
    .addFields({ name: 'Members', value: `${params.memberCount}`, inline: true })
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (params.member.avatarUrl) {
    embed.setThumbnail(params.member.avatarUrl);
  }
  if (isWelcome) {
    if (params.gifUrl) {
      const validatedGif = validateWelcomeGifUrl(params.gifUrl);
      if (validatedGif.ok && !validatedGif.isSharePage) {
        embed.setImage(validatedGif.url);
      } else if (params.brand?.botAvatarUrl) {
        embed.setThumbnail(params.brand.botAvatarUrl);
      }
    } else if (params.brand?.botAvatarUrl && !params.member.avatarUrl) {
      embed.setThumbnail(params.brand.botAvatarUrl);
    }
  }
  return embed;
}

export async function dispatchMemberGreeting(params: {
  kind: 'welcome' | 'goodbye';
  member: GuildMember;
  bridge: ExpansionBridgeCaller;
  brand?: EmbedBrandContext;
}): Promise<boolean> {
  const { kind, member, bridge, brand } = params;
  if (!bridge.isConnected()) return false;

  let settings = bridge.getGuildExpansionSettings?.(member.guild.id) ?? null;
  if (!settings) {
    const res = await bridge
      .expansionOp({ action: 'settings_get', guildId: member.guild.id })
      .catch(() => null);
    settings = res?.settings ?? null;
  }
  if (!settings) return false;

  const enabled = kind === 'welcome' ? settings.welcomeEnabled : settings.goodbyeEnabled;
  const channelId = kind === 'welcome' ? settings.welcomeChannelId : settings.goodbyeChannelId;
  const template = kind === 'welcome' ? settings.welcomeMessage : settings.goodbyeMessage;
  const gifUrl = kind === 'welcome' ? await resolveRenderableWelcomeGifUrlAsync(settings) : null;

  if (!enabled || !channelId) return false;
  const ch = await member.guild.channels.fetch(channelId).catch(() => null);
  if (!ch || !ch.isTextBased() || !('send' in ch)) return false;

  const embed = buildWelcomeOrGoodbyeEmbed({
    kind,
    member: {
      id: member.id,
      username: member.user.username,
      tag: member.user.tag,
      avatarUrl: member.user.displayAvatarURL({ size: 256 })
    },
    guildName: member.guild.name,
    memberCount: member.guild.memberCount,
    template,
    gifUrl,
    brand
  });

  await ch.send({ embeds: [embed] }).catch(() => undefined);
  return true;
}

export async function executeWelcomeGoodbyeCommand(
  kind: 'welcome' | 'goodbye',
  subcommand: string,
  args: string[],
  ctx: {
    guild: Guild;
    caller: GuildMember;
    channel: TextChannel | null;
    bridge: ExpansionBridgeCaller;
    brand?: EmbedBrandContext;
  },
  responder: { send(payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }): Promise<unknown> }
): Promise<boolean> {
  const { guild, caller, channel, bridge, brand } = ctx;
  if (!caller.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Missing Permission',
          `You need **Manage Server** to configure ${kind} messages.`,
          brand
        )
      ]
    });
    return true;
  }

  const sub = (subcommand || 'setup').toLowerCase();
  try {
    if (sub === 'disable') {
      await bridge.expansionOp({
        action: 'settings_update',
        guildId: guild.id,
        patch: kind === 'welcome' ? { welcomeEnabled: false } : { goodbyeEnabled: false }
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            `${kind === 'welcome' ? 'Welcome' : 'Goodbye'} Disabled`,
            `Turned off automated ${kind} messages in **${guild.name}**.`,
            brand
          )
        ]
      });
      return true;
    }

    if (sub === 'test') {
      const current = (await bridge.expansionOp({ action: 'settings_get', guildId: guild.id })).settings!;
      const template = kind === 'welcome' ? current.welcomeMessage : current.goodbyeMessage;
      const targetChannelId = kind === 'welcome' ? current.welcomeChannelId : current.goodbyeChannelId;
      const gifUrl = kind === 'welcome' ? resolveRenderableWelcomeGifUrl(current) : null;
      const preview = buildWelcomeOrGoodbyeEmbed({
        kind,
        member: {
          id: caller.id,
          username: caller.user.username,
          tag: caller.user.tag,
          avatarUrl: caller.user.displayAvatarURL({ size: 256 })
        },
        guildName: guild.name,
        memberCount: guild.memberCount,
        template,
        gifUrl,
        brand
      });

      if (targetChannelId) {
        const dest = await guild.channels.fetch(targetChannelId).catch(() => null);
        if (dest && dest.isTextBased() && 'send' in dest) {
          await dest.send({ embeds: [preview] });
          await responder.send({
            embeds: [
              buildSuccessEmbed(
                `Test ${kind === 'welcome' ? 'Welcome' : 'Goodbye'} Sent`,
                `Delivered preview embed to <#${targetChannelId}>.`,
                brand
              )
            ]
          });
          return true;
        }
      }
      await responder.send({ embeds: [preview] });
      return true;
    }

    if (sub === 'gif' && kind === 'welcome') {
      const actionOrUrl = args[0]?.trim() ?? '';
      const lowerAction = actionOrUrl.toLowerCase();

      if (!actionOrUrl || lowerAction === 'status' || lowerAction === 'show') {
        const current = (await bridge.expansionOp({ action: 'settings_get', guildId: guild.id }))
          .settings!;
        const activeGif = resolveRenderableWelcomeGifUrl(current);
        const infoEmbed = buildSuccessEmbed(
          'Welcome GIF Settings',
          [
            `Status: **${current.welcomeGifEnabled ? 'Enabled' : 'Disabled'}**`,
            `Configured URL: ${current.welcomeGifUrl ? current.welcomeGifUrl : '`None set`'}`
          ].join('\n'),
          brand
        );
        if (activeGif) {
          infoEmbed.setImage(activeGif);
        }
        await responder.send({ embeds: [infoEmbed] });
        return true;
      }

      if (lowerAction === 'enable' || lowerAction === 'on') {
        const updated = (
          await bridge.expansionOp({
            action: 'settings_update',
            guildId: guild.id,
            patch: { welcomeGifEnabled: true }
          })
        ).settings!;
        const activeGif = resolveRenderableWelcomeGifUrl(updated);
        const embed = buildSuccessEmbed(
          'Welcome GIF Enabled',
          activeGif
            ? 'Animated welcome GIF display is now enabled for welcome cards.'
            : 'Welcome GIF display is enabled, but no GIF URL is set yet. Use `$welcome gif <https://...>` or configure it in the dashboard.',
          brand
        );
        if (activeGif) embed.setImage(activeGif);
        await responder.send({ embeds: [embed] });
        return true;
      }

      if (lowerAction === 'disable' || lowerAction === 'off') {
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { welcomeGifEnabled: false }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Welcome GIF Disabled',
              'Welcome GIF display has been paused (saved URL kept). Welcome cards will use the standard layout.',
              brand
            )
          ]
        });
        return true;
      }

      if (lowerAction === 'clear' || lowerAction === 'remove' || lowerAction === 'reset') {
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: { welcomeGifUrl: null }
        });
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Welcome GIF Removed',
              'Removed the custom welcome GIF. Welcome cards now use the standard Teaa~ design.',
              brand
            )
          ]
        });
        return true;
      }

      const rawUrl = lowerAction === 'set' ? (args[1] ?? '').trim() : actionOrUrl;
      const checked = validateWelcomeGifUrl(rawUrl);
      if (!checked.ok) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Welcome GIF URL', checked.reason, brand)]
        });
        return true;
      }

      const resolvedDirectUrl = await resolveDirectWelcomeGifUrl(rawUrl).catch(() => checked.url);

      const updated = (
        await bridge.expansionOp({
          action: 'settings_update',
          guildId: guild.id,
          patch: {
            welcomeGifUrl: resolvedDirectUrl,
            welcomeGifEnabled: true
          }
        })
      ).settings!;

      const confirmEmbed = buildSuccessEmbed(
        'Welcome GIF Updated',
        `Saved **${getWelcomeGifProviderLabel(checked.provider)}** and enabled GIF welcome cards in **${guild.name}**.`,
        brand
      );
      confirmEmbed.setImage(resolvedDirectUrl);
      await responder.send({ embeds: [confirmEmbed] });
      return true;
    }

    if (sub === 'setup') {
      const parsedChId = args[0] ? parseChannelMentionOrId(args[0]) : null;
      const destChannel =
        (parsedChId ? guild.channels.cache.get(parsedChId) : null) ?? channel;
      if (!destChannel || destChannel.type !== ChannelType.GuildText) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Channel Required',
              `Specify a text channel: \`$${kind} setup #channel [message template]\``,
              brand
            )
          ]
        });
        return true;
      }

      const templateArgs = parsedChId ? args.slice(1) : args;
      const customMessage = templateArgs.join(' ').trim();

      const patch =
        kind === 'welcome'
          ? {
              welcomeEnabled: true,
              welcomeChannelId: destChannel.id,
              ...(customMessage ? { welcomeMessage: customMessage.slice(0, 1000) } : {})
            }
          : {
              goodbyeEnabled: true,
              goodbyeChannelId: destChannel.id,
              ...(customMessage ? { goodbyeMessage: customMessage.slice(0, 1000) } : {})
            };

      const updated = (
        await bridge.expansionOp({ action: 'settings_update', guildId: guild.id, patch })
      ).settings!;

      await responder.send({
        embeds: [
          buildSuccessEmbed(
            `${kind === 'welcome' ? 'Welcome' : 'Goodbye'} Configured`,
            `Channel: <#${destChannel.id}>\nTemplate: \`${
              kind === 'welcome' ? updated.welcomeMessage : updated.goodbyeMessage
            }\`\nVariables: \`{user}\`, \`{username}\`, \`{server}\`, \`{memberCount}\``,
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
          'Usage',
          kind === 'welcome'
            ? 'Use `$welcome setup #channel [message]`, `$welcome gif <url|on|off|clear>`, `$welcome test`, or `$welcome disable`.'
            : `Use \`$${kind} setup #channel [message]\`, \`$${kind} test\`, or \`$${kind} disable\`.`,
          brand
        )
      ]
    });
    return true;
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Setup Failed', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleWelcomePrefixCommand(
  message: Message,
  kind: 'welcome' | 'goodbye',
  rawArgs: string,
  bridge: ExpansionBridgeCaller,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const args = tokenizeCommandArgs(rawArgs);
  const sub = args[0] ?? 'setup';
  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;
  return executeWelcomeGoodbyeCommand(
    kind,
    sub,
    args.slice(1),
    { guild: message.guild, caller: message.member, channel, bridge, brand },
    { send: async (payload) => message.reply({ embeds: payload.embeds }) }
  );
}

export async function handleWelcomeSlashCommand(
  interaction: ChatInputCommandInteraction,
  kind: 'welcome' | 'goodbye',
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
  if (sub === 'gif') {
    const url = interaction.options.getString('url');
    const action = interaction.options.getString('action');
    if (url) {
      args.push('set', url);
    } else if (action) {
      args.push(action);
    }
  } else {
    const ch = interaction.options.getChannel('channel');
    const msg = interaction.options.getString('message');
    if (ch) args.push(ch.id);
    if (msg) args.push(msg);
  }

  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  await executeWelcomeGoodbyeCommand(
    kind,
    sub,
    args,
    { guild: interaction.guild, caller, channel, bridge, brand },
    {
      send: async (payload) =>
        interaction.reply({
          embeds: payload.embeds,
          flags: payload.ephemeral ? ([MessageFlags.Ephemeral] as const) : undefined
        })
    }
  );
}
