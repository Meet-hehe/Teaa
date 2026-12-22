import { ActivityType, type Client, type PresenceStatusData } from 'discord.js';
import type { PlaybackSessionState } from '@sonora/shared';

export const IDLE_PRESENCE_TEXT = 'your favourite songs';
export const CONNECTING_PRESENCE_TEXT = 'Connecting audio engine…';
const MAX_ACTIVITY_LEN = 128;

export interface DesiredPresence {
  status: PresenceStatusData;
  activityName: string;
  activityType: ActivityType.Listening;
}

export function truncateActivity(text: string): string {
  const normalized = text.replace(/[\r\n]+/g, ' ').trim();
  if (normalized.length <= MAX_ACTIVITY_LEN) return normalized;
  return `${normalized.slice(0, MAX_ACTIVITY_LEN - 1)}…`;
}

/**
 * Deterministically picks Teaa~'s global Discord presence from all guild playback sessions.
 * Priority: most recently updated `playing` track -> most recently updated `paused` track ->
 * `Connecting audio engine…` (if connecting) -> `your favourite songs`.
 */
export function selectGlobalPresenceState(
  sessions: Iterable<PlaybackSessionState>,
  options: { connecting?: boolean; idleText?: string } = {}
): DesiredPresence {
  const active: PlaybackSessionState[] = [];
  for (const s of sessions) {
    if (!s.currentTrack) continue;
    if (!s.voice.connected && s.status !== 'playing' && s.status !== 'paused') continue;
    if (s.status === 'playing' || s.status === 'paused') {
      active.push(s);
    }
  }

  active.sort((a, b) => {
    const rankA = a.status === 'playing' ? 0 : 1;
    const rankB = b.status === 'playing' ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;

    const timeA = Date.parse(a.updatedAt) || 0;
    const timeB = Date.parse(b.updatedAt) || 0;
    if (timeA !== timeB) return timeB - timeA;

    return a.guildId.localeCompare(b.guildId);
  });

  const winner = active[0];
  if (winner?.currentTrack) {
    const isPaused = winner.status === 'paused';
    const track = winner.currentTrack;
    const hasArtist = Boolean(track.artist) && track.artist !== 'Unknown Artist';
    const baseTitle = hasArtist ? `${track.title} — ${track.artist}` : track.title;
    const formattedTitle = isPaused ? `(Paused) ${baseTitle}` : baseTitle;

    return {
      status: isPaused ? 'idle' : 'online',
      activityName: truncateActivity(formattedTitle),
      activityType: ActivityType.Listening
    };
  }

  if (options.connecting) {
    return {
      status: 'idle',
      activityName: CONNECTING_PRESENCE_TEXT,
      activityType: ActivityType.Listening
    };
  }

  return {
    status: 'online',
    activityName: options.idleText ?? IDLE_PRESENCE_TEXT,
    activityType: ActivityType.Listening
  };
}

/**
 * Applies deduplicated Discord gateway presence updates across guild playback transitions.
 */
export class DiscordPresenceController {
  private lastSignature: string | null = null;

  constructor(private readonly client: Pick<Client, 'user'>) {}

  getLastSignature(): string | null {
    return this.lastSignature;
  }

  update(
    sessions: Iterable<PlaybackSessionState>,
    options: { connecting?: boolean; idleText?: string } = {}
  ): DesiredPresence {
    const desired = selectGlobalPresenceState(sessions, options);
    const signature = `${desired.status}|${desired.activityType}|${desired.activityName}`;
    if (signature === this.lastSignature) {
      return desired;
    }

    if (this.client.user) {
      this.client.user.setPresence({
        status: desired.status,
        activities: [
          {
            name: desired.activityName,
            type: desired.activityType
          }
        ]
      });
      this.lastSignature = signature;
    }

    return desired;
  }
}
