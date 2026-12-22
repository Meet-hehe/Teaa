import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Coins,
  Compass,
  Cpu,
  Disc3,
  Eye,
  FileText,
  Home,
  Library,
  ListMusic,
  Menu,
  Radio,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Users,
  Volume2,
  X
} from 'lucide-react';
import type {
  HealthResponse,
  PlaybackCommand,
  PlaybackSessionState,
  ProviderStatus,
  ServerSettings,
  Track,
  WsServerEvent
} from '@sonora/shared';
import { sonoraApi, type AuthSessionState, type OverviewResponse } from './lib/api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { MiniPlayer } from './components/MiniPlayer.tsx';
import { SkeletonBlock, StatusPill, ToastShelf, type ToastMessage } from './components/ui.tsx';
import { OverviewView, type NavDestination } from './views/OverviewView.tsx';
import { NowPlayingView } from './views/NowPlayingView.tsx';
import { DiscoverView } from './views/DiscoverView.tsx';
import { QueueView } from './views/QueueView.tsx';
import { LibraryView } from './views/LibraryView.tsx';
import { CommunityView } from './views/CommunityView.tsx';
import { TokenEconomyView } from './views/TokenEconomyView.tsx';
import {
  AdminManagementView,
  AnalyticsView,
  AutomationsView,
  BotControlView,
  CommandManagementView,
  ListeningRoomsView,
  ModerationView,
  MusicControlView,
  ProfileWatcherView,
  ServerLogsView,
  ServersView,
  SettingsView
} from './views/OperationsViews.tsx';
export type NavCategory = 'home' | 'music' | 'community' | 'moderation' | 'management' | 'engagement' | 'system';

export interface NavItemDef {
  id: NavDestination;
  label: string;
  icon: typeof Home;
}

export const NAV_GROUPS: Array<{
  category: NavCategory;
  categoryLabel: string;
  items: NavItemDef[];
}> = [
  {
    category: 'home',
    categoryLabel: 'Home',
    items: [
      { id: 'overview', label: 'Overview', icon: Home },
      { id: 'analytics', label: 'System Health', icon: Cpu }
    ]
  },
  {
    category: 'music',
    categoryLabel: 'Music Studio',
    items: [
      { id: 'now_playing', label: 'Listening Studio', icon: Disc3 },
      { id: 'queue', label: 'Queue', icon: ListMusic },
      { id: 'music', label: 'Music Settings', icon: Volume2 },
      { id: 'discover', label: 'Discover & Search', icon: Compass },
      { id: 'library', label: 'Library & Favourites', icon: Library },
      { id: 'rooms', label: 'Listening Rooms', icon: Radio }
    ]
  },
  {
    category: 'community',
    categoryLabel: 'Community',
    items: [
      { id: 'servers', label: 'Server Settings', icon: Server },
      { id: 'automations', label: 'Welcome & Goodbye', icon: Sliders },
      { id: 'community', label: 'Leveling & Games', icon: Users }
    ]
  },
  {
    category: 'moderation',
    categoryLabel: 'Moderation',
    items: [
      { id: 'moderation', label: 'Moderation Center', icon: Shield },
      { id: 'server_logs', label: 'Server Logs 2.0', icon: FileText }
    ]
  },
  {
    category: 'management',
    categoryLabel: 'Management',
    items: [
      { id: 'admin_management', label: 'Owner & Admin Control', icon: ShieldCheck },
      { id: 'command_management', label: 'Command Permissions', icon: SlidersHorizontal },
      { id: 'settings', label: 'Server Config & No-Prefix', icon: Settings }
    ]
  },
  {
    category: 'engagement',
    categoryLabel: 'Engagement',
    items: [
      { id: 'token_economy', label: 'Token Economy & Shop', icon: Coins }
    ]
  },
  {
    category: 'system',
    categoryLabel: 'System',
    items: [
      { id: 'profile_watcher', label: 'Profile Watcher', icon: Eye },
      { id: 'bot_control', label: 'Diagnostics & Handover', icon: Cpu }
    ]
  }
];

export function App() {
  const [auth, setAuth] = useState<AuthSessionState | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [session, setSession] = useState<PlaybackSessionState | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [favourites, setFavourites] = useState<Track[]>([]);
  const [servers, setServers] = useState<ServerSettings[]>([]);
  const [destination, setDestination] = useState<NavDestination>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    return localStorage.getItem('sonora_reduced_motion') === 'true';
  });

  const wsRef = useRef<WebSocket | null>(null);

  const pushToast = useCallback((tone: ToastMessage['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    const [ov, prov, favs, srvs] = await Promise.all([
      sonoraApi.getOverview(),
      sonoraApi.getProviders(),
      sonoraApi.listFavourites(),
      sonoraApi.listServers()
    ]);
    setOverview(ov);
    setHealth(ov.health);
    setSession(ov.session);
    setProviders(prov.providers);
    setFavourites(favs.tracks);
    setServers(srvs.servers);
  }, []);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const [healthRes, authRes] = await Promise.all([
          sonoraApi.getHealth(),
          sonoraApi.getAuthSession()
        ]);
        if (!active) return;
        setHealth(healthRes);
        setAuth(authRes);
        if (authRes.authenticated) {
          await refreshAll();
        }
      } catch (err) {
        if (active) {
          pushToast('error', err instanceof Error ? err.message : 'Unable to reach Teaa~ API.');
          setAuth({
            authenticated: false,
            userId: null,
            role: null,
            hostName: 'Local Host',
            discordOAuthConfigured: false
          });
        }
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [pushToast, refreshAll]);

  // Real-time WebSocket synchronization
  useEffect(() => {
    if (!auth?.authenticated) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    function connectWs() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (!cancelled) setWsConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsServerEvent;
          if (parsed.type === 'connected') {
            setSession(parsed.payload.session);
            setHealth(parsed.payload.health);
          } else if (parsed.type === 'playback_state') {
            setSession(parsed.payload);
          } else if (parsed.type === 'health_updated') {
            setHealth(parsed.payload);
          } else if (parsed.type === 'error') {
            pushToast('error', parsed.payload.message);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onclose = () => {
        if (cancelled) return;
        setWsConnected(false);
        reconnectTimer = setTimeout(connectWs, 3000);
      };
    }

    connectWs();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [auth?.authenticated, pushToast]);

  const sendCommand = useCallback(
    async (cmd: PlaybackCommand) => {
      try {
        const updated = await sonoraApi.sendPlaybackCommand(cmd);
        setSession(updated);
        if (cmd.action === 'enqueue') {
          pushToast('success', `Queued "${cmd.track.title}".`);
        } else if (cmd.action === 'play_next') {
          pushToast('success', `Staged "${cmd.track.title}" next.`);
        }
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Playback command failed.');
      }
    },
    [pushToast]
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (!auth?.authenticated) return;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if ((event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) && !isTyping) {
        event.preventDefault();
        setDestination('discover');
        setTimeout(() => document.getElementById('discover-search-input')?.focus(), 50);
      } else if (event.code === 'Space' && !isTyping && session?.currentTrack) {
        event.preventDefault();
        void sendCommand({ action: 'toggle_pause' });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [auth?.authenticated, sendCommand, session?.currentTrack]);

  const favouriteIds = useMemo(() => new Set(favourites.map((f) => f.id)), [favourites]);

  async function handleLogin(passcode: string) {
    await sonoraApi.login(passcode);
    const authRes = await sonoraApi.getAuthSession();
    setAuth(authRes);
    await refreshAll();
    pushToast('success', 'Welcome back to Teaa~.');
  }

  async function handleLogout() {
    await sonoraApi.logout();
    setAuth((prev) =>
      prev ? { ...prev, authenticated: false, userId: null, role: null } : null
    );
    setOverview(null);
    setSession(null);
  }

  async function handleToggleFavourite(track: Track) {
    if (favouriteIds.has(track.id)) {
      await sonoraApi.removeFavourite(track.id);
      setFavourites((prev) => prev.filter((item) => item.id !== track.id));
      pushToast('info', `Removed "${track.title}" from favourites.`);
    } else {
      const res = await sonoraApi.addFavourite(track);
      setFavourites(res.tracks);
      pushToast('success', `Saved "${track.title}" to favourites.`);
    }
  }

  async function handleUpdateServer(guildId: string, patch: Partial<ServerSettings>) {
    const updated = await sonoraApi.updateServerSettings(guildId, patch);
    setServers((prev) => prev.map((item) => (item.guildId === guildId ? updated : item)));
    pushToast('success', `Saved settings for ${updated.guildName}.`);
  }

  async function handleBackup() {
    try {
      const result = await sonoraApi.createBackup();
      pushToast('success', `Backup created: ${result.fileName}`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Backup failed.');
    }
  }

  async function handleHandover() {
    try {
      await sonoraApi.releaseHostHandover();
      await refreshAll();
      pushToast('info', 'Host lease released and SQLite backup saved for handover.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Handover release failed.');
    }
  }

  function handleToggleReducedMotion() {
    setReducedMotion((prev) => {
      const next = !prev;
      localStorage.setItem('sonora_reduced_motion', String(next));
      return next;
    });
  }

  if (!auth) {
    return (
      <div className="min-h-screen bg-[#0B0B0E] p-8">
        <div className="mx-auto max-w-5xl space-y-6">
          <SkeletonBlock className="h-12 w-64" />
          <div className="grid gap-4 sm:grid-cols-4">
            <SkeletonBlock className="h-28" />
            <SkeletonBlock className="h-28" />
            <SkeletonBlock className="h-28" />
            <SkeletonBlock className="h-28" />
          </div>
          <SkeletonBlock className="h-72" />
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <>
        <ToastShelf
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
        />
        <AuthGate hostName={auth.hostName} health={health} onLogin={handleLogin} />
      </>
    );
  }

  return (
    <div className={`min-h-screen bg-[#0B0B0E] text-[#F2F0F4] ${reducedMotion ? 'reduce-motion' : ''}`}>
      <ToastShelf
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
      />

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-[#F2F0F4]/8 bg-[#121218] transition-transform lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#F2F0F4]/8 px-6 py-6">
          <div>
            <p className="font-editorial text-3xl font-medium tracking-tight text-[#F2F0F4]">
              Teaa~
            </p>
            <p className="text-[11px] uppercase tracking-[0.22em] text-[#9895A0]">
              Where Your Community Comes Alive.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-lg p-1.5 text-[#9895A0] lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Primary navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.category}>
              <p className="px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9895A0]">
                {group.categoryLabel}
              </p>
              <ul className="mt-2 space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = destination === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setDestination(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'bg-[#B9A1D6]/14 text-[#CDB8E8]'
                            : 'text-[#9895A0] hover:bg-[#191920] hover:text-[#F2F0F4]'
                        }`}
                      >
                        <Icon className={`h-4 w-4 ${active ? 'text-[#B9A1D6]' : ''}`} />
                        <span>{item.label}</span>
                        {item.id === 'queue' && session && session.queue.length > 0 && (
                          <span className="tabular-nums ml-auto rounded-full bg-[#191920] px-2 py-0.5 text-[10px] text-[#B9A1D6]">
                            {session.queue.length}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-[#F2F0F4]/8 p-4">
          <StatusPill
            status={wsConnected ? 'online' : 'offline'}
            label={wsConnected ? 'Live Sync Active' : 'Reconnecting Sync'}
          />
        </div>
      </aside>

      {/* Main Content */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[#F2F0F4]/8 bg-[#0B0B0E]/90 px-4 py-3 backdrop-blur-md lg:hidden">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setMobileMenuOpen(true)}
            className="rounded-lg border border-[#F2F0F4]/10 p-2 text-[#F2F0F4]"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-editorial text-2xl text-[#F2F0F4]">Teaa~</span>
          <StatusPill status={wsConnected ? 'online' : 'offline'} label={wsConnected ? 'Sync' : '...'} />
        </header>

        <main className="mx-auto max-w-6xl px-5 pb-32 pt-8 sm:px-8">
          {!overview || !session || !health ? (
            <div className="space-y-6">
              <SkeletonBlock className="h-14 w-72" />
              <div className="grid gap-4 sm:grid-cols-4">
                <SkeletonBlock className="h-28" />
                <SkeletonBlock className="h-28" />
                <SkeletonBlock className="h-28" />
                <SkeletonBlock className="h-28" />
              </div>
              <SkeletonBlock className="h-64" />
            </div>
          ) : (
            <>
              {destination === 'overview' && (
                <OverviewView
                  overview={{ ...overview, health, session }}
                  session={session}
                  onNavigate={setDestination}
                  onBackup={handleBackup}
                />
              )}
              {destination === 'now_playing' && (
                <NowPlayingView
                  session={session}
                  favouriteIds={favouriteIds}
                  onCommand={sendCommand}
                  onToggleFavourite={handleToggleFavourite}
                  onOpenDiscover={() => setDestination('discover')}
                />
              )}
              {destination === 'discover' && (
                <DiscoverView
                  providers={providers}
                  favouriteIds={favouriteIds}
                  onCommand={sendCommand}
                  onToggleFavourite={handleToggleFavourite}
                  onToast={pushToast}
                />
              )}
              {destination === 'queue' && (
                <QueueView
                  session={session}
                  onCommand={sendCommand}
                  onOpenDiscover={() => setDestination('discover')}
                />
              )}
              {destination === 'library' && (
                <LibraryView
                  session={session}
                  favourites={favourites}
                  onCommand={sendCommand}
                  onToggleFavourite={handleToggleFavourite}
                  onRefreshFavourites={async () => {
                    const res = await sonoraApi.listFavourites();
                    setFavourites(res.tracks);
                  }}
                  onToast={pushToast}
                />
              )}
              {destination === 'rooms' && (
                <ListeningRoomsView session={session} onCommand={sendCommand} />
              )}
              {destination === 'bot_control' && (
                <BotControlView health={health} onHandover={handleHandover} />
              )}
              {destination === 'admin_management' && (
                <AdminManagementView onToast={pushToast} />
              )}
              {destination === 'command_management' && (
                <CommandManagementView onToast={pushToast} />
              )}
              {destination === 'moderation' && (
                <ModerationView defaultGuildId={session.guildId} servers={servers} onToast={pushToast} />
              )}
              {destination === 'music' && (
                <MusicControlView session={session} onCommand={sendCommand} />
              )}
              {destination === 'servers' && (
                <ServersView servers={servers} onUpdateServer={handleUpdateServer} />
              )}
              {destination === 'automations' && (
                <AutomationsView servers={servers} onUpdateServer={handleUpdateServer} />
              )}
              {destination === 'community' && (
                <CommunityView
                  defaultGuildId={session.guildId}
                  servers={servers}
                  onToast={pushToast}
                />
              )}
              {destination === 'server_logs' && (
                <ServerLogsView
                  defaultGuildId={session.guildId}
                  servers={servers}
                  onToast={pushToast}
                />
              )}
              {destination === 'profile_watcher' && (
                <ProfileWatcherView onToast={pushToast} />
              )}
              {destination === 'analytics' && <AnalyticsView />}
              {destination === 'token_economy' && (
                <TokenEconomyView guildId={session.guildId} onToast={pushToast} />
              )}
              {destination === 'settings' && (
                <SettingsView
                  health={health}
                  defaultGuildId={session.guildId}
                  servers={servers}
                  onUpdateServer={handleUpdateServer}
                  reducedMotion={reducedMotion}
                  onToggleReducedMotion={handleToggleReducedMotion}
                  onBackup={handleBackup}
                  onHandover={handleHandover}
                  onLogout={handleLogout}
                  onToast={pushToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {session && (
        <MiniPlayer
          session={session}
          onCommand={sendCommand}
          onOpenNowPlaying={() => setDestination('now_playing')}
        />
      )}
    </div>
  );
}
