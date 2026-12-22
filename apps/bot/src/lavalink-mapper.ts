import crypto from 'node:crypto';
import type { Exception, Track as LavaTrack, SearchPlatform, UnresolvedTrack } from 'lavalink-client';
import { parseSpotifyUrl, validatePublicStreamUrl, type SpotifyResourceType } from '@sonora/providers';
import { normalizeTrackSignature, type ProviderId, type Track } from '@sonora/shared';

export type AnyLavaTrack = LavaTrack | UnresolvedTrack;

export type ClassifiedQuery =
  | {
      kind: 'lavalink';
      query: string;
      source: SearchPlatform;
      provider: ProviderId;
      isPlaylist?: boolean;
    }
  | {
      kind: 'spotify';
      resourceType: SpotifyResourceType;
      spotifyId: string;
      canonicalUrl: string;
    }
  | {
      kind: 'rejected';
      reason: string;
    };

const YOUTUBE_HOST_RE = /(?:^|\.)(?:youtube\.com|youtu\.be|music\.youtube\.com)$/i;
const SPOTIFY_HOST_RE = /(?:^|\.)open\.spotify\.com$/i;
const SOUNDCLOUD_HOST_RE = /(?:^|\.)(?:soundcloud\.com|on\.soundcloud\.com|snd\.sc)$/i;
const BANDCAMP_HOST_RE = /(?:^|\.)bandcamp\.com$/i;
const DISALLOWED_PREFIX_RE = /^(scsearch|sc|soundcloud|bcsearch|bc|bandcamp|spsearch|sp):/i;
const ALLOWED_YT_PREFIX_RE = /^(ytmsearch|ytsearch):/i;

const UNWANTED_VARIANT_TOKENS = [
  'live',
  'remix',
  'sped up',
  'slowed',
  'reverb',
  'karaoke',
  'instrumental',
  'cover',
  '8d',
  'nightcore',
  'bass boosted'
];

export const YOUTUBE_MUSIC_ONLY_GUIDANCE =
  'Teaa~ streams exclusively from YouTube Music. Send a song title/artist (`$p after hours by the weeknd`), a YouTube Music link, or a Spotify track/album/playlist link.';

/**
 * Verifies that the YouTube source manager is enabled on the connected Lavalink node.
 */
export function isProviderEnabledOnNode(
  _provider: ProviderId,
  enabledSources: readonly string[]
): { enabled: boolean; reason?: string } {
  if (enabledSources.length === 0) {
    return {
      enabled: false,
      reason: 'Connected Lavalink node reports zero enabled audio sources.'
    };
  }
  if (!enabledSources.includes('youtube')) {
    return {
      enabled: false,
      reason:
        `YouTube Music plugin source ("youtube") is not active on the connected Lavalink node ` +
        `(active: ${enabledSources.join(', ')}). Enable dev.lavalink.youtube:youtube-plugin in infrastructure/lavalink/application.yml.`
    };
  }
  return { enabled: true };
}

/**
 * Classifies a user play input into a YouTube Music search or direct YouTube/YouTube Music URL.
 * Rejects unsupported third-party sources and private/SSRF targets clearly.
 */
export function classifyPlayQuery(rawQuery: string): ClassifiedQuery {
  const query = rawQuery.trim();
  if (!query) {
    return {
      kind: 'rejected',
      reason: 'Provide a song name or YouTube Music link (e.g. `$p after hours by the weeknd`).'
    };
  }

  const disallowedPrefix = query.match(DISALLOWED_PREFIX_RE);
  if (disallowedPrefix) {
    return {
      kind: 'rejected',
      reason: YOUTUBE_MUSIC_ONLY_GUIDANCE
    };
  }

  const ytPrefixMatch = query.match(ALLOWED_YT_PREFIX_RE);
  if (ytPrefixMatch) {
    const stripped = query.slice(ytPrefixMatch[0].length).trim();
    if (!stripped) {
      return {
        kind: 'rejected',
        reason: 'Provide a search query after the prefix (e.g. `$p after hours by the weeknd`).'
      };
    }
    return {
      kind: 'lavalink',
      query: stripped,
      source: 'ytmsearch',
      provider: 'youtube'
    };
  }

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(query);
  if (looksLikeUrl) {
    let parsed: URL;
    try {
      parsed = new URL(query);
    } catch {
      return { kind: 'rejected', reason: 'That URL could not be parsed. Check the link and try again.' };
    }

    const urlCheck = validatePublicStreamUrl(query);
    if (!urlCheck.valid) {
      return {
        kind: 'rejected',
        reason: urlCheck.reason || 'That link is not permitted.'
      };
    }

    const hostname = parsed.hostname.toLowerCase();
    if (YOUTUBE_HOST_RE.test(hostname)) {
      const isPlaylist =
        parsed.pathname.toLowerCase().includes('/playlist') ||
        (parsed.searchParams.has('list') && !parsed.searchParams.has('v'));
      return {
        kind: 'lavalink',
        query,
        source: 'link',
        provider: 'youtube',
        isPlaylist
      };
    }

    if (SPOTIFY_HOST_RE.test(hostname)) {
      const spotify = parseSpotifyUrl(query);
      if (!spotify) {
        return {
          kind: 'rejected',
          reason:
            'Unsupported Spotify link. Share a valid Spotify track, playlist, or album URL (`https://open.spotify.com/track/...`).'
        };
      }
      return {
        kind: 'spotify',
        resourceType: spotify.type,
        spotifyId: spotify.id,
        canonicalUrl: spotify.canonicalUrl
      };
    }

    if (SOUNDCLOUD_HOST_RE.test(hostname) || BANDCAMP_HOST_RE.test(hostname)) {
      return {
        kind: 'rejected',
        reason: YOUTUBE_MUSIC_ONLY_GUIDANCE
      };
    }

    return {
      kind: 'rejected',
      reason: YOUTUBE_MUSIC_ONLY_GUIDANCE
    };
  }

  return {
    kind: 'lavalink',
    query,
    source: 'ytmsearch',
    provider: 'youtube'
  };
}

/**
 * Scores and selects the closest studio YouTube Music result for a natural-language user query
 * while penalizing unsolicited live/remix/sped-up uploads when the user did not ask for them.
 */
export function selectBestYouTubeMusicTrack(
  tracks: readonly AnyLavaTrack[],
  rawQuery: string
): AnyLavaTrack | null {
  if (tracks.length === 0) return null;
  if (tracks.length === 1) return tracks[0] ?? null;

  const cleanedQuery = rawQuery
    .toLowerCase()
    .replace(/\bby\b/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();
  const queryTokens = cleanedQuery.split(/\s+/).filter((t) => t.length > 1);
  const rawLower = rawQuery.toLowerCase();

  let bestTrack = tracks[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;

  tracks.slice(0, 8).forEach((candidate, index) => {
    const title = (candidate.info.title || '').toLowerCase();
    const author = cleanYouTubeArtistName(candidate.info.author || '').toLowerCase();
    const combined = `${title} ${author}`;

    let score = Math.max(0, 14 - index * 2);

    if (queryTokens.length > 0) {
      let matched = 0;
      for (const token of queryTokens) {
        if (combined.includes(token)) matched += 1;
      }
      score += (matched / queryTokens.length) * 35;
    }

    for (const variant of UNWANTED_VARIANT_TOKENS) {
      if (title.includes(variant) && !rawLower.includes(variant)) {
        score -= 22;
      }
    }

    const duration = candidate.info.duration ?? 0;
    if (!candidate.info.isStream && duration >= 45_000 && duration <= 12 * 60_000) {
      score += 6;
    } else if (candidate.info.isStream || duration > 30 * 60_000) {
      score -= 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestTrack = candidate;
    }
  });

  return bestTrack;
}

/**
 * Strips YouTube auto-generated channel suffixes (" - Topic") for clean editorial metadata.
 */
export function cleanYouTubeArtistName(author: string): string {
  const cleaned = author.replace(/\s*-\s*Topic$/i, '').trim();
  return cleaned || 'Unknown Artist';
}

/**
 * Extracts an 11-character YouTube video ID from a Track's URLs if available.
 */
export function extractYouTubeVideoId(track: Pick<Track, 'sourceUrl' | 'streamUri'>): string | null {
  const candidates = [track.sourceUrl, track.streamUri].filter((v): v is string => Boolean(v));
  for (const raw of candidates) {
    try {
      const url = new URL(raw);
      if (url.hostname.toLowerCase().includes('youtu.be')) {
        const seg = url.pathname.replace(/^\/+/, '').split('/')[0];
        if (seg && /^[A-Za-z0-9_-]{11}$/.test(seg)) return seg;
      }
      const vParam = url.searchParams.get('v');
      if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;
      const match = url.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
      if (match?.[1]) return match[1];
    } catch {
      // Ignore malformed URLs
    }
  }
  return null;
}

/**
 * Builds the YouTube Music dynamic Radio Mix URL for related Autoplay continuation.
 */
export function buildAutoplayMixUrl(seedTrack: Pick<Track, 'sourceUrl' | 'streamUri'>): string | null {
  const videoId = extractYouTubeVideoId(seedTrack);
  if (!videoId) return null;
  return `https://music.youtube.com/watch?v=${videoId}&list=RD${videoId}`;
}

/**
 * Picks an unseen, high-quality related YouTube Music track for Autoplay without repeating recent songs.
 */
export function pickRelatedAutoplayTrack(
  candidates: readonly AnyLavaTrack[],
  seedTrack: Pick<Track, 'id' | 'title' | 'artist' | 'sourceUrl' | 'streamUri'>,
  excludedIds: readonly string[],
  excludedSignatures: readonly string[]
): AnyLavaTrack | null {
  const excludedIdSet = new Set(excludedIds);
  const excludedSigSet = new Set(excludedSignatures);
  excludedSigSet.add(normalizeTrackSignature(seedTrack.title, seedTrack.artist));
  const seedVideoId = extractYouTubeVideoId(seedTrack);

  const unseen = candidates.filter((candidate) => {
    const uri = candidate.info.uri || '';
    const candidateId = computeSonoraYouTubeId(candidate);
    const sig = normalizeTrackSignature(
      candidate.info.title || '',
      cleanYouTubeArtistName(candidate.info.author || '')
    );
    const videoId = candidate.info.identifier;
    const titleLower = (candidate.info.title || '').toLowerCase();

    if (excludedIdSet.has(candidateId) || (uri && excludedIdSet.has(uri))) return false;
    if (seedVideoId && videoId === seedVideoId) return false;
    if (excludedSigSet.has(sig)) return false;
    if (candidate.info.isStream || (candidate.info.duration ?? 0) > 20 * 60_000) return false;
    if (/\b(1 hour|10 hours|karaoke|slowed|sped up)\b/i.test(titleLower)) return false;
    return true;
  });

  if (unseen.length === 0) return null;
  // Mild variety among top 4 unseen recommendations so consecutive Autoplay sessions feel natural
  const pool = unseen.slice(0, Math.min(4, unseen.length));
  const pickIndex = Math.floor(Math.random() * pool.length);
  return pool[pickIndex] ?? unseen[0] ?? null;
}

/**
 * Translates Lavalink / YouTube plugin exceptions into concise, actionable messages without leaking stack traces.
 */
export function formatLavalinkLoadError(
  exception: Partial<Exception> | null | undefined,
  rawQuery?: string
): string {
  const message = exception?.message || '';
  const cause = exception?.cause || '';
  const stack = exception?.causeStackTrace || '';
  const combined = `${message}\n${cause}\n${stack}`;

  if (/sign in to confirm you(?:'| a)?re not a bot|requires login|LOGIN_REQUIRED|oauth/i.test(combined)) {
    return 'YouTube requested account verification for this track. Configure optional YouTube plugin OAuth/poToken in infrastructure/lavalink/application.yml or try another track.';
  }

  if (/age.?restricted|UNPLAYABLE|unavailable in your country|not available/i.test(combined)) {
    return 'This YouTube Music track is restricted or unavailable on the host region/client.';
  }

  if (/403|Forbidden/i.test(combined)) {
    return 'YouTube returned HTTP 403 Forbidden while opening the audio stream. Retry the track or update youtube-plugin.';
  }

  if (/404|Not Found/i.test(combined)) {
    return `Track was not found on YouTube Music${rawQuery ? ` for "${rawQuery}"` : ''}.`;
  }

  if (/UnknownHostException|ConnectException|SocketTimeoutException|timed out/i.test(combined)) {
    return 'Could not reach YouTube Music (network error or timeout). Check host internet connectivity.';
  }

  if (message && message !== 'Something went wrong while looking up the track.') {
    return message;
  }

  if (cause) {
    const cleanCause = cause.replace(/^[a-zA-Z0-9_.$]+:\s*/, '').trim();
    if (cleanCause && cleanCause !== 'Something went wrong when looking up the track.') {
      return cleanCause;
    }
  }

  return 'Lavalink could not load this YouTube Music track. Try another search query or link.';
}

export function computeSonoraYouTubeId(lavaTrack: AnyLavaTrack): string {
  const info = lavaTrack.info;
  const stableId = crypto
    .createHash('sha256')
    .update(`youtube:${info.identifier || info.uri || info.title}`)
    .digest('hex')
    .slice(0, 16);
  return `youtube:${stableId}`;
}

/**
 * Maps a lavalink-client Track into SONORA's normalized shared Track schema.
 */
export function mapLavalinkTrackToSonora(
  lavaTrack: AnyLavaTrack,
  options?: {
    requesterId?: string;
    requesterName?: string;
    requesterAvatarUrl?: string;
  }
): Track {
  const info = lavaTrack.info;
  const rawDuration = info.duration ?? 0;

  return {
    id: computeSonoraYouTubeId(lavaTrack),
    title: info.title || 'Untitled Track',
    artist: cleanYouTubeArtistName(info.author || 'Unknown Artist'),
    durationMs: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.floor(rawDuration) : 0,
    artworkUrl: info.artworkUrl ?? undefined,
    sourceUrl: info.uri || undefined,
    streamUri: info.uri || undefined,
    provider: 'youtube',
    isStream: Boolean(info.isStream),
    requesterId: options?.requesterId,
    requesterName: options?.requesterName,
    requesterAvatarUrl: options?.requesterAvatarUrl,
    addedAt: new Date().toISOString()
  };
}

/**
 * Builds the Lavalink query string and explicit source platform for a SONORA Track.
 */
export function buildLavalinkQueryForTrack(track: Track): { query: string; source: SearchPlatform } {
  if (track.streamUri) {
    return { query: track.streamUri, source: 'link' };
  }
  if (track.sourceUrl) {
    return { query: track.sourceUrl, source: 'link' };
  }
  return {
    query: `${track.artist} ${track.title}`,
    source: 'ytmsearch'
  };
}
