import {
  Activity,
  Database,
  Disc3,
  Heart,
  ListMusic,
  Play,
  Radio,
  Server,
  ShieldCheck,
  HardDriveDownload
} from 'lucide-react';
import { formatDurationMs, type PlaybackSessionState } from '@sonora/shared';
import type { OverviewResponse } from '../lib/api.ts';
import {
  ArtworkFrame,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  StatusPill,
  SurfaceCard
} from '../components/ui.tsx';

export type NavDestination =
  | 'overview'
  | 'now_playing'
  | 'discover'
  | 'queue'
  | 'library'
  | 'rooms'
  | 'bot_control'
  | 'admin_management'
  | 'command_management'
  | 'moderation'
  | 'music'
  | 'servers'
  | 'automations'
  | 'community'
  | 'server_logs'
  | 'profile_watcher'
  | 'analytics'
  | 'token_economy'
  | 'settings';

export function OverviewView({
  overview,
  session,
  onNavigate,
  onBackup
}: {
  overview: OverviewResponse;
  session: PlaybackSessionState;
  onNavigate: (dest: NavDestination) => void;
  onBackup: () => Promise<void>;
}) {
  const { health, counts, recentHistory, recentActivity } = overview;

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Overview"
        title="Private Listening Studio"
        subtitle="Synchronized Discord &amp; Web Music Playback"
        action={
          <>
            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="rounded-xl bg-[#FF523B] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#E63926]"
            >
              Discover &amp; Enqueue
            </button>
            <button
              type="button"
              onClick={() => void onBackup()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5E2DC] bg-white px-4 py-2 text-sm font-semibold text-[#1A191B] transition hover:bg-[#F3F1EC] dark:border-[#282835] dark:bg-[#181822] dark:text-[#F3F1EC] dark:hover:bg-[#20202B]"
            >
              <HardDriveDownload className="h-4 w-4 text-[#FF523B]" />
              Backup DB
            </button>
          </>
        }
      />

      {/* System & Audio Engine Health Row */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0]">
              Discord Bot
            </span>
            <Radio className="h-4 w-4 text-[#FF523B]" />
          </div>
          <div className="mt-3">
            <StatusPill
              status={health.discord.status}
              label={
                health.discord.status === 'online'
                  ? 'Connected'
                  : health.discord.status === 'offline'
                    ? 'Offline'
                    : 'Not Configured'
              }
            />
          </div>
          <p className="mt-2.5 text-xs text-[#63606A] dark:text-[#9895A0]">
            {health.discord.status === 'online'
              ? 'Discord client connected across allowlisted servers.'
              : health.discord.configured
                ? 'Credentials configured; start apps/bot to bring Discord online.'
                : 'Add DISCORD_TOKEN & DISCORD_CLIENT_ID in .env.'}
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0]">
              Lavalink Audio
            </span>
            <Activity className="h-4 w-4 text-[#FF523B]" />
          </div>
          <div className="mt-3">
            <StatusPill
              status={health.lavalink.status}
              label={
                health.lavalink.status === 'online'
                  ? 'Audio Ready'
                  : health.lavalink.status === 'offline'
                    ? 'Offline'
                    : 'Not Configured'
              }
            />
          </div>
          <p className="mt-2.5 text-xs text-[#63606A] dark:text-[#9895A0]">
            {health.lavalink.status === 'online'
              ? 'Lavalink v4 connected with YouTube Music playback enabled.'
              : health.lavalink.configured
                ? 'Configured; start Lavalink (.\\scripts\\lavalink.ps1) to stream audio.'
                : 'Configure LAVALINK_PASSWORD & start Lavalink server.'}
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0]">
              Host Lease
            </span>
            <ShieldCheck className="h-4 w-4 text-[#FF523B]" />
          </div>
          <div className="mt-3">
            <StatusPill
              status={health.host.leaseActive ? 'active' : 'offline'}
              label={health.host.leaseActive ? 'Exclusive Lock Held' : 'Lease Inactive'}
            />
          </div>
          <p className="mt-2.5 text-xs text-[#63606A] dark:text-[#9895A0]">
            Single-host safeguard active for <span className="font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{health.host.currentHostId}</span>.
          </p>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0]">
              SQLite Store
            </span>
            <Database className="h-4 w-4 text-[#FF523B]" />
          </div>
          <div className="mt-3">
            <StatusPill
              status={health.database.connected ? 'online' : 'offline'}
              label={`Migration v${health.database.migrationVersion}`}
            />
          </div>
          <p className="mt-2.5 text-xs text-[#63606A] dark:text-[#9895A0]">
            WAL durability active in <span className="font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{health.database.path}</span>.
          </p>
        </SurfaceCard>
      </div>

      {/* Active Session + Real Statistics */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SurfaceCard elevated className="p-6 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF523B]">
              Shared Playback Session
            </h2>
            <span className="text-xs font-medium text-[#63606A] dark:text-[#9895A0]">{session.guildName}</span>
          </div>

          {session.currentTrack ? (
            <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-center">
              <ArtworkFrame
                src={session.currentTrack.artworkUrl}
                alt={session.currentTrack.title}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <p className="font-editorial text-2xl font-medium text-[#1A191B] dark:text-[#F3F1EC]">
                  {session.currentTrack.title}
                </p>
                <p className="mt-0.5 text-sm text-[#63606A] dark:text-[#9895A0]">
                  {session.currentTrack.artist} · {PROVIDER_LABELS[session.currentTrack.provider]}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[#63606A] dark:text-[#9895A0]">
                  <span className="tabular-nums">
                    Queue: {session.queue.length} upcoming
                  </span>
                  <span>·</span>
                  <span>Volume: {session.volume}%</span>
                  <span>·</span>
                  <span>
                    Voice: {session.voice.connected ? 'Connected' : 'Disconnected'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('now_playing')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#FF523B]/10 border border-[#FF523B]/30 px-4 py-2.5 text-sm font-semibold text-[#FF523B] transition hover:bg-[#FF523B]/20 dark:text-[#FF705C]"
              >
                <Play className="h-4 w-4 fill-current" />
                Open Player
              </button>
            </div>
          ) : (
            <div className="mt-5">
              <EmptyState
                icon={<Disc3 className="h-5 w-5" />}
                title="Session is idle"
                description="No track is currently loaded in the shared queue. Search YouTube Music from Discover or send $p <song> in Discord to begin."
                action={
                  <button
                    type="button"
                    onClick={() => onNavigate('discover')}
                    className="rounded-xl bg-[#FF523B] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#E63926]"
                  >
                    Open Discover
                  </button>
                }
              />
            </div>
          )}
        </SurfaceCard>

        <SurfaceCard className="flex flex-col justify-between p-6">
          <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF523B]">
            Stored Library Metrics
          </h2>
          <div className="mt-5 grid grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 dark:border-[#20202B] dark:bg-[#12121A]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">
                <ListMusic className="h-3.5 w-3.5 text-[#FF523B]" />
                Playlists
              </div>
              <p className="tabular-nums mt-2 text-2xl font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
                {counts.playlists}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 dark:border-[#20202B] dark:bg-[#12121A]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">
                <Heart className="h-3.5 w-3.5 text-[#FF523B]" />
                Favourites
              </div>
              <p className="tabular-nums mt-2 text-2xl font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
                {counts.favourites}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 dark:border-[#20202B] dark:bg-[#12121A]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">
                <Disc3 className="h-3.5 w-3.5 text-[#FF523B]" />
                Played
              </div>
              <p className="tabular-nums mt-2 text-2xl font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
                {counts.tracksPlayed}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 dark:border-[#20202B] dark:bg-[#12121A]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">
                <Server className="h-3.5 w-3.5 text-[#FF523B]" />
                Uptime
              </div>
              <p className="tabular-nums mt-2 text-2xl font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
                {health.uptimeSeconds}s
              </p>
            </div>
          </div>
        </SurfaceCard>
      </div>

      {/* Recent History & Real Activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SurfaceCard className="p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Recently Loaded Tracks</h2>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="text-xs font-semibold text-[#FF523B] hover:text-[#E63926]"
            >
              View Library
            </button>
          </div>
          {recentHistory.length === 0 ? (
            <p className="mt-4 text-sm text-[#63606A] dark:text-[#9895A0]">
              No playback events recorded yet. Tracks loaded into the shared queue appear here.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#252532]">
              {recentHistory.map((item) => (
                <li key={item.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{item.title}</p>
                    <p className="truncate text-xs text-[#63606A] dark:text-[#9895A0]">
                      {item.artist} · {PROVIDER_LABELS[item.provider]}
                    </p>
                  </div>
                  <span className="tabular-nums ml-4 text-xs font-medium text-[#63606A] dark:text-[#9895A0]">
                    {item.durationMs > 0 ? formatDurationMs(item.durationMs) : 'Stream'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>

        <SurfaceCard className="p-6">
          <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Recent System Activity</h2>
          {recentActivity.length === 0 ? (
            <p className="mt-4 text-sm text-[#63606A] dark:text-[#9895A0]">No activity events logged yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#252532]">
              {recentActivity.slice(0, 6).map((evt) => (
                <li key={evt.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                  <span className="truncate text-[#1A191B] dark:text-[#F3F1EC] font-medium">{evt.summary}</span>
                  <span className="shrink-0 text-xs text-[#63606A] dark:text-[#9895A0]">
                    {new Date(evt.createdAt).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
