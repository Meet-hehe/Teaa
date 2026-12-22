import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type GuildMember,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction
} from 'discord.js';
import { evaluatePlaybackPermission } from '@sonora/music-core';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type SonoraConfig
} from '@sonora/shared';
import {
  COMMAND_REGISTRY,
  type CommandCategory,
  type CommandDefinition
} from './command-registry.js';
import {
  buildErrorEmbed,
  resolveBannerPresentation,
  type EmbedBrandContext
} from './embeds.js';
import { isExpiredDiscordInteractionError } from './controls.js';

export type HelpPageId = 'home' | CommandCategory;

export interface HelpCallerAccess {
  isOwner?: boolean;
  isMod?: boolean;
  isAdmin?: boolean;
  canManageRoles?: boolean;
  canManageChannels?: boolean;
}

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

const HELP_CATEGORY_TABS: ReadonlyArray<{ id: CommandCategory; label: string }> = [
  { id: 'music', label: 'Music' },
  { id: 'voice', label: 'Voice' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'utilities', label: 'Utilities' },
  { id: 'fun', label: 'Fun & Social' },
  { id: 'games', label: 'Games' },
  { id: 'leveling', label: 'Leveling' },
  { id: 'automation', label: 'Automation' },
  { id: 'configuration', label: 'Config' },
  { id: 'access', label: 'Access & Tokens' }
];

const CATEGORY_META: Record<
  HelpPageId,
  { label: string; title: string; summary: string }
> = {
  home: {
    label: 'Home',
    title: BRAND_NAME,
    summary: `${BRAND_TAGLINE}\nComplete private music, moderation, utilities, leveling, automation & community suite.`
  },
  music: {
    label: 'Music',
    title: 'Music & Smart Links',
    summary: 'Stream YouTube Music, import Spotify links, manage queues, favourites & playlists.'
  },
  voice: {
    label: 'Voice',
    title: 'Voice Connections',
    summary: 'Manage voice channel connections ($join, $leave, $disconnect).'
  },
  moderation: {
    label: 'Moderation',
    title: 'Moderation & Safety',
    summary: 'Purge messages, warn/timeout/kick/ban with hierarchy checks, locks & audit logs.'
  },
  utilities: {
    label: 'Server Utilities',
    title: 'Server Utilities, Profile & Info',
    summary: 'AFK, snipe/editsnipe, giveaways, polls, reminders, serverstats & profile lookup tools.'
  },
  fun: {
    label: 'Fun & Social',
    title: 'Fun & Social',
    summary: 'Ship, banter, vibes, Truth or Dare, Would You Rather, memes & moderated confessions.'
  },
  games: {
    label: 'Games',
    title: 'Interactive Games',
    summary: 'Multiplayer and solo Discord games with live buttons and scoreboards.'
  },
  leveling: {
    label: 'Leveling',
    title: 'Leveling, XP & Reputation',
    summary: 'Anti-spam XP progression, rank cards, community leaderboards & 24h reputation points.'
  },
  automation: {
    label: 'Automation',
    title: 'Automation & Roles',
    summary: 'Automated welcome/goodbye embeds, reaction role button panels & AutoMod anti-spam.'
  },
  configuration: {
    label: 'Configuration',
    title: 'Server Configuration',
    summary: 'Custom server prefixes, custom command aliases & log/feature channel routing.'
  },
  access: {
    label: 'Access & Prefix',
    title: 'Access & Custom Prefix',
    summary: 'Owner-approved user access, server custom prefixes, no-prefix grants & Token Shop.'
  },
  owner: {
    label: 'Bot Owner',
    title: 'Bot Owner Control Center',
    summary: 'Centralized global management, security controls, and diagnostics for the Teaa~ bot owner.'
  },
  profile: {
    label: 'Profile',
    title: 'Profile & Server Info',
    summary: 'Inspect high-res avatars, banners, roles, channels, emojis & member counts.'
  },
  general: {
    label: 'General',
    title: 'General & Utilities',
    summary: 'Telemetry, reminders, polls, safe calculator, timestamps & 8-ball.'
  },
  tokens: {
    label: 'Tokens & Rewards',
    title: 'Token Economy & Subscriptions',
    summary: 'Earn tokens daily or by listening, and claim 1m, 3m, 5m no-prefix access.'
  }
};

export function isCommandAccessibleToCaller(
  entry: CommandDefinition,
  access?: HelpCallerAccess
): boolean {
  if (!access) return true;
  const perm = entry.permissionSummary.toLowerCase();
  if ((perm.includes('anu owner') || perm === 'owners only') && !access.isOwner) {
    return false;
  }
  if (perm.includes('manage server') && !access.isOwner && !access.isAdmin) {
    return false;
  }
  if (perm.includes('manage roles') && !access.isOwner && !access.isAdmin && !access.canManageRoles) {
    return false;
  }
  if (
    (perm.includes('moderator') || perm.includes('voice moderators')) &&
    !access.isOwner &&
    !access.isAdmin &&
    !access.isMod
  ) {
    return false;
  }
  return true;
}

function getEntriesForHelpPage(
  page: CommandCategory,
  callerAccess?: HelpCallerAccess
): CommandDefinition[] {
  let categories: CommandCategory[];
  if (page === 'utilities') {
    categories = ['utilities', 'general', 'profile'];
  } else if (page === 'access') {
    categories = ['access', 'tokens'];
  } else if (page === 'configuration') {
    categories = ['configuration', 'access'];
  } else {
    categories = [page];
  }

  return COMMAND_REGISTRY.filter((entry) => categories.includes(entry.category)).filter((entry) =>
    isCommandAccessibleToCaller(entry, callerAccess)
  );
}

function formatDetailedLine(entry: CommandDefinition, prefix: string): string {
  const shortUsage = entry.usage.replaceAll('$', prefix);
  const aliases = entry.aliases.length > 0 ? ` (${entry.aliases.map((a) => `${prefix}${a}`).join(', ')})` : '';
  return `\`${shortUsage}\`${aliases} — ${entry.description} *(${entry.permissionSummary})*`;
}

function formatCompactLine(entry: CommandDefinition, prefix: string): string {
  const shortUsage = entry.usage
    .split(' · /')[0]!
    .split(/\s+\|\s+(?=[/$])/)[0]!
    .trim()
    .replaceAll('$', prefix);
  const aliases = entry.aliases.length > 0 ? ` [${entry.aliases.slice(0, 2).join(', ')}]` : '';
  return `\`${shortUsage}\`${aliases} — ${entry.description}`;
}

export function searchHelpCommands(
  query: string,
  callerAccess?: HelpCallerAccess
): CommandDefinition[] {
  const q = query.trim().toLowerCase().replace(/^[/$!?.]+/, '');
  if (!q) return [];
  return COMMAND_REGISTRY.filter((entry) => isCommandAccessibleToCaller(entry, callerAccess)).filter(
    (entry) =>
      entry.name.toLowerCase().includes(q) ||
      entry.aliases.some((a) => a.toLowerCase().includes(q)) ||
      entry.description.toLowerCase().includes(q) ||
      entry.category.toLowerCase().includes(q)
  );
}

export function buildHelpSearchPayload(params: {
  query: string;
  prefix?: string;
  callerAccess?: HelpCallerAccess;
  brand?: EmbedBrandContext;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  files: ReturnType<typeof resolveBannerPresentation>['files'];
} {
  const prefix = params.prefix || '$';
  const matches = searchHelpCommands(params.query, params.callerAccess).slice(0, 10);

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Command Search`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(`Search Results for "${params.query.trim().slice(0, 48)}"`)
    .setDescription(
      matches.length === 0
        ? `No accessible commands matched \`${params.query}\`. Use \`${prefix}help\` to browse all 10 categories.`
        : matches.map((entry) => formatDetailedLine(entry, prefix)).join('\n').slice(0, 3800)
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Prefix: ${prefix}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (params.brand?.botAvatarUrl) {
    embed.setThumbnail(params.brand.botAvatarUrl);
  }

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:help:home:search')
      .setLabel('All Categories')
      .setStyle(ButtonStyle.Primary)
  );

  return {
    embeds: [embed],
    components: [navRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>],
    files: []
  };
}

export function buildHelpCenterPayload(params: {
  page: HelpPageId;
  previousPage?: HelpPageId;
  prefix?: string;
  brand?: EmbedBrandContext;
  bannerUrl?: string | null;
  callerAccess?: HelpCallerAccess;
  publicBrowse?: boolean;
}): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  files: ReturnType<typeof resolveBannerPresentation>['files'];
} {
  const prefix = params.prefix || '$';
  const page = params.page in CATEGORY_META ? params.page : 'home';
  const previousPage =
    params.previousPage && params.previousPage in CATEGORY_META
      ? params.previousPage
      : 'home';
  const meta = CATEGORY_META[page];

  const banner =
    page === 'home'
      ? resolveBannerPresentation(params.bannerUrl)
      : { imageUrl: undefined, files: [] };

  const embed = new EmbedBuilder()
    .setColor(page === 'home' ? ACCENT_COLOR : SURFACE_COLOR)
    .setAuthor({
      name: BRAND_NAME,
      iconURL: params.brand?.botAvatarUrl || undefined
    })
    .setTitle(meta.title)
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Prefix: ${prefix}`,
      iconURL: params.brand?.botAvatarUrl || undefined
    });

  if (params.brand?.botAvatarUrl) {
    embed.setThumbnail(params.brand.botAvatarUrl);
  }
  if (banner.imageUrl) {
    embed.setImage(banner.imageUrl);
  }

  if (page === 'home') {
    embed
      .setDescription(
        [
          `**Where Your Community Comes Alive.**`,
          `Explore Teaa~'s complete private music, moderation, utilities, leveling, automation & community suite.`,
          '',
          `**Server Command Prefix:** \`${prefix}\` (Search commands: \`${prefix}help <keyword>\`)`,
          `**Quick Examples:** \`${prefix}p <song>\` · \`${prefix}serverlogs setup\` · \`${prefix}rank\` · \`${prefix}warn\``
        ].join('\n')
      )
      .addFields(
        {
          name: '🎵 Music & Smart Links',
          value: `\`${prefix}p\`, \`${prefix}q\`, \`${prefix}np\`, \`${prefix}skip\`, \`${prefix}vol\`, \`${prefix}eq\` — Stream high-res YTM audio, import Spotify links & control queue.`,
          inline: false
        },
        {
          name: '🛡️ Moderation & Safety',
          value: `\`${prefix}warn\`, \`${prefix}timeout\`, \`${prefix}kick\`, \`${prefix}ban\`, \`${prefix}purge\` — Hierarchy checks, locks & audit log attribution.`,
          inline: false
        },
        {
          name: '📋 Server Logs 2.0',
          value: `\`${prefix}serverlogs setup\` — Auto-create category & 22 private channels for message, member, mod, role, channel & voice logs.`,
          inline: false
        },
        {
          name: '⚙️ Server Config & Access',
          value: `\`${prefix}serverconfig\`, \`${prefix}prefix\`, \`${prefix}alias\`, \`${prefix}access\` — Custom server prefixes, aliases & 3-level permission rules.`,
          inline: false
        },
        {
          name: '🎮 Interactive Games & Community',
          value: `\`${prefix}game\`, \`${prefix}trivia\`, \`${prefix}guess\`, \`${prefix}truth\`, \`${prefix}dare\` — Live Discord buttons, scoreboards & multiplayer games.`,
          inline: false
        },
        {
          name: '✨ Automation & Welcome Cards',
          value: `\`${prefix}welcome\`, \`${prefix}goodbye\`, \`${prefix}reactionrole\`, \`${prefix}automod\` — Welcome GIF embeds, self-assignable role panels & AutoMod.`,
          inline: false
        }
      );
  } else if (page === 'access') {
    const entries = getEntriesForHelpPage('access', params.callerAccess);
    embed.setDescription(
      [
        meta.summary,
        '',
        `Public commands work for everyone by default (no approval list required).`,
        `Active server prefix: \`${prefix}\` · Custom prefix: \`${prefix}settings prefix set <prefix>\``,
        'No-prefix examples: `p <song>` or `play <song>`',
        `Earn no-prefix via Token Shop (\`${prefix}claim\`: \`1m\`, \`3m\`, \`5m\`) or ${BRAND_NAME} owner grant (including Lifetime).`
      ].join('\n')
    );
    const lines = entries.slice(0, 35).map((e) => formatCompactLine(e, prefix));
    let chunk: string[] = [];
    let chunkLen = 0;
    let partIdx = 0;
    for (const line of lines) {
      if (chunkLen + line.length + 1 > 980 && chunk.length > 0) {
        embed.addFields({
          name: partIdx === 0 ? 'Access, Prefix & Token Commands' : 'Access & Token Commands (More)',
          value: chunk.join('\n'),
          inline: false
        });
        partIdx += 1;
        chunk = [line];
        chunkLen = line.length;
      } else {
        chunk.push(line);
        chunkLen += line.length + 1;
      }
    }
    if (chunk.length > 0) {
      embed.addFields({
        name: partIdx === 0 ? 'Access, Prefix & Token Commands' : 'Access & Token Commands (More)',
        value: chunk.join('\n'),
        inline: false
      });
    } else {
      embed.addFields({
        name: 'Access, Prefix & Token Commands',
        value: '*No accessible commands in this category.*',
        inline: false
      });
    }
  } else {
    const entries = getEntriesForHelpPage(page, params.callerAccess);
    embed.setDescription(`${meta.summary}\n*Showing ${entries.length} command(s) for your permission tier.*`);
    const lines = entries.slice(0, 16).map((e) => formatCompactLine(e, prefix));
    let chunk: string[] = [];
    let chunkLen = 0;
    let partIdx = 0;
    for (const line of lines) {
      if (chunkLen + line.length + 1 > 980 && chunk.length > 0) {
        embed.addFields({
          name: partIdx === 0 ? `${meta.label} Commands` : `${meta.label} (More)`,
          value: chunk.join('\n'),
          inline: false
        });
        chunk = [];
        chunkLen = 0;
        partIdx += 1;
      }
      chunk.push(line);
      chunkLen += line.length + 1;
    }
    if (chunk.length > 0) {
      embed.addFields({
        name: partIdx === 0 ? `${meta.label} Commands` : `${meta.label} (More)`,
        value: chunk.join('\n'),
        inline: false
      });
    } else if (partIdx === 0) {
      embed.addFields({
        name: `${meta.label} Commands`,
        value: '*No commands in this category are enabled for your current role.*',
        inline: false
      });
    }
  }

  const pubSuffix = params.publicBrowse ? ':pub' : '';

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...HELP_CATEGORY_TABS.slice(0, 5).map((tab) =>
      new ButtonBuilder()
        .setCustomId(`sonora:help:cat:${tab.id}:${page}${pubSuffix}`)
        .setLabel(tab.label)
        .setStyle(page === tab.id ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(page === tab.id)
    )
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...HELP_CATEGORY_TABS.slice(5, 10).map((tab) =>
      new ButtonBuilder()
        .setCustomId(`sonora:help:cat:${tab.id}:${page}${pubSuffix}`)
        .setLabel(tab.label)
        .setStyle(page === tab.id ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(page === tab.id)
    )
  );

  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
    row1 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>,
    row2 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
  ];

  if (page !== 'home') {
    const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`sonora:help:home:${page}${pubSuffix}`)
        .setLabel('Home')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`sonora:help:back:${previousPage}:${page}${pubSuffix}`)
        .setLabel('Back')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(previousPage === page)
    );
    components.push(navRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
  }

  return {
    embeds: [embed],
    components,
    files: banner.files
  };
}

export function extractHelpCallerAccess(
  member: GuildMember | null | undefined,
  userId: string,
  config: SonoraConfig
): HelpCallerAccess {
  const isOwner = config.discord.ownerIds.includes(userId);
  if (!member) {
    return { isOwner, isAdmin: isOwner, isMod: isOwner };
  }
  const perms = member.permissions;
  const isAdmin = isOwner || perms.has('Administrator') || perms.has('ManageGuild');
  const isMod =
    isAdmin ||
    perms.has('ModerateMembers') ||
    perms.has('ManageMessages') ||
    perms.has('KickMembers') ||
    perms.has('BanMembers');
  return {
    isOwner,
    isAdmin,
    isMod,
    canManageRoles: isAdmin || perms.has('ManageRoles'),
    canManageChannels: isAdmin || perms.has('ManageChannels')
  };
}

/**
 * Extracts every `custom_id` rendered inside Help Center rows for collision checking.
 */
export function extractHelpComponentCustomIds(
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[]
): string[] {
  const ids: string[] = [];
  for (const row of components) {
    const json = row.toJSON() as { components?: Array<{ custom_id?: string }> };
    for (const comp of json.components ?? []) {
      if (comp.custom_id) {
        ids.push(comp.custom_id);
      }
    }
  }
  return ids;
}

export async function handleHelpComponentInteraction(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  config: SonoraConfig,
  brand?: EmbedBrandContext,
  getDjRoleId?: (guildId: string) => string | null,
  getServerPrefix?: (guildId: string) => string,
  logError: (msg: string) => void = (msg) => console.error(`[SONORA HELP] ${msg}`),
  getAllowedUserIds?: (guildId: string) => string[]
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:help:')) return false;

  try {
    if (!interaction.guildId) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildErrorEmbed('Server Required', 'Help navigation belongs to a server session.', brand)
        ]
      });
      return true;
    }

    const roleIds =
      interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
        ? interaction.member.roles
        : interaction.member && 'roles' in interaction.member && 'cache' in interaction.member.roles
          ? [...interaction.member.roles.cache.keys()]
          : [];

    const parts = interaction.customId.split(':');
    const isPublicBrowse = parts[parts.length - 1] === 'pub';

    const access = evaluatePlaybackPermission({
      userId: interaction.user.id,
      guildId: interaction.guildId,
      userRoleIds: roleIds,
      ownerIds: config.discord.ownerIds,
      allowedUserIds: getAllowedUserIds?.(interaction.guildId) ?? config.discord.allowedUserIds,
      allowedGuildIds: config.discord.allowedGuildIds,
      djRoleId: getDjRoleId?.(interaction.guildId) ?? null
    });

    if (!access.allowed) {
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
      });
      return true;
    }

    let targetPage: HelpPageId = 'home';
    let previousPage: HelpPageId = 'home';
    if (interaction.isStringSelectMenu()) {
      const val = interaction.values[0] as HelpPageId | undefined;
      if (val && val in CATEGORY_META) {
        targetPage = val;
      }
    } else {
      const action = parts[2];
      if (action === 'cat' || action === 'nav') {
        const candidate = parts[3] as HelpPageId | undefined;
        const fromCandidate = parts[4] as HelpPageId | undefined;
        if (candidate && candidate in CATEGORY_META) {
          targetPage = candidate;
        }
        if (fromCandidate && fromCandidate in CATEGORY_META) {
          previousPage = fromCandidate;
        }
      } else if (action === 'home') {
        targetPage = 'home';
        previousPage = 'home';
      } else if (action === 'back') {
        const candidate = parts[3] as HelpPageId | undefined;
        if (candidate && candidate in CATEGORY_META) {
          targetPage = candidate;
        }
        previousPage = 'home';
      }
    }

    const activePrefix =
      getServerPrefix?.(interaction.guildId) || config.discord.commandPrefix || '$';

    const memberObj =
      interaction.member && 'permissions' in interaction.member && typeof interaction.member.permissions !== 'string'
        ? (interaction.member as GuildMember)
        : null;
    const callerAccess = extractHelpCallerAccess(memberObj, interaction.user.id, config);

    const payload = buildHelpCenterPayload({
      page: targetPage,
      previousPage,
      prefix: activePrefix,
      brand,
      bannerUrl: config.discord.bannerUrl,
      callerAccess,
      publicBrowse: isPublicBrowse
    });

    await interaction.update({
      embeds: payload.embeds,
      components: payload.components,
      files: payload.files
    });
    return true;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) {
      logError(`Expired help interaction (${interaction.customId}): ${sanitizeErrorMessage(error)}`);
      return true;
    }

    logError(
      `Failed handling help interaction "${interaction.customId}" in guild ${interaction.guildId ?? 'dm'}: ${sanitizeErrorMessage(error)}`
    );

    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply({
          flags: MessageFlags.Ephemeral,
          embeds: [
            buildErrorEmbed(
              'Help Navigation Failed',
              'Could not update the Help Center right now. Run `/help` or `$help` again.',
              brand
            )
          ]
        })
        .catch(() => undefined);
    }
    return true;
  }
}
