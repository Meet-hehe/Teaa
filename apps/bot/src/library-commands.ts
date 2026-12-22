import {
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type User
} from 'discord.js';
import { evaluatePlaybackPermission } from '@sonora/music-core';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  formatDurationMs,
  sanitizeErrorMessage,
  type ListeningHistoryItem,
  type PlaybackSessionState,
  type Playlist,
  type PlaylistWithTracks,
  type SonoraConfig,
  type Track
} from '@sonora/shared';
import { tokenizeCommandArgs } from './arg-parser.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from './embeds.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export interface LibraryBridgeClient {
  isConnected(): boolean;
  getSession(guildId: string, guildName?: string): Promise<PlaybackSessionState>;
  libraryOp(payload: Record<string, unknown>): Promise<{
    ok: boolean;
    error?: string;
    added?: boolean;
    deleted?: boolean;
    loadedCount?: number;
    playlist?: PlaylistWithTracks | null;
    playlists?: Playlist[];
    favourites?: Track[];
    history?: ListeningHistoryItem[];
    session?: PlaybackSessionState | null;
  }>;
}

export interface LibraryCommandDeps {
  config: SonoraConfig;
  bridge: LibraryBridgeClient;
  getDjRoleId?: (guildId: string) => string | null;
  getAllowedUserIds?: (guildId: string) => string[];
  onSessionLoaded?: (guildId: string, session: PlaybackSessionState) => void;
}

export async function handleLibraryPrefixCommand(
  message: Message,
  commandName: 'favourite' | 'history' | 'playlist',
  rawArgs: string,
  prefix: string,
  deps: LibraryCommandDeps,
  brand?: EmbedBrandContext
): Promise<void> {
  if (!message.guild) return;
  const member =
    message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  await executeLibraryCommand(
    {
      guild: message.guild,
      callerUser: message.author,
      roleIds,
      commandName,
      rawArgs,
      prefix
    },
    deps,
    {
      send: (payload) => message.reply({ embeds: payload.embeds })
    },
    brand
  );
}

export async function handleLibrarySlashCommand(
  interaction: ChatInputCommandInteraction,
  prefix: string,
  deps: LibraryCommandDeps,
  brand?: EmbedBrandContext
): Promise<boolean> {
  const cmd = interaction.commandName;
  if (cmd !== 'favourite' && cmd !== 'history' && cmd !== 'playlist') return false;
  if (!interaction.guild) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [buildErrorEmbed('Server Required', `Library commands require an approved ${BRAND_NAME} server.`, brand)]
    });
    return true;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  const roleIds = member ? [...member.roles.cache.keys()] : [];

  let rawArgs = '';
  if (cmd === 'favourite') {
    rawArgs = interaction.options.getString('action') ?? '';
  } else if (cmd === 'playlist') {
    const sub = interaction.options.getSubcommand(true);
    const name = interaction.options.getString('name');
    rawArgs = [sub, name ? `"${name}"` : null].filter(Boolean).join(' ');
  }

  await executeLibraryCommand(
    {
      guild: interaction.guild,
      callerUser: interaction.user,
      roleIds,
      commandName: cmd,
      rawArgs,
      prefix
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
  return true;
}

export async function executeLibraryCommand(
  input: {
    guild: Guild;
    callerUser: User;
    roleIds: string[];
    commandName: 'favourite' | 'history' | 'playlist';
    rawArgs: string;
    prefix: string;
  },
  deps: LibraryCommandDeps,
  responder: {
    send: (payload: { embeds: EmbedBuilder[]; ephemeral?: boolean }) => Promise<unknown>;
  },
  brand?: EmbedBrandContext
): Promise<void> {
  const access = evaluatePlaybackPermission({
    userId: input.callerUser.id,
    guildId: input.guild.id,
    userRoleIds: input.roleIds,
    ownerIds: deps.config.discord.ownerIds,
    allowedUserIds: deps.getAllowedUserIds?.(input.guild.id) ?? deps.config.discord.allowedUserIds,
    allowedGuildIds: deps.config.discord.allowedGuildIds,
    djRoleId: deps.getDjRoleId?.(input.guild.id) ?? null
  });
  if (!access.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
    });
    return;
  }

  const tokens = tokenizeCommandArgs(input.rawArgs);

  try {
    if (input.commandName === 'favourite') {
      const sub = (tokens[0] ?? 'toggle').toLowerCase();
      if (sub === 'list') {
        const res = await deps.bridge.libraryOp({
          action: 'fav_list',
          userId: input.callerUser.id
        });
        const favs = res.favourites ?? [];
        const lines =
          favs.length === 0
            ? [`You have no favourites saved yet. Run \`${input.prefix}fav\` while a song is playing!`]
            : favs.slice(0, 15).map((t, i) => `\`${i + 1}.\` **${t.title}** — ${t.artist} (\`${formatDurationMs(t.durationMs)}\`)`);
        await responder.send({
          embeds: [
            new EmbedBuilder()
              .setColor(ACCENT_COLOR)
              .setAuthor({ name: `${BRAND_NAME} · Favourites`, iconURL: brand?.botAvatarUrl || undefined })
              .setTitle(`${input.callerUser.username}'s Favourites (${favs.length})`)
              .setDescription(lines.join('\n').slice(0, 3900))
              .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
          ]
        });
        return;
      }

      const session = await deps.bridge.getSession(input.guild.id, input.guild.name);
      if (!session.currentTrack) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Nothing Playing',
              `Play a track first, or view saved songs with \`${input.prefix}fav list\`.`,
              brand
            )
          ]
        });
        return;
      }

      const res = await deps.bridge.libraryOp({
        action: 'fav_toggle',
        userId: input.callerUser.id,
        track: session.currentTrack
      });
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            res.added ? 'Added to Favourites' : 'Removed from Favourites',
            `**${session.currentTrack.title}** — ${session.currentTrack.artist} (Total saved: ${res.favourites?.length ?? 0})`,
            brand
          )
        ]
      });
      return;
    }

    if (input.commandName === 'history') {
      const res = await deps.bridge.libraryOp({ action: 'history_list', limit: 15 });
      const items = res.history ?? [];
      const lines =
        items.length === 0
          ? ['No recently played tracks have been logged yet.']
          : items.map((item, idx) => {
              const unix = Math.floor(Date.parse(item.playedAt) / 1000);
              return `\`${idx + 1}.\` **${item.title}** — ${item.artist} · <t:${unix}:R>`;
            });
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Listening History`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle('Recently Played Tracks')
            .setDescription(lines.join('\n').slice(0, 3900))
            .setFooter({ text: `${BRAND_NAME} · Shared SQLite Library`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return;
    }

    // `playlist <create|save|load|view|list|delete> [name]`
    const sub = (tokens[0] ?? 'list').toLowerCase();
    const nameArg = tokens.slice(1).join(' ').trim();

    if (sub === 'list') {
      const res = await deps.bridge.libraryOp({ action: 'playlist_list', userId: input.callerUser.id });
      const lists = res.playlists ?? [];
      const lines =
        lists.length === 0
          ? [`No saved playlists yet. Save your active queue with \`${input.prefix}playlist save Late Night\`.`]
          : lists.map(
              (pl) =>
                `• **${pl.name}** (\`${pl.scope}\`) — ${pl.trackCount} track(s) · \`${formatDurationMs(pl.totalDurationMs)}\``
            );
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(SURFACE_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Playlists`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle('Saved Playlists')
            .setDescription(lines.join('\n').slice(0, 3900))
            .setFooter({ text: `Load any playlist with ${input.prefix}playlist load <name>`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return;
    }

    if (!nameArg) {
      await responder.send({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Playlist Name Required',
            `Use \`${input.prefix}playlist ${sub} <name>\` (or \`${input.prefix}playlist list\`).`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'create') {
      const res = await deps.bridge.libraryOp({
        action: 'playlist_create',
        userId: input.callerUser.id,
        guildId: input.guild.id,
        name: nameArg.slice(0, 80),
        scope: 'personal'
      });
      if (!res.ok || !res.playlist) throw new Error(res.error || 'Could not create playlist.');
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Playlist Created',
            `Created **${res.playlist.name}**. Add the active queue anytime using \`${input.prefix}playlist save ${res.playlist.name}\`.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'save') {
      const res = await deps.bridge.libraryOp({
        action: 'playlist_save_queue',
        userId: input.callerUser.id,
        guildId: input.guild.id,
        nameOrId: nameArg
      });
      if (!res.ok || !res.playlist) throw new Error(res.error || 'Could not save queue to playlist.');
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Queue Saved to Playlist',
            `Saved **${res.loadedCount ?? res.playlist.trackCount}** track(s) into **${res.playlist.name}**.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'view') {
      const res = await deps.bridge.libraryOp({ action: 'playlist_view', nameOrId: nameArg });
      if (!res.ok || !res.playlist) throw new Error(res.error || 'Playlist not found.');
      const lines =
        res.playlist.tracks.length === 0
          ? ['This playlist has no tracks yet.']
          : res.playlist.tracks
              .slice(0, 15)
              .map((t, i) => `\`${i + 1}.\` **${t.title}** — ${t.artist} (\`${formatDurationMs(t.durationMs)}\`)`);
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(ACCENT_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Playlist`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle(res.playlist.name)
            .setDescription(lines.join('\n'))
            .setFooter({
              text: `${res.playlist.trackCount} tracks · ${formatDurationMs(res.playlist.totalDurationMs)}`,
              iconURL: brand?.botAvatarUrl || undefined
            })
        ]
      });
      return;
    }

    if (sub === 'load') {
      const res = await deps.bridge.libraryOp({
        action: 'playlist_load',
        userId: input.callerUser.id,
        guildId: input.guild.id,
        nameOrId: nameArg
      });
      if (!res.ok || !res.playlist) throw new Error(res.error || 'Could not load playlist.');
      if (res.session) {
        deps.onSessionLoaded?.(input.guild.id, res.session);
      }
      await responder.send({
        embeds: [
          buildSuccessEmbed(
            'Playlist Queued',
            `Added **${res.loadedCount ?? res.playlist.trackCount}** track(s) from **${res.playlist.name}** to the queue.`,
            brand
          )
        ]
      });
      return;
    }

    if (sub === 'delete') {
      const res = await deps.bridge.libraryOp({
        action: 'playlist_delete',
        userId: input.callerUser.id,
        nameOrId: nameArg
      });
      if (!res.ok) throw new Error(res.error || 'Could not delete playlist.');
      await responder.send({
        embeds: [buildSuccessEmbed('Playlist Deleted', `Deleted playlist **${nameArg}**.`, brand)]
      });
      return;
    }

    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Unknown Playlist Action',
          `Use \`${input.prefix}playlist <list|create|save|load|view|delete> [name]\`.`,
          brand
        )
      ]
    });
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Library Error', sanitizeErrorMessage(error), brand)]
    });
  }
}
