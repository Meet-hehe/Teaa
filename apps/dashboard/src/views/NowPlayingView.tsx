import {
  Disc3,
  Heart,
  Infinity as InfinityIcon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  AlertCircle
} from 'lucide-react';
import {
  formatDurationMs,
  type PlaybackCommand,
  type PlaybackSessionState,
  type RepeatMode,
  type Track
} from '@sonora/shared';
import {
  ArtworkFrame,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  StatusPill,
  SurfaceCard
} from '../components/ui.tsx';

function nextRepeat(mode: RepeatMode): RepeatMode {
  if (mode === 'off') return 'queue';
  if (mode === 'queue') return 'track';
  return 'off';
}

export function NowPlayingView({
  session,
  favouriteIds,
  onCommand,
  onToggleFavourite,
  onOpenDiscover
}: {
  session: PlaybackSessionState;
  favouriteIds: Set<string>;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
  onToggleFavourite: (track: Track) => Promise<void>;
  onOpenDiscover: () => void;
}) {
  const track = session.currentTrack;
  const isFavourite = track ? favouriteIds.has(track.id) : false;

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Now Playing"
        title="Shared Playback Deck"
        subtitle={`${session.guildName} · ${session.queue.length} track(s) in queue`}
        action={
          <StatusPill
            status={session.audioEngineConnected ? 'online' : 'offline'}
            label={
              session.audioEngineConnected
                ? 'Lavalink Voice Active'
                : 'Audio Engine Offline'
            }
          />
        }
      />

      {!session.audioEngineConnected && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#FF523B]/30 bg-[#FF523B]/8 px-4 py-3 text-sm text-[#1A191B] dark:text-[#F3F1EC]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF523B]" />
          <p className="text-[#63606A] dark:text-[#9895A0]">
            Queue state, track staging, volume, repeat, and shuffle are live and persisted in SQLite.
            Start Lavalink and the Teaa~ bot runtime to stream live Discord voice audio.
          </p>
        </div>
      )}

      {!track ? (
        <EmptyState
          icon={<Disc3 className="h-5 w-5" />}
          title="Nothing is playing right now"
          description="Stage a direct stream URL or local library track from Discover, or load a saved playlist from your Library."
          action={
            <button
              type="button"
              onClick={onOpenDiscover}
              className="rounded-xl bg-[#FF523B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#E63926] shadow-sm"
            >
              Browse Discover
            </button>
          }
        />
      ) : (
        <SurfaceCard elevated className="p-6 sm:p-10">
          <div className="grid items-center gap-8 lg:grid-cols-[340px_1fr]">
            <div className="flex justify-center">
              <ArtworkFrame src={track.artworkUrl} alt={track.title} size="lg" />
            </div>

            <div className="space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <span className="inline-block rounded-full border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#FF523B] dark:border-[#282835] dark:bg-[#12121A]">
                    {PROVIDER_LABELS[track.provider]}
                  </span>
                  <h2 className="font-editorial mt-3 text-3xl font-medium text-[#1A191B] dark:text-[#F3F1EC] sm:text-5xl">
                    {track.title}
                  </h2>
                  <p className="mt-2 text-lg text-[#63606A] dark:text-[#9895A0]">{track.artist}</p>
                  {track.requesterName && (
                    <div className="mt-2 flex items-center gap-2 text-xs text-[#63606A] dark:text-[#9895A0]">
                      {track.requesterAvatarUrl && (
                        <img
                          src={track.requesterAvatarUrl}
                          alt={track.requesterName}
                          className="h-5 w-5 rounded-full object-cover"
                        />
                      )}
                      <span>
                        Requested by <span className="font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{track.requesterName}</span>
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  aria-label={isFavourite ? 'Remove from favourites' : 'Add to favourites'}
                  onClick={() => void onToggleFavourite(track)}
                  className={`rounded-full border p-3 transition ${
                    isFavourite
                      ? 'border-[#FF523B]/40 bg-[#FF523B]/10 text-[#FF523B]'
                      : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] hover:text-[#FF523B] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#9895A0]'
                  }`}
                >
                  <Heart className={`h-5 w-5 ${isFavourite ? 'fill-current' : ''}`} />
                </button>
              </div>

              {/* Progress / Seek */}
              <div className="space-y-2">
                <input
                  type="range"
                  aria-label="Seek position"
                  min={0}
                  max={Math.max(track.durationMs, 1000)}
                  value={session.positionMs}
                  disabled={track.isStream || track.durationMs === 0}
                  onChange={(e) =>
                    void onCommand({ action: 'seek', positionMs: Number(e.target.value) })
                  }
                  className="w-full accent-[#FF523B] disabled:opacity-40"
                />
                <div className="tabular-nums flex justify-between text-xs font-medium text-[#63606A] dark:text-[#9895A0]">
                  <span>{formatDurationMs(session.positionMs)}</span>
                  <span>{track.isStream ? 'LIVE STREAM' : formatDurationMs(track.durationMs)}</span>
                </div>
              </div>

              {/* Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Toggle shuffle"
                    onClick={() => void onCommand({ action: 'shuffle', enabled: !session.shuffle })}
                    className={`rounded-xl border p-2.5 transition ${
                      session.shuffle
                        ? 'border-[#FF523B]/40 bg-[#FF523B]/10 text-[#FF523B]'
                        : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] hover:bg-[#E8E5DF] hover:text-[#1A191B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]'
                    }`}
                  >
                    <Shuffle className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label="Previous track"
                    onClick={() => void onCommand({ action: 'previous' })}
                    className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-2.5 text-[#1A191B] transition hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#181822] dark:text-[#F3F1EC]"
                  >
                    <SkipBack className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    aria-label={session.status === 'playing' ? 'Pause' : 'Play'}
                    onClick={() => void onCommand({ action: 'toggle_pause' })}
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FF523B] text-white transition hover:bg-[#E63926] shadow-md"
                  >
                    {session.status === 'playing' ? (
                      <Pause className="h-5 w-5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="Skip track"
                    onClick={() => void onCommand({ action: 'skip' })}
                    className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-2.5 text-[#1A191B] transition hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#181822] dark:text-[#F3F1EC]"
                  >
                    <SkipForward className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    aria-label={`Repeat mode: ${session.repeatMode}`}
                    onClick={() =>
                      void onCommand({ action: 'repeat', mode: nextRepeat(session.repeatMode) })
                    }
                    className={`rounded-xl border p-2.5 transition ${
                      session.repeatMode !== 'off'
                        ? 'border-[#FF523B]/40 bg-[#FF523B]/10 text-[#FF523B]'
                        : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] hover:bg-[#E8E5DF] hover:text-[#1A191B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]'
                    }`}
                  >
                    {session.repeatMode === 'track' ? (
                      <Repeat1 className="h-4 w-4" />
                    ) : (
                      <Repeat className="h-4 w-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="Toggle autoplay"
                    title={session.autoplay ? 'Autoplay: On' : 'Autoplay: Off'}
                    onClick={() =>
                      void onCommand({ action: 'autoplay', enabled: !session.autoplay })
                    }
                    className={`rounded-xl border p-2.5 transition ${
                      session.autoplay
                        ? 'border-[#FF523B]/40 bg-[#FF523B]/10 text-[#FF523B]'
                        : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] hover:bg-[#E8E5DF] hover:text-[#1A191B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]'
                    }`}
                  >
                    <InfinityIcon className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label="Replay track"
                    onClick={() => void onCommand({ action: 'replay' })}
                    className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-2.5 text-[#63606A] transition hover:bg-[#E8E5DF] hover:text-[#1A191B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label="Stop playback"
                    onClick={() => void onCommand({ action: 'stop' })}
                    className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-2.5 text-[#63606A] transition hover:bg-red-500/10 hover:text-red-600 dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]"
                  >
                    <Square className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <Volume2 className="h-4 w-4 text-[#63606A] dark:text-[#9895A0]" />
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={150}
                    value={session.volume}
                    onChange={(e) =>
                      void onCommand({ action: 'volume', volume: Number(e.target.value) })
                    }
                    className="w-28 accent-[#FF523B]"
                  />
                  <span className="tabular-nums w-10 text-right text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">
                    {session.volume}%
                  </span>
                </div>
              </div>

              {session.lastError && (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                  {session.lastError}
                </p>
              )}
            </div>
          </div>
        </SurfaceCard>
      )}
    </div>
  );
}
