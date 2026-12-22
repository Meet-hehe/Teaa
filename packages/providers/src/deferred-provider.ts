import type { ProviderCapability, ProviderId, ProviderStatus } from '@sonora/shared';
import type { MusicProviderAdapter, ProviderSearchResult } from './types.js';

export interface DeferredProviderOptions {
  id: ProviderId;
  name: string;
  category: ProviderStatus['category'];
  configured: boolean;
  unavailableReason: string;
  capabilities: ProviderCapability[];
}

/**
 * Represents a planned or external-engine-backed provider that honestly reports unavailability
 * until its backing service (e.g., Lavalink or metadata credentials) is connected and verified.
 */
export class DeferredProviderAdapter implements MusicProviderAdapter {
  public readonly id: ProviderId;
  public readonly name: string;
  public readonly category: ProviderStatus['category'];
  private readonly configured: boolean;
  private readonly unavailableReason: string;
  private readonly capabilities: ProviderCapability[];

  constructor(options: DeferredProviderOptions) {
    this.id = options.id;
    this.name = options.name;
    this.category = options.category;
    this.configured = options.configured;
    this.unavailableReason = options.unavailableReason;
    this.capabilities = options.capabilities;
  }

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      configured: this.configured,
      available: false,
      reason: this.unavailableReason,
      capabilities: this.capabilities
    };
  }

  async search(): Promise<ProviderSearchResult> {
    return {
      provider: this.id,
      available: false,
      tracks: [],
      message: this.unavailableReason
    };
  }
}
