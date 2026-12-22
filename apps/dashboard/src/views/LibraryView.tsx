import { useEffect, useState, type FormEvent } from 'react';
import { Heart, History, ListMusic, Play, Plus, Trash2 } from 'lucide-react';
import {
  formatDurationMs,
  type ListeningHistoryItem,
  type PlaybackCommand,
  type PlaybackSessionState,
  type Playlist,
  type PlaylistWithTracks,
  type Track
} from '@sonora/shared';
import { sonoraApi } from '../lib/api.ts';
import {
  ConfirmDialog,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  SurfaceCard
} from '../components/ui.tsx';

export function LibraryView({
  session,
  favourites,
  onCommand,
  onToggleFavourite,
  onRefreshFavourites,
  onToast
}: {
  session: PlaybackSessionState;
  favourites: Track[];
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
  onToggleFavourite: (track: Track) => Promise<void>;
  onRefreshFavourites: () => Promise<void>;
  onToast: (tone: 'info' | 'success' | 'error', message: string) => void;
}) {
  const [tab, setTab] = useState<'playlists' | 'favourites' | 'history'>('playlists');
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<PlaylistWithTracks | null>(null);
  const [history, setHistory] = useState<ListeningHistoryItem[]>([]);
  const [newName, setNewName] = useState('');
  const [newScope, setNewScope] = useState<'personal' | 'server'>('personal');
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);

  async function refreshPlaylists() {
    const res = await sonoraApi.listPlaylists();
    setPlaylists(res.playlists);
  }

  async function refreshHistory() {
    const res = await sonoraApi.listHistory();
    setHistory(res.items);
  }

  useEffect(() => {
    void refreshPlaylists();
    void refreshHistory();
    void onRefreshFavourites();
  }, []);

  async function handleCreatePlaylist(event: FormEvent) {
    event.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await sonoraApi.createPlaylist({
        name: newName.trim(),
        description: '',
        scope: newScope,
        guildId: newScope === 'server' ? session.guildId : undefined
      });
      setNewName('');
      await refreshPlaylists();
      const full = await sonoraApi.getPlaylist(created.id);
      setSelectedPlaylist(full);
      onToast('success', `Playlist "${created.name}" created.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create playlist.');
    }
  }

  async function handleSelectPlaylist(id: string) {
    const full = await sonoraApi.getPlaylist(id);
    setSelectedPlaylist(full);
  }

  async function handleAddCurrentTrack(playlistId: string) {
    if (!session.currentTrack) return;
    const updated = await sonoraApi.addTrackToPlaylist(playlistId, session.currentTrack);
    setSelectedPlaylist(updated);
    await refreshPlaylists();
    onToast('success', `Added "${session.currentTrack.title}" to playlist.`);
  }

  async function handleLoadPlaylist(playlistId: string) {
    await sonoraApi.loadPlaylist(playlistId);
    onToast('success', 'Playlist tracks added to the shared queue.');
  }

  async function handleDeletePlaylist(playlist: Playlist) {
    await sonoraApi.deletePlaylist(playlist.id);
    if (selectedPlaylist?.id === playlist.id) {
      setSelectedPlaylist(null);
    }
    setDeleteTarget(null);
    await refreshPlaylists();
    onToast('info', `Deleted playlist "${playlist.name}".`);
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Library"
        title="Playlists, Favourites & History"
        subtitle="SQLite-backed personal and server collections shared across Discord and web."
      />

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'playlists', label: `Playlists (${playlists.length})`, icon: ListMusic },
            { id: 'favourites', label: `Favourites (${favourites.length})`, icon: Heart },
            { id: 'history', label: `History (${history.length})`, icon: History }
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition ${
                active
                  ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-[#F2F0F4]/10 bg-[#121218] text-[#9895A0] hover:text-[#F2F0F4]'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'playlists' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4">
            <SurfaceCard elevated className="p-5">
              <h2 className="text-sm font-semibold text-[#F2F0F4]">Create Playlist</h2>
              <form onSubmit={handleCreatePlaylist} className="mt-3 space-y-3">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Playlist title"
                  className="w-full rounded-xl border border-[#F2F0F4]/12 bg-[#121218] px-3.5 py-2.5 text-sm text-[#F2F0F4] placeholder-[#9895A0]/60 focus:border-[#B9A1D6] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={newScope}
                    onChange={(e) => setNewScope(e.target.value as 'personal' | 'server')}
                    className="rounded-xl border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
                  >
                    <option value="personal">Personal</option>
                    <option value="server">Shared Server</option>
                  </select>
                  <button
                    type="submit"
                    disabled={!newName.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] transition hover:bg-[#CDB8E8] disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create
                  </button>
                </div>
              </form>
            </SurfaceCard>

            <SurfaceCard className="divide-y divide-[#F2F0F4]/6">
              {playlists.length === 0 ? (
                <p className="p-5 text-sm text-[#9895A0]">No playlists saved yet.</p>
              ) : (
                playlists.map((pl) => (
                  <div
                    key={pl.id}
                    className={`flex items-center justify-between px-4 py-3 transition ${
                      selectedPlaylist?.id === pl.id ? 'bg-[#191920]' : 'hover:bg-[#191920]/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectPlaylist(pl.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-medium text-[#F2F0F4]">{pl.name}</p>
                      <p className="text-xs text-[#9895A0]">
                        {pl.scope} · {pl.trackCount} track(s)
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${pl.name}`}
                      onClick={() => setDeleteTarget(pl)}
                      className="rounded-lg p-1.5 text-[#9895A0] hover:text-amber-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </SurfaceCard>
          </div>

          <div className="lg:col-span-2">
            {!selectedPlaylist ? (
              <EmptyState
                icon={<ListMusic className="h-5 w-5" />}
                title="Select or create a playlist"
                description="Inspect tracks, load an entire playlist into the shared queue, or save the active track."
              />
            ) : (
              <SurfaceCard elevated className="p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F2F0F4]/8 pb-4">
                  <div>
                    <h3 className="font-editorial text-3xl text-[#F2F0F4]">
                      {selectedPlaylist.name}
                    </h3>
                    <p className="text-xs text-[#9895A0]">
                      {selectedPlaylist.scope} playlist · {selectedPlaylist.tracks.length} track(s)
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {session.currentTrack && (
                      <button
                        type="button"
                        onClick={() => void handleAddCurrentTrack(selectedPlaylist.id)}
                        className="rounded-xl border border-[#F2F0F4]/12 px-3.5 py-2 text-xs font-medium text-[#F2F0F4] hover:bg-[#22222B]"
                      >
                        + Add Active Track
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedPlaylist.tracks.length === 0}
                      onClick={() => void handleLoadPlaylist(selectedPlaylist.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Load Into Queue
                    </button>
                  </div>
                </div>

                {selectedPlaylist.tracks.length === 0 ? (
                  <p className="mt-6 text-sm text-[#9895A0]">
                    This playlist is empty. Stage a track in Now Playing and click "+ Add Active Track".
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-[#F2F0F4]/6">
                    {selectedPlaylist.tracks.map((track, idx) => (
                      <li
                        key={`${track.id}-${idx}`}
                        className="flex items-center justify-between py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#F2F0F4]">{track.title}</p>
                          <p className="text-xs text-[#9895A0]">
                            {track.artist} · {PROVIDER_LABELS[track.provider]}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onCommand({ action: 'enqueue', track })}
                          className="rounded-lg border border-[#F2F0F4]/12 px-3 py-1 text-xs text-[#F2F0F4] hover:bg-[#22222B]"
                        >
                          Enqueue
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </SurfaceCard>
            )}
          </div>
        </div>
      )}

      {tab === 'favourites' && (
        <SurfaceCard className="divide-y divide-[#F2F0F4]/6">
          {favourites.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Heart className="h-5 w-5" />}
                title="No favourites saved"
                description="Mark any track from Now Playing or Discover as a favourite for quick access."
              />
            </div>
          ) : (
            favourites.map((track) => (
              <div key={track.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#F2F0F4]">{track.title}</p>
                  <p className="text-xs text-[#9895A0]">
                    {track.artist} · {PROVIDER_LABELS[track.provider]}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onCommand({ action: 'enqueue', track })}
                    className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8]"
                  >
                    Enqueue
                  </button>
                  <button
                    type="button"
                    aria-label="Remove favourite"
                    onClick={() => void onToggleFavourite(track)}
                    className="rounded-lg border border-[#F2F0F4]/10 p-1.5 text-[#B9A1D6] hover:bg-[#22222B]"
                  >
                    <Heart className="h-3.5 w-3.5 fill-current" />
                  </button>
                </div>
              </div>
            ))
          )}
        </SurfaceCard>
      )}

      {tab === 'history' && (
        <SurfaceCard className="divide-y divide-[#F2F0F4]/6">
          {history.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<History className="h-5 w-5" />}
                title="No listening history yet"
                description="Tracks queued or started in Teaa~ are logged chronologically here."
              />
            </div>
          ) : (
            history.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#F2F0F4]">{item.title}</p>
                  <p className="text-xs text-[#9895A0]">
                    {item.artist} · {PROVIDER_LABELS[item.provider]}
                  </p>
                </div>
                <span className="tabular-nums text-xs text-[#9895A0]">
                  {item.durationMs > 0 ? formatDurationMs(item.durationMs) : 'Stream'} ·{' '}
                  {new Date(item.playedAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </SurfaceCard>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete playlist?"
        description={`"${deleteTarget?.name}" and its saved track order will be permanently removed from SQLite.`}
        confirmLabel="Delete Playlist"
        onConfirm={() => deleteTarget && void handleDeletePlaylist(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
