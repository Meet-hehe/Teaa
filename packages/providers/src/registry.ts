import type { ProviderId, ProviderStatus, SonoraConfig, Track } from '@sonora/shared';
import { LavalinkProviderAdapter, type LavalinkSearchBridge } from './lavalink-provider.js';
import type { MusicProviderAdapter, ProviderSearchResult } from './types.js';

export interface UnifiedSearchResult {
  query: string;
  tracks: Track[];
  providerResults: ProviderSearchResult[];
}

/**
 * Central registry managing SONORA's sole active music source: YouTube Music via Lavalink v4.
 */
export class ProviderRegistry {
  private readonly adapters = new Map<ProviderId, MusicProviderAdapter>();
  private lavalinkBridge?: LavalinkSearchBridge;

  constructor(config: SonoraConfig) {
    this.register(
      new LavalinkProviderAdapter({
        id: 'youtube',
        name: 'YouTube Music',
        configured: config.lavalink.configured,
        sourceKey: 'youtube',
        capabilities: ['search', 'stream', 'playlist'],
        getBridge: () => this.lavalinkBridge
      })
    );
    this.register({
      id: 'spotify_metadata',
      name: 'Spotify Link Metadata',
      category: 'metadata',
      getStatus: () => ({
        id: 'spotify_metadata',
        name: 'Spotify Link Metadata',
        category: 'metadata',
        configured: config.spotify.configured,
        available: true,
        reason: config.spotify.configured
          ? 'Spotify Web API Client Credentials active for tracks, albums, and playlists; streams matched on YouTube Music.'
          : 'Single track oEmbed resolution active. Add free SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET in .env for playlists/albums.',
        capabilities: ['metadata_only', ...(config.spotify.configured ? (['playlist'] as const) : [])]
      }),
      search: async () => ({
        provider: 'spotify_metadata',
        available: config.spotify.configured,
        tracks: [],
        message: 'Spotify metadata resolves links into YouTube Music matches rather than streaming Spotify directly.'
      })
    });
  }

  setLavalinkBridge(bridge: LavalinkSearchBridge | undefined): void {
    this.lavalinkBridge = bridge;
  }

  register(adapter: MusicProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  async refresh(): Promise<ProviderStatus[]> {
    return this.getStatuses();
  }

  getStatuses(): ProviderStatus[] {
    return Array.from(this.adapters.values()).map((adapter) => adapter.getStatus());
  }

  getAdapter(id: ProviderId): MusicProviderAdapter | undefined {
    return this.adapters.get(id);
  }

  async search(query: string, providerFilter?: ProviderId, limit = 25): Promise<UnifiedSearchResult> {
    const targets = providerFilter
      ? [this.adapters.get(providerFilter)].filter((item): item is MusicProviderAdapter => Boolean(item))
      : Array.from(this.adapters.values());

    const providerResults = await Promise.all(
      targets.map((adapter) => adapter.search(query, limit))
    );

    const tracks = providerResults.flatMap((result) => result.tracks).slice(0, limit);
    return {
      query,
      tracks,
      providerResults
    };
  }
}
