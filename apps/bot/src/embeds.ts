import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder
} from 'discord.js';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  formatDurationMs,
  type BotStatusSnapshot,
  type PlaybackSessionState,
  type RepeatMode,
  type SonoraConfig,
  type Track
} from '@sonora/shared';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;
const SECONDARY_SURFACE_COLOR = 0x191920;
const ERROR_COLOR = 0xd97757;
export const QUEUE_PAGE_SIZE = 10;

export interface EmbedBrandContext {
  botAvatarUrl?: string | null;
  bannerUrl?: string | null;
  customEmojis?: Record<string, string>;
}

export interface BannerPresentation {
  imageUrl?: string;
  files: AttachmentBuilder[];
}

export function resolveBannerPresentation(configuredBannerUrl?: string | null): BannerPresentation {
  const trimmed = configuredBannerUrl?.trim();
  if (trimmed) {
    return { imageUrl: trimmed, files: [] };
  }
  return { imageUrl: undefined, files: [] };
}

function formatRepeatLabel(mode: RepeatMode): string {
  if (mode === 'track') return 'Track';
  if (mode === 'queue') return 'Queue';
  return 'Off';
}

function renderProgressBar(positionMs: number, durationMs: number, width = 16): string {
  if (durationMs <= 0) return 'LIVE STREAM';
  const ratio = Math.max(0, Math.min(1, positionMs / durationMs));
  const marker = Math.min(width - 1, Math.floor(ratio * width));
  let bar = '';
  for (let i = 0; i < width; i += 1) {
    bar += i === marker ? '●' : '─';
  }
  return `${formatDurationMs(positionMs)}  ${bar}  ${formatDurationMs(durationMs)}`;
}

export function buildNowPlayingEmbed(
  session: PlaybackSessionState,
  brand?: EmbedBrandContext,
  options?: { bannerImageUrl?: string }
): EmbedBuilder {
  const track = session.currentTrack;
  const embed = new EmbedBuilder().setColor(track ? ACCENT_COLOR : SECONDARY_SURFACE_COLOR);

  if (!track) {
    embed
      .setAuthor({
        name: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
        iconURL: brand?.botAvatarUrl || undefined
      })
      .setTitle('Session Idle')
      .setDescription(
        session.voice.connected
          ? 'Queue is empty. Use `$p <song>` or paste a YouTube Music / Spotify link to play.'
          : 'Not connected to a voice channel. Join voice and send `$p <song>` to begin.'
      )
      .addFields({
        name: 'Audio Settings',
        value: `Volume \`${session.volume}%\` · Loop \`${formatRepeatLabel(session.repeatMode)}\` · Shuffle \`${
          session.shuffle ? 'On' : 'Off'
        }\` · Autoplay \`${session.autoplay ? 'On' : 'Off'}\``,
        inline: false
      })
      .setFooter({
        text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${session.guildName}`,
        iconURL: brand?.botAvatarUrl || undefined
      })
      .setTimestamp();

    if (brand?.botAvatarUrl) {
      embed.setThumbnail(brand.botAvatarUrl);
    }
    if (session.lastError) {
      embed.addFields({
        name: 'Playback Notice',
        value: session.lastError.slice(0, 1000),
        inline: false
      });
    }
    return embed;
  }

  const stateLabel = !session.voice.connected
    ? 'DISCONNECTED'
    : session.status.toUpperCase();

  const upNextText =
    session.queue.length > 0
      ? `\`${session.queue.length}\` queued · ${session.queue[0]!.title}`
      : session.autoplay
        ? 'Autoplay radio ready'
        : 'Queue empty';

  embed
    .setAuthor({
      name: track.requesterName
        ? `Requested by ${track.requesterName}`
        : `${BRAND_NAME} · Now Playing`,
      iconURL: track.requesterAvatarUrl || brand?.botAvatarUrl || undefined
    })
    .setTitle(track.title)
    .setDescription(
      `by **${track.artist}**${track.album ? ` · *${track.album}*` : ''} · \`${
        track.isStream ? 'LIVE' : formatDurationMs(track.durationMs)
      }\``
    )
    .addFields(
      {
        name: 'Duration & Progress',
        value: `\`${renderProgressBar(session.positionMs, track.isStream ? 0 : track.durationMs)}\``,
        inline: false
      },
      {
        name: 'Status',
        value: stateLabel,
        inline: true
      },
      {
        name: 'Source',
        value: 'YouTube Music',
        inline: true
      },
      {
        name: 'Voice Channel',
        value: session.voice.connected ? session.voice.channelName || 'Connected' : 'Disconnected',
        inline: true
      },
      {
        name: 'Audio Controls',
        value: `Vol \`${session.volume}%\` · Loop \`${formatRepeatLabel(session.repeatMode)}\` · Shuffle \`${
          session.shuffle ? 'On' : 'Off'
        }\` · Autoplay \`${session.autoplay ? 'On' : 'Off'}\``,
        inline: false
      },
      {
        name: 'Up Next',
        value: upNextText.slice(0, 140),
        inline: false
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${session.guildName}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (session.lastError) {
    embed.addFields({
      name: 'Playback Notice',
      value: session.lastError.slice(0, 1000),
      inline: false
    });
  }

  const thumbUrl = track.artworkUrl || brand?.botAvatarUrl;
  if (thumbUrl) {
    embed.setThumbnail(thumbUrl);
  }
  if (track.sourceUrl) {
    embed.setURL(track.sourceUrl);
  }

  return embed;
}

export function buildNowPlayingComponents(
  session: PlaybackSessionState
): ActionRowBuilder<ButtonBuilder>[] {
  const hasTrack = Boolean(session.currentTrack);
  const voiceConnected = Boolean(session.voice.connected);
  const canControl = hasTrack && voiceConnected;
  const isPlaying = session.status === 'playing';
  const canPrevious = canControl && (session.history.length > 0 || hasTrack);

  const transportRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:np:prev')
      .setLabel('Previous')
      .setEmoji('⏮️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canPrevious),
    new ButtonBuilder()
      .setCustomId('sonora:np:toggle')
      .setLabel(isPlaying ? 'Pause' : 'Resume')
      .setEmoji(isPlaying ? '⏸️' : '▶️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!canControl),
    new ButtonBuilder()
      .setCustomId('sonora:np:skip')
      .setLabel('Skip')
      .setEmoji('⏭️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canControl),
    new ButtonBuilder()
      .setCustomId('sonora:np:stop')
      .setLabel('Stop')
      .setEmoji('⏹️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!canControl)
  );

  const modeRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:np:vol_down')
      .setLabel('Vol -10%')
      .setEmoji('🔉')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canControl || session.volume <= 0),
    new ButtonBuilder()
      .setCustomId('sonora:np:vol_up')
      .setLabel('Vol +10%')
      .setEmoji('🔊')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canControl || session.volume >= 150),
    new ButtonBuilder()
      .setCustomId('sonora:np:shuffle')
      .setLabel(`Shuffle: ${session.shuffle ? 'On' : 'Off'}`)
      .setEmoji('🔀')
      .setStyle(session.shuffle ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(!canControl),
    new ButtonBuilder()
      .setCustomId('sonora:np:repeat')
      .setLabel(`Loop: ${formatRepeatLabel(session.repeatMode)}`)
      .setEmoji('🔁')
      .setStyle(session.repeatMode !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(!canControl),
    new ButtonBuilder()
      .setCustomId('sonora:np:autoplay')
      .setLabel(`Autoplay: ${session.autoplay ? 'On' : 'Off'}`)
      .setEmoji('♾️')
      .setStyle(session.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(!canControl)
  );

  const utilityRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('sonora:np:queue')
      .setLabel(`Queue (${session.queue.length})`)
      .setEmoji('📜')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!hasTrack && session.queue.length === 0),
    new ButtonBuilder()
      .setCustomId('sonora:np:refresh')
      .setLabel('Refresh')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary)
  );

  return [transportRow, modeRow, utilityRow];
}

export interface QueuedConfirmationInfo {
  track: Track;
  position: number;
  queueLength: number;
  estimatedWaitMs?: number | null;
  addedCount?: number;
  playlistName?: string;
}

/**
 * Computes accurate cumulative wait time before the track at 1-based `positionOneBased` begins.
 * Returns null whenever any prerequisite duration is unknown (livestreams, missing durations, paused, or track-loop).
 */
export function computeEstimatedWaitMs(
  session: PlaybackSessionState,
  positionOneBased: number,
  overridePositionMs?: number
): number | null {
  if (!Number.isInteger(positionOneBased) || positionOneBased < 1) {
    return null;
  }
  const current = session.currentTrack;
  if (!current || session.status !== 'playing' || session.repeatMode === 'track') {
    return null;
  }
  if (current.isStream || !Number.isFinite(current.durationMs) || current.durationMs <= 0) {
    return null;
  }

  const rawPos =
    typeof overridePositionMs === 'number' && Number.isFinite(overridePositionMs)
      ? overridePositionMs
      : session.positionMs;
  const clampedPos = Math.max(0, Math.min(current.durationMs, Math.floor(rawPos)));
  let totalWaitMs = Math.max(0, current.durationMs - clampedPos);

  const tracksAhead = session.queue.slice(0, positionOneBased - 1);
  for (const ahead of tracksAhead) {
    if (ahead.isStream || !Number.isFinite(ahead.durationMs) || ahead.durationMs <= 0) {
      return null;
    }
    totalWaitMs += ahead.durationMs;
  }

  return totalWaitMs;
}

export function buildQueuedTrackEmbed(
  session: PlaybackSessionState,
  info: QueuedConfirmationInfo,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const { track, position, queueLength, estimatedWaitMs, addedCount, playlistName } = info;
  const durationLabel = track.isStream
    ? 'LIVE'
    : track.durationMs > 0
      ? formatDurationMs(track.durationMs)
      : 'Unknown';

  const description =
    addedCount && addedCount > 1
      ? `Queued **${addedCount}** tracks from **${playlistName || 'Playlist'}**, starting with **${track.title}** by **${track.artist}**.`
      : `Added to the upcoming queue behind **${session.currentTrack?.title || 'current playback'}**.`;

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: track.requesterName
        ? `Added to Queue · ${track.requesterName}`
        : `${BRAND_NAME} · Added to Queue`,
      iconURL: track.requesterAvatarUrl || brand?.botAvatarUrl || undefined
    })
    .setTitle(track.title)
    .setDescription(description)
    .addFields(
      {
        name: 'Artist',
        value: track.artist,
        inline: true
      },
      {
        name: 'Queue Position',
        value: `#${position}`,
        inline: true
      },
      {
        name: 'Queue Length',
        value: `${queueLength}`,
        inline: true
      },
      {
        name: 'Duration',
        value: `\`${durationLabel}\``,
        inline: true
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${session.guildName}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (typeof estimatedWaitMs === 'number' && Number.isFinite(estimatedWaitMs) && estimatedWaitMs >= 0) {
    embed.addFields({
      name: 'Estimated Wait',
      value: `\`~${formatDurationMs(estimatedWaitMs)}\``,
      inline: true
    });
  }

  const thumbUrl = track.artworkUrl || brand?.botAvatarUrl;
  if (thumbUrl) {
    embed.setThumbnail(thumbUrl);
  }
  if (track.sourceUrl) {
    embed.setURL(track.sourceUrl);
  }

  return embed;
}

export function buildQueueEmbed(
  session: PlaybackSessionState,
  page = 1,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const totalPages = Math.max(1, Math.ceil(session.queue.length / QUEUE_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const start = (safePage - 1) * QUEUE_PAGE_SIZE;
  const slice = session.queue.slice(start, start + QUEUE_PAGE_SIZE);

  const lines: string[] = [];
  if (session.currentTrack) {
    lines.push(
      `**Now Playing:** ${session.currentTrack.title} — *${session.currentTrack.artist}* (\`${
        session.currentTrack.isStream ? 'LIVE' : formatDurationMs(session.currentTrack.durationMs)
      }\`)`
    );
  } else {
    lines.push('**Now Playing:** Idle');
  }

  if (slice.length === 0) {
    lines.push(
      session.autoplay
        ? '\n*Upcoming queue is empty — Autoplay will select the next related YouTube Music track.*'
        : '\n*No upcoming tracks queued.*'
    );
  } else {
    lines.push('');
    slice.forEach((item, idx) => {
      const pos = start + idx + 1;
      const dur = item.isStream ? 'LIVE' : formatDurationMs(item.durationMs);
      lines.push(`\`${pos}.\` **${item.title}** — ${item.artist} (\`${dur}\`)`);
    });
  }

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Shared Queue`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(session.guildName)
    .setDescription(lines.join('\n'))
    .setFooter({
      text: `Page ${safePage}/${totalPages} · ${session.queue.length} queued · Loop: ${formatRepeatLabel(
        session.repeatMode
      )} · Shuffle: ${session.shuffle ? 'On' : 'Off'} · Autoplay: ${
        session.autoplay ? 'On' : 'Off'
      } · Vol: ${session.volume}%`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  const thumbUrl = session.currentTrack?.artworkUrl || brand?.botAvatarUrl;
  if (thumbUrl) {
    embed.setThumbnail(thumbUrl);
  }
  return embed;
}

export function buildQueueComponents(
  session: PlaybackSessionState,
  page = 1
): ActionRowBuilder<ButtonBuilder>[] {
  const totalPages = Math.max(1, Math.ceil(session.queue.length / QUEUE_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(page, totalPages));

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`sonora:q:prev:${safePage}`)
        .setLabel('Previous Page')
        .setEmoji('⬅️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage <= 1),
      new ButtonBuilder()
        .setCustomId(`sonora:q:refresh:${safePage}`)
        .setLabel('Refresh')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`sonora:q:next:${safePage}`)
        .setLabel('Next Page')
        .setEmoji('➡️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage >= totalPages)
    )
  ];
}

export function buildHelpEmbed(
  prefix = '$',
  brand?: EmbedBrandContext,
  bannerImageUrl?: string
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle('Command Guide')
    .setDescription(
      'Private high-clarity music ecosystem powered by **YouTube Music** with smart **Spotify** playlist matching. Type a song name or link—slash commands also stay in sync.'
    )
    .addFields(
      {
        name: 'Playback & Voice',
        value: [
          `\`${prefix}join\` — Join your voice channel without playing music.`,
          `\`${prefix}p <song or link>\` / \`${prefix}play <song>\` — Play or import playlist.`,
          `\`${prefix}leave\` (\`${prefix}disconnect\`) — Leave the voice channel.`,
          `\`${prefix}stop\` — Stop music but stay connected.`,
          `\`${prefix}pause\` · \`${prefix}resume\` — Pause or resume playback`,
          `\`${prefix}skip\` · \`${prefix}previous\` — Advance or return to prior track`
        ].join('\n'),
        inline: false
      },
      {
        name: 'Queue & Audio',
        value: [
          `\`${prefix}queue [page]\` — Open the paginated queue`,
          `\`${prefix}nowplaying\` — Display interactive Now Playing controls`,
          `\`${prefix}volume <0-150>\` — Adjust playback level`,
          `\`${prefix}shuffle\` — Toggle queue shuffle`,
          `\`${prefix}loop\` — Cycle Off / Queue / Track repeat`,
          `\`${prefix}autoplay\` — Toggle automatic related-track continuation`,
          `\`${prefix}remove <position>\` · \`${prefix}clear\` — Manage queued tracks`
        ].join('\n'),
        inline: false
      },
      {
        name: 'Tokens & Library',
        value: `\`${prefix}wallet\` · \`${prefix}daily\` · \`${prefix}claim\` · \`${prefix}fav\` · \`${prefix}history\` · \`${prefix}playlist\``,
        inline: false
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · Private Windows Host · Local PC must remain online during playback`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  if (bannerImageUrl) {
    embed.setImage(bannerImageUrl);
  }
  return embed;
}

export function buildPingEmbed(params: {
  wsPingMs: number;
  bridgeConnected: boolean;
  lavalinkConnected: boolean;
  lavalinkNodeId: string | null;
  lavalinkPingMs?: number | null;
  config: SonoraConfig;
  brand?: EmbedBrandContext;
  bannerImageUrl?: string;
}): EmbedBuilder {
  const { config, brand, bannerImageUrl } = params;
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · System Telemetry`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle('Connection Health & Latency')
    .addFields(
      {
        name: 'Discord Gateway',
        value: params.wsPingMs >= 0 ? `\`${Math.round(params.wsPingMs)} ms\`` : '`Connecting`',
        inline: true
      },
      {
        name: 'API Bridge',
        value: params.bridgeConnected ? '`Connected`' : '`Reconnecting`',
        inline: true
      },
      {
        name: 'Audio Engine',
        value: params.lavalinkConnected
          ? `\`Online${
              typeof params.lavalinkPingMs === 'number' && params.lavalinkPingMs >= 0
                ? ` (${Math.round(params.lavalinkPingMs)} ms)`
                : ''
            }\``
          : '`Offline`',
        inline: true
      },
      {
        name: 'Music Source',
        value: 'YouTube Music',
        inline: true
      },
      {
        name: 'Identity',
        value: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
        inline: true
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  if (bannerImageUrl) {
    embed.setImage(bannerImageUrl);
  }
  return embed;
}

export function buildStatusEmbed(
  config: SonoraConfig,
  status: BotStatusSnapshot,
  bridgeConnected: boolean,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · System Status`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle('Host & Engine Overview')
    .addFields(
      {
        name: 'Host',
        value: `${config.hostName} (\`${config.hostId}\`)`,
        inline: true
      },
      {
        name: 'API Bridge',
        value: bridgeConnected ? 'Connected' : 'Disconnected',
        inline: true
      },
      {
        name: 'Lavalink Node',
        value: status.lavalinkConnected
          ? `Online (${status.lavalinkNodeId || 'primary'})`
          : config.lavalink.configured
            ? 'Offline'
            : 'Not Configured',
        inline: true
      },
      {
        name: 'Music Source',
        value: status.enabledSources.includes('youtube')
          ? 'YouTube Music (Active)'
          : status.lavalinkConnected
            ? `YouTube Music inactive (enabled: ${status.enabledSources.join(', ') || 'none'})`
            : 'Unavailable while Lavalink offline',
        inline: false
      }
    )
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  return embed;
}

export function buildSuccessEmbed(
  title: string,
  description: string,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(title)
    .setDescription(description)
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  return embed;
}

export function buildPermissionErrorEmbed(
  reason: string,
  brand?: EmbedBrandContext
): EmbedBuilder {
  return buildErrorEmbed('Access Restricted', reason, brand);
}

export function buildErrorEmbed(
  title: string,
  description: string,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(ERROR_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · Notice`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(title)
    .setDescription(description)
    .setTimestamp()
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE}`,
      iconURL: brand?.botAvatarUrl || undefined
    });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  return embed;
}
