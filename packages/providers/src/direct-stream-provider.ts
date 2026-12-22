import crypto from 'node:crypto';
import net from 'node:net';
import type { ProviderStatus, Track } from '@sonora/shared';
import type { MusicProviderAdapter, ProviderSearchResult } from './types.js';

const BLOCKED_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) return false;
  const [a, b] = parts;
  if (a === undefined || b === undefined) return false;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Validates that a stream URI is a public HTTP/HTTPS URL rather than a local or private target.
 */
export function validatePublicStreamUrl(rawUrl: string): { valid: boolean; reason?: string; url?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only http:// and https:// stream URLs are permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local')) {
    return { valid: false, reason: 'Localhost and .local stream targets are blocked for security.' };
  }

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4 && isPrivateIpv4(hostname)) {
    return { valid: false, reason: 'Private IPv4 stream targets are blocked for security.' };
  }
  if (ipVersion === 6 && (hostname === '::1' || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80'))) {
    return { valid: false, reason: 'Private IPv6 stream targets are blocked for security.' };
  }

  return { valid: true, url: parsed };
}

/**
 * Resolves direct HTTP/HTTPS audio stream URLs into normalized Track entries.
 */
export class DirectStreamProvider implements MusicProviderAdapter {
  public readonly id = 'direct_stream' as const;
  public readonly name = 'Direct HTTP Streams';
  public readonly category = 'stream' as const;

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      configured: true,
      available: true,
      reason: 'Accepts direct public http(s) audio stream URLs for queue resolution.',
      capabilities: ['stream']
    };
  }

  async resolveUri(uri: string): Promise<Track | null> {
    const check = validatePublicStreamUrl(uri);
    if (!check.valid || !check.url) {
      return null;
    }

    const pathname = check.url.pathname.split('/').filter(Boolean).pop() ?? 'Direct Audio Stream';
    const cleanTitle = decodeURIComponent(pathname).replace(/\.[a-z0-9]{2,5}$/i, '') || check.url.hostname;
    const stableId = crypto.createHash('sha256').update(check.url.toString()).digest('hex').slice(0, 16);

    return {
      id: `stream:${stableId}`,
      title: cleanTitle,
      artist: check.url.hostname,
      durationMs: 0,
      sourceUrl: check.url.toString(),
      streamUri: check.url.toString(),
      provider: this.id,
      isStream: true
    };
  }

  async search(query: string): Promise<ProviderSearchResult> {
    const trimmed = query.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      return {
        provider: this.id,
        available: true,
        tracks: [],
        message: 'Paste a full public http:// or https:// audio stream URL to resolve it.'
      };
    }

    const check = validatePublicStreamUrl(trimmed);
    if (!check.valid) {
      return {
        provider: this.id,
        available: true,
        tracks: [],
        message: check.reason
      };
    }

    const track = await this.resolveUri(trimmed);
    return {
      provider: this.id,
      available: true,
      tracks: track ? [track] : []
    };
  }
}
