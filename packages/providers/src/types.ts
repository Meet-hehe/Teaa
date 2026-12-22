import type { ProviderId, ProviderStatus, Track } from '@sonora/shared';

export interface ProviderSearchResult {
  provider: ProviderId;
  available: boolean;
  tracks: Track[];
  message?: string;
}

export interface MusicProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  readonly category: ProviderStatus['category'];
  getStatus(): ProviderStatus;
  search(query: string, limit?: number): Promise<ProviderSearchResult>;
  resolveUri?(uri: string): Promise<Track | null>;
}
