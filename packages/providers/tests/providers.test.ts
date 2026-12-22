import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DirectStreamProvider,
  LocalAudioProvider,
  ProviderRegistry,
  isPathWithinRoot,
  validatePublicStreamUrl
} from '@sonora/providers';
import { parseConfig } from '@sonora/shared';

describe('music providers', () => {
  it('blocks private/localhost URLs and resolves public HTTPS stream URLs', async () => {
    expect(validatePublicStreamUrl('http://127.0.0.1:8080/stream.mp3').valid).toBe(false);
    expect(validatePublicStreamUrl('http://192.168.1.25/audio.ogg').valid).toBe(false);
    expect(validatePublicStreamUrl('file:///C:/music/song.mp3').valid).toBe(false);
    expect(validatePublicStreamUrl('https://streams.example.org/ambient-radio.mp3').valid).toBe(true);

    const provider = new DirectStreamProvider();
    const result = await provider.search('https://streams.example.org/midnight-lofi.mp3');
    expect(result.available).toBe(true);
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]?.title).toBe('midnight-lofi');
    expect(result.tracks[0]?.isStream).toBe(true);
  });

  it('prevents path traversal and indexes audio files inside LOCAL_AUDIO_DIR', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonora-audio-'));
    try {
      await fs.writeFile(path.join(tempDir, 'Boards of Canada - Olson.flac'), 'mock');
      await fs.writeFile(path.join(tempDir, 'notes.txt'), 'ignore');

      expect(isPathWithinRoot(tempDir, path.join(tempDir, '..', 'escape.mp3'))).toBe(false);
      expect(isPathWithinRoot(tempDir, path.join(tempDir, 'Boards of Canada - Olson.flac'))).toBe(true);

      const provider = new LocalAudioProvider(tempDir);
      const search = await provider.search('olson');
      expect(search.available).toBe(true);
      expect(search.tracks).toHaveLength(1);
      expect(search.tracks[0]?.artist).toBe('Boards of Canada');
      expect(search.tracks[0]?.title).toBe('Olson');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('exposes YouTube Music as the sole registered provider and reports real Lavalink availability', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      LAVALINK_PASSWORD: 'test-password'
    });
    const registry = new ProviderRegistry(config);
    const statuses = await registry.refresh();
    expect(statuses).toHaveLength(2);
    expect(statuses[0]?.id).toBe('youtube');
    expect(statuses[0]?.name).toBe('YouTube Music');
    expect(statuses[0]?.available).toBe(false);
    expect(statuses[1]?.id).toBe('spotify_metadata');

    registry.setLavalinkBridge({
      isConnected: () => true,
      getEnabledSources: () => ['youtube'],
      searchTracks: async () => {
        throw new Error('Upstream YouTube plugin rate limited');
      }
    });

    const ytStatus = registry.getAdapter('youtube')?.getStatus();
    expect(ytStatus?.available).toBe(true);
    expect(ytStatus?.reason).toContain('youtube');

    const ytFailure = await registry.getAdapter('youtube')!.search('after hours by the weeknd');
    expect(ytFailure.available).toBe(false);
    expect(ytFailure.message).toContain('Upstream YouTube plugin rate limited');

    registry.setLavalinkBridge({
      isConnected: () => true,
      getEnabledSources: () => ['bandcamp'],
      searchTracks: async () => []
    });
    expect(registry.getAdapter('youtube')?.getStatus().available).toBe(false);
  });
});
