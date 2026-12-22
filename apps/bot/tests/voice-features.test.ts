import { describe, expect, it, vi } from 'vitest';
import { PlaybackManager } from '@sonora/music-core';
import { parseConfig, type Track } from '@sonora/shared';
import {
  VoiceChannelStatusController,
  formatVoiceChannelStatus,
  type VoiceStatusTransport
} from '../src/voice-status.js';
import { evaluateVoiceUtilityAccess } from '../src/voice-utils.js';

const DEMO_TRACK: Track = {
  id: 'ytm:1',
  provider: 'youtube',
  title: 'After Hours',
  artist: 'The Weeknd',
  durationMs: 361000,
  isStream: false,
  artworkUrl: null,
  sourceUrl: 'https://music.youtube.com/watch?v=1'
};

describe('Live Discord Voice Channel Status & Voice Utility Permissions', () => {
  it('formats active and paused voice statuses and clears when idle or stopped', () => {
    const session = new PlaybackManager({
      defaultGuildId: 'g1',
      defaultGuildName: 'Studio'
    }).getSession('g1');
    session.voice.connected = true;
    session.voice.channelId = 'vc-10';
    session.currentTrack = DEMO_TRACK;
    session.status = 'playing';
    expect(formatVoiceChannelStatus(session)).toBe('♫ After Hours — The Weeknd');

    session.status = 'paused';
    expect(formatVoiceChannelStatus(session)).toBe('⏸ After Hours — The Weeknd');

    session.status = 'idle';
    session.currentTrack = null;
    expect(formatVoiceChannelStatus(session)).toBeNull();
  });

  it('deduplicates REST PUT updates, clears previous channel on move, and does not fake success on 403', async () => {
    const calls: Array<{ channelId: string; status: string | null }> = [];
    let shouldFail = false;

    const transport: VoiceStatusTransport = {
      async putVoiceStatus(channelId, status) {
        if (shouldFail) {
          throw new Error('HTTP 403 Missing Permissions');
        }
        calls.push({ channelId, status });
      },
      hasSetVoiceStatusPermission: () => true
    };

    const warnings: string[] = [];
    const controller = new VoiceChannelStatusController(transport, (m) => warnings.push(m));

    const session = new PlaybackManager({
      defaultGuildId: 'g1',
      defaultGuildName: 'Studio'
    }).getSession('g1');
    session.voice.connected = true;
    session.voice.channelId = 'vc-1';
    session.status = 'playing';
    session.currentTrack = DEMO_TRACK;

    const r1 = await controller.syncSession(session);
    expect(r1.updated).toBe(true);
    expect(calls).toEqual([{ channelId: 'vc-1', status: '♫ After Hours — The Weeknd' }]);

    // Identical state does not repeat API PUT
    const r2 = await controller.syncSession(session);
    expect(r2.attempted).toBe(false);
    expect(calls).toHaveLength(1);

    // Moving channel clears old channel and sets new channel
    session.voice.channelId = 'vc-2';
    const r3 = await controller.syncSession(session);
    expect(r3.updated).toBe(true);
    expect(calls).toEqual([
      { channelId: 'vc-1', status: '♫ After Hours — The Weeknd' },
      { channelId: 'vc-1', status: null },
      { channelId: 'vc-2', status: '♫ After Hours — The Weeknd' }
    ]);

    // Discord API failure is honestly surfaced without updating cache
    shouldFail = true;
    session.status = 'idle';
    session.currentTrack = null;
    const r4 = await controller.syncSession(session);
    expect(r4.attempted).toBe(true);
    expect(r4.updated).toBe(false);
    expect(r4.reason).toContain('403');
    expect(controller.getLastFailureReason()).toContain('403');
    expect(warnings.length).toBe(1);
  });

  it('aborts early without calling REST when bot lacks SetVoiceChannelStatus permission', async () => {
    const putSpy = vi.fn(async () => undefined);
    const controller = new VoiceChannelStatusController(
      {
        putVoiceStatus: putSpy,
        hasSetVoiceStatusPermission: () => false
      },
      () => undefined
    );

    const session = new PlaybackManager({
      defaultGuildId: 'g1',
      defaultGuildName: 'Studio'
    }).getSession('g1');
    session.voice.connected = true;
    session.voice.channelId = 'vc-1';
    session.status = 'playing';
    session.currentTrack = DEMO_TRACK;

    const res = await controller.syncSession(session);
    expect(res.attempted).toBe(false);
    expect(res.updated).toBe(false);
    expect(res.reason).toContain('SetVoiceChannelStatus');
    expect(putSpy).not.toHaveBeenCalled();
  });

  it('enforces SONORA allowlist plus Discord moderator permissions for /vc actions', () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'owner-1',
      ALLOWED_USER_IDS: 'owner-1,friend-1',
      ALLOWED_GUILD_IDS: 'guild-1'
    });

    // Unallowlisted server denied even if caller holds Discord ManageChannels
    expect(
      evaluateVoiceUtilityAccess({
        config,
        userId: 'outsider',
        guildId: 'guild-other',
        userRoleIds: [],
        subcommand: 'ban',
        hasManageChannels: true,
        hasMoveMembers: true,
        hasMuteMembers: true,
        hasDeafenMembers: true
      }).allowed
    ).toBe(false);

    // Public guild member with Discord moderator permissions can execute /vc ban
    expect(
      evaluateVoiceUtilityAccess({
        config,
        userId: 'ordinary-mod',
        guildId: 'guild-1',
        userRoleIds: [],
        subcommand: 'ban',
        hasManageChannels: true,
        hasMoveMembers: true,
        hasMuteMembers: true,
        hasDeafenMembers: true
      }).allowed
    ).toBe(true);

    // Approved friend without ManageChannels + MoveMembers cannot voice-ban
    const noMod = evaluateVoiceUtilityAccess({
      config,
      userId: 'friend-1',
      guildId: 'guild-1',
      userRoleIds: [],
      subcommand: 'ban',
      hasManageChannels: true,
      hasMoveMembers: false,
      hasMuteMembers: false,
      hasDeafenMembers: false
    });
    expect(noMod.allowed).toBe(false);
    expect(noMod.reason).toContain('Manage Channels');

    // Approved moderator with both permissions can voice-ban & unban
    expect(
      evaluateVoiceUtilityAccess({
        config,
        userId: 'friend-1',
        guildId: 'guild-1',
        userRoleIds: [],
        subcommand: 'ban',
        hasManageChannels: true,
        hasMoveMembers: true,
        hasMuteMembers: false,
        hasDeafenMembers: false
      }).allowed
    ).toBe(true);

    // Approved user can view /vc info, /vc members, and /vc bans
    expect(
      evaluateVoiceUtilityAccess({
        config,
        userId: 'friend-1',
        guildId: 'guild-1',
        userRoleIds: [],
        subcommand: 'bans',
        hasManageChannels: false,
        hasMoveMembers: false,
        hasMuteMembers: false,
        hasDeafenMembers: false
      }).allowed
    ).toBe(true);
  });
});
