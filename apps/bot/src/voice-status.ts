import { PermissionFlagsBits, Routes } from 'discord.js';
import type { PlaybackSessionState } from '@sonora/shared';

export interface VoiceStatusUpdateResult {
  attempted: boolean;
  updated: boolean;
  channelId: string | null;
  status: string | null;
  reason?: string;
}

export interface VoiceStatusTransport {
  putVoiceStatus(channelId: string, status: string | null): Promise<void>;
  hasSetVoiceStatusPermission?(guildId: string, channelId: string): boolean | null;
}

const MAX_DISCORD_VOICE_STATUS_LEN = 120;

export function formatVoiceChannelStatus(session: PlaybackSessionState): string | null {
  const track = session.currentTrack;
  if (!track || !session.voice.connected || !session.voice.channelId) {
    return null;
  }

  let raw: string | null = null;
  if (session.status === 'playing') {
    raw = `♫ ${track.title} — ${track.artist}`;
  } else if (session.status === 'paused') {
    raw = `⏸ ${track.title} — ${track.artist}`;
  } else {
    return null;
  }

  const normalized = raw.replace(/[\r\n]+/g, ' ').trim();
  if (normalized.length <= MAX_DISCORD_VOICE_STATUS_LEN) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_DISCORD_VOICE_STATUS_LEN - 1)}…`;
}

/**
 * Synchronizes Discord's native Voice Channel Status (`PUT /channels/{id}/voice-status`)
 * with real SONORA playback state, deduplicating identical updates and reporting REST
 * permission/availability failures honestly without ever faking success.
 */
export class VoiceChannelStatusController {
  private readonly lastStatusByChannel = new Map<string, string | null>();
  private readonly activeChannelByGuild = new Map<string, string>();
  private lastKnownFailureReason: string | null = null;

  constructor(
    private readonly transport: VoiceStatusTransport,
    private readonly logWarn: (msg: string) => void
  ) {}

  getLastFailureReason(): string | null {
    return this.lastKnownFailureReason;
  }

  getCachedStatus(channelId: string): string | null | undefined {
    return this.lastStatusByChannel.get(channelId);
  }

  async syncSession(session: PlaybackSessionState): Promise<VoiceStatusUpdateResult> {
    const previousChannelId = this.activeChannelByGuild.get(session.guildId) ?? null;
    const targetChannelId =
      session.voice.connected && session.voice.channelId ? session.voice.channelId : null;

    if (previousChannelId && previousChannelId !== targetChannelId) {
      await this.applyChannelStatus(session.guildId, previousChannelId, null);
      this.activeChannelByGuild.delete(session.guildId);
    }

    if (!targetChannelId) {
      if (previousChannelId) {
        return {
          attempted: true,
          updated: this.lastStatusByChannel.get(previousChannelId) === null,
          channelId: previousChannelId,
          status: null
        };
      }
      return {
        attempted: false,
        updated: false,
        channelId: null,
        status: null
      };
    }

    this.activeChannelByGuild.set(session.guildId, targetChannelId);
    const nextStatus = formatVoiceChannelStatus(session);
    return this.applyChannelStatus(session.guildId, targetChannelId, nextStatus);
  }

  async clearGuildChannel(guildId: string, explicitChannelId?: string | null): Promise<VoiceStatusUpdateResult> {
    const channelId = explicitChannelId ?? this.activeChannelByGuild.get(guildId) ?? null;
    if (!channelId) {
      return { attempted: false, updated: false, channelId: null, status: null };
    }
    this.activeChannelByGuild.delete(guildId);
    return this.applyChannelStatus(guildId, channelId, null);
  }

  private async applyChannelStatus(
    guildId: string,
    channelId: string,
    status: string | null
  ): Promise<VoiceStatusUpdateResult> {
    if (
      this.lastStatusByChannel.has(channelId) &&
      this.lastStatusByChannel.get(channelId) === status
    ) {
      return {
        attempted: false,
        updated: false,
        channelId,
        status,
        reason: 'unchanged'
      };
    }

    const canSet = this.transport.hasSetVoiceStatusPermission?.(guildId, channelId);
    if (canSet === false) {
      const reason =
        'Bot lacks Discord SetVoiceChannelStatus permission on that voice channel.';
      if (this.lastKnownFailureReason !== reason) {
        this.lastKnownFailureReason = reason;
        this.logWarn(`[voice-status] ${reason}`);
      }
      return {
        attempted: false,
        updated: false,
        channelId,
        status,
        reason
      };
    }

    try {
      await this.transport.putVoiceStatus(channelId, status);
      this.lastStatusByChannel.set(channelId, status);
      this.lastKnownFailureReason = null;
      return {
        attempted: true,
        updated: true,
        channelId,
        status
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (this.lastKnownFailureReason !== msg) {
        this.lastKnownFailureReason = msg;
        this.logWarn(`[voice-status] Failed to update channel ${channelId}: ${msg}`);
      }
      return {
        attempted: true,
        updated: false,
        channelId,
        status,
        reason: msg
      };
    }
  }
}

export function createDiscordRestVoiceStatusTransport(client: {
  rest: { put: (route: `/${string}`, options: { body: unknown }) => Promise<unknown> };
  guilds: {
    cache: {
      get: (id: string) =>
        | {
            members: { me?: { id: string } | null };
            channels: {
              cache: {
                get: (channelId: string) =>
                  | { permissionsFor?: (memberId: string) => { has: (bit: bigint) => boolean } | null }
                  | undefined;
              };
            };
          }
        | undefined;
    };
  };
}): VoiceStatusTransport {
  return {
    async putVoiceStatus(channelId, status) {
      await client.rest.put(Routes.channelVoiceStatus(channelId), {
        body: { status }
      });
    },
    hasSetVoiceStatusPermission(guildId, channelId) {
      const guild = client.guilds.cache.get(guildId);
      const me = guild?.members.me;
      const channel = guild?.channels.cache.get(channelId);
      if (!guild || !me || !channel?.permissionsFor) return null;
      const perms = channel.permissionsFor(me.id);
      if (!perms) return null;
      return perms.has(PermissionFlagsBits.SetVoiceChannelStatus);
    }
  };
}
