import { MessageFlags, type ActionRowBuilder, type ButtonBuilder } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import type { PlaybackSessionState, Track } from '@sonora/shared';
import {
  authorizeControlInteraction,
  computeNextVolume,
  isExpiredDiscordInteractionError,
  parseControlCustomId,
  processControlButtonInteraction,
  type BotControlBackend,
  type ControlButtonContext,
  type ControlInteractionMessagePayload
} from '../src/controls.js';
import {
  buildNowPlayingComponents,
  buildNowPlayingEmbed,
  buildQueueComponents,
  buildQueueEmbed
} from '../src/embeds.js';

function makeTrack(index: number, overrides: Partial<Track> = {}): Track {
  return {
    id: `bandcamp-track-${index}`,
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    durationMs: 185_000,
    isStream: false,
    provider: 'bandcamp',
    sourceUrl: `https://c418.bandcamp.com/track/track-${index}`,
    streamUri: `https://c418.bandcamp.com/track/track-${index}`,
    requesterId: 'owner-1',
    requesterName: 'Owner',
    ...overrides
  };
}

function serializeButtons(rows: ActionRowBuilder<ButtonBuilder>[]) {
  return rows.flatMap((row) =>
    row.components.map((btn) => {
      const json = btn.toJSON() as {
        custom_id?: string;
        label?: string;
        disabled?: boolean;
        style?: number;
      };
      return {
        customId: json.custom_id ?? '',
        label: json.label ?? '',
        disabled: Boolean(json.disabled),
        style: json.style ?? 0
      };
    })
  );
}

function createMemoryBackend(manager: PlaybackManager, djRoleId: string | null = null): BotControlBackend {
  return {
    getSession: async (guildId) => manager.getSession(guildId),
    sendCommand: async (command, actor) => manager.execute({ ...command, guildId: actor.guildId }),
    getDjRoleId: () => djRoleId
  };
}

function createMockButtonCtx(overrides: Partial<ControlButtonContext> = {}) {
  const updates: ControlInteractionMessagePayload[] = [];
  const replies: ControlInteractionMessagePayload[] = [];
  const followUps: ControlInteractionMessagePayload[] = [];

  const ctx: ControlButtonContext = {
    customId: 'sonora:np:toggle',
    userId: 'owner-1',
    guildId: 'guild-1',
    guildName: 'Test Guild',
    userRoleIds: [],
    userVoiceChannelId: 'vc-1',
    botVoiceChannelId: 'vc-1',
    replied: false,
    deferred: false,
    update: vi.fn(async (payload) => {
      ctx.replied = true;
      updates.push(payload);
    }),
    reply: vi.fn(async (payload) => {
      ctx.replied = true;
      replies.push(payload);
    }),
    followUp: vi.fn(async (payload) => {
      followUps.push(payload);
    }),
    ...overrides
  };

  return { ctx, updates, replies, followUps };
}

const baseConfig = {
  ownerIds: ['owner-1'],
  allowedUserIds: ['friend-1'],
  allowedGuildIds: ['guild-1']
};

describe('Discord interactive Now Playing & Queue controls', () => {
  it('parses valid control customIds and clamps volume steps safely', () => {
    expect(parseControlCustomId('sonora:np:prev')).toEqual({ scope: 'np', action: 'prev' });
    expect(parseControlCustomId('sonora:np:toggle')).toEqual({ scope: 'np', action: 'toggle' });
    expect(parseControlCustomId('sonora:np:shuffle')).toEqual({ scope: 'np', action: 'shuffle' });
    expect(parseControlCustomId('sonora:q:next:2')).toEqual({ scope: 'q', op: 'next', page: 2 });
    expect(parseControlCustomId('sonora:q:prev:0')).toBeNull();
    expect(parseControlCustomId('sonora:unknown:x')).toBeNull();

    expect(computeNextVolume(5, -10)).toBe(0);
    expect(computeNextVolume(145, 10)).toBe(150);
    expect(computeNextVolume(80, 10)).toBe(90);
  });

  it('renders Now Playing embed details and enables/disables buttons accurately', () => {
    const activeSession: PlaybackSessionState = {
      guildId: 'guild-1',
      guildName: 'Bot srv',
      status: 'playing',
      currentTrack: makeTrack(1, {
        title: 'After Hours',
        artist: 'The Weeknd',
        provider: 'youtube',
        requesterName: 'snipe',
        requesterAvatarUrl: 'https://cdn.discordapp.com/avatars/1/req.png'
      }),
      queue: [makeTrack(2, { title: 'Moth To A Flame', provider: 'youtube' })],
      history: [],
      positionMs: 42_000,
      volume: 80,
      repeatMode: 'off',
      shuffle: false,
      autoplay: false,
      voice: {
        connected: true,
        guildId: 'guild-1',
        guildName: 'Bot srv',
        channelId: 'vc-1',
        channelName: 'Music Lounge',
        listenerCount: 2
      },
      provider: 'youtube',
      audioEngineConnected: true,
      lastError: null,
      updatedAt: new Date().toISOString()
    };

    const embedJson = buildNowPlayingEmbed(activeSession, {
      botAvatarUrl: 'https://cdn.discordapp.com/avatars/bot/avatar.png'
    }).toJSON();
    expect(embedJson.title).toBe('After Hours');
    expect(embedJson.description).toContain('The Weeknd');
    expect(embedJson.author?.name).toContain('snipe');
    expect(embedJson.author?.icon_url).toBe('https://cdn.discordapp.com/avatars/1/req.png');
    expect(JSON.stringify(embedJson.fields)).toContain('YouTube Music');
    expect(JSON.stringify(embedJson.fields)).toContain('Music Lounge');

    const activeButtons = serializeButtons(buildNowPlayingComponents(activeSession));
    expect(activeButtons).toHaveLength(11);
    expect(activeButtons.find((b) => b.customId === 'sonora:np:toggle')?.label).toBe('Pause');
    expect(activeButtons.find((b) => b.customId === 'sonora:np:toggle')?.disabled).toBe(false);
    expect(activeButtons.find((b) => b.customId === 'sonora:np:autoplay')?.label).toBe('Autoplay: Off');
    expect(activeButtons.find((b) => b.customId === 'sonora:np:queue')?.label).toBe('Queue (1)');
    expect(activeButtons.find((b) => b.customId === 'sonora:np:vol_down')?.disabled).toBe(false);
    expect(activeButtons.find((b) => b.customId === 'sonora:np:vol_up')?.disabled).toBe(false);

    // Paused state toggles button label to Resume
    const pausedButtons = serializeButtons(
      buildNowPlayingComponents({ ...activeSession, status: 'paused', volume: 150 })
    );
    expect(pausedButtons.find((b) => b.customId === 'sonora:np:toggle')?.label).toBe('Resume');
    expect(pausedButtons.find((b) => b.customId === 'sonora:np:vol_up')?.disabled).toBe(true);

    // Idle (stopped / ended) disables all mutating playback controls
    const idleSession: PlaybackSessionState = {
      ...activeSession,
      status: 'idle',
      currentTrack: null,
      queue: []
    };
    const idleButtons = serializeButtons(buildNowPlayingComponents(idleSession));
    for (const id of [
      'sonora:np:prev',
      'sonora:np:toggle',
      'sonora:np:skip',
      'sonora:np:stop',
      'sonora:np:queue',
      'sonora:np:vol_down',
      'sonora:np:vol_up',
      'sonora:np:shuffle',
      'sonora:np:repeat',
      'sonora:np:autoplay'
    ]) {
      expect(idleButtons.find((b) => b.customId === id)?.disabled).toBe(true);
    }
    expect(idleButtons.find((b) => b.customId === 'sonora:np:refresh')?.disabled).toBe(false);

    // Disconnected voice disables active playback buttons even if track paused
    const disconnectedButtons = serializeButtons(
      buildNowPlayingComponents({
        ...activeSession,
        status: 'paused',
        voice: { ...activeSession.voice, connected: false, channelId: undefined }
      })
    );
    expect(disconnectedButtons.find((b) => b.customId === 'sonora:np:toggle')?.disabled).toBe(true);
    expect(disconnectedButtons.find((b) => b.customId === 'sonora:np:skip')?.disabled).toBe(true);
    expect(disconnectedButtons.find((b) => b.customId === 'sonora:np:stop')?.disabled).toBe(true);
  });

  it('executes pause/resume, skip, previous, volume, shuffle, repeat, and stop against PlaybackManager', async () => {
    const manager = new PlaybackManager({
      audioBridge: { isConnected: () => true }
    });
    const backend = createMemoryBackend(manager);

    manager.updateVoiceState('guild-1', 'Test Guild', {
      connected: true,
      guildId: 'guild-1',
      guildName: 'Test Guild',
      channelId: 'vc-1',
      channelName: 'General',
      listenerCount: 1
    });

    await manager.execute({
      action: 'enqueue',
      guildId: 'guild-1',
      track: makeTrack(1, { title: 'Sweden' })
    });
    await manager.execute({
      action: 'enqueue',
      guildId: 'guild-1',
      track: makeTrack(2, { title: 'Subwoofer Lullaby' })
    });
    await manager.execute({
      action: 'enqueue',
      guildId: 'guild-1',
      track: makeTrack(3, { title: 'Living Mice' })
    });

    // 1. Toggle Pause -> paused
    const pauseCall = createMockButtonCtx({ customId: 'sonora:np:toggle' });
    await processControlButtonInteraction(pauseCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').status).toBe('paused');
    expect(pauseCall.updates[0]?.embeds[0]?.toJSON().fields).toBeDefined();

    // 2. Toggle Resume -> playing
    const resumeCall = createMockButtonCtx({ customId: 'sonora:np:toggle' });
    await processControlButtonInteraction(resumeCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').status).toBe('playing');

    // 3. Skip -> Subwoofer Lullaby
    const skipCall = createMockButtonCtx({ customId: 'sonora:np:skip' });
    await processControlButtonInteraction(skipCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').currentTrack?.title).toBe('Subwoofer Lullaby');

    // 4. Previous -> Sweden
    const prevCall = createMockButtonCtx({ customId: 'sonora:np:prev' });
    await processControlButtonInteraction(prevCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').currentTrack?.title).toBe('Sweden');

    // 5. Volume +10% & -10%
    const volUpCall = createMockButtonCtx({ customId: 'sonora:np:vol_up' });
    await processControlButtonInteraction(volUpCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').volume).toBe(90);

    const volDownCall = createMockButtonCtx({ customId: 'sonora:np:vol_down' });
    await processControlButtonInteraction(volDownCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').volume).toBe(80);

    // 6. Shuffle & Loop cycling
    const shuffleCall = createMockButtonCtx({ customId: 'sonora:np:shuffle' });
    await processControlButtonInteraction(shuffleCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').shuffle).toBe(true);

    const repeat1 = createMockButtonCtx({ customId: 'sonora:np:repeat' });
    await processControlButtonInteraction(repeat1.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').repeatMode).toBe('queue');

    const repeat2 = createMockButtonCtx({ customId: 'sonora:np:repeat' });
    await processControlButtonInteraction(repeat2.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').repeatMode).toBe('track');

    // Autoplay button toggles backend autoplay state
    const autoplayOn = createMockButtonCtx({ customId: 'sonora:np:autoplay' });
    await processControlButtonInteraction(autoplayOn.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').autoplay).toBe(true);

    // 7. Stop -> clears track and disables controls
    const stopCall = createMockButtonCtx({ customId: 'sonora:np:stop' });
    await processControlButtonInteraction(stopCall.ctx, backend, baseConfig);
    expect(manager.getSession('guild-1').status).toBe('idle');
    expect(manager.getSession('guild-1').currentTrack).toBeNull();
    const updatedButtons = serializeButtons(stopCall.updates[0]?.components ?? []);
    expect(updatedButtons.find((b) => b.customId === 'sonora:np:skip')?.disabled).toBe(true);
  });

  it('displays queue ephemerally with working page navigation', async () => {
    const manager = new PlaybackManager({ audioBridge: { isConnected: () => true } });
    const backend = createMemoryBackend(manager);
    manager.updateVoiceState('guild-1', 'Test Guild', {
      connected: true,
      guildId: 'guild-1',
      guildName: 'Test Guild',
      channelId: 'vc-1',
      listenerCount: 1
    });

    for (let i = 1; i <= 14; i += 1) {
      await manager.execute({
        action: 'enqueue',
        guildId: 'guild-1',
        track: makeTrack(i)
      });
    }

    const session = manager.getSession('guild-1');
    const page1Btns = serializeButtons(buildQueueComponents(session, 1));
    expect(page1Btns.find((b) => b.customId === 'sonora:q:prev:1')?.disabled).toBe(true);
    expect(page1Btns.find((b) => b.customId === 'sonora:q:next:1')?.disabled).toBe(false);

    // Click Queue button on Now Playing -> ephemeral reply page 1/2
    const openQueue = createMockButtonCtx({
      customId: 'sonora:np:queue',
      userVoiceChannelId: null // viewing queue does not require being in VC
    });
    await processControlButtonInteraction(openQueue.ctx, backend, baseConfig);
    expect(openQueue.replies).toHaveLength(1);
    expect(openQueue.replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(openQueue.replies[0]?.embeds[0]?.toJSON().footer?.text).toContain('Page 1/2');

    // Click Next Page -> updates to page 2/2
    const nextPage = createMockButtonCtx({ customId: 'sonora:q:next:1' });
    await processControlButtonInteraction(nextPage.ctx, backend, baseConfig);
    expect(nextPage.updates[0]?.embeds[0]?.toJSON().footer?.text).toContain('Page 2/2');
    expect(nextPage.updates[0]?.embeds[0]?.toJSON().description).toContain('Track 14');

    const page2Btns = serializeButtons(nextPage.updates[0]?.components ?? []);
    expect(page2Btns.find((b) => b.customId === 'sonora:q:prev:2')?.disabled).toBe(false);
    expect(page2Btns.find((b) => b.customId === 'sonora:q:next:2')?.disabled).toBe(true);

    // Render queue embed page 2 directly matches
    expect(buildQueueEmbed(session, 2).toJSON().description).toContain('13.');
  });

  it('allows public members in voice channel, enforces DJ-only mode when enabled, and blocks wrong voice channels or outsiders', async () => {
    expect(
      authorizeControlInteraction({
        userId: 'ordinary-member',
        guildId: 'guild-1',
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        ...baseConfig
      }).allowed
    ).toBe(true);

    expect(
      authorizeControlInteraction({
        userId: 'ordinary-member',
        guildId: 'guild-unapproved',
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        ...baseConfig
      }).allowed
    ).toBe(false);

    expect(
      authorizeControlInteraction({
        userId: 'ordinary-member',
        guildId: 'guild-1',
        userRoleIds: [],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        djRoleId: 'role-dj',
        djOnlyPlayback: true,
        ...baseConfig
      })
    ).toMatchObject({
      allowed: false,
      reason: 'This action requires the configured DJ role.'
    });

    expect(
      authorizeControlInteraction({
        userId: 'dj-user',
        guildId: 'guild-1',
        userRoleIds: ['role-dj'],
        userVoiceChannelId: 'vc-1',
        botVoiceChannelId: 'vc-1',
        djRoleId: 'role-dj',
        djOnlyPlayback: true,
        ...baseConfig
      }).allowed
    ).toBe(true);

    expect(
      authorizeControlInteraction({
        userId: 'friend-1',
        guildId: 'guild-1',
        userRoleIds: [],
        userVoiceChannelId: 'vc-other',
        botVoiceChannelId: 'vc-1',
        ...baseConfig
      })
    ).toMatchObject({
      allowed: false,
      role: 'denied'
    });

    const manager = new PlaybackManager({ audioBridge: { isConnected: () => true } });
    const baseBackend = createMemoryBackend(manager);
    const djOnlyBackend: BotControlBackend = {
      ...baseBackend,
      getDjRoleId: () => 'role-dj',
      isGuildDjOnlyPlayback: () => true
    };
    manager.updateVoiceState('guild-1', 'Test Guild', {
      connected: true,
      guildId: 'guild-1',
      guildName: 'Test Guild',
      channelId: 'vc-1',
      listenerCount: 1
    });
    await manager.execute({ action: 'enqueue', guildId: 'guild-1', track: makeTrack(1) });

    // Non-DJ member clicks Skip when DJ-only playback is enabled -> rejected, state untouched
    const rogue = createMockButtonCtx({
      customId: 'sonora:np:skip',
      userId: 'ordinary-member'
    });
    await processControlButtonInteraction(rogue.ctx, djOnlyBackend, baseConfig);
    expect(rogue.replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(rogue.replies[0]?.embeds[0]?.toJSON().title).toBe('Unauthorized Action');
    expect(rogue.replies[0]?.embeds[0]?.toJSON().description).toBe(
      'This action requires the configured DJ role.'
    );
    expect(manager.getSession('guild-1').currentTrack?.id).toBe('bandcamp-track-1');

    // Member in wrong voice channel clicks Pause -> rejected
    const wrongVc = createMockButtonCtx({
      customId: 'sonora:np:toggle',
      userId: 'friend-1',
      userVoiceChannelId: 'vc-2'
    });
    await processControlButtonInteraction(wrongVc.ctx, baseBackend, baseConfig);
    expect(wrongVc.replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(wrongVc.replies[0]?.embeds[0]?.toJSON().description).toContain('same voice channel');
    expect(manager.getSession('guild-1').status).toBe('playing');
  });

  it('handles stale Now Playing messages and expired Discord interactions cleanly', async () => {
    const manager = new PlaybackManager({ audioBridge: { isConnected: () => true } });
    const sendCommandSpy = vi.fn(async (cmd, actor) =>
      manager.execute({ ...cmd, guildId: actor.guildId })
    );
    const backend: BotControlBackend = {
      getSession: async (guildId) => manager.getSession(guildId),
      sendCommand: sendCommandSpy
    };

    // Session is idle -> clicking old Skip button disables card without calling sendCommand
    const staleClick = createMockButtonCtx({
      customId: 'sonora:np:skip',
      botVoiceChannelId: null
    });
    await processControlButtonInteraction(staleClick.ctx, backend, baseConfig);
    expect(sendCommandSpy).not.toHaveBeenCalled();
    expect(staleClick.updates).toHaveLength(1);
    expect(staleClick.followUps[0]?.embeds[0]?.toJSON().title).toBe('Session No Longer Active');
    const disabledBtns = serializeButtons(staleClick.updates[0]?.components ?? []);
    expect(disabledBtns.find((b) => b.customId === 'sonora:np:skip')?.disabled).toBe(true);

    // Expired interaction (Discord error code 10062) does not crash
    expect(isExpiredDiscordInteractionError({ code: 10062 })).toBe(true);
    expect(isExpiredDiscordInteractionError({ code: 40060 })).toBe(true);
    expect(isExpiredDiscordInteractionError({ code: 50001 })).toBe(false);

    const warnMock = vi.fn();
    const expiredClick = createMockButtonCtx({
      customId: 'sonora:np:refresh',
      update: vi.fn(async () => {
        const err = new Error('Unknown interaction') as Error & { code: number };
        err.code = 10062;
        throw err;
      })
    });

    await expect(
      processControlButtonInteraction(expiredClick.ctx, backend, baseConfig, warnMock)
    ).resolves.toBe(true);
    expect(warnMock).toHaveBeenCalled();
  });
});
