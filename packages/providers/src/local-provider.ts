import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProviderStatus, Track } from '@sonora/shared';
import type { MusicProviderAdapter, ProviderSearchResult } from './types.js';

const SUPPORTED_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.opus', '.aac']);

/**
 * Checks whether targetPath resides strictly within rootDir to prevent path traversal.
 */
export function isPathWithinRoot(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function parseFilenameMetadata(filename: string): { title: string; artist: string } {
  const base = path.basename(filename, path.extname(filename));
  const dashIndex = base.indexOf(' - ');
  if (dashIndex > 0) {
    return {
      artist: base.slice(0, dashIndex).trim() || 'Local Artist',
      title: base.slice(dashIndex + 3).trim() || base
    };
  }
  return {
    artist: 'Local Library',
    title: base.trim() || 'Untitled Audio'
  };
}

/**
 * Reads local audio files safely from a single configured directory.
 */
export class LocalAudioProvider implements MusicProviderAdapter {
  public readonly id = 'local' as const;
  public readonly name = 'Local Audio Library';
  public readonly category = 'local' as const;
  private readonly rootDir: string;
  private dirExists = false;

  constructor(localAudioDir: string) {
    this.rootDir = localAudioDir.trim() ? path.resolve(localAudioDir.trim()) : '';
  }

  async refreshAvailability(): Promise<ProviderStatus> {
    if (!this.rootDir) {
      this.dirExists = false;
      return this.getStatus();
    }
    try {
      const stat = await fs.stat(this.rootDir);
      this.dirExists = stat.isDirectory();
    } catch {
      this.dirExists = false;
    }
    return this.getStatus();
  }

  getStatus(): ProviderStatus {
    if (!this.rootDir) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: false,
        available: false,
        reason: 'LOCAL_AUDIO_DIR is not configured in .env.',
        capabilities: ['search', 'stream']
      };
    }

    if (!this.dirExists) {
      return {
        id: this.id,
        name: this.name,
        category: this.category,
        configured: true,
        available: false,
        reason: `Configured local audio folder does not exist or is inaccessible: ${this.rootDir}`,
        capabilities: ['search', 'stream']
      };
    }

    return {
      id: this.id,
      name: this.name,
      category: this.category,
      configured: true,
      available: true,
      reason: 'Ready to index local audio files.',
      capabilities: ['search', 'stream']
    };
  }

  async search(query: string, limit = 25): Promise<ProviderSearchResult> {
    await this.refreshAvailability();
    const status = this.getStatus();
    if (!status.available) {
      return {
        provider: this.id,
        available: false,
        tracks: [],
        message: status.reason
      };
    }

    const normalizedQuery = query.trim().toLowerCase();
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
    const tracks: Track[] = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

      const fullPath = path.resolve(this.rootDir, entry.name);
      if (!isPathWithinRoot(this.rootDir, fullPath)) continue;

      const meta = parseFilenameMetadata(entry.name);
      if (
        normalizedQuery.length > 0 &&
        !meta.title.toLowerCase().includes(normalizedQuery) &&
        !meta.artist.toLowerCase().includes(normalizedQuery)
      ) {
        continue;
      }

      const stableId = crypto.createHash('sha256').update(fullPath).digest('hex').slice(0, 16);
      tracks.push({
        id: `local:${stableId}`,
        title: meta.title,
        artist: meta.artist,
        durationMs: 0,
        streamUri: fullPath,
        provider: this.id,
        isStream: false
      });

      if (tracks.length >= limit) break;
    }

    return {
      provider: this.id,
      available: true,
      tracks
    };
  }
}
