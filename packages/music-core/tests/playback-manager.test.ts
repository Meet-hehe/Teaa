import { describe, expect, it } from 'vitest';
import { PlaybackManager, type PlaybackPersistence } from '@sonora/music-core';
import type { PlaybackSessionState, Track } from '@sonora/shared';

function makeTrack(index: number, durationMs = 180_000): Track {
  return {
    id: `track-${index}`,
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    durationMs,
    provider: 'direct_stream',
    isStream: false
  };
}

describe('PlaybackManager', () => {
  it('stages tracks, manages queue order, and transitions cleanly', async () => {
    const events: PlaybackSessionState[] = [];
    const manager = new PlaybackManager({ defaultGuildId: 'guild-1' });
    manager.subscribe((state) => events.push(state));

    await manager.execute({ action: 'enqueue', track: makeTrack(1) });
    await manager.execute({ action: 'enqueue', track: makeTrack(2) });
    await manager.execute({ action: 'enqueue', track: makeTrack(3) });
    await manager.execute({ action: 'play_next', track: makeTrack(4) });

    let session = manager.getSession('guild-1');
    expect(session.currentTrack?.id).toBe('track-1');
    expect(session.queue.map((t) => t.id)).toEqual(['track-4', 'track-2', 'track-3']);

    // Move track-3 from index 2 to index 0
    await manager.execute({ action: 'move', fromIndex: 2, toIndex: 0 });
    session = manager.getSession('guild-1');
    expect(session.queue.map((t) => t.id)).toEqual(['track-3', 'track-4', 'track-2']);

    // Jump to index 1 (track-4)
    await manager.execute({ action: 'jump', index: 1 });
    session = manager.getSession('guild-1');
    expect(session.currentTrack?.id).toBe('track-4');
    expect(session.queue.map((t) => t.id)).toEqual(['track-2']);
    expect(session.history.map((t) => t.id)).toEqual(['track-3', 'track-1']);

    // Previous returns to track-3 and pushes track-4 back to queue front
    await manager.execute({ action: 'previous' });
    session = manager.getSession('guild-1');
    expect(session.currentTrack?.id).toBe('track-3');
    expect(session.queue.map((t) => t.id)).toEqual(['track-4', 'track-2']);
    expect(events.length).toBeGreaterThan(0);
  });

  it('honors repeat modes, seek bounds, volume, and persistence recovery', async () => {
    const saved = new Map<string, PlaybackSessionState>();
    const persistence: PlaybackPersistence = {
      loadSessions: () => Array.from(saved.values()),
      saveSession: (state) => {
        saved.set(state.guildId, state);
      }
    };

    const manager = new PlaybackManager({ persistence, defaultGuildId: 'guild-p' });
    await manager.execute({ action: 'enqueue', track: makeTrack(1, 60_000) });
    await manager.execute({ action: 'enqueue', track: makeTrack(2, 60_000) });
    await manager.execute({ action: 'seek', positionMs: 120_000 });
    await manager.execute({ action: 'volume', volume: 110 });
    await manager.execute({ action: 'repeat', mode: 'track' });
    await manager.execute({ action: 'skip' });

    const session = manager.getSession('guild-p');
    expect(session.currentTrack?.id).toBe('track-1');
    expect(session.positionMs).toBe(0);
    expect(session.volume).toBe(110);

    // Recover into a fresh PlaybackManager instance
    const recoveredManager = new PlaybackManager({ persistence, defaultGuildId: 'guild-p' });
    const recovered = recoveredManager.getSession('guild-p');
    expect(recovered.currentTrack?.id).toBe('track-1');
    expect(recovered.queue.map((t) => t.id)).toEqual(['track-2']);
    expect(recovered.volume).toBe(110);
  });

  it('handles external Lavalink trackEnd, trackError, position sync, and disconnect', async () => {
    const calls: string[] = [];
    const manager = new PlaybackManager({
      defaultGuildId: 'guild-live',
      audioBridge: {
        isConnected: () => true,
        onTrackSelected: async (_g, track) => {
          calls.push(`play:${track.id}`);
        },
        onDisconnect: async (_g, reason) => {
          calls.push(`disconnect:${reason || 'none'}`);
        }
      }
    });

    await manager.execute({ action: 'enqueue', track: makeTrack(1, 90_000) });
    await manager.execute({ action: 'enqueue', track: makeTrack(2, 90_000) });

    manager.syncExternalPosition('guild-live', 14_500);
    expect(manager.getSession('guild-live').positionMs).toBe(14_500);

    // Lavalink trackError advances to track-2 while preserving real error context
    await manager.handleExternalTrackError('guild-live', 'Decode error on stream');
    let session = manager.getSession('guild-live');
    expect(session.currentTrack?.id).toBe('track-2');
    expect(session.lastError).toBe('Decode error on stream');

    // Lavalink trackEnd finishes session cleanly
    await manager.handleExternalTrackEnded('guild-live', 'finished');
    session = manager.getSession('guild-live');
    expect(session.status).toBe('idle');
    expect(session.currentTrack).toBeNull();

    // Disconnect updates voice state and calls bridge
    manager.updateVoiceState('guild-live', 'Guild Live', {
      connected: true,
      guildId: 'guild-live',
      channelId: 'vc-1',
      channelName: 'Listening Room',
      listenerCount: 2
    });
    await manager.execute({ action: 'disconnect', reason: 'User requested' });
    session = manager.getSession('guild-live');
    expect(session.voice.connected).toBe(false);
    expect(calls).toContain('disconnect:User requested');
  });

  it('continues with related tracks when autoplay is enabled and blocks duplicate repeats', async () => {
    const selected: string[] = [];
    const excludedSnapshots: Array<{ ids: string[]; signatures: string[] }> = [];

    const ytm1: Track = {
      id: 'youtube:yt1',
      title: 'After Hours',
      artist: 'The Weeknd',
      durationMs: 362_000,
      provider: 'youtube',
      sourceUrl: 'https://www.youtube.com/watch?v=WxYgXmZ9xh8',
      isStream: false
    };
    const ytm2: Track = {
      id: 'youtube:yt2',
      title: 'Moth To A Flame',
      artist: 'Swedish House Mafia',
      durationMs: 234_000,
      provider: 'youtube',
      sourceUrl: 'https://www.youtube.com/watch?v=peLRPSCeppI',
      isStream: false
    };

    const manager = new PlaybackManager({
      defaultGuildId: 'guild-ap',
      audioBridge: {
        isConnected: () => true,
        onTrackSelected: async (_g, track) => {
          selected.push(track.id);
        },
        findAutoplayTrack: async (_g, seed, ctx) => {
          excludedSnapshots.push({ ids: ctx.excludedIds, signatures: ctx.excludedSignatures });
          if (seed.id === 'youtube:yt1') {
            return ytm2;
          }
          // Simulate resolver trying to return an already-played song (must be blocked by anti-repeat guard)
          return { ...ytm1, id: 'youtube:duplicate-upload', title: 'After Hours (Official Audio)' };
        }
      }
    });

    await manager.execute({ action: 'autoplay', enabled: true });
    await manager.execute({ action: 'enqueue', track: ytm1 });
    expect(manager.getSession('guild-ap').currentTrack?.id).toBe('youtube:yt1');

    // Track finishes with empty queue -> Autoplay selects ytm2
    await manager.handleExternalTrackEnded('guild-ap', 'finished');
    let session = manager.getSession('guild-ap');
    expect(session.currentTrack?.id).toBe('youtube:yt2');
    expect(session.status).toBe('playing');
    expect(selected).toContain('youtube:yt2');
    expect(excludedSnapshots[0]?.ids).toContain('youtube:yt1');

    // Next track finishes -> duplicate candidate is rejected -> stops cleanly instead of repeating endlessly
    await manager.handleExternalTrackEnded('guild-ap', 'finished');
    session = manager.getSession('guild-ap');
    expect(session.currentTrack).toBeNull();
    expect(session.status).toBe('idle');

    // When autoplay is disabled, ending queue stops playback without invoking resolver
    await manager.execute({ action: 'autoplay', enabled: false });
    await manager.execute({ action: 'enqueue', track: ytm2 });
    const countBefore = excludedSnapshots.length;
    await manager.handleExternalTrackEnded('guild-ap', 'finished');
    expect(excludedSnapshots.length).toBe(countBefore);
    expect(manager.getSession('guild-ap').status).toBe('idle');
  });

  it('preserves playback error state when Lavalink follows TrackExceptionEvent with loadFailed trackEnd', async () => {
    const manager = new PlaybackManager({
      defaultGuildId: 'guild-err',
      audioBridge: { isConnected: () => true }
    });
    await manager.execute({ action: 'enqueue', track: makeTrack(1, 180_000) });
    await manager.handleExternalTrackError(
      'guild-err',
      'All YouTube clients failed to open audio stream.'
    );
    const afterEnd = await manager.handleExternalTrackEnded('guild-err', 'loadFailed');
    expect(afterEnd.status).toBe('error');
    expect(afterEnd.lastError).toContain('All YouTube clients failed');
    expect(afterEnd.currentTrack).toBeNull();
  });
});
