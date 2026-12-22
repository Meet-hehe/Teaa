import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  Maximize2
} from 'lucide-react';
import { formatDurationMs, type PlaybackCommand, type PlaybackSessionState } from '@sonora/shared';
import { ArtworkFrame, PROVIDER_LABELS } from './ui.tsx';

export function MiniPlayer({
  session,
  onCommand,
  onOpenNowPlaying
}: {
  session: PlaybackSessionState;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
  onOpenNowPlaying: () => void;
}) {
  const track = session.currentTrack;

  return (
    <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E5E2DC] bg-white/95 px-4 py-3 backdrop-blur-md dark:border-[#282835] dark:bg-[#12121A]/95 lg:left-64 shadow-lg">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
        <button
          type="button"
          onClick={onOpenNowPlaying}
          className="flex min-w-0 flex-1 items-center gap-3 text-left transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[#FF523B]"
        >
          <ArtworkFrame src={track?.artworkUrl} alt={track?.title || 'No active track'} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
              {track ? track.title : 'No active track queued'}
            </p>
            <p className="truncate text-xs text-[#63606A] dark:text-[#9895A0]">
              {track
                ? `${track.artist} · ${PROVIDER_LABELS[track.provider]}`
                : 'Select a track from Discover or Library'}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous track"
            disabled={!track && session.history.length === 0}
            onClick={() => void onCommand({ action: 'previous' })}
            className="rounded-xl p-2 text-[#63606A] transition hover:bg-[#F3F1EC] hover:text-[#1A191B] dark:text-[#9895A0] dark:hover:bg-[#20202B] dark:hover:text-[#F3F1EC] disabled:opacity-35"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={session.status === 'playing' ? 'Pause' : 'Play or resume'}
            disabled={!track}
            onClick={() => void onCommand({ action: 'toggle_pause' })}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FF523B] text-white transition hover:bg-[#E63926] shadow-sm disabled:opacity-35"
          >
            {session.status === 'playing' ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            aria-label="Skip track"
            disabled={!track && session.queue.length === 0}
            onClick={() => void onCommand({ action: 'skip' })}
            className="rounded-xl p-2 text-[#63606A] transition hover:bg-[#F3F1EC] hover:text-[#1A191B] dark:text-[#9895A0] dark:hover:bg-[#20202B] dark:hover:text-[#F3F1EC] disabled:opacity-35"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>

        <div className="hidden items-center gap-4 sm:flex">
          <span className="tabular-nums text-xs font-medium text-[#63606A] dark:text-[#9895A0]">
            {formatDurationMs(session.positionMs)} /{' '}
            {track ? (track.isStream ? 'LIVE' : formatDurationMs(track.durationMs)) : '0:00'}
          </span>
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-[#63606A] dark:text-[#9895A0]" />
            <input
              type="range"
              aria-label="Playback volume"
              min={0}
              max={150}
              value={session.volume}
              onChange={(e) => void onCommand({ action: 'volume', volume: Number(e.target.value) })}
              className="w-20 accent-[#FF523B]"
            />
          </div>
          <button
            type="button"
            aria-label="Expand Now Playing"
            onClick={onOpenNowPlaying}
            className="rounded-xl p-2 text-[#63606A] transition hover:bg-[#F3F1EC] hover:text-[#1A191B] dark:text-[#9895A0] dark:hover:bg-[#20202B] dark:hover:text-[#F3F1EC]"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </footer>
  );
}
