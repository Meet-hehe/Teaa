import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager, type AudioBridge } from '@sonora/music-core';
import {
  EQ_PRESETS,
  MAX_BAND_GAIN,
  MIN_BAND_GAIN,
  computeEqHeadroomFactor,
  parseEqPreset,
  sanitizeBands
} from '@sonora/music-core';
import type { PlaybackSessionState, Track } from '@sonora/shared';
import { GuildAudioCoordinator } from '../src/audio-coordinator.js';

function makeMockTrack(id: string, title: string, artist = 'Artist'): Track {
  return {
    id,
    title,
    artist,
    durationMs: 180000,
    url: `https://example.com/${id}`,
    requesterId: 'u-1',
    requesterName: 'User'
  };
}

class MockAudioBridge implements AudioBridge {
  public selectedTracks: Array<{ guildId: string; track: Track }> = [];
  public stoppedGuilds: string[] = [];
  public connected = true;

  isConnected(): boolean {
    return this.connected;
  }

  async onTrackSelected(guildId: string, track: Track): Promise<void> {
    this.selectedTracks.push({ guildId, track });
  }

  async onStopped(guildId: string): Promise<void> {
    this.stoppedGuilds.push(guildId);
  }

  async findAutoplayTrack(
    _guildId: string,
    seedTrack: Track,
    _context: { excludedIds: string[]; excludedSignatures: string[] }
  ): Promise<Track | null> {
    if (seedTrack.id === 'fail-search') {
      return null;
    }
    if (seedTrack.id === 'throw-search') {
      throw new Error('Search network error');
    }
    return makeMockTrack(`autoplay-${seedTrack.id}`, 'Related Radio Song', seedTrack.artist);
  }
}

describe('Autoplay Lifecycle & Event Deduplication', () => {
  it('1. automatically resolves and plays next track when current track naturally finishes and autoplay is enabled', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({
      action: 'enqueue',
      guildId: 'g1',
      track: makeMockTrack('t1', 'First Song')
    });
    await manager.execute({
      action: 'autoplay',
      guildId: 'g1',
      enabled: true
    });

    expect(bridge.selectedTracks.length).toBe(1);

    const sessionAfterFinished = await manager.handleExternalTrackEnded('g1', 'finished');

    expect(sessionAfterFinished.status).toBe('playing');
    expect(sessionAfterFinished.currentTrack?.id).toBe('autoplay-t1');
    expect(sessionAfterFinished.currentTrack?.title).toBe('Related Radio Song');
    expect(bridge.selectedTracks.length).toBe(2);
    expect(bridge.selectedTracks[1]?.track.id).toBe('autoplay-t1');
  });

  it('2. does NOT trigger autoplay when autoplay is disabled', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({
      action: 'enqueue',
      guildId: 'g1',
      track: makeMockTrack('t1', 'Single Track')
    });
    await manager.execute({
      action: 'autoplay',
      guildId: 'g1',
      enabled: false
    });

    const sessionAfterFinished = await manager.handleExternalTrackEnded('g1', 'finished');

    expect(sessionAfterFinished.status).toBe('idle');
    expect(sessionAfterFinished.currentTrack).toBeNull();
    expect(bridge.stoppedGuilds).toContain('g1');
  });

  it('3. deduplicates concurrent or rapid duplicate trackEnd events for the same track in a guild', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({
      action: 'enqueue',
      guildId: 'g1',
      track: makeMockTrack('t-dup', 'Duplicate Event Test')
    });
    await manager.execute({
      action: 'autoplay',
      guildId: 'g1',
      enabled: true
    });

    const results = await Promise.all([
      manager.handleExternalTrackEnded('g1', 'finished'),
      manager.handleExternalTrackEnded('g1', 'finished'),
      manager.handleExternalTrackEnded('g1', 'finished')
    ]);

    expect(results[0]?.currentTrack?.id).toBe('autoplay-t-dup');
    const autoplaySelections = bridge.selectedTracks.filter((t) => t.track.id === 'autoplay-t-dup');
    expect(autoplaySelections.length).toBe(1);
  });

  it('4. allows a second guild to advance independently without lock interference', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('g1-t1', 'Guild 1 Track') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    await manager.execute({ action: 'enqueue', guildId: 'g2', track: makeMockTrack('g2-t1', 'Guild 2 Track') });
    await manager.execute({ action: 'autoplay', guildId: 'g2', enabled: true });

    const [resG1, resG2] = await Promise.all([
      manager.handleExternalTrackEnded('g1', 'finished'),
      manager.handleExternalTrackEnded('g2', 'finished')
    ]);

    expect(resG1.currentTrack?.id).toBe('autoplay-g1-t1');
    expect(resG2.currentTrack?.id).toBe('autoplay-g2-t1');
  });

  it('5. falls back to idle cleanly when autoplay search returns no matches', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('fail-search', 'Unknown Track') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    const session = await manager.handleExternalTrackEnded('g1', 'finished');

    expect(session.status).toBe('idle');
    expect(session.currentTrack).toBeNull();
    expect(bridge.stoppedGuilds).toContain('g1');
  });

  it('6. releases advancement lock when search throws an error and allows subsequent track advancement', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('throw-search', 'Throw Track') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    const session1 = await manager.handleExternalTrackEnded('g1', 'finished');
    expect(session1.status).toBe('idle');

    // Next track can advance normally after lock is released
    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('valid-track', 'Valid Track') });
    const session2 = await manager.handleExternalTrackEnded('g1', 'finished');
    expect(session2.currentTrack?.id).toBe('autoplay-valid-track');
  });

  it('7. does NOT trigger autoplay on REPLACED, STOPPED, or CLEANUP events', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('t1', 'Track 1') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    const countBefore = bridge.selectedTracks.length;

    await manager.handleExternalTrackEnded('g1', 'replaced');
    await manager.handleExternalTrackEnded('g1', 'stopped');
    await manager.handleExternalTrackEnded('g1', 'cleanup');

    expect(bridge.selectedTracks.length).toBe(countBefore);
  });

  it('8. LOAD_FAILED handling advances queue if queued, or stops without infinite autoplay loop', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('corrupt', 'Corrupt Stream') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    const session = await manager.handleExternalTrackEnded('g1', 'loadFailed');

    // LOAD_FAILED does NOT trigger autoplay (allowAutoplay = false)
    expect(session.status).toBe('idle');
    expect(session.currentTrack).toBeNull();
  });

  it('9. manual Skip advances queue or triggers autoplay when queue is empty', async () => {
    const bridge = new MockAudioBridge();
    const manager = new PlaybackManager({ audioBridge: bridge });

    await manager.execute({ action: 'enqueue', guildId: 'g1', track: makeMockTrack('manual1', 'Manual 1') });
    await manager.execute({ action: 'autoplay', guildId: 'g1', enabled: true });

    const session = await manager.execute({ action: 'skip', guildId: 'g1' });
    expect(session.currentTrack?.id).toBe('autoplay-manual1');
  });
});

describe('Equalizer Presets, Validation & Headroom Protection', () => {
  it('parses valid EQ preset names and rejects invalid preset input', () => {
    expect(parseEqPreset('studio')).toBe('studio');
    expect(parseEqPreset('BASS')).toBe('bass');
    expect(parseEqPreset('Vocal')).toBe('vocal');
    expect(parseEqPreset('TREBLE')).toBe('treble');
    expect(parseEqPreset('FLAT')).toBe('flat');
    expect(parseEqPreset('invalid_preset')).toBeNull();
  });

  it('provides neutral 0.0 gains across all 15 bands for Studio and Flat presets', () => {
    const studio = EQ_PRESETS.studio;
    const flat = EQ_PRESETS.flat;

    expect(studio.length).toBe(15);
    expect(flat.length).toBe(15);

    for (let i = 0; i < 15; i++) {
      expect(studio[i]?.gain).toBe(0.0);
      expect(flat[i]?.gain).toBe(0.0);
    }
  });

  it('configures low-frequency emphasis for Bass preset and mid-frequency emphasis for Vocal preset', () => {
    const bass = EQ_PRESETS.bass;
    expect(bass[0]?.gain).toBe(0.25);
    expect(bass[1]?.gain).toBe(0.20);
    expect(bass[14]?.gain).toBe(0.0);

    const vocal = EQ_PRESETS.vocal;
    expect(vocal[7]?.gain).toBe(0.20);
  });

  it('clamps excessive band gains to prevent distortion (-0.25 to +1.0)', () => {
    const distortedBands = [
      { band: 0, gain: 5.0 },
      { band: 1, gain: -2.0 }
    ];

    const sanitized = sanitizeBands(distortedBands);
    expect(sanitized[0]?.gain).toBe(MAX_BAND_GAIN);
    expect(sanitized[1]?.gain).toBe(MIN_BAND_GAIN);
  });

  it('calculates conservative EQ headroom factor to prevent digital clipping on positive band boosts', () => {
    expect(computeEqHeadroomFactor(EQ_PRESETS.studio)).toBe(1.0); // Neutral = 100% output
    expect(computeEqHeadroomFactor(EQ_PRESETS.flat)).toBe(1.0); // Neutral = 100% output

    const bassHeadroom = computeEqHeadroomFactor(EQ_PRESETS.bass);
    expect(bassHeadroom).toBeLessThan(1.0);
    expect(bassHeadroom).toBeGreaterThanOrEqual(0.75); // Headroom factor applied safely
  });
});

describe('GuildAudioCoordinator Headroom & Volume Clipping Mitigation', () => {
  it('calculates clean, unclipped volume curve for 0-150% volume levels', () => {
    const coordinator = new GuildAudioCoordinator();
    expect(coordinator.computeCleanVolume(0)).toBe(0);
    expect(coordinator.computeCleanVolume(50)).toBe(41);
    expect(coordinator.computeCleanVolume(100)).toBe(82); // 82% Lavaplayer gain (-1.7 dBFS headroom)
    expect(coordinator.computeCleanVolume(125)).toBe(103);
    expect(coordinator.computeCleanVolume(150)).toBe(123);
  });
});
