export type SpotifyResourceType = 'track' | 'playlist' | 'album';

export interface ParsedSpotifyUrl {
  type: SpotifyResourceType;
  id: string;
  canonicalUrl: string;
}

export interface SpotifyTrackMetadata {
  title: string;
  artist: string;
  artists: string[];
  album?: string;
  durationMs: number;
  artworkUrl?: string;
  spotifyUrl: string;
  searchQuery: string;
}

export interface SpotifyResolvedResource {
  resourceType: SpotifyResourceType;
  id: string;
  name: string;
  ownerName?: string;
  totalTracks: number;
  truncated: boolean;
  artworkUrl?: string;
  tracks: SpotifyTrackMetadata[];
  resolutionMethod: 'spotify_web_api' | 'spotify_oembed';
  note?: string;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const SPOTIFY_RESOURCE_RE =
  /^\/(?:intl-[a-z0-9-]+\/)?(track|playlist|album)\/([A-Za-z0-9]{10,40})(?:\/)?$/i;

/**
 * Validates and parses a public Spotify URL (`track`, `playlist`, or `album`).
 */
export function parseSpotifyUrl(rawUrl: string): ParsedSpotifyUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'open.spotify.com') {
    return null;
  }

  const match = parsed.pathname.match(SPOTIFY_RESOURCE_RE);
  if (!match) {
    return null;
  }

  const type = match[1]!.toLowerCase() as SpotifyResourceType;
  const id = match[2]!;
  return {
    type,
    id,
    canonicalUrl: `https://open.spotify.com/${type}/${id}`
  };
}

export function formatSpotifyConfigurationHelp(): string {
  return (
    'Set free Spotify Developer API credentials (`SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`) in `.env` ' +
    'to resolve full Spotify playlists, albums, and exact artist metadata legally without paid plans or scraping.'
  );
}

/**
 * Resolves Spotify track, album, and playlist metadata through permitted, free endpoints:
 * 1) Official Spotify Web API (Client Credentials flow when configured in .env).
 * 2) Official Spotify oEmbed fallback for single track links when API keys are omitted.
 */
export class SpotifyMetadataResolver {
  private accessToken: string | null = null;
  private tokenExpiresAtMs = 0;

  constructor(
    private readonly credentials: {
      clientId?: string;
      clientSecret?: string;
    },
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike
  ) {}

  isApiConfigured(): boolean {
    return (
      (this.credentials.clientId ?? '').trim().length > 0 &&
      (this.credentials.clientSecret ?? '').trim().length > 0
    );
  }

  async resolve(rawUrl: string, maxPlaylistTracks = 75): Promise<SpotifyResolvedResource> {
    const parsed = parseSpotifyUrl(rawUrl);
    if (!parsed) {
      throw new Error(
        'Invalid Spotify link. Supported links: `https://open.spotify.com/track/...`, `/playlist/...`, or `/album/...`.'
      );
    }

    if (this.isApiConfigured()) {
      return this.resolveViaWebApi(parsed, maxPlaylistTracks);
    }

    if (parsed.type !== 'track') {
      throw new Error(
        `Cannot read Spotify ${parsed.type} tracklist because SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are not configured. ` +
          formatSpotifyConfigurationHelp()
      );
    }

    return this.resolveTrackViaOEmbed(parsed);
  }

  private async resolveTrackViaOEmbed(parsed: ParsedSpotifyUrl): Promise<SpotifyResolvedResource> {
    const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}`;
    const response = await this.fetchImpl(oembedUrl, { method: 'GET' });
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('That Spotify track could not be found or is unavailable.');
      }
      throw new Error(
        `Spotify public oEmbed returned HTTP ${response.status}. ${formatSpotifyConfigurationHelp()}`
      );
    }

    const payload = (await response.json()) as {
      title?: string;
      thumbnail_url?: string;
    };
    const title = payload.title?.trim();
    if (!title) {
      throw new Error(
        `Spotify returned incomplete metadata for this track. ${formatSpotifyConfigurationHelp()}`
      );
    }

    return {
      resourceType: 'track',
      id: parsed.id,
      name: title,
      totalTracks: 1,
      truncated: false,
      artworkUrl: payload.thumbnail_url,
      tracks: [
        {
          title,
          artist: 'Spotify Match',
          artists: [],
          durationMs: 0,
          artworkUrl: payload.thumbnail_url,
          spotifyUrl: parsed.canonicalUrl,
          searchQuery: title
        }
      ],
      resolutionMethod: 'spotify_oembed',
      note: 'Approximate match using Spotify public oEmbed. Add free SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET in .env for exact artist metadata.'
    };
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAtMs - 30_000) {
      return this.accessToken;
    }

    const basic = Buffer.from(
      `${(this.credentials.clientId ?? '').trim()}:${(this.credentials.clientSecret ?? '').trim()}`,
      'utf8'
    ).toString('base64');

    const res = await this.fetchImpl('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: 'grant_type=client_credentials'
    });

    if (!res.ok) {
      throw new Error(
        `Spotify Web API authentication failed (HTTP ${res.status}). Check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env.`
      );
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error('Spotify Web API did not return an access token.');
    }

    this.accessToken = data.access_token;
    this.tokenExpiresAtMs = Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000;
    return this.accessToken;
  }

  private async fetchSpotifyJson<T>(url: string): Promise<T> {
    const token = await this.getAccessToken();
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (!res.ok) {
      if (res.status === 404) {
        throw new Error('This Spotify track, album, or playlist could not be found (or is private).');
      }
      if (res.status === 401) {
        this.accessToken = null;
        throw new Error('Spotify Web API token rejected (401). Retry the request or check credentials.');
      }
      if (res.status === 429) {
        throw new Error('Spotify Web API rate limit reached. Wait a few seconds and try again.');
      }
      throw new Error(`Spotify Web API error (HTTP ${res.status}).`);
    }

    return (await res.json()) as T;
  }

  private async resolveViaWebApi(
    parsed: ParsedSpotifyUrl,
    maxTracks: number
  ): Promise<SpotifyResolvedResource> {
    if (parsed.type === 'track') {
      const data = await this.fetchSpotifyJson<{
        name: string;
        duration_ms?: number;
        artists?: Array<{ name: string }>;
        album?: { name?: string; images?: Array<{ url: string }> };
        external_urls?: { spotify?: string };
      }>(`https://api.spotify.com/v1/tracks/${parsed.id}`);

      const artists = (data.artists ?? []).map((a) => a.name).filter(Boolean);
      const artist = artists.join(', ') || 'Unknown Artist';
      const artworkUrl = data.album?.images?.[0]?.url;

      return {
        resourceType: 'track',
        id: parsed.id,
        name: data.name,
        totalTracks: 1,
        truncated: false,
        artworkUrl,
        tracks: [
          {
            title: data.name,
            artist,
            artists,
            album: data.album?.name,
            durationMs: Math.max(0, Math.floor(data.duration_ms ?? 0)),
            artworkUrl,
            spotifyUrl: data.external_urls?.spotify || parsed.canonicalUrl,
            searchQuery: `${artist} - ${data.name}`.trim()
          }
        ],
        resolutionMethod: 'spotify_web_api'
      };
    }

    if (parsed.type === 'album') {
      const data = await this.fetchSpotifyJson<{
        name: string;
        artists?: Array<{ name: string }>;
        images?: Array<{ url: string }>;
        total_tracks?: number;
        tracks?: {
          items: Array<{
            name: string;
            duration_ms?: number;
            artists?: Array<{ name: string }>;
            external_urls?: { spotify?: string };
          }>;
          next?: string | null;
        };
      }>(`https://api.spotify.com/v1/albums/${parsed.id}?limit=50`);

      const albumArtwork = data.images?.[0]?.url;
      const items = [...(data.tracks?.items ?? [])];
      let nextUrl = data.tracks?.next ?? null;
      while (nextUrl && items.length < maxTracks) {
        const page = await this.fetchSpotifyJson<{
          items: typeof items;
          next?: string | null;
        }>(nextUrl);
        items.push(...(page.items ?? []));
        nextUrl = page.next ?? null;
      }

      const sliced = items.slice(0, maxTracks);
      const mapped: SpotifyTrackMetadata[] = sliced
        .filter((item) => Boolean(item?.name))
        .map((item) => {
          const artists = (item.artists ?? data.artists ?? []).map((a) => a.name).filter(Boolean);
          const artist = artists.join(', ') || 'Unknown Artist';
          return {
            title: item.name,
            artist,
            artists,
            album: data.name,
            durationMs: Math.max(0, Math.floor(item.duration_ms ?? 0)),
            artworkUrl: albumArtwork,
            spotifyUrl: item.external_urls?.spotify || parsed.canonicalUrl,
            searchQuery: `${artist} - ${item.name}`.trim()
          };
        });

      const totalReported = data.total_tracks ?? items.length;
      return {
        resourceType: 'album',
        id: parsed.id,
        name: data.name || 'Spotify Album',
        ownerName: (data.artists ?? []).map((a) => a.name).join(', ') || undefined,
        totalTracks: totalReported,
        truncated: totalReported > mapped.length,
        artworkUrl: albumArtwork,
        tracks: mapped,
        resolutionMethod: 'spotify_web_api'
      };
    }

    // Playlist
    const playlist = await this.fetchSpotifyJson<{
      name: string;
      owner?: { display_name?: string };
      images?: Array<{ url: string }>;
      tracks?: {
        total?: number;
        items: Array<{
          track?: {
            type?: string;
            name?: string;
            duration_ms?: number;
            artists?: Array<{ name: string }>;
            album?: { name?: string; images?: Array<{ url: string }> };
            external_urls?: { spotify?: string };
          } | null;
        }>;
        next?: string | null;
      };
    }>(`https://api.spotify.com/v1/playlists/${parsed.id}?limit=50`);

    const playlistArtwork = playlist.images?.[0]?.url;
    const rawItems = [...(playlist.tracks?.items ?? [])];
    let nextUrl = playlist.tracks?.next ?? null;
    while (nextUrl && rawItems.length < maxTracks) {
      const page = await this.fetchSpotifyJson<{
        items: typeof rawItems;
        next?: string | null;
      }>(nextUrl);
      rawItems.push(...(page.items ?? []));
      nextUrl = page.next ?? null;
    }

    const mapped: SpotifyTrackMetadata[] = [];
    for (const entry of rawItems.slice(0, maxTracks)) {
      const tr = entry.track;
      if (!tr || !tr.name || (tr.type && tr.type !== 'track')) continue;
      const artists = (tr.artists ?? []).map((a) => a.name).filter(Boolean);
      const artist = artists.join(', ') || 'Unknown Artist';
      mapped.push({
        title: tr.name,
        artist,
        artists,
        album: tr.album?.name,
        durationMs: Math.max(0, Math.floor(tr.duration_ms ?? 0)),
        artworkUrl: tr.album?.images?.[0]?.url ?? playlistArtwork,
        spotifyUrl: tr.external_urls?.spotify || parsed.canonicalUrl,
        searchQuery: `${artist} - ${tr.name}`.trim()
      });
    }

    const totalReported = playlist.tracks?.total ?? mapped.length;
    return {
      resourceType: 'playlist',
      id: parsed.id,
      name: playlist.name || 'Spotify Playlist',
      ownerName: playlist.owner?.display_name,
      totalTracks: totalReported,
      truncated: totalReported > maxTracks,
      artworkUrl: playlistArtwork,
      tracks: mapped,
      resolutionMethod: 'spotify_web_api'
    };
  }
}
