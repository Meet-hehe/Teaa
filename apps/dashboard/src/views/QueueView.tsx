import { useState } from 'react';
import { ArrowDown, ArrowUp, ListMusic, Play, Shuffle, Trash2 } from 'lucide-react';
import {
  formatDurationMs,
  type PlaybackCommand,
  type PlaybackSessionState
} from '@sonora/shared';
import {
  ArtworkFrame,
  ConfirmDialog,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  SurfaceCard
} from '../components/ui.tsx';

export function QueueView({
  session,
  onCommand,
  onOpenDiscover
}: {
  session: PlaybackSessionState;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
  onOpenDiscover: () => void;
}) {
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const remainingMs = session.queue.reduce((sum, track) => sum + track.durationMs, 0);

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Queue"
        title="Shared Playback Queue"
        subtitle={`${session.queue.length} upcoming track(s) · ${formatDurationMs(remainingMs)} total known duration`}
        action={
          <>
            <button
              type="button"
              disabled={session.queue.length < 2}
              onClick={() => void onCommand({ action: 'shuffle', enabled: true })}
              className="inline-flex items-center gap-2 rounded-xl border border-[#F2F0F4]/12 bg-[#191920] px-4 py-2 text-sm font-medium text-[#F2F0F4] transition hover:bg-[#22222B] disabled:opacity-40"
            >
              <Shuffle className="h-4 w-4 text-[#B9A1D6]" />
              Shuffle
            </button>
            <button
              type="button"
              disabled={session.queue.length === 0}
              onClick={() => setConfirmClearOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-[#F2F0F4]/12 bg-[#191920] px-4 py-2 text-sm font-medium text-[#F2F0F4] transition hover:border-amber-400/40 hover:text-amber-200 disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" />
              Clear Queue
            </button>
          </>
        }
      />

      {session.currentTrack && (
        <SurfaceCard elevated className="p-5">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#B9A1D6]">
            Active Track
          </p>
          <div className="mt-3 flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3.5">
              <ArtworkFrame
                src={session.currentTrack.artworkUrl}
                alt={session.currentTrack.title}
                size="sm"
              />
              <div className="min-w-0">
                <p className="truncate font-medium text-[#F2F0F4]">
                  {session.currentTrack.title}
                </p>
                <p className="truncate text-xs text-[#9895A0]">
                  {session.currentTrack.artist} · {PROVIDER_LABELS[session.currentTrack.provider]}
                </p>
              </div>
            </div>
            <span className="tabular-nums text-xs text-[#9895A0]">
              {session.currentTrack.isStream
                ? 'LIVE'
                : formatDurationMs(session.currentTrack.durationMs)}
            </span>
          </div>
        </SurfaceCard>
      )}

      {session.queue.length === 0 ? (
        <EmptyState
          icon={<ListMusic className="h-5 w-5" />}
          title="No upcoming tracks in queue"
          description="Add tracks from Discover or load one of your saved Library playlists. Queue snapshots persist across restarts."
          action={
            <button
              type="button"
              onClick={onOpenDiscover}
              className="rounded-xl bg-[#B9A1D6] px-4 py-2 text-sm font-semibold text-[#0B0B0E] transition hover:bg-[#CDB8E8]"
            >
              Add Tracks
            </button>
          }
        />
      ) : (
        <div className="divide-y divide-[#F2F0F4]/8 overflow-hidden rounded-xl border border-[#F2F0F4]/8 bg-[#121218]">
          {session.queue.map((track, idx) => (
            <div
              key={`${track.id}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[#191920]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <span className="tabular-nums w-6 text-xs text-[#9895A0]">{idx + 1}</span>
                <ArtworkFrame src={track.artworkUrl} alt={track.title} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#F2F0F4]">{track.title}</p>
                  <p className="truncate text-xs text-[#9895A0]">
                    {track.artist} · {PROVIDER_LABELS[track.provider]}
                    {track.requesterName ? ` · Requested by ${track.requesterName}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="tabular-nums mr-3 text-xs text-[#9895A0]">
                  {track.isStream ? 'Stream' : formatDurationMs(track.durationMs)}
                </span>
                <button
                  type="button"
                  aria-label="Jump to track"
                  onClick={() => void onCommand({ action: 'jump', index: idx })}
                  className="rounded-lg p-2 text-[#9895A0] transition hover:bg-[#22222B] hover:text-[#B9A1D6]"
                >
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Move track up"
                  disabled={idx === 0}
                  onClick={() =>
                    void onCommand({ action: 'move', fromIndex: idx, toIndex: idx - 1 })
                  }
                  className="rounded-lg p-2 text-[#9895A0] transition hover:bg-[#22222B] hover:text-[#F2F0F4] disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Move track down"
                  disabled={idx === session.queue.length - 1}
                  onClick={() =>
                    void onCommand({ action: 'move', fromIndex: idx, toIndex: idx + 1 })
                  }
                  className="rounded-lg p-2 text-[#9895A0] transition hover:bg-[#22222B] hover:text-[#F2F0F4] disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Remove track"
                  onClick={() => void onCommand({ action: 'remove', index: idx })}
                  className="rounded-lg p-2 text-[#9895A0] transition hover:bg-[#22222B] hover:text-amber-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {session.history.length > 0 && (
        <SurfaceCard className="p-5">
          <h2 className="text-xs font-medium uppercase tracking-[0.18em] text-[#B9A1D6]">
            Session History ({session.history.length})
          </h2>
          <ul className="mt-3 divide-y divide-[#F2F0F4]/6">
            {session.history.slice(0, 8).map((item, idx) => (
              <li key={`${item.id}-hist-${idx}`} className="flex items-center justify-between py-2 text-sm">
                <span className="truncate text-[#F2F0F4]">{item.title}</span>
                <span className="ml-4 shrink-0 text-xs text-[#9895A0]">{item.artist}</span>
              </li>
            ))}
          </ul>
        </SurfaceCard>
      )}

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear upcoming queue?"
        description="This removes all upcoming tracks from the shared queue. The active track will remain loaded."
        confirmLabel="Clear Queue"
        onConfirm={() => {
          setConfirmClearOpen(false);
          void onCommand({ action: 'clear' });
        }}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}
