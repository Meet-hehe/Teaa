import { useState, type FormEvent } from 'react';
import { Heart, ListPlus, Play, Search, CornerDownRight } from 'lucide-react';
import {
  formatDurationMs,
  type PlaybackCommand,
  type ProviderStatus,
  type Track
} from '@sonora/shared';
import { sonoraApi, type SearchResponse } from '../lib/api.ts';
import {
  ArtworkFrame,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  StatusPill,
  SurfaceCard
} from '../components/ui.tsx';

export function DiscoverView({
  providers,
  favouriteIds,
  onCommand,
  onToggleFavourite,
  onToast
}: {
  providers: ProviderStatus[];
  favouriteIds: Set<string>;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
  onToggleFavourite: (track: Track) => Promise<void>;
  onToast: (tone: 'info' | 'success' | 'error', message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const ytmProvider = providers.find((p) => p.id === 'youtube') ?? providers[0];

  async function runSearch(event: FormEvent) {
    event.preventDefault();
    setSearching(true);
    try {
      const response = await sonoraApi.searchDiscover(query, 'youtube');
      setResults(response);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Discover"
        title="YouTube Music Search"
        subtitle="Search songs, artists, or paste a YouTube Music link directly into the shared Discord queue."
        action={
          ytmProvider ? (
            <StatusPill
              status={ytmProvider.available ? 'online' : 'offline'}
              label={ytmProvider.available ? 'YouTube Music Active' : 'YouTube Music Offline'}
            />
          ) : undefined
        }
      />

      {/* Search Form */}
      <SurfaceCard elevated className="p-5">
        <form onSubmit={runSearch} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9895A0]" />
            <input
              id="discover-search-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any song or artist on YouTube Music (e.g. after hours by the weeknd)..."
              className="w-full rounded-xl border border-[#F2F0F4]/12 bg-[#121218] py-3 pl-10 pr-4 text-sm text-[#F2F0F4] placeholder-[#9895A0]/65 focus:border-[#B9A1D6] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="rounded-xl bg-[#B9A1D6] px-6 py-3 text-sm font-semibold text-[#0B0B0E] transition hover:bg-[#CDB8E8] disabled:opacity-50"
          >
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>
      </SurfaceCard>

      {/* Search Results */}
      {results && (
        <div className="space-y-4">
          <h2 className="text-xs font-medium uppercase tracking-[0.18em] text-[#B9A1D6]">
            Results ({results.tracks.length})
          </h2>

          {results.tracks.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="No matching tracks returned"
              description={
                results.providerResults.find((item) => item.message)?.message ||
                'Try another song title, artist name, or YouTube Music link.'
              }
            />
          ) : (
            <div className="divide-y divide-[#F2F0F4]/8 overflow-hidden rounded-xl border border-[#F2F0F4]/8 bg-[#121218]">
              {results.tracks.map((track) => {
                const fav = favouriteIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition hover:bg-[#191920]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <ArtworkFrame src={track.artworkUrl} alt={track.title} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#F2F0F4]">{track.title}</p>
                        <p className="truncate text-xs text-[#9895A0]">
                          {track.artist} · {PROVIDER_LABELS[track.provider]} ·{' '}
                          <span className="tabular-nums">
                            {track.isStream ? 'Stream' : formatDurationMs(track.durationMs)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void onCommand({ action: 'enqueue', track })}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-semibold text-[#0B0B0E] transition hover:bg-[#CDB8E8]"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Enqueue
                      </button>
                      <button
                        type="button"
                        onClick={() => void onCommand({ action: 'play_next', track })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#F2F0F4]/12 px-3 py-1.5 text-xs font-medium text-[#F2F0F4] transition hover:bg-[#22222B]"
                      >
                        <CornerDownRight className="h-3.5 w-3.5" />
                        Play Next
                      </button>
                      <button
                        type="button"
                        aria-label="Toggle favourite"
                        onClick={() => void onToggleFavourite(track)}
                        className={`rounded-lg border p-2 transition ${
                          fav
                            ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#B9A1D6]'
                            : 'border-[#F2F0F4]/10 text-[#9895A0] hover:text-[#F2F0F4]'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${fav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Honest Provider Status Matrix */}
      <div className="space-y-4">
        <h2 className="text-xs font-medium uppercase tracking-[0.18em] text-[#B9A1D6]">
          Provider Availability
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {providers.map((provider) => (
            <SurfaceCard key={provider.id} className="flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#F2F0F4]">{provider.name}</h3>
                  <StatusPill
                    status={provider.available ? 'online' : 'not_configured'}
                    label={provider.available ? 'Available' : 'Unavailable'}
                  />
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-[#9895A0]">{provider.reason}</p>
              </div>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {provider.capabilities.map((cap) => (
                  <span
                    key={cap}
                    className="rounded-md bg-[#191920] px-2 py-0.5 text-[11px] text-[#9895A0]"
                  >
                    {cap}
                  </span>
                ))}
              </div>
            </SurfaceCard>
          ))}
        </div>
      </div>

      {/* Quick Stream Helper Note */}
      <SurfaceCard className="flex items-center gap-3 p-4 text-xs text-[#9895A0]">
        <ListPlus className="h-4 w-4 shrink-0 text-[#B9A1D6]" />
        <span>
          Tip: Paste any public <code className="text-[#CDB8E8]">https://</code> audio stream URL
          above (for example an internet radio stream or hosted MP3/OGG) and click Search to
          validate and enqueue it into the shared queue immediately.
        </span>
      </SurfaceCard>
    </div>
  );
}
