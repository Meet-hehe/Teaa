import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type GuildMember,
  type Message,
  type MessageActionRowComponentBuilder
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  validateWelcomeGifUrl,
  type SonoraConfig
} from '@sonora/shared';
import { COMMAND_REGISTRY, type CommandCategory } from './command-registry.js';
import { isExpiredDiscordInteractionError } from './controls.js';
import { buildErrorEmbed, type EmbedBrandContext } from './embeds.js';
import {
  buildHelpCenterPayload,
  extractHelpCallerAccess,
  isCommandAccessibleToCaller,
  type HelpCallerAccess
} from './help-center.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;
export const DEFAULT_WELCOME_COOLDOWN_MS = 15_000;

/**
 * Per-guild, per-user cooldown tracker preventing rapid repeated @Teaa~ welcome card spam.
 */
export class MentionCooldownTracker {
  private readonly lastTriggered = new Map<string, number>();

  constructor(private readonly cooldownMs = DEFAULT_WELCOME_COOLDOWN_MS) {}

  shouldRespond(guildId: string, userId: string, nowMs = Date.now()): boolean {
    const key = `${guildId}:${userId}`;
    const prev = this.lastTriggered.get(key);
    if (prev !== undefined && nowMs - prev < this.cooldownMs) {
      return false;
    }

    if (this.lastTriggered.size > 1000) {
      const cutoff = nowMs - this.cooldownMs;
      for (const [entryKey, ts] of this.lastTriggered.entries()) {
        if (ts < cutoff) {
          this.lastTriggered.delete(entryKey);
        }
      }
    }

    this.lastTriggered.set(key, nowMs);
    return true;
  }

  getRemainingMs(guildId: string, userId: string, nowMs = Date.now()): number {
    const prev = this.lastTriggered.get(`${guildId}:${userId}`);
    if (prev === undefined) return 0;
    return Math.max(0, this.cooldownMs - (nowMs - prev));
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns true if message text explicitly includes `<@botId>` or `<@!botId>` (never plain name text or silent reply pings).
 */
export function hasExplicitBotMention(content: string, botUserId?: string | null): boolean {
  if (!botUserId || !content) return false;
  const escaped = escapeRegExp(botUserId);
  return new RegExp(`<@!?${escaped}>`).test(content);
}

/**
 * Matches direct bot mentions like `@Teaa~`, `@Teaa~ hi`, `@Teaa~ hello`, `@Teaa~ help`, `@Teaa~ prefix`, etc.
 */
export function isDirectWelcomeMention(content: string, botUserId?: string | null): boolean {
  if (!botUserId || !content) return false;
  const escaped = escapeRegExp(botUserId);
  const trimmed = content.trim();
  const mentionPattern = new RegExp(`^<@!?${escaped}>(?:\\s+(?:help|hi|hello|hey|prefix|info|about|start|setup|welcome))?$`, 'i');
  return mentionPattern.test(trimmed);
}

/**
 * Validates that a configured dashboard URL is a usable HTTP/HTTPS URL for Discord link buttons.
 */
export function resolveValidDashboardUrl(origin?: string | null): string | null {
  const trimmed = origin?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildMentionWelcomeCardPayload(params: {
  prefix: string;
  dashboardOrigin?: string | null;
  brand?: EmbedBrandContext;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const prefix = params.prefix || '$';
  const dashboardUrl = resolveValidDashboardUrl(params.dashboardOrigin);

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: BRAND_TAGLINE,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(`Hey, I'm ${BRAND_NAME}`)
    .setDescription(
      "Your server's high-performance music companion and all-in-one Discord assistant. Need a hand? Explore what I can do."
    )
    .addFields(
      {
        name: '🎵 Music & Smart Links',
        value: `Play songs, manage queues and control playback. (\`${prefix}p\` · \`${prefix}q\` · \`${prefix}np\` · \`${prefix}vol\`)`,
        inline: false
      },
      {
        name: '🛡️ Moderation & Safety',
        value: `Server hierarchy checks, locks & audit log attribution. (\`${prefix}warn\` · \`${prefix}timeout\` · \`${prefix}kick\` · \`${prefix}ban\`)`,
        inline: false
      },
      {
        name: '📋 Server Logs 2.0',
        value: `Auto-create category & 22 private logging channels. (\`${prefix}serverlogs setup\`)`,
        inline: false
      },
      {
        name: '⚙️ Server Config & Access',
        value: `Custom server prefixes, custom command aliases & 3-level permission rules. (\`${prefix}serverconfig\` · \`${prefix}prefix\`)`,
        inline: false
      },
      {
        name: '🔊 Join-to-Create Temp VC',
        value: `Auto-create Join-to-Create voice channels & interactive control panel. (\`${prefix}config tempvc\`)`,
        inline: false
      },
      {
        name: '🎮 Interactive Games & Community',
        value: `Live Discord buttons, scoreboards, polls, leveling & games. (\`${prefix}game\` · \`${prefix}trivia\` · \`${prefix}rank\`)`,
        inline: false
      },
      {
        name: '✨ Automation & Welcome Cards',
        value: `Welcome GIF embeds, self-assignable role panels & AutoMod. (\`${prefix}welcome\` · \`${prefix}reactionrole\`)`,
        inline: false
      }
    )
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Prefix: ${prefix} · Optional: /help`,
      iconURL: params.brand?.botAvatarUrl || undefined
    });

  if (params.brand?.botAvatarUrl) {
    embed.setThumbnail(params.brand.botAvatarUrl);
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:welcome:help')
      .setLabel('Help Center')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('sonora:welcome:music')
      .setLabel('Music Commands')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('sonora:welcome:all')
      .setLabel('All Commands')
      .setStyle(ButtonStyle.Secondary)
  );

  if (dashboardUrl) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Dashboard')
        .setStyle(ButtonStyle.Link)
        .setURL(dashboardUrl)
    );
  }

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

const DIRECTORY_GROUPS: ReadonlyArray<{
  label: string;
  categories: CommandCategory[];
}> = [
  { label: 'Music & Playback', categories: ['music'] },
  { label: 'Voice & Rooms', categories: ['voice'] },
  { label: 'Moderation & Safety', categories: ['moderation'] },
  { label: 'Server Utilities & Profiles', categories: ['utilities', 'general', 'profile'] },
  { label: 'Fun & Games', categories: ['fun', 'games'] },
  { label: 'Leveling & Automation', categories: ['leveling', 'automation'] },
  { label: 'Access, Prefix & Tokens', categories: ['configuration', 'access', 'tokens'] }
];

export function buildAllCommandsDirectoryPayload(params: {
  prefix: string;
  callerAccess?: HelpCallerAccess;
  brand?: EmbedBrandContext;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const prefix = params.prefix || '$';
  const accessible = COMMAND_REGISTRY.filter((entry) =>
    isCommandAccessibleToCaller(entry, params.callerAccess)
  );

  const embed = new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Command Directory`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(`All ${BRAND_NAME} Commands`)
    .setDescription(
      `Showing **${accessible.length}** command(s) for prefix \`${prefix}\` (optional slash commands \`/\` also available). Note: executing commands enforces your server access tier.`
    )
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Prefix: ${prefix}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    });

  if (params.brand?.botAvatarUrl) {
    embed.setThumbnail(params.brand.botAvatarUrl);
  }

  for (const group of DIRECTORY_GROUPS) {
    const entries = accessible.filter((e) => group.categories.includes(e.category));
    if (entries.length === 0) continue;
    const listText = entries
      .map((entry) => `\`${prefix}${entry.name}\``)
      .join(' · ')
      .slice(0, 1000);
    embed.addFields({
      name: `${group.label} (${entries.length})`,
      value: listText,
      inline: false
    });
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:welcome:help')
      .setLabel('Open Interactive Help Center')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('sonora:welcome:music')
      .setLabel('Music Commands')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

/**
 * Replies with the Teaa~ Welcome Card when a human member directly mentions Teaa~ cleanly.
 */
export async function handleMentionWelcomeMessage(
  message: Message,
  params: {
    botUserId?: string | null;
    activePrefix: string;
    config: SonoraConfig;
    cooldowns: MentionCooldownTracker;
    brand?: EmbedBrandContext;
    welcomeGifUrl?: string | null;
    welcomeGifEnabled?: boolean;
    forceMatch?: boolean;
  }
): Promise<boolean> {
  if (message.author.bot || message.webhookId || !message.guild) return false;
  if (!params.botUserId || message.author.id === params.botUserId) return false;

  if (
    params.config.discord.allowedGuildIds.length > 0 &&
    !params.config.discord.allowedGuildIds.includes(message.guild.id)
  ) {
    return false;
  }

  const matches = params.forceMatch
    ? hasExplicitBotMention(message.content, params.botUserId)
    : isDirectWelcomeMention(message.content, params.botUserId);
  if (!matches) return false;

  if (!params.cooldowns.shouldRespond(message.guild.id, message.author.id)) {
    console.log(`[Teaa~ Mention] Cooldown active for user ${message.author.id} in guild ${message.guild.id}. Skipping reply.`);
    return true;
  }

  const payload = buildMentionWelcomeCardPayload({
    prefix: params.activePrefix,
    dashboardOrigin: params.config.dashboard.origin,
    brand: params.brand
  });

  const sent = await message
    .reply({
      embeds: payload.embeds,
      components: payload.components,
      allowedMentions: { repliedUser: false }
    })
    .then(() => true)
    .catch((err) => {
      console.warn(`[Teaa~ Mention] Failed to send introduction embed in #${(message.channel as any)?.name ?? message.channelId}: ${sanitizeErrorMessage(err)}`);
      return false;
    });

  if (sent) {
    console.log(`[Teaa~ Mention] Delivered simple Teaa~ introduction embed card to #${(message.channel as any)?.name ?? message.channelId} for user @${message.author.username}`);
  }

  return sent;
}

/**
 * Handles interactive buttons on the Mention Welcome Card (`sonora:welcome:*`) for all viewers.
 */
export async function handleWelcomeCardButtonInteraction(
  interaction: ButtonInteraction,
  config: SonoraConfig,
  brand?: EmbedBrandContext,
  getServerPrefix?: (guildId: string) => string,
  logError: (msg: string) => void = (msg) => console.error(`[Teaa~ WELCOME] ${msg}`)
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:welcome:')) return false;

  try {
    if (!interaction.guildId) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildErrorEmbed(
            'Server Required',
            'This welcome card belongs to a Discord server channel.',
            brand
          )
        ]
      });
      return true;
    }

    if (
      config.discord.allowedGuildIds.length > 0 &&
      !config.discord.allowedGuildIds.includes(interaction.guildId)
    ) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildErrorEmbed(
            'Server Not Approved',
            'This Discord server is not on the Teaa~ server allowlist.',
            brand
          )
        ]
      });
      return true;
    }

    const activePrefix =
      getServerPrefix?.(interaction.guildId) || config.discord.commandPrefix || '$';
    const memberObj =
      interaction.member &&
      'permissions' in interaction.member &&
      typeof interaction.member.permissions !== 'string'
        ? (interaction.member as GuildMember)
        : null;
    const callerAccess = extractHelpCallerAccess(memberObj, interaction.user.id, config);
    const respond = async (payload: {
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
      files?: ReturnType<typeof buildHelpCenterPayload>['files'];
    }) => {
      const isExistingEphemeral = Boolean(
        interaction.message &&
          'flags' in interaction.message &&
          interaction.message.flags?.has?.(MessageFlags.Ephemeral)
      );
      if (isExistingEphemeral && typeof interaction.update === 'function') {
        await interaction.update({
          embeds: payload.embeds,
          components: payload.components ?? [],
          files: payload.files
        });
      } else {
        await interaction.reply({
          embeds: payload.embeds,
          components: payload.components,
          files: payload.files,
          flags: MessageFlags.Ephemeral
        });
      }
    };

    if (interaction.customId === 'sonora:welcome:help') {
      const helpPayload = buildHelpCenterPayload({
        page: 'home',
        prefix: activePrefix,
        brand,
        bannerUrl: config.discord.bannerUrl,
        callerAccess,
        publicBrowse: true
      });
      await respond(helpPayload);
      return true;
    }

    if (interaction.customId === 'sonora:welcome:music') {
      const musicPayload = buildHelpCenterPayload({
        page: 'music',
        previousPage: 'home',
        prefix: activePrefix,
        brand,
        bannerUrl: config.discord.bannerUrl,
        callerAccess,
        publicBrowse: true
      });
      await respond(musicPayload);
      return true;
    }

    if (interaction.customId === 'sonora:welcome:all') {
      const allPayload = buildAllCommandsDirectoryPayload({
        prefix: activePrefix,
        callerAccess,
        brand
      });
      await respond(allPayload);
      return true;
    }

    return false;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) {
      logError(
        `Expired welcome button interaction (${interaction.customId}): ${sanitizeErrorMessage(error)}`
      );
      return true;
    }
    const msg = sanitizeErrorMessage(error);
    logError(`Welcome button interaction failed (${interaction.customId}): ${msg}`);
    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply({
          flags: MessageFlags.Ephemeral,
          embeds: [buildErrorEmbed('Interaction Unavailable', msg, brand)]
        })
        .catch(() => undefined);
    }
    return true;
  }
}
