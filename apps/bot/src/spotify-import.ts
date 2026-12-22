import { EmbedBuilder } from 'discord.js';
import type { SpotifyResolvedResource, SpotifyTrackMetadata } from '@sonora/providers';
import { BRAND_NAME, BRAND_TAGLINE, normalizeTrackSignature } from '@sonora/shared';
import { selectBestYouTubeMusicTrack, type AnyLavaTrack } from './lavalink-mapper.js';
import type { EmbedBrandContext } from './embeds.js';

export const MAX_PLAYLIST_IMPORT_TRACKS = 50;
const BATCH_CONCURRENCY = 3;
const BATCH_PAUSE_MS = 120;

export interface BatchMatchSummary {
  resourceName: string;
  resourceType: 'track' | 'playlist' | 'album';
  totalRequested: number;
  matched: Array<{ meta: SpotifyTrackMetadata; lavaTrack: AnyLavaTrack }>;
  failed: SpotifyTrackMetadata[];
  skippedDuplicates: number;
  approximateNotice?: string;
}

/**
 * Resolves a list of Spotify track metadata items into deduplicated, order-preserved
 * YouTube Music tracks via batched Lavalink searches with progress callbacks.
 */
export async function matchSpotifyResourceToYouTubeMusic(params: {
  resource: SpotifyResolvedResource;
  searchYouTubeMusic: (query: string) => Promise<AnyLavaTrack[]>;
  onProgress?: (completed: number, total: number, matchedCount: number) => Promise<void> | void;
  maxTracks?: number;
}): Promise<BatchMatchSummary> {
  const { resource, searchYouTubeMusic, onProgress } = params;
  const maxTracks = params.maxTracks ?? MAX_PLAYLIST_IMPORT_TRACKS;

  const seenSigs = new Set<string>();
  const uniqueItems: SpotifyTrackMetadata[] = [];
  let skippedDuplicates = 0;

  for (const item of resource.tracks.slice(0, maxTracks)) {
    const sig = normalizeTrackSignature(item.title, item.artist);
    if (seenSigs.has(sig)) {
      skippedDuplicates += 1;
      continue;
    }
    seenSigs.add(sig);
    uniqueItems.push(item);
  }

  const orderedResults = new Array<{ meta: SpotifyTrackMetadata; lavaTrack: AnyLavaTrack | null }>(
    uniqueItems.length
  );

  let completed = 0;
  let matchedSoFar = 0;

  for (let start = 0; start < uniqueItems.length; start += BATCH_CONCURRENCY) {
    const slice = uniqueItems.slice(start, start + BATCH_CONCURRENCY);
    await Promise.all(
      slice.map(async (meta, offset) => {
        const idx = start + offset;
        try {
          const candidates = await searchYouTubeMusic(meta.searchQuery);
          const picked = selectBestYouTubeMusicTrack(candidates, meta.searchQuery);
          orderedResults[idx] = { meta, lavaTrack: picked };
          if (picked) matchedSoFar += 1;
        } catch {
          orderedResults[idx] = { meta, lavaTrack: null };
        } finally {
          completed += 1;
        }
      })
    );

    if (onProgress && uniqueItems.length > 1) {
      await onProgress(completed, uniqueItems.length, matchedSoFar);
    }

    if (start + BATCH_CONCURRENCY < uniqueItems.length) {
      await new Promise((r) => setTimeout(r, BATCH_PAUSE_MS));
    }
  }

  const matched: Array<{ meta: SpotifyTrackMetadata; lavaTrack: AnyLavaTrack }> = [];
  const failed: SpotifyTrackMetadata[] = [];

  for (const entry of orderedResults) {
    if (!entry) continue;
    if (entry.lavaTrack) {
      matched.push({ meta: entry.meta, lavaTrack: entry.lavaTrack });
    } else {
      failed.push(entry.meta);
    }
  }

  return {
    resourceName: resource.name,
    resourceType: resource.resourceType,
    totalRequested: resource.totalTracks,
    matched,
    failed,
    skippedDuplicates,
    approximateNotice: resource.note
  };
}

export function buildPlaylistImportEmbed(params: {
  summary: BatchMatchSummary;
  artworkUrl?: string;
  requesterName: string;
  brand?: EmbedBrandContext;
  inProgress?: { completed: number; total: number; matchedSoFar: number };
}): EmbedBuilder {
  const { summary, artworkUrl, requesterName, brand, inProgress } = params;
  const embed = new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setAuthor({ name: `${BRAND_NAME} · Smart Link Import`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(summary.resourceName)
    .setFooter({
      text: `${BRAND_NAME} · ${BRAND_TAGLINE} · Requested by ${requesterName}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTimestamp();

  if (artworkUrl) {
    embed.setThumbnail(artworkUrl);
  }

  if (inProgress) {
    embed.setDescription(
      `Matching tracks on **YouTube Music**...\nProgress: \`${inProgress.completed}/${inProgress.total}\` processed · **${inProgress.matchedSoFar}** matched`
    );
    return embed;
  }

  const failedPreview =
    summary.failed.length > 0
      ? summary.failed
          .slice(0, 5)
          .map((t) => `• ${t.title} — ${t.artist}`)
          .join('\n') +
        (summary.failed.length > 5 ? `\n…and ${summary.failed.length - 5} more unavailable` : '')
      : 'None';

  embed.setDescription(
    [
      `Imported **${summary.matched.length}** track(s) from Spotify ${summary.resourceType} metadata into the **YouTube Music** queue.`,
      summary.approximateNotice ? `\n*Note: ${summary.approximateNotice}*` : ''
    ]
      .filter(Boolean)
      .join('\n')
  );

  embed.addFields(
    { name: 'Queued Tracks', value: `${summary.matched.length}`, inline: true },
    { name: 'Unavailable / Unmatched', value: `${summary.failed.length}`, inline: true },
    { name: 'Total Reported', value: `${summary.totalRequested}`, inline: true }
  );

  if (summary.skippedDuplicates > 0) {
    embed.addFields({
      name: 'Duplicates Skipped',
      value: `${summary.skippedDuplicates} duplicate entries ignored`,
      inline: true
    });
  }

  if (summary.failed.length > 0) {
    embed.addFields({ name: 'Unmatched Tracks', value: failedPreview.slice(0, 1000), inline: false });
  }

  return embed;
}
