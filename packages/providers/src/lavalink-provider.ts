import type { ProviderCapability, ProviderId, ProviderStatus, Track } from '@sonora/shared';
import type { MusicProviderAdapter, ProviderSearchResult } from './types.js';

export interface LavalinkSearchBridge {
  isConnected(): boolean;
  getEnabledSources(): string[];
  searchTracks(query: string, provider: ProviderId, limit: number): Promise<Track[]>;
}

export interface LavalinkAdapterOptions {
  id: ProviderId;
  name: string;
  configured: boolean;
  sourceKey: string;
  capabilities: ProviderCapability[];
  getBridge: () => LavalinkSearchBridge | undefined;
  /** Optional hook returning a known runtime/upstream unavailability reason even if Lavalink lists the source. */
  getUnavailableOverride?: () => string | null;
  /** When true, search() requires a direct http(s) URL (e.g. Bandcamp in Lavaplayer). */
  requiresDirectUrl?: boolean;
  directUrlHint?: string;
}

/**
 * Provider adapter backed by a live Lavalink v4 node through the bot bridge.
 * Reports available: true only when Lavalink is connected, the source is enabled, and no known outage override applies.
 */
export class LavalinkProviderAdapter implements MusicProviderAdapter {
  public readonly id: ProviderId;
  public readonly name: string;
  public readonly category = 'platform' as const;
  private readonly configured: boolean;
  private readonly sourceKey: string;
  private readonly capabilities: ProviderCapability[];
  private readonly getBridge: () => LavalinkSearchBridge | undefined;
  private readonly getUnavailableOverride?: () => string | null;
  private readonly requiresDirectUrl: boolean;
  private readonly directUrlHint?: string;

  constructor(options: LavalinkAdapterOptions) {
    this.id = options.id;
    this.name = options.name;
    this.configured = options.configured;
    this.sourceKey = options.sourceKey;
    this.capabilities = options.capabilities;
    this.getBridge = options.getBridge;
    this.getUnavailableOverride = options.getUnavailableOverride;
    this.requiresDirectUrl = Boolean(options.requiresDirectUrl);
    this.directUrlHint = options.directUrlHint;
  }

  getStatus(): ProviderStatus {
    const overrideReason = this.getUnavailableOverride?.();
    if (overrideReason) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: this.configured,
        available: false,
        reason: overrideReason,
        capabilities: this.capabilities
      };
    }

    const bridge = this.getBridge();
    const connected = Boolean(bridge?.isConnected());
    const enabledSources = bridge?.getEnabledSources() ?? [];
    const sourceEnabled =
      enabledSources.length === 0 || enabledSources.includes(this.sourceKey);

    if (!this.configured) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: false,
        available: false,
        reason: 'LAVALINK_PASSWORD is not configured in .env.',
        capabilities: this.capabilities
      };
    }

    if (!connected) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: true,
        available: false,
        reason: 'Lavalink server is offline or Discord bot bridge is not connected.',
        capabilities: this.capabilities
      };
    }

    if (!sourceEnabled) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: true,
        available: false,
        reason: `Source "${this.sourceKey}" is disabled in Lavalink application.yml.`,
        capabilities: this.capabilities
      };
    }

    return {
      id: this.id,
      name: this.name,
      category: this.category,
      configured: true,
      available: true,
      reason: this.directUrlHint
        ? `Connected via Lavalink (${this.sourceKey}). ${this.directUrlHint}`
        : `Connected via Lavalink (${this.sourceKey}).`,
      capabilities: this.capabilities
    };
  }

  async search(query: string, limit = 15): Promise<ProviderSearchResult> {
    const status = this.getStatus();
    if (!status.available) {
      return {
        provider: this.id,
        available: false,
        tracks: [],
        message: status.reason
      };
    }

    const trimmed = query.trim();
    if (!trimmed) {
      return {
        provider: this.id,
        available: true,
        tracks: [],
        message: this.directUrlHint || 'Enter a track name or URL to search.'
      };
    }

    if (this.requiresDirectUrl && !/^https?:\/\//i.test(trimmed)) {
      return {
        provider: this.id,
        available: true,
        tracks: [],
        message:
          this.directUrlHint ||
          `${this.name} requires a direct https:// URL rather than text search.`
      };
    }

    try {
      const bridge = this.getBridge();
      const tracks = bridge ? await bridge.searchTracks(trimmed, this.id, limit) : [];
      return {
        provider: this.id,
        available: true,
        tracks
      };
    } catch (error) {
      return {
        provider: this.id,
        available: false,
        tracks: [],
        message: error instanceof Error ? error.message : 'Lavalink search failed.'
      };
    }
  }
}
