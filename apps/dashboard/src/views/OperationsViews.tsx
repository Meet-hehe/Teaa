import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Cpu,
  Disc3,
  Eye,
  FileText,
  HardDriveDownload,
  LogOut,
  MessageSquare,
  Power,
  Radio,
  Search,
  Send,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Volume2
} from 'lucide-react';
import {
  formatDurationMs,
  type AnalyticsResponse,
  type AuditLogEntry,
  type DmNotificationRecord,
  type HealthResponse,
  type NotificationDeliverySummary,
  type NotificationPreferences,
  type NotificationPreferencesUpdate,
  type PlaybackCommand,
  type PlaybackSessionState,
  type RedactedConfigSummary,
  type ServerSettings
} from '@sonora/shared';
import { sonoraApi } from '../lib/api.ts';
import {
  ConfirmDialog,
  EmptyState,
  PROVIDER_LABELS,
  SectionHeader,
  StatusPill,
  SurfaceCard
} from '../components/ui.tsx';

export function ListeningRoomsView({
  session,
  onCommand
}: {
  session: PlaybackSessionState;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
}) {
  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Listening Rooms"
        title="Discord Voice Session"
        subtitle="Real-time voice channel membership and shared room controls."
      />
      <SurfaceCard elevated className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Users className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-base font-semibold text-[#F2F0F4]">{session.guildName}</h2>
              <p className="text-xs text-[#9895A0]">
                {session.voice.connected
                  ? `Connected to ${session.voice.channelName || 'Voice Channel'} (${session.voice.listenerCount} listeners)`
                  : 'Bot is not currently connected to a Discord voice channel. Use /join or $p <song> in Discord.'}
              </p>
            </div>
          </div>
          <StatusPill
            status={session.voice.connected ? 'online' : 'offline'}
            label={session.voice.connected ? 'Voice Live' : 'Voice Offline'}
          />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[#F2F0F4]/8 pt-5">
          <button
            type="button"
            onClick={() =>
              void onCommand({ action: 'autoplay', enabled: !session.autoplay })
            }
            className={`rounded-xl border px-4 py-2 text-xs font-medium transition ${
              session.autoplay
                ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                : 'border-[#F2F0F4]/12 text-[#9895A0] hover:text-[#F2F0F4]'
            }`}
          >
            Autoplay: {session.autoplay ? 'Enabled' : 'Disabled'}
          </button>
          {session.voice.connected && (
            <button
              type="button"
              onClick={() =>
                void onCommand({ action: 'disconnect', reason: 'Disconnected from dashboard' })
              }
              className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-400/20"
            >
              Disconnect Voice
            </button>
          )}
          <span className="text-xs text-[#9895A0]">
            Active track: {session.currentTrack ? session.currentTrack.title : 'None'}
          </span>
        </div>
      </SurfaceCard>
    </div>
  );
}

export function ServersView({
  servers,
  onUpdateServer
}: {
  servers: ServerSettings[];
  onUpdateServer: (guildId: string, patch: Partial<ServerSettings>) => Promise<void>;
}) {
  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Servers"
        title="Allowed Discord Guilds"
        subtitle="Configure default volume, idle disconnect, 24/7 mode, and DJ role IDs persisted in SQLite."
      />

      <div className="grid gap-5">
        {servers.map((server) => (
          <SurfaceCard key={server.guildId} elevated className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F2F0F4]/8 pb-4">
              <div className="flex items-center gap-3">
                <Server className="h-5 w-5 text-[#B9A1D6]" />
                <div>
                  <h2 className="text-base font-semibold text-[#F2F0F4]">{server.guildName}</h2>
                  <p className="text-xs text-[#9895A0]">Guild ID: {server.guildId}</p>
                </div>
              </div>
              <StatusPill status="active" label="Allowlisted" />
            </div>

            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1.5 text-xs text-[#9895A0]">
                <span>Default Volume ({server.defaultVolume}%)</span>
                <input
                  type="range"
                  min={0}
                  max={150}
                  value={server.defaultVolume}
                  onChange={(e) =>
                    void onUpdateServer(server.guildId, {
                      defaultVolume: Number(e.target.value)
                    })
                  }
                  className="block w-full accent-[#B9A1D6]"
                />
              </label>

              <label className="space-y-1.5 text-xs text-[#9895A0]">
                <span>Idle Timeout (seconds)</span>
                <input
                  type="number"
                  min={30}
                  max={86400}
                  value={server.idleTimeoutSeconds}
                  onChange={(e) =>
                    void onUpdateServer(server.guildId, {
                      idleTimeoutSeconds: Number(e.target.value) || 300
                    })
                  }
                  className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
                />
              </label>

              <label className="space-y-1.5 text-xs text-[#9895A0]">
                <span>DJ Role ID</span>
                <input
                  type="text"
                  value={server.djRoleId ?? ''}
                  placeholder="Optional Discord Role ID"
                  onChange={(e) =>
                    void onUpdateServer(server.guildId, {
                      djRoleId: e.target.value.trim() || null
                    })
                  }
                  className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-sm text-[#F2F0F4]"
                />
              </label>

              <div className="flex flex-col justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateServer(server.guildId, {
                      djOnlyPlayback: !server.djOnlyPlayback
                    })
                  }
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    server.djOnlyPlayback
                      ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                      : 'border-[#F2F0F4]/12 text-[#9895A0]'
                  }`}
                >
                  DJ-Only Playback: {server.djOnlyPlayback ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateServer(server.guildId, {
                      alwaysOn247: !server.alwaysOn247
                    })
                  }
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    server.alwaysOn247
                      ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                      : 'border-[#F2F0F4]/12 text-[#9895A0]'
                  }`}
                >
                  24/7 Voice: {server.alwaysOn247 ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          </SurfaceCard>
        ))}
      </div>
    </div>
  );
}

export function AutomationsView({
  servers,
  onUpdateServer
}: {
  servers: ServerSettings[];
  onUpdateServer: (guildId: string, patch: Partial<ServerSettings>) => Promise<void>;
}) {
  const primary = servers[0];

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Automations"
        title="Playback & Recovery Policies"
        subtitle="Control autoplay, 24/7 presence, and SQLite queue snapshot recovery."
      />

      <div className="grid gap-4 md:grid-cols-2">
        <SurfaceCard elevated className="p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Radio className="h-4 w-4 text-[#B9A1D6]" />
              <h2 className="text-sm font-semibold text-[#F2F0F4]">Queue Snapshot Recovery</h2>
            </div>
            <StatusPill status="online" label="Always Active" />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[#9895A0]">
            Every queue edit, track load, volume change, and repeat selection is persisted to
            SQLite (<code className="text-[#CDB8E8]">playback_sessions</code> &amp;{' '}
            <code className="text-[#CDB8E8]">queue_snapshots</code>) so state survives host restarts.
          </p>
        </SurfaceCard>

        {primary && (
          <SurfaceCard elevated className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Sliders className="h-4 w-4 text-[#B9A1D6]" />
                <h2 className="text-sm font-semibold text-[#F2F0F4]">Autoplay &amp; 24/7 Rules</h2>
              </div>
              <span className="text-xs text-[#9895A0]">{primary.guildName}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  void onUpdateServer(primary.guildId, {
                    autoplayEnabled: !primary.autoplayEnabled
                  })
                }
                className={`rounded-xl border px-4 py-2 text-xs font-medium transition ${
                  primary.autoplayEnabled
                    ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                    : 'border-[#F2F0F4]/12 text-[#9895A0]'
                }`}
              >
                Autoplay: {primary.autoplayEnabled ? 'Enabled' : 'Disabled'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void onUpdateServer(primary.guildId, {
                    alwaysOn247: !primary.alwaysOn247
                  })
                }
                className={`rounded-xl border px-4 py-2 text-xs font-medium transition ${
                  primary.alwaysOn247
                    ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                    : 'border-[#F2F0F4]/12 text-[#9895A0]'
                }`}
              >
                24/7 Connection: {primary.alwaysOn247 ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          </SurfaceCard>
        )}
      </div>
    </div>
  );
}

export function AnalyticsView() {
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);

  useEffect(() => {
    void sonoraApi.getAnalytics().then(setAnalytics);
  }, []);

  if (!analytics) {
    return <p className="text-sm text-[#9895A0]">Loading real analytics from SQLite...</p>;
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Analytics"
        title="Listening Telemetry"
        subtitle="Computed exclusively from real listening_history and activity_events rows in SQLite."
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <SurfaceCard className="p-5">
          <p className="text-xs uppercase tracking-wider text-[#9895A0]">Tracks Logged</p>
          <p className="tabular-nums mt-2 text-3xl font-semibold text-[#F2F0F4]">
            {analytics.totalTracksPlayed}
          </p>
        </SurfaceCard>
        <SurfaceCard className="p-5">
          <p className="text-xs uppercase tracking-wider text-[#9895A0]">Catalog Duration</p>
          <p className="tabular-nums mt-2 text-3xl font-semibold text-[#F2F0F4]">
            {formatDurationMs(analytics.totalListeningMs)}
          </p>
        </SurfaceCard>
        <SurfaceCard className="p-5">
          <p className="text-xs uppercase tracking-wider text-[#9895A0]">Unique Artists</p>
          <p className="tabular-nums mt-2 text-3xl font-semibold text-[#F2F0F4]">
            {analytics.uniqueArtists}
          </p>
        </SurfaceCard>
      </div>

      {analytics.totalTracksPlayed === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No playback telemetry recorded yet"
          description="Teaa~ never fabricates analytics. Enqueue or play tracks to build real listening breakdowns."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <SurfaceCard className="p-6">
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Top Tracks</h2>
            <ul className="mt-4 divide-y divide-[#F2F0F4]/6">
              {analytics.topTracks.map((item, idx) => (
                <li key={`${item.title}-${idx}`} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F2F0F4]">{item.title}</p>
                    <p className="text-xs text-[#9895A0]">
                      {item.artist} · {PROVIDER_LABELS[item.provider]}
                    </p>
                  </div>
                  <span className="tabular-nums text-xs text-[#B9A1D6]">{item.playCount}x</span>
                </li>
              ))}
            </ul>
          </SurfaceCard>

          <SurfaceCard className="p-6">
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Top Artists</h2>
            <ul className="mt-4 divide-y divide-[#F2F0F4]/6">
              {analytics.topArtists.map((item) => (
                <li key={item.artist} className="flex items-center justify-between py-2.5 text-sm">
                  <span className="text-[#F2F0F4]">{item.artist}</span>
                  <span className="tabular-nums text-xs text-[#B9A1D6]">{item.playCount}x</span>
                </li>
              ))}
            </ul>
          </SurfaceCard>
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  health,
  defaultGuildId,
  servers,
  onUpdateServer,
  reducedMotion,
  onToggleReducedMotion,
  onBackup,
  onHandover,
  onLogout,
  onToast
}: {
  health: HealthResponse;
  defaultGuildId: string;
  servers: ServerSettings[];
  onUpdateServer: (guildId: string, patch: Partial<ServerSettings>) => Promise<void>;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  onBackup: () => Promise<void>;
  onHandover: () => Promise<void>;
  onLogout: () => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [configSummary, setConfigSummary] = useState<RedactedConfigSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [accessOwners, setAccessOwners] = useState<string[]>([]);
  const [selectedGuildId, setSelectedGuildId] = useState(defaultGuildId);
  const selectedServer = servers.find((s) => s.guildId === selectedGuildId) ?? servers[0];
  const [djRoleInput, setDjRoleInput] = useState(selectedServer?.djRoleId ?? '');
  const [savingAccess, setSavingAccess] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null);
  const [notifHistory, setNotifHistory] = useState<DmNotificationRecord[]>([]);
  const [notifSummary, setNotifSummary] = useState<NotificationDeliverySummary | null>(null);
  const [savingNotifs, setSavingNotifs] = useState(false);
  const [ownerProtection, setOwnerProtection] = useState<{
    enabled: boolean;
    owners: Array<{
      userId: string;
      username: string;
      avatarUrl: string | null;
      isProtected: boolean;
      allowModeration: boolean;
    }>;
  } | null>(null);
  const [pendingConfirmOwner, setPendingConfirmOwner] = useState<{
    userId: string;
    username: string;
    allowModeration: boolean;
  } | null>(null);
  const [savingOwnerProtection, setSavingOwnerProtection] = useState(false);

  const [commandAccess, setCommandAccess] = useState<{
    configuredOwnerIds: string[];
    authorizations: Array<{
      id: number;
      userId: string;
      username: string | null;
      scope: 'all' | 'categories';
      categories: string[];
      grantedBy: string;
      note: string | null;
      createdAt: string;
    }>;
  } | null>(null);

  const [addUserId, setAddUserId] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [addNote, setAddNote] = useState('');
  const [addScope, setAddScope] = useState<'all' | 'categories'>('all');
  const [addCategories, setAddCategories] = useState<string[]>(['music', 'moderation', 'general', 'games', 'tokens']);
  const [savingCommandAccess, setSavingCommandAccess] = useState(false);
  const [revokeTargetUserId, setRevokeTargetUserId] = useState<string | null>(null);

  useEffect(() => {
    setDjRoleInput(selectedServer?.djRoleId ?? '');
  }, [selectedServer?.guildId, selectedServer?.djRoleId]);

  useEffect(() => {
    void sonoraApi.getConfigSummary().then(setConfigSummary);
    void sonoraApi.getAuditLogs().then((res) => setAuditLogs(res.entries));
    void sonoraApi
      .getAccessOverview()
      .then((res) => {
        setAccessOwners(res.ownerIds);
      })
      .catch(() => undefined);
    void sonoraApi.getOwnerProtectionSettings().then(setOwnerProtection).catch(() => undefined);
    void sonoraApi.getCommandAccessSettings().then(setCommandAccess).catch(() => undefined);
    void sonoraApi.getAdmins().then((res) => setAdmins(res.admins)).catch(() => undefined);
    void sonoraApi.getProfileWatcherTargets().then((res) => setProfileTargets(res.targets)).catch(() => undefined);
    void sonoraApi
      .getNotificationOverview()
      .then((res) => {
        setNotifPrefs(res.preferences);
        setNotifHistory(res.history);
        setNotifSummary(res.summary);
      })
      .catch(() => undefined);
  }, []);

  // Admin Management State
  const [admins, setAdmins] = useState<Array<{
    userId: string;
    username: string | null;
    addedBy: string;
    note: string | null;
    createdAt: string;
  }>>([]);
  const [addAdminUserId, setAddAdminUserId] = useState('');
  const [addAdminUsername, setAddAdminUsername] = useState('');
  const [addAdminNote, setAddAdminNote] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [removeAdminUserId, setRemoveAdminUserId] = useState<string | null>(null);

  // Profile Watcher State
  const [profileTargets, setProfileTargets] = useState<Array<{
    userId: string;
    username: string | null;
    enabled: boolean;
    addedBy: string;
    lastCheckAt: string | null;
    createdAt: string;
    latestSnapshot: any;
  }>>([]);
  const [addWatcherUserId, setAddWatcherUserId] = useState('');
  const [addWatcherUsername, setAddWatcherUsername] = useState('');
  const [savingWatcher, setSavingWatcher] = useState(false);
  const [removeWatcherUserId, setRemoveWatcherUserId] = useState<string | null>(null);

  async function handleAddAdmin() {
    if (!addAdminUserId.trim()) {
      onToast('error', 'Please enter a valid Discord User ID.');
      return;
    }
    setSavingAdmin(true);
    try {
      const res = await sonoraApi.addAdmin({
        userId: addAdminUserId.trim(),
        username: addAdminUsername.trim() || undefined,
        note: addAdminNote.trim() || undefined
      });
      setAdmins(res.admins);
      setAddAdminUserId('');
      setAddAdminUsername('');
      setAddAdminNote('');
      onToast('success', `Registered user ${addAdminUserId.trim()} as Bot Administrator.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to register admin.');
    } finally {
      setSavingAdmin(false);
    }
  }

  async function handleRemoveAdmin(userId: string) {
    setSavingAdmin(true);
    try {
      const res = await sonoraApi.removeAdmin(userId);
      setAdmins(res.admins);
      onToast('success', `Removed administrator ${userId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove admin.');
    } finally {
      setSavingAdmin(false);
    }
  }

  async function handleAddWatcherTarget() {
    if (!addWatcherUserId.trim()) {
      onToast('error', 'Please enter a valid Discord User ID.');
      return;
    }
    setSavingWatcher(true);
    try {
      const res = await sonoraApi.addProfileWatcherTarget({
        userId: addWatcherUserId.trim(),
        username: addWatcherUsername.trim() || undefined
      });
      setProfileTargets(res.targets.map((t) => ({ ...t, latestSnapshot: null })));
      setAddWatcherUserId('');
      setAddWatcherUsername('');
      onToast('success', `Added target ${addWatcherUserId.trim()} to Profile Watcher.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add watcher target.');
    } finally {
      setSavingWatcher(false);
    }
  }

  async function handleRemoveWatcherTarget(userId: string) {
    setSavingWatcher(true);
    try {
      const res = await sonoraApi.removeProfileWatcherTarget(userId);
      setProfileTargets(res.targets.map((t) => ({ ...t, latestSnapshot: null })));
      onToast('success', `Removed target ${userId} from Profile Watcher.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove target.');
    } finally {
      setSavingWatcher(false);
    }
  }

  async function handleToggleWatcherTarget(userId: string, currentEnabled: boolean) {
    setSavingWatcher(true);
    try {
      const res = await sonoraApi.toggleProfileWatcherTarget(userId, !currentEnabled);
      setProfileTargets(res.targets.map((t) => ({ ...t, latestSnapshot: null })));
      onToast('success', `Toggled Profile Watcher for target ${userId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to toggle target.');
    } finally {
      setSavingWatcher(false);
    }
  }

  async function handleAddCommandAccess() {
    if (!addUserId.trim()) {
      onToast('error', 'Please enter a valid Discord User ID.');
      return;
    }
    setSavingCommandAccess(true);
    try {
      const res = await sonoraApi.addCommandAccess({
        userId: addUserId.trim(),
        username: addUsername.trim() || undefined,
        scope: addScope,
        categories: addScope === 'categories' ? addCategories : [],
        note: addNote.trim() || undefined
      });
      setCommandAccess((prev) => prev ? { ...prev, authorizations: res.authorizations } : null);
      setAddUserId('');
      setAddUsername('');
      setAddNote('');
      onToast('success', `Granted command access to Discord user ${addUserId.trim()}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to grant command access.');
    } finally {
      setSavingCommandAccess(false);
    }
  }

  async function handleRevokeCommandAccess(userId: string) {
    setSavingCommandAccess(true);
    try {
      const res = await sonoraApi.revokeCommandAccess(userId);
      setCommandAccess((prev) => prev ? { ...prev, authorizations: res.authorizations } : null);
      onToast('success', `Revoked command access for user ${userId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to revoke command access.');
    } finally {
      setSavingCommandAccess(false);
    }
  }

  async function executeOwnerProtectionToggle(userId?: string, allowModeration?: boolean, globalEnabled?: boolean) {
    setSavingOwnerProtection(true);
    try {
      const res = await sonoraApi.toggleOwnerProtection({ userId, allowModeration, globalEnabled });
      setOwnerProtection({ enabled: res.enabled, owners: res.owners });
      onToast('success', 'Owner protection settings updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update owner protection settings.');
    } finally {
      setSavingOwnerProtection(false);
    }
  }

  function handleRequestOwnerToggle(userId: string, username: string, currentAllowModeration: boolean) {
    const nextAllowModeration = !currentAllowModeration;
    if (nextAllowModeration) {
      setPendingConfirmOwner({ userId, username, allowModeration: true });
    } else {
      void executeOwnerProtectionToggle(userId, false);
    }
  }

  async function handleToggleNotifPref(patch: NotificationPreferencesUpdate, label: string) {
    setSavingNotifs(true);
    try {
      const res = await sonoraApi.updateNotificationPreferences(patch);
      setNotifPrefs(res.preferences);
      onToast('success', `${label} updated.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save DM preference.');
    } finally {
      setSavingNotifs(false);
    }
  }

  async function handleSaveDjSettings() {
    if (!selectedServer) return;
    setSavingAccess(true);
    try {
      await onUpdateServer(selectedServer.guildId, {
        djRoleId: djRoleInput.trim() || null
      });
      onToast('success', `Saved DJ settings for ${selectedServer.guildName}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save DJ settings.');
    } finally {
      setSavingAccess(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Settings"
        title="Host, Security & Diagnostics"
        subtitle="Manage backups, safe host handover, motion preferences, and security audit logs."
        action={
          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center gap-2 rounded-xl border border-[#F2F0F4]/12 bg-[#191920] px-4 py-2 text-sm font-medium text-[#F2F0F4] hover:bg-[#22222B]"
          >
            <LogOut className="h-4 w-4 text-[#B9A1D6]" />
            Lock Session
          </button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <SurfaceCard elevated className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Shield className="h-4 w-4 text-[#B9A1D6]" />
              <h2 className="text-sm font-semibold text-[#F2F0F4]">Portable Host &amp; Handover</h2>
            </div>
            <StatusPill
              status={health.host.leaseActive ? 'active' : 'offline'}
              label={health.host.leaseActive ? 'Lease Active' : 'Lease Released'}
            />
          </div>

          <p className="text-xs leading-relaxed text-[#9895A0]">
            Teaa~ enforces a single active host lease so two Windows PCs never operate the same
            Discord token simultaneously. Releasing the lease creates a fresh SQLite backup before
            transferring hosting to your friend&apos;s PC.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() => void onBackup()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8]"
            >
              <HardDriveDownload className="h-4 w-4" />
              Create SQLite Backup
            </button>
            <button
              type="button"
              onClick={() => setHandoverOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-[#F2F0F4]/12 px-4 py-2 text-xs font-medium text-[#F2F0F4] hover:bg-[#22222B]"
            >
              <Power className="h-4 w-4 text-amber-300" />
              Release Host Lease for Handover
            </button>
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[#F2F0F4]">Interface &amp; Environment</h2>
          <div className="flex items-center justify-between rounded-xl bg-[#191920] px-4 py-3">
            <div>
              <p className="text-sm font-medium text-[#F2F0F4]">Reduced Motion</p>
              <p className="text-xs text-[#9895A0]">Minimize interface transitions and animations</p>
            </div>
            <button
              type="button"
              onClick={onToggleReducedMotion}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                reducedMotion
                  ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-[#F2F0F4]/12 text-[#9895A0]'
              }`}
            >
              {reducedMotion ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          {configSummary && (
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#191920] p-3">
                <dt className="text-[#9895A0]">Host ID</dt>
                <dd className="mt-1 font-medium text-[#F2F0F4]">{configSummary.hostId}</dd>
              </div>
              <div className="rounded-lg bg-[#191920] p-3">
                <dt className="text-[#9895A0]">API Endpoint</dt>
                <dd className="mt-1 font-medium text-[#F2F0F4]">
                  {configSummary.apiHost}:{configSummary.apiPort}
                </dd>
              </div>
              <div className="rounded-lg bg-[#191920] p-3">
                <dt className="text-[#9895A0]">Allowlisted Users / Owners</dt>
                <dd className="mt-1 font-medium text-[#F2F0F4]">
                  {configSummary.allowedUserCount} / {configSummary.ownerCount}
                </dd>
              </div>
              <div className="rounded-lg bg-[#191920] p-3">
                <dt className="text-[#9895A0]">Lavalink Target</dt>
                <dd className="mt-1 font-medium text-[#F2F0F4]">
                  {configSummary.lavalinkHost}:{configSummary.lavalinkPort}
                </dd>
              </div>
            </dl>
          )}
        </SurfaceCard>
      </div>

      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                User Access Management (Public-by-Default)
              </h2>
              <p className="text-xs text-[#9895A0]">
                Everyone can use normal Teaa~ commands without individual approval. Restrict
                server changes with Discord permissions and optional DJ-only playback below.
              </p>
            </div>
          </div>
          <StatusPill status="online" label="Public by Default" />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl bg-[#191920] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-[#F2F0F4]">Public Commands</p>
            <p className="text-xs text-[#B9A1D6]">Available to everyone</p>
            <p className="text-[11px] leading-relaxed text-[#9895A0]">
              Help, music playback, games, profiles, utilities, playlists, favourites &amp; daily tokens.
            </p>
          </div>
          <div className="rounded-xl bg-[#191920] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-[#F2F0F4]">DJ Controls</p>
            <p className="text-xs text-[#B9A1D6]">Configured DJ role</p>
            <p className="text-[11px] leading-relaxed text-[#9895A0]">
              Optional per-server DJ role &amp; DJ-Only Playback lock. Keeps music open when Off.
            </p>
          </div>
          <div className="rounded-xl bg-[#191920] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-[#F2F0F4]">Server Management</p>
            <p className="text-xs text-[#B9A1D6]">Discord server permissions</p>
            <p className="text-[11px] leading-relaxed text-[#9895A0]">
              Moderation, AutoMod, welcome/goodbye, reaction roles, prefixes &amp; server settings.
            </p>
          </div>
          <div className="rounded-xl bg-[#191920] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-[#F2F0F4]">Global Bot Management</p>
            <p className="text-xs text-[#B9A1D6]">Teaa~ owner only</p>
            <p className="text-[11px] leading-relaxed text-[#9895A0]">
              Global settings, no-prefix grants, economy admin, host handover &amp; diagnostics.
            </p>
          </div>
        </div>

        <div className="grid gap-4 border-t border-[#F2F0F4]/8 pt-4 md:grid-cols-2">
          <div className="rounded-xl bg-[#191920] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#F2F0F4]">Server DJ &amp; Playback Policy</p>
              {servers.length > 1 && (
                <select
                  value={selectedGuildId}
                  onChange={(e) => setSelectedGuildId(e.target.value)}
                  className="rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-2.5 py-1 text-xs text-[#F2F0F4]"
                >
                  {servers.map((srv) => (
                    <option key={srv.guildId} value={srv.guildId}>
                      {srv.guildName}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {selectedServer ? (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={djRoleInput}
                    onChange={(e) => setDjRoleInput(e.target.value)}
                    placeholder="Discord DJ Role ID (optional)"
                    className="min-w-0 flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={savingAccess}
                    onClick={() => void handleSaveDjSettings()}
                    className="rounded-lg bg-[#B9A1D6] px-3.5 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
                  >
                    Save DJ Role
                  </button>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-[#121218] px-3 py-2.5">
                  <div>
                    <p className="text-xs font-medium text-[#F2F0F4]">DJ-Only Playback Mode</p>
                    <p className="text-[11px] text-[#9895A0]">
                      When On, only the configured DJ role, Server Admins, or Bot Owners may change playback.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingAccess}
                    onClick={() =>
                      void onUpdateServer(selectedServer.guildId, {
                        djOnlyPlayback: !selectedServer.djOnlyPlayback
                      })
                    }
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      selectedServer.djOnlyPlayback
                        ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/12 text-[#9895A0]'
                    }`}
                  >
                    {selectedServer.djOnlyPlayback ? 'DJ Only' : 'Everyone'}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#9895A0]">No server settings loaded yet.</p>
            )}
          </div>

          <div className="rounded-xl bg-[#191920] p-4 space-y-2">
            <p className="text-xs font-medium text-[#F2F0F4]">
              Configured Bot Owners ({accessOwners.length}) &amp; No-Prefix
            </p>
            <p className="text-xs text-[#9895A0]">
              {accessOwners.length > 0
                ? accessOwners.map((id) => `${id} (BOT_OWNER · Protected)`).join(' · ')
                : 'No DISCORD_OWNER_IDS configured.'}
            </p>
            <p className="text-[11px] leading-relaxed text-[#9895A0]">
              Server members automatically have access to `$` prefix and `/` slash commands without
              individual approval. Optional prefixless convenience access stays separately managed under{' '}
              <strong className="text-[#F2F0F4]">Token Economy</strong> or <code className="text-[#CDB8E8]">$noprefix</code>.
            </p>
          </div>
        </div>
      </SurfaceCard>

      {/* Owner Protection Manager */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                Owner Protection Manager
              </h2>
              <p className="text-xs text-[#9895A0]">
                Security &amp; Owner Moderation Policy. Control whether moderation commands (<code className="text-[#CDB8E8]">$stfu</code>, <code className="text-[#CDB8E8]">$bhadmeinja</code>, <code className="text-[#CDB8E8]">$timeout</code>, <code className="text-[#CDB8E8]">$kick</code>) can target configured bot owners.
              </p>
            </div>
          </div>
          {ownerProtection && (
            <button
              type="button"
              disabled={savingOwnerProtection}
              onClick={() => void executeOwnerProtectionToggle(undefined, undefined, !ownerProtection.enabled)}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium transition ${
                ownerProtection.enabled
                  ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-amber-400/30 bg-amber-500/10 text-amber-200'
              }`}
            >
              {ownerProtection.enabled ? 'Global Protection: ON' : 'Global Protection: OFF'}
            </button>
          )}
        </div>

        {ownerProtection ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {ownerProtection.owners.map((owner) => (
                <div
                  key={owner.userId}
                  className="flex items-center justify-between rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#B9A1D6]/15 font-semibold text-xs text-[#B9A1D6]">
                      {owner.username.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[#F2F0F4]">{owner.username}</p>
                      <p className="font-mono text-[11px] text-[#9895A0]">ID: {owner.userId}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <StatusPill
                      status={owner.isProtected ? 'online' : 'not_configured'}
                      label={owner.isProtected ? 'Protected' : 'Allow Moderation'}
                    />
                    <button
                      type="button"
                      disabled={savingOwnerProtection}
                      onClick={() => handleRequestOwnerToggle(owner.userId, owner.username, owner.allowModeration)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        owner.allowModeration
                          ? 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-[#B9A1D6]/30 bg-[#121218] text-[#F2F0F4] hover:bg-[#22222B]'
                      }`}
                    >
                      {owner.allowModeration ? 'Allow Moderation' : 'Protected'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#9895A0]">Loading owner protection configuration...</p>
        )}
      </SurfaceCard>

      {/* Command Access Manager (Dashboard Authorization & Bootstrap Recovery) */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <UserCheck className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                Command Access Manager (Dashboard Authorization &amp; Bootstrap Recovery)
              </h2>
              <p className="text-xs text-[#9895A0]">
                Grant or revoke command access for Discord accounts without needing access to lost owner accounts or editing <code className="text-[#CDB8E8]">.env</code> files.
              </p>
            </div>
          </div>
          <StatusPill status="active" label="Bootstrap Recovery Active" />
        </div>

        {/* Grant Access Form */}
        <div className="rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F2F0F4]">
            <UserPlus className="h-4 w-4 text-[#B9A1D6]" />
            <span>Grant Command Access to Discord Account</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Discord User ID (Required)</span>
              <input
                type="text"
                value={addUserId}
                onChange={(e) => setAddUserId(e.target.value)}
                placeholder="e.g. 200000000000000002"
                className="w-full font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Username (Optional)</span>
              <input
                type="text"
                value={addUsername}
                onChange={(e) => setAddUsername(e.target.value)}
                placeholder="e.g. mynewaccount"
                className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9895A0]">
              <span>Note / Reason (Optional)</span>
              <input
                type="text"
                value={addNote}
                onChange={(e) => setAddNote(e.target.value)}
                placeholder="e.g. Recovery grant for new main account"
                className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F2F0F4]/8 pt-1">
            <div className="flex items-center gap-3 text-xs text-[#9895A0]">
              <span>Scope:</span>
              <label className="flex cursor-pointer items-center gap-1.5 text-[#F2F0F4]">
                <input
                  type="radio"
                  name="grantScope"
                  checked={addScope === 'all'}
                  onChange={() => setAddScope('all')}
                  className="accent-[#B9A1D6]"
                />
                <span>All Restricted Commands</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[#F2F0F4]">
                <input
                  type="radio"
                  name="grantScope"
                  checked={addScope === 'categories'}
                  onChange={() => setAddScope('categories')}
                  className="accent-[#B9A1D6]"
                />
                <span>Selected Categories</span>
              </label>
            </div>

            <button
              type="button"
              disabled={savingCommandAccess || !addUserId.trim()}
              onClick={() => void handleAddCommandAccess()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#B9A1D6] px-4 py-1.5 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Grant Command Access
            </button>
          </div>

          {addScope === 'categories' && (
            <div className="flex flex-wrap gap-2 border-t border-[#F2F0F4]/8 pt-2">
              {['music', 'moderation', 'games', 'tokens', 'general', 'automation'].map((cat) => (
                <label
                  key={cat}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                    addCategories.includes(cat)
                      ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                      : 'border-[#F2F0F4]/12 text-[#9895A0]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={addCategories.includes(cat)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setAddCategories((prev) => [...prev, cat]);
                      } else {
                        setAddCategories((prev) => prev.filter((c) => c !== cat));
                      }
                    }}
                    className="sr-only"
                  />
                  <span className="capitalize">{cat}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Authorizations List */}
        {commandAccess ? (
          <div className="space-y-3">
            <div className="text-xs font-medium text-[#F2F0F4]">
              Active Dashboard Command Authorizations ({commandAccess.authorizations.length})
            </div>
            {commandAccess.authorizations.length === 0 ? (
              <p className="text-xs text-[#9895A0]">
                No dynamic command authorizations granted yet. Only configured <code className="text-[#CDB8E8]">.env</code> owners currently hold command access.
              </p>
            ) : (
              <div className="space-y-2">
                {commandAccess.authorizations.map((auth) => (
                  <div
                    key={auth.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-3.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#F2F0F4]">
                          {auth.username ?? `User (${auth.userId})`}
                        </span>
                        <span className="font-mono text-[11px] text-[#9895A0]">{auth.userId}</span>
                        <span className="rounded bg-[#B9A1D6]/15 px-2 py-0.5 text-[10px] font-medium uppercase text-[#CDB8E8]">
                          {auth.scope}
                        </span>
                      </div>
                      {auth.note && <p className="mt-1 text-[11px] text-[#9895A0]">Note: {auth.note}</p>}
                      <p className="mt-0.5 text-[10px] text-[#9895A0]/80">
                        Granted by <code className="text-[#CDB8E8]">{auth.grantedBy}</code> on {new Date(auth.createdAt).toLocaleDateString()}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={savingCommandAccess}
                      onClick={() => setRevokeTargetUserId(auth.userId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-[#9895A0]">Loading command access authorizations...</p>
        )}
      </SurfaceCard>

      {/* Admin Management (Bot Administrators) */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                Bot Admin Management
              </h2>
              <p className="text-xs text-[#9895A0]">
                Register or remove bot administrators by Discord User ID. Administrators can run admin bot commands (<code className="text-[#CDB8E8]">$addadmin</code>, <code className="text-[#CDB8E8]">$removeadmin</code>, <code className="text-[#CDB8E8]">$adminlist</code>).
              </p>
            </div>
          </div>
        </div>

        {/* Add Admin Form */}
        <div className="rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-4 space-y-3">
          <p className="text-xs font-semibold text-[#F2F0F4]">Register New Bot Administrator</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={addAdminUserId}
              onChange={(e) => setAddAdminUserId(e.target.value)}
              placeholder="Discord User ID (Required)"
              className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
            />
            <input
              type="text"
              value={addAdminUsername}
              onChange={(e) => setAddAdminUsername(e.target.value)}
              placeholder="Username (Optional)"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
            />
            <input
              type="text"
              value={addAdminNote}
              onChange={(e) => setAddAdminNote(e.target.value)}
              placeholder="Note / Reason (Optional)"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
            />
          </div>
          <button
            type="button"
            disabled={savingAdmin || !addAdminUserId.trim()}
            onClick={() => void handleAddAdmin()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B9A1D6] px-4 py-1.5 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Register Admin
          </button>
        </div>

        {/* Admin List */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#F2F0F4]">Registered Administrators ({admins.length})</p>
          {admins.length === 0 ? (
            <p className="text-xs text-[#9895A0]">No dynamic bot administrators registered yet. Only top-level <code className="text-[#CDB8E8]">.env</code> owners exist.</p>
          ) : (
            <div className="space-y-2">
              {admins.map((adm) => (
                <div
                  key={adm.userId}
                  className="flex items-center justify-between rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-3 text-xs"
                >
                  <div>
                    <span className="font-semibold text-[#F2F0F4]">{adm.username ?? `Admin (${adm.userId})`}</span>
                    <span className="font-mono text-[11px] text-[#9895A0] ml-2">{adm.userId}</span>
                    {adm.note && <p className="text-[11px] text-[#9895A0]">Note: {adm.note}</p>}
                  </div>
                  <button
                    type="button"
                    disabled={savingAdmin}
                    onClick={() => setRemoveAdminUserId(adm.userId)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SurfaceCard>

      {/* Profile Watcher */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <Eye className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                Profile Watcher (Daily Profile Monitoring)
              </h2>
              <p className="text-xs text-[#9895A0]">
                Monitors global username, display name, global avatar, server nickname, and server avatar. Sends owner DM alerts on detected changes.
              </p>
            </div>
          </div>
        </div>

        {/* Add Target Form */}
        <div className="rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-4 space-y-3">
          <p className="text-xs font-semibold text-[#F2F0F4]">Add Monitored Discord User</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={addWatcherUserId}
              onChange={(e) => setAddWatcherUserId(e.target.value)}
              placeholder="Discord User ID (Required)"
              className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
            />
            <input
              type="text"
              value={addWatcherUsername}
              onChange={(e) => setAddWatcherUsername(e.target.value)}
              placeholder="Username / Label (Optional)"
              className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
            />
          </div>
          <button
            type="button"
            disabled={savingWatcher || !addWatcherUserId.trim()}
            onClick={() => void handleAddWatcherTarget()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B9A1D6] px-4 py-1.5 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add to Watch List
          </button>
        </div>

        {/* Watched Targets List */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#F2F0F4]">Monitored Users ({profileTargets.length})</p>
          {profileTargets.length === 0 ? (
            <p className="text-xs text-[#9895A0]">No users added to Profile Watcher list yet.</p>
          ) : (
            <div className="space-y-2">
              {profileTargets.map((target) => (
                <div
                  key={target.userId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2F0F4]/8 bg-[#191920] p-3.5 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#F2F0F4]">{target.username ?? `User (${target.userId})`}</span>
                      <span className="font-mono text-[11px] text-[#9895A0]">{target.userId}</span>
                      <StatusPill status={target.enabled ? 'active' : 'not_configured'} label={target.enabled ? 'Monitoring' : 'Paused'} />
                    </div>
                    <p className="mt-1 text-[10px] text-[#9895A0]">
                      Last Check: {target.lastCheckAt ? new Date(target.lastCheckAt).toLocaleString() : 'Pending daily check'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingWatcher}
                      onClick={() => void handleToggleWatcherTarget(target.userId, target.enabled)}
                      className={`rounded-lg border px-3 py-1 text-xs font-medium ${
                        target.enabled ? 'border-amber-400/30 bg-amber-500/10 text-amber-200' : 'border-[#B9A1D6]/30 bg-[#B9A1D6]/10 text-[#CDB8E8]'
                      }`}
                    >
                      {target.enabled ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      disabled={savingWatcher}
                      onClick={() => void handleRemoveWatcherTarget(target.userId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </SurfaceCard>

      {/* DM Notifications & Delivery Telemetry */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                DM Notification Preferences &amp; Delivery Log
              </h2>
              <p className="text-xs text-[#9895A0]">
                Control optional DMs or run <code className="text-[#CDB8E8]">$notifications</code> in Discord. Moderation &amp; active No-Prefix notices remain always enabled.
              </p>
            </div>
          </div>
          {notifSummary && (
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200">
                Sent: {notifSummary.sent}
              </span>
              <span className="rounded-lg border border-[#B9A1D6]/30 bg-[#B9A1D6]/10 px-2.5 py-1 text-[#CDB8E8]">
                Queued/Scheduled: {notifSummary.pending + notifSummary.scheduled}
              </span>
              <span className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1 text-amber-200">
                DMs Closed (50007): {notifSummary.dmDisabled}
              </span>
            </div>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            {notifPrefs ? (
              (
                [
                  {
                    key: 'dmsEnabled' as const,
                    label: 'Master Optional DMs',
                    desc: 'Enable or mute non-essential economy, reminder, giveaway & community DMs.',
                    value: notifPrefs.dmsEnabled
                  },
                  {
                    key: 'economyDms' as const,
                    label: 'Economy & Reward Receipts',
                    desc: 'Daily check-ins, member token transfers, refunds, and owner adjustments.',
                    value: notifPrefs.economyDms
                  },
                  {
                    key: 'communityDms' as const,
                    label: 'Community & Event DMs',
                    desc: 'Giveaway wins, scheduled reminders, reputation awards, and Temp VC transfers.',
                    value: notifPrefs.communityDms
                  },
                  {
                    key: 'reactionRoleDms' as const,
                    label: 'Reaction-Role DMs (Opt-In)',
                    desc: 'Receive a DM confirmation whenever you toggle self-assignable roles.',
                    value: notifPrefs.reactionRoleDms
                  }
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-4 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3.5"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F2F0F4]">{item.label}</p>
                    <p className="mt-0.5 text-[11px] text-[#9895A0]">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingNotifs}
                    onClick={() =>
                      void handleToggleNotifPref({ [item.key]: !item.value }, item.label)
                    }
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      item.value
                        ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/12 text-[#9895A0]'
                    }`}
                  >
                    {item.value ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              ))
            ) : (
              <p className="text-xs text-[#9895A0]">Loading DM preferences...</p>
            )}
          </div>

          <div className="space-y-4">
            {/* Live Premium DM Embed Preview */}
            <div className="rounded-xl border border-[#F2F0F4]/10 border-l-4 border-l-[#B9A1D6] bg-[#121218] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-[#9895A0]">
                <span className="font-medium text-[#CDB8E8]">Teaa~ · No-Prefix Entitlement</span>
                <span>DM Embed Preview</span>
              </div>
              <p className="text-sm font-semibold text-[#F2F0F4]">No-Prefix Access Activated</p>
              <p className="text-xs leading-relaxed text-[#9895A0]">
                Your Token Shop purchase succeeded and your Teaa~ No-Prefix access is now active. Type commands like <code className="text-[#CDB8E8]">play after hours</code> without a prefix.
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded-lg bg-[#0B0B0E] p-2">
                  <span className="block text-[#9895A0]">Plan &amp; Scope</span>
                  <span className="font-medium text-[#F2F0F4]">1 Month · Server</span>
                </div>
                <div className="rounded-lg bg-[#0B0B0E] p-2">
                  <span className="block text-[#9895A0]">Status Check</span>
                  <span className="font-medium text-[#F2F0F4]">$noprefix check</span>
                </div>
              </div>
              <p className="pt-1 text-[10px] text-[#9895A0]">Teaa~ · Where Your Community Comes Alive.</p>
            </div>

            {notifHistory.length > 0 && (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {notifHistory.slice(0, 6).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-[#F2F0F4]/8 bg-[#0B0B0E]/70 px-3 py-2 text-[11px]"
                  >
                    <span className="font-medium text-[#F2F0F4]">
                      {item.eventType} <span className="text-[#9895A0]">({item.category})</span>
                    </span>
                    <span className="text-[#CDB8E8]">{item.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SurfaceCard>

      <SurfaceCard className="p-6">
        <h2 className="text-sm font-semibold text-[#F2F0F4]">Security Audit Trail</h2>
        {auditLogs.length === 0 ? (
          <p className="mt-3 text-sm text-[#9895A0]">No audit log entries recorded yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[#F2F0F4]/6">
            {auditLogs.slice(0, 15).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div>
                  <span className="font-medium text-[#F2F0F4]">{entry.action}</span>
                  {entry.details && <span className="ml-2 text-[#9895A0]">— {entry.details}</span>}
                </div>
                <span className="text-[#9895A0]">
                  {entry.actorId} · {new Date(entry.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>

      <ConfirmDialog
        open={handoverOpen}
        title="Release active host lease?"
        description="This creates a fresh SQLite backup and releases the exclusive host lock so a secondary trusted Windows PC can take over safely."
        confirmLabel="Backup & Release Lease"
        onConfirm={() => {
          setHandoverOpen(false);
          void onHandover();
        }}
        onCancel={() => setHandoverOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingConfirmOwner)}
        title="Allow moderation against bot owner?"
        description={`Are you sure you want to allow moderation actions against owner ${pendingConfirmOwner?.username} (${pendingConfirmOwner?.userId})? This will permit authorized server moderators to target this account with moderation commands ($stfu, $bhadmeinja, $timeout, etc.). Every change is logged to security audit events.`}
        confirmLabel="Confirm (Allow Moderation)"
        onConfirm={() => {
          if (pendingConfirmOwner) {
            const target = pendingConfirmOwner;
            setPendingConfirmOwner(null);
            void executeOwnerProtectionToggle(target.userId, true);
          }
        }}
        onCancel={() => setPendingConfirmOwner(null)}
      />

      <ConfirmDialog
        open={Boolean(revokeTargetUserId)}
        title="Revoke command access?"
        description={`Are you sure you want to revoke command access for Discord user ${revokeTargetUserId}? They will immediately lose access to restricted Teaa commands.`}
        confirmLabel="Revoke Access"
        onConfirm={() => {
          if (revokeTargetUserId) {
            const target = revokeTargetUserId;
            setRevokeTargetUserId(null);
            void handleRevokeCommandAccess(target);
          }
        }}
        onCancel={() => setRevokeTargetUserId(null)}
      />

      <ConfirmDialog
        open={Boolean(removeAdminUserId)}
        title="Remove Bot Administrator?"
        description={`Are you sure you want to remove Discord user ${removeAdminUserId} from Teaa bot administrators?`}
        confirmLabel="Remove Administrator"
        onConfirm={() => {
          if (removeAdminUserId) {
            const target = removeAdminUserId;
            setRemoveAdminUserId(null);
            void handleRemoveAdmin(target);
          }
        }}
        onCancel={() => setRemoveAdminUserId(null)}
      />
    </div>
  );
}

export function ServerLogsView({
  defaultGuildId,
  servers,
  onToast
}: {
  defaultGuildId: string;
  servers: ServerSettings[];
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [selectedGuildId, setSelectedGuildId] = useState(defaultGuildId);
  const selectedServer = servers.find((s) => s.guildId === selectedGuildId) ?? servers[0];
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [defaultChannelId, setDefaultChannelId] = useState('');
  const [categories, setCategories] = useState<Record<string, boolean>>({});

  const LOG_CATEGORY_LABELS: Record<string, string> = {
    member_join_leave: 'Member Joins & Leaves',
    member_profile_update: 'Member Nicknames & Avatars',
    member_role_change: 'Member Role Changes',
    message_delete: 'Message Deletions (with diffs)',
    message_edit: 'Message Edits (before & after)',
    message_bulk_delete: 'Bulk Message Deletions',
    voice_join_leave: 'Voice Joins & Leaves',
    voice_move: 'Voice Channel Movement',
    voice_mute_deafen: 'Voice Mute & Deafen',
    role_change: 'Role Creation, Deletion & Diffs',
    channel_change: 'Channel Creation & Settings',
    channel_permission_change: 'Channel Permission Overwrites',
    server_settings_change: 'Server Name, Icon & Settings',
    ban_unban: 'Member Bans & Unbans',
    timeout_change: 'Member Timeouts & Expiry',
    moderation_action: 'Moderation Actions & Cases',
    confession_moderation: 'Confession Audit Events',
    suggestion_decision: 'Suggestion Decisions',
    role_panel_change: 'Role Panel Changes'
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    sonoraApi
      .getServerLogSettings(selectedGuildId)
      .then((res) => {
        if (!active) return;
        setEnabled(res.enabled);
        setDefaultChannelId(res.defaultChannelId ?? '');
        setCategories(res.categories ?? {});
      })
      .catch((err) => {
        if (!active) return;
        onToast('error', err instanceof Error ? err.message : 'Failed to load log settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedGuildId, onToast]);

  async function handleSaveLogSettings() {
    setSaving(true);
    try {
      const res = await sonoraApi.updateServerLogSettings({
        guildId: selectedGuildId,
        enabled,
        defaultChannelId: defaultChannelId.trim() || null,
        categories
      });
      setEnabled(res.enabled);
      setDefaultChannelId(res.defaultChannelId ?? '');
      setCategories(res.categories ?? {});
      onToast('success', `Saved Server Logs 2.0 configuration for ${selectedServer?.guildName ?? 'server'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save server log settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTestLog() {
    if (!defaultChannelId.trim()) {
      onToast('error', 'Set a Default Log Channel ID before sending a test log embed.');
      return;
    }
    setTesting(true);
    try {
      const res = await sonoraApi.sendTestServerLog(selectedGuildId);
      onToast('success', `Sent sample Server Logs 2.0 test embed to channel ${res.channelId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to send test log embed.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Server Control"
        title="Server Logs 2.0 & Audit Delivery"
        subtitle="Detailed before-and-after change diffs, Audit Log executor correlation, and category-themed audit embeds."
        action={
          servers.length > 1 ? (
            <select
              value={selectedGuildId}
              onChange={(e) => setSelectedGuildId(e.target.value)}
              className="rounded-xl border border-[#F2F0F4]/12 bg-[#191920] px-4 py-2 text-sm text-[#F2F0F4]"
            >
              {servers.map((srv) => (
                <option key={srv.guildId} value={srv.guildId}>
                  {srv.guildName}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      <SurfaceCard elevated className="p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-[#B9A1D6]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F2F0F4]">
                Server Logs 2.0 Configuration ({selectedServer?.guildName ?? 'Guild'})
              </h2>
              <p className="text-xs text-[#9895A0]">
                Logs deliver automatically to your target channel with executor attribution and exact property diffs.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <StatusPill
              status={enabled && defaultChannelId ? 'active' : 'not_configured'}
              label={enabled && defaultChannelId ? 'Logging Active' : 'Logging Disabled / No Channel'}
            />
            <button
              type="button"
              onClick={() => setEnabled(!enabled)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                enabled
                  ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                  : 'border-amber-400/30 bg-amber-500/10 text-amber-200'
              }`}
            >
              {enabled ? 'Master Logging: ON' : 'Master Logging: OFF'}
            </button>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-[#9895A0]">Loading server log configuration...</p>
        ) : (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-[#9895A0]">
                <span>Default Log Channel ID (Required)</span>
                <input
                  type="text"
                  value={defaultChannelId}
                  onChange={(e) => setDefaultChannelId(e.target.value)}
                  placeholder="e.g. 123456789012345678"
                  className="w-full font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
                />
              </label>

              <div className="flex items-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveLogSettings()}
                  className="flex-1 rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
                >
                  Save Log Settings
                </button>
                <button
                  type="button"
                  disabled={testing || !defaultChannelId.trim()}
                  onClick={() => void handleSendTestLog()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#B9A1D6]/40 bg-[#B9A1D6]/10 px-4 py-2 text-xs font-semibold text-[#CDB8E8] hover:bg-[#B9A1D6]/20 disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send Test Log
                </button>
              </div>
            </div>

            <div className="border-t border-[#F2F0F4]/8 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F2F0F4]">Event Category Toggles (19 Categories)</span>
                <span className="text-[11px] text-[#9895A0]">Check to enable / uncheck to mute category</span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(LOG_CATEGORY_LABELS).map(([cat, label]) => (
                  <label
                    key={cat}
                    className={`flex items-center gap-2 rounded-xl border p-3 text-xs cursor-pointer transition ${
                      categories[cat] !== false
                        ? 'border-[#B9A1D6]/30 bg-[#191920] text-[#F2F0F4]'
                        : 'border-[#F2F0F4]/8 bg-[#0B0B0E] text-[#9895A0]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={categories[cat] !== false}
                      onChange={(e) => setCategories({ ...categories, [cat]: e.target.checked })}
                      className="accent-[#B9A1D6]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-[#F2F0F4]">{label}</p>
                      <p className="font-mono text-[10px] text-[#9895A0]">{cat}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}

export function BotControlView({
  health,
  onHandover
}: {
  health: HealthResponse;
  onHandover: () => void;
}) {
  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Bot Control"
        title="Service Health & Host Controls"
        subtitle="Inspect live status of Discord client, Fastify API bridge, Lavalink audio engine, and SQLite database."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SurfaceCard elevated className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#9895A0]">Discord Client</span>
            <StatusPill status={health.discord.status} label={health.discord.status.toUpperCase()} />
          </div>
          <p className="text-sm font-semibold text-[#F2F0F4]">Bot Gateway</p>
        </SurfaceCard>

        <SurfaceCard elevated className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#9895A0]">API Bridge</span>
            <StatusPill status={health.database.connected ? 'online' : 'offline'} label={health.database.connected ? 'Connected' : 'Offline'} />
          </div>
          <p className="text-sm font-semibold text-[#F2F0F4]">Fastify API</p>
        </SurfaceCard>

        <SurfaceCard elevated className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#9895A0]">Lavalink Audio</span>
            <StatusPill status={health.lavalink.status} label={health.lavalink.status.toUpperCase()} />
          </div>
          <p className="text-sm font-semibold text-[#F2F0F4]">Audio Engine</p>
        </SurfaceCard>

        <SurfaceCard elevated className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#9895A0]">SQLite Database</span>
            <StatusPill status={health.database.connected ? 'online' : 'offline'} label={`v${health.database.migrationVersion}`} />
          </div>
          <p className="text-sm font-semibold text-[#F2F0F4]">Migration v{health.database.migrationVersion}</p>
        </SurfaceCard>
      </div>

      <SurfaceCard elevated className="p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Cpu className="h-5 w-5 text-[#B9A1D6]" />
          <h2 className="text-sm font-semibold text-[#F2F0F4]">Host Lease &amp; Process Control</h2>
        </div>
        <p className="text-xs leading-relaxed text-[#9895A0]">
          Teaa~ uses an exclusive host lock lease to ensure only one process manages Discord gateway events at a time. Releasing the lease automatically generates a fresh SQLite backup.
        </p>

        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={onHandover}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500/15 border border-amber-400/30 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <Power className="h-4 w-4" />
            Release Host Lock / Restart Lease
          </button>
        </div>
      </SurfaceCard>
    </div>
  );
}

export function AdminManagementView({
  onToast
}: {
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [admins, setAdmins] = useState<Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>>([]);
  const [configOwners, setConfigOwners] = useState<string[]>([]);
  const [primaryOwnerId, setPrimaryOwnerId] = useState<string>('');
  const [secondaryOwners, setSecondaryOwners] = useState<Array<{ userId: string; username: string | null; addedBy: string; note: string | null; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);

  // Admin form state
  const [addUserId, setAddUserId] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [addNote, setAddNote] = useState('');

  // Secondary Owner form state
  const [addOwnerUserId, setAddOwnerUserId] = useState('');
  const [addOwnerUsername, setAddOwnerUsername] = useState('');
  const [addOwnerNote, setAddOwnerNote] = useState('');

  const [saving, setSaving] = useState(false);
  const [removeTargetUserId, setRemoveTargetUserId] = useState<string | null>(null);
  const [removeOwnerTargetUserId, setRemoveOwnerTargetUserId] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [adminRes, ownerRes] = await Promise.all([
        sonoraApi.getAdmins(),
        sonoraApi.getOwners().catch(() => null)
      ]);
      setAdmins(adminRes.admins);
      setConfigOwners(adminRes.configuredOwnerIds);
      if (ownerRes) {
        setPrimaryOwnerId(ownerRes.primaryOwnerId);
        setSecondaryOwners(ownerRes.secondaryOwners);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load security management data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  async function handleAddAdmin() {
    if (!addUserId.trim() || !/^\d{15,22}$/.test(addUserId.trim())) {
      onToast('error', 'Enter a valid Discord User ID (15-22 digits).');
      return;
    }
    setSaving(true);
    try {
      const res = await sonoraApi.addAdmin({
        userId: addUserId.trim(),
        username: addUsername.trim() || undefined,
        note: addNote.trim() || undefined
      });
      setAdmins(res.admins);
      setAddUserId('');
      setAddUsername('');
      setAddNote('');
      onToast('success', `Registered user ${addUserId.trim()} as Bot Administrator.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add administrator.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveAdmin(userId: string) {
    setSaving(true);
    try {
      const res = await sonoraApi.removeAdmin(userId);
      setAdmins(res.admins);
      onToast('success', `Removed administrator ${userId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove admin.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSecondaryOwner() {
    if (!addOwnerUserId.trim() || !/^\d{15,22}$/.test(addOwnerUserId.trim())) {
      onToast('error', 'Enter a valid Discord User ID (15-22 digits).');
      return;
    }
    setSaving(true);
    try {
      const res = await sonoraApi.addSecondaryOwner({
        userId: addOwnerUserId.trim(),
        username: addOwnerUsername.trim() || undefined,
        note: addOwnerNote.trim() || undefined
      });
      setSecondaryOwners(res.secondaryOwners);
      setAddOwnerUserId('');
      setAddOwnerUsername('');
      setAddOwnerNote('');
      onToast('success', `Granted secondary bot owner privileges to ${addOwnerUserId.trim()}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add secondary owner.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveSecondaryOwner(userId: string) {
    setSaving(true);
    try {
      const res = await sonoraApi.removeSecondaryOwner(userId);
      setSecondaryOwners(res.secondaryOwners);
      onToast('success', `Revoked secondary owner privileges from ${userId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove secondary owner.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Security & Access"
        title="Owner & Admin Management"
        subtitle="Manage primary owner, persistent secondary owners, and registered bot administrators."
      />

      {/* Owner Management Section */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-[#F2F0F4]/8 pb-4">
          <ShieldAlert className="h-5 w-5 text-[#B9A1D6]" />
          <div>
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Owner Management (Primary Owner Only)</h2>
            <p className="text-xs text-[#9895A0]">Secondary owners receive 100% full owner authorization across Discord commands and dashboard controls.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={addOwnerUserId}
            onChange={(e) => setAddOwnerUserId(e.target.value)}
            placeholder="Secondary Owner Discord User ID (15-22 digits)"
            className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={addOwnerUsername}
            onChange={(e) => setAddOwnerUsername(e.target.value)}
            placeholder="Username (Optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={addOwnerNote}
            onChange={(e) => setAddOwnerNote(e.target.value)}
            placeholder="Note / Reason (Optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
        </div>

        <button
          type="button"
          disabled={saving || !addOwnerUserId.trim()}
          onClick={() => void handleAddSecondaryOwner()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
        >
          <UserPlus className="h-4 w-4" />
          Add Secondary Owner
        </button>
      </SurfaceCard>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Primary & Secondary Owners Display */}
        <SurfaceCard elevated className="p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[#F2F0F4]">Bot Owners</h2>
          <div className="space-y-2">
            {configOwners.map((id) => (
              <div key={id} className="flex items-center justify-between rounded-xl bg-[#191920] p-3 text-xs">
                <div>
                  <span className="font-mono text-[#F2F0F4]">{id}</span>
                  {id === primaryOwnerId && <span className="ml-2 text-[11px] text-[#B9A1D6]">(Primary Owner)</span>}
                </div>
                <StatusPill status="active" label="Primary Owner (Immutable)" />
              </div>
            ))}

            {secondaryOwners.map((owner) => (
              <div key={owner.userId} className="flex items-center justify-between rounded-xl bg-[#191920] p-3 text-xs">
                <div>
                  <span className="font-semibold text-[#F2F0F4]">{owner.username ?? `Owner (${owner.userId})`}</span>
                  <span className="font-mono text-[11px] text-[#9895A0] ml-2">{owner.userId}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status="active" label="Secondary Owner" />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setRemoveOwnerTargetUserId(owner.userId)}
                    className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20"
                  >
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        </SurfaceCard>

        {/* Bot Administrators Display */}
        <SurfaceCard elevated className="p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[#F2F0F4]">Registered Bot Administrators ({admins.length})</h2>
          {loading ? (
            <p className="text-xs text-[#9895A0]">Loading administrators...</p>
          ) : admins.length === 0 ? (
            <p className="text-xs text-[#9895A0]">No dynamic bot administrators registered yet.</p>
          ) : (
            <div className="space-y-2">
              {admins.map((adm) => (
                <div key={adm.userId} className="flex items-center justify-between rounded-xl bg-[#191920] p-3 text-xs">
                  <div>
                    <span className="font-semibold text-[#F2F0F4]">{adm.username ?? `Admin (${adm.userId})`}</span>
                    <span className="font-mono text-[11px] text-[#9895A0] ml-2">{adm.userId}</span>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setRemoveTargetUserId(adm.userId)}
                    className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>
      </div>

      {/* Admin Registration Card */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-[#F2F0F4]/8 pb-4">
          <Users className="h-5 w-5 text-[#B9A1D6]" />
          <div>
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Register New Bot Administrator</h2>
            <p className="text-xs text-[#9895A0]">Bot administrators can run administrative bot commands.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={addUserId}
            onChange={(e) => setAddUserId(e.target.value)}
            placeholder="Discord User ID (15-22 digits)"
            className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={addUsername}
            onChange={(e) => setAddUsername(e.target.value)}
            placeholder="Username (Optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={addNote}
            onChange={(e) => setAddNote(e.target.value)}
            placeholder="Note / Reason (Optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
        </div>

        <button
          type="button"
          disabled={saving || !addUserId.trim()}
          onClick={() => void handleAddAdmin()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
        >
          <UserPlus className="h-4 w-4" />
          Register Admin
        </button>
      </SurfaceCard>

      <ConfirmDialog
        open={Boolean(removeTargetUserId)}
        title="Remove Bot Administrator?"
        description={`Are you sure you want to remove Discord user ${removeTargetUserId} from Teaa bot administrators?`}
        confirmLabel="Remove Administrator"
        onConfirm={() => {
          if (removeTargetUserId) {
            const target = removeTargetUserId;
            setRemoveTargetUserId(null);
            void handleRemoveAdmin(target);
          }
        }}
        onCancel={() => setRemoveTargetUserId(null)}
      />

      <ConfirmDialog
        open={Boolean(removeOwnerTargetUserId)}
        title="Revoke Secondary Owner Status?"
        description={`Are you sure you want to revoke secondary bot owner privileges from Discord user ${removeOwnerTargetUserId}?`}
        confirmLabel="Revoke Owner Privileges"
        onConfirm={() => {
          if (removeOwnerTargetUserId) {
            const target = removeOwnerTargetUserId;
            setRemoveOwnerTargetUserId(null);
            void handleRemoveSecondaryOwner(target);
          }
        }}
        onCancel={() => setRemoveOwnerTargetUserId(null)}
      />
    </div>
  );
}

const CORE_COMMAND_CATALOG = [
  { name: 'play', category: 'music', level: 'Public', desc: 'Search and play audio from YouTube Music, SoundCloud or direct URL ($p / /play).' },
  { name: 'queue', category: 'music', level: 'Public', desc: 'Display the upcoming queued tracks with position reordering and stats.' },
  { name: 'skip', category: 'music', level: 'Public', desc: 'Skip the current playing track or vote skip with server members.' },
  { name: 'np', category: 'music', level: 'Public', desc: 'Display detailed now-playing track metadata and live progress bar.' },
  { name: 'volume', category: 'music', level: 'Public', desc: 'Adjust playback volume asynchronously without audio stream drops.' },
  { name: 'eq', category: 'music', level: 'Public', desc: 'Apply low-latency Lavalink equalizer audio filters (Studio, Bass, Vocal).' },
  { name: 'warn', category: 'moderation', level: 'Admin', desc: 'Issue formal member warnings and log moderation cases in database.' },
  { name: 'timeout', category: 'moderation', level: 'Admin', desc: 'Apply temporary Discord member timeouts with reason logging.' },
  { name: 'kick', category: 'moderation', level: 'Admin', desc: 'Kick member from server with security audit trail.' },
  { name: 'ban', category: 'moderation', level: 'Admin', desc: 'Ban member from server with security audit trail.' },
  { name: 'restart', category: 'system', level: 'Owner-Only', desc: 'Gracefully restart Discord bot gateway without dropping voice sessions.' },
  { name: 'token', category: 'tokens', level: 'Owner-Only', desc: 'Grant or revoke no-prefix token economy subscriptions.' },
  { name: 'rank', category: 'utilities', level: 'Public', desc: 'View current member XP, level, and server leaderboard rank.' },
  { name: 'daily', category: 'tokens', level: 'Public', desc: 'Claim daily token economy rewards and view wallet balance.' },
  { name: 'game', category: 'games', level: 'Public', desc: 'Launch 9 interactive community games (trivia, rock-paper-scissors, coinflip).' }
];

export function CommandManagementView({
  onToast
}: {
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [auths, setAuths] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Grant Form State
  const [grantUserId, setGrantUserId] = useState('');
  const [grantUsername, setGrantUsername] = useState('');
  const [grantScope, setGrantScope] = useState<'global' | 'guild'>('global');
  const [grantCategories, setGrantCategories] = useState<string[]>(['music', 'voice']);

  // Revoke state
  const [revokeTargetUserId, setRevokeTargetUserId] = useState<string | null>(null);

  // Command Explorer Search & Filter State
  const [cmdSearch, setCmdSearch] = useState('');
  const [cmdCategory, setCmdCategory] = useState('All');

  const formRef = useRef<HTMLDivElement | null>(null);

  const fetchAuths = useCallback(() => {
    sonoraApi
      .getCommandAccessSettings()
      .then((res) => setAuths(res.authorizations))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchAuths();
  }, [fetchAuths]);

  async function handleGrantAccess() {
    if (!grantUserId.trim()) return;
    setSaving(true);
    try {
      await sonoraApi.addCommandAccess({
        userId: grantUserId.trim(),
        username: grantUsername.trim() || undefined,
        scope: grantCategories.length > 0 ? 'categories' : 'all',
        categories: grantCategories
      });
      onToast('success', `Granted command access to user ${grantUserId}.`);
      setGrantUserId('');
      setGrantUsername('');
      fetchAuths();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to grant command access.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeAccess(userId: string) {
    setSaving(true);
    try {
      await sonoraApi.revokeCommandAccess(userId);
      onToast('info', `Revoked command access for user ${userId}.`);
      fetchAuths();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to revoke command access.');
    } finally {
      setSaving(false);
    }
  }

  function applyPreset(categories: string[]) {
    setGrantCategories(categories);
    onToast('info', `Applied ${categories.join(', ')} preset.`);
  }

  const filteredCommands = CORE_COMMAND_CATALOG.filter((cmd) => {
    const matchesSearch =
      cmd.name.toLowerCase().includes(cmdSearch.toLowerCase()) ||
      cmd.desc.toLowerCase().includes(cmdSearch.toLowerCase());
    const matchesCat = cmdCategory === 'All' || cmd.category === cmdCategory.toLowerCase();
    return matchesSearch && matchesCat;
  });

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Access Studio"
        title="Command Access & Permission Center"
        subtitle="Manage dynamic user grants, command permissions, presets, and inspect the bot command registry."
      />

      {/* Permission Policy Overview Card */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <div className="flex items-center gap-3 border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
          <ShieldCheck className="h-5 w-5 text-[#FF523B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Public-by-Default Permission Model</h2>
            <p className="text-xs text-[#63606A] dark:text-[#9895A0]">
              Teaa~ employs a 4-tier permission model. Ordinary server members can run all general &amp; music commands out of the box.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4 pt-1">
          <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs dark:border-[#20202B] dark:bg-[#12121A]">
            <span className="font-semibold text-[#FF523B]">Tier 1: Public</span>
            <p className="mt-1 text-[#63606A] dark:text-[#9895A0]">$play, $queue, $np, $rank, $daily</p>
          </div>
          <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs dark:border-[#20202B] dark:bg-[#12121A]">
            <span className="font-semibold text-blue-600 dark:text-blue-400">Tier 2: DJ / Voice</span>
            <p className="mt-1 text-[#63606A] dark:text-[#9895A0]">$skip, $volume, $eq, $move</p>
          </div>
          <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs dark:border-[#20202B] dark:bg-[#12121A]">
            <span className="font-semibold text-amber-600 dark:text-amber-400">Tier 3: Admin</span>
            <p className="mt-1 text-[#63606A] dark:text-[#9895A0]">$warn, $timeout, $kick, $ban</p>
          </div>
          <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs dark:border-[#20202B] dark:bg-[#12121A]">
            <span className="font-semibold text-purple-600 dark:text-purple-400">Tier 4: Owner-Only</span>
            <p className="mt-1 text-[#63606A] dark:text-[#9895A0]">$restart, $token, secondary owners</p>
          </div>
        </div>
      </SurfaceCard>

      {/* Grant Creation & Presets Card */}
      <div ref={formRef}>
        <SurfaceCard elevated className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
            <div className="flex items-center gap-2.5">
              <UserPlus className="h-5 w-5 text-[#FF523B]" />
              <div>
                <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Create Custom User Grant</h2>
                <p className="text-xs text-[#63606A] dark:text-[#9895A0]">Grant specific command category access to a Discord user.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#63606A] dark:text-[#9895A0]">Presets:</span>
              <button
                type="button"
                onClick={() => applyPreset(['music', 'voice', 'moderation', 'utilities', 'games', 'tokens'])}
                className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1 text-[11px] font-medium text-[#1A191B] hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
              >
                Full Access
              </button>
              <button
                type="button"
                onClick={() => applyPreset(['music', 'voice'])}
                className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1 text-[11px] font-medium text-[#1A191B] hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
              >
                Music Only
              </button>
              <button
                type="button"
                onClick={() => applyPreset(['moderation', 'utilities'])}
                className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1 text-[11px] font-medium text-[#1A191B] hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
              >
                Mod Only
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={grantUserId}
              onChange={(e) => setGrantUserId(e.target.value)}
              placeholder="Discord User ID (15-22 digits)"
              className="font-mono rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2.5 text-xs text-[#1A191B] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
            />
            <input
              type="text"
              value={grantUsername}
              onChange={(e) => setGrantUsername(e.target.value)}
              placeholder="Username (Optional)"
              className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2.5 text-xs text-[#1A191B] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
            />
            <select
              value={grantScope}
              onChange={(e) => setGrantScope(e.target.value as any)}
              className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2.5 text-xs text-[#1A191B] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
            >
              <option value="global">Global (All Allowlisted Servers)</option>
              <option value="guild">Selected Guild Only</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0] mb-2">
              Allowed Categories
            </label>
            <div className="flex flex-wrap gap-2">
              {['music', 'voice', 'moderation', 'utilities', 'games', 'fun', 'tokens'].map((cat) => {
                const checked = grantCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      if (checked) setGrantCategories((prev) => prev.filter((c) => c !== cat));
                      else setGrantCategories((prev) => [...prev, cat]);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      checked
                        ? 'border-[#FF523B]/40 bg-[#FF523B]/10 text-[#FF523B]'
                        : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#9895A0]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={saving || !grantUserId.trim()}
            onClick={() => void handleGrantAccess()}
            className="rounded-xl bg-[#FF523B] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#E63926] disabled:opacity-40"
          >
            Grant Command Access
          </button>
        </SurfaceCard>
      </div>

      {/* Active Authorizations Section */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
          <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
            Active Command Authorizations ({auths.length})
          </h2>
        </div>

        {loading ? (
          <p className="text-xs text-[#63606A] dark:text-[#9895A0]">Loading access settings...</p>
        ) : auths.length === 0 ? (
          <EmptyState
            icon={<SlidersHorizontal className="h-5 w-5" />}
            title="No custom user grants active"
            description="All ordinary members already have public access to general and music commands. Create a custom grant above if you wish to assign specialized category permissions to a specific user."
            action={
              <button
                type="button"
                onClick={() => formRef.current?.scrollIntoView({ behavior: 'smooth' })}
                className="rounded-xl bg-[#FF523B] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#E63926]"
              >
                Create First Grant
              </button>
            }
          />
        ) : (
          <div className="space-y-3">
            {auths.map((a) => (
              <div key={a.id} className="flex items-center justify-between rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 text-xs dark:border-[#282835] dark:bg-[#12121A]">
                <div>
                  <span className="font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{a.username ?? `User ${a.userId}`}</span>
                  <span className="font-mono text-[#63606A] dark:text-[#9895A0] ml-2">({a.userId})</span>
                  <span className="ml-3 rounded-full border border-[#FF523B]/30 bg-[#FF523B]/10 px-2.5 py-0.5 text-[10px] font-semibold text-[#FF523B] uppercase">
                    {a.scope}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setRevokeTargetUserId(a.userId)}
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-300"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Command Explorer (Catalog) */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
          <div>
            <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Bot Command Explorer (74 Commands)</h2>
            <p className="text-xs text-[#63606A] dark:text-[#9895A0]">Search and filter registered Discord commands and permission levels.</p>
          </div>

          <input
            type="text"
            value={cmdSearch}
            onChange={(e) => setCmdSearch(e.target.value)}
            placeholder="Search commands..."
            className="w-48 rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-1.5 text-xs text-[#1A191B] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {['All', 'Music', 'Voice', 'Moderation', 'Utilities', 'Games', 'Tokens', 'System'].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCmdCategory(cat)}
              className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${
                cmdCategory === cat
                  ? 'border-[#FF523B] bg-[#FF523B] text-white shadow-xs'
                  : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#9895A0]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredCommands.map((cmd) => (
            <div key={cmd.name} className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 text-xs dark:border-[#20202B] dark:bg-[#12121A]">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[#1A191B] dark:text-[#F3F1EC]">${cmd.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  cmd.level === 'Owner-Only'
                    ? 'border border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300'
                    : cmd.level === 'Admin'
                      ? 'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border border-[#FF523B]/30 bg-[#FF523B]/10 text-[#FF523B]'
                }`}>
                  {cmd.level}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#63606A] dark:text-[#9895A0]">{cmd.desc}</p>
            </div>
          ))}
        </div>
      </SurfaceCard>

      <ConfirmDialog
        open={Boolean(revokeTargetUserId)}
        title="Revoke Command Access Grant?"
        description={`Are you sure you want to revoke custom command access permissions for user ${revokeTargetUserId}?`}
        confirmLabel="Revoke Grant"
        onConfirm={() => {
          if (revokeTargetUserId) {
            const target = revokeTargetUserId;
            setRevokeTargetUserId(null);
            void handleRevokeAccess(target);
          }
        }}
        onCancel={() => setRevokeTargetUserId(null)}
      />
    </div>
  );
}

export function ModerationView({
  defaultGuildId,
  servers,
  onToast
}: {
  defaultGuildId: string;
  servers: ServerSettings[];
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [selectedGuildId, setSelectedGuildId] = useState(defaultGuildId);
  const [warnMessage, setWarnMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // Moderation form state
  const [modTargetUserId, setModTargetUserId] = useState('');
  const [modReason, setModReason] = useState('');
  const [modChannelId, setModChannelId] = useState('');
  const [modSlowmodeSeconds, setModSlowmodeSeconds] = useState(0);

  useEffect(() => {
    sonoraApi
      .getWarnMessage(selectedGuildId)
      .then((res) => setWarnMessage(res.defaultMessage))
      .catch(() => undefined);
  }, [selectedGuildId]);

  async function handleSaveWarnMessage() {
    setSaving(true);
    try {
      await sonoraApi.updateWarnMessage(selectedGuildId, warnMessage);
      onToast('success', 'Default warning message updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update warn message.');
    } finally {
      setSaving(false);
    }
  }

  async function handleExecuteAction(
    action: 'warn' | 'timeout' | 'kick' | 'ban' | 'lock_channel' | 'unlock_channel' | 'slowmode',
    extra?: { durationMinutes?: number; seconds?: number }
  ) {
    setSaving(true);
    try {
      const res = await sonoraApi.executeModerationAction({
        action,
        guildId: selectedGuildId,
        targetUserId: modTargetUserId.trim() || undefined,
        channelId: modChannelId.trim() || undefined,
        durationMinutes: extra?.durationMinutes,
        seconds: extra?.seconds,
        reason: modReason.trim() || undefined
      });
      if (res.ok) {
        onToast('success', `Executed ${action.toUpperCase()} action successfully.`);
        setModTargetUserId('');
        setModReason('');
      } else {
        onToast('error', res.error || `Failed to execute ${action}.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : `Failed to execute ${action}.`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Moderation & Safety"
        title="Moderation Center & Member Actions"
        subtitle="Issue member warnings, timeouts, kicks, bans, slowmode, and channel locks in real time."
      />

      {/* Member Moderation Actions Card */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-[#F2F0F4]/8 pb-4">
          <Shield className="h-5 w-5 text-[#B9A1D6]" />
          <div>
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Member Moderation Actions</h2>
            <p className="text-xs text-[#9895A0]">Issue warnings, timeouts, kicks, or bans directly from the dashboard.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            value={modTargetUserId}
            onChange={(e) => setModTargetUserId(e.target.value)}
            placeholder="Target Discord User ID (15-22 digits)"
            className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={modReason}
            onChange={(e) => setModReason(e.target.value)}
            placeholder="Moderation Reason / Note (Optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
        </div>

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving || !modTargetUserId.trim()}
            onClick={() => void handleExecuteAction('warn')}
            className="rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
          >
            Warn Member
          </button>
          <button
            type="button"
            disabled={saving || !modTargetUserId.trim()}
            onClick={() => void handleExecuteAction('timeout', { durationMinutes: 10 })}
            className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
          >
            Timeout (10m)
          </button>
          <button
            type="button"
            disabled={saving || !modTargetUserId.trim()}
            onClick={() => void handleExecuteAction('kick')}
            className="rounded-lg border border-orange-400/30 bg-orange-500/10 px-4 py-2 text-xs font-semibold text-orange-200 hover:bg-orange-500/20 disabled:opacity-40"
          >
            Kick Member
          </button>
          <button
            type="button"
            disabled={saving || !modTargetUserId.trim()}
            onClick={() => void handleExecuteAction('ban')}
            className="rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
          >
            Ban Member
          </button>
        </div>
      </SurfaceCard>

      {/* Channel Management Card */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-[#F2F0F4]/8 pb-4">
          <SlidersHorizontal className="h-5 w-5 text-[#B9A1D6]" />
          <div>
            <h2 className="text-sm font-semibold text-[#F2F0F4]">Channel Lock & Slowmode Controls</h2>
            <p className="text-xs text-[#9895A0]">Manage channel slowmode interval or lock text channels during raid spikes.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            value={modChannelId}
            onChange={(e) => setModChannelId(e.target.value)}
            placeholder="Discord Channel ID"
            className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <select
            value={modSlowmodeSeconds}
            onChange={(e) => setModSlowmodeSeconds(Number(e.target.value))}
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          >
            <option value={0}>Slowmode Off (0s)</option>
            <option value={5}>5 seconds</option>
            <option value={10}>10 seconds</option>
            <option value={30}>30 seconds</option>
            <option value={60}>1 minute (60s)</option>
            <option value={300}>5 minutes (300s)</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving || !modChannelId.trim()}
            onClick={() => void handleExecuteAction('slowmode', { seconds: modSlowmodeSeconds })}
            className="rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
          >
            Set Slowmode
          </button>
          <button
            type="button"
            disabled={saving || !modChannelId.trim()}
            onClick={() => void handleExecuteAction('lock_channel')}
            className="rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
          >
            Lock Channel
          </button>
          <button
            type="button"
            disabled={saving || !modChannelId.trim()}
            onClick={() => void handleExecuteAction('unlock_channel')}
            className="rounded-lg border border-[#F2F0F4]/12 px-4 py-2 text-xs font-semibold text-[#F2F0F4] hover:bg-[#191920] disabled:opacity-40"
          >
            Unlock Channel
          </button>
        </div>
      </SurfaceCard>

      {/* Editable Default Warning Message Card */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#F2F0F4]">Editable Default Warning Message ($warn @user)</h2>
        <textarea
          rows={3}
          value={warnMessage}
          onChange={(e) => setWarnMessage(e.target.value)}
          placeholder="Default warning text..."
          className="w-full rounded-xl border border-[#F2F0F4]/12 bg-[#121218] p-3 text-xs text-[#F2F0F4]"
        />
        <button
          type="button"
          disabled={saving || !warnMessage.trim()}
          onClick={() => void handleSaveWarnMessage()}
          className="rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
        >
          Save Default Warning Message
        </button>
      </SurfaceCard>
    </div>
  );
}

const EQ_PRESETS = [
  { id: 'studio', name: 'Studio Reference', desc: 'Flat frequency response tuned for analytical monitoring.', bars: [50, 50, 50, 50, 50, 50, 50] },
  { id: 'bass', name: 'Bass Boost', desc: 'Enhanced sub-bass frequencies for electronic & hip-hop.', bars: [85, 75, 60, 50, 45, 40, 40] },
  { id: 'vocal', name: 'Vocal Clarity', desc: 'Boosted mid-range frequencies for speech & acoustic vocals.', bars: [35, 45, 75, 80, 70, 55, 45] },
  { id: 'treble', name: 'Treble Boost', desc: 'High-frequency emphasis for acoustic detail & cymbals.', bars: [40, 40, 45, 55, 70, 85, 90] },
  { id: 'flat', name: 'Flat Bypass', desc: 'Bypasses Lavalink DSP processing with zero latency.', bars: [50, 50, 50, 50, 50, 50, 50] }
];

export function MusicControlView({
  session,
  onCommand
}: {
  session: PlaybackSessionState;
  onCommand: (cmd: PlaybackCommand) => Promise<void>;
}) {
  const [selectedEq, setSelectedEq] = useState('studio');

  async function handleApplyEq(preset: string) {
    setSelectedEq(preset);
    await onCommand({ action: 'eq', preset: preset as any });
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Audio Lab"
        title="Playback Engine & Lavalink DSP Control"
        subtitle="Manage active playback, 1.2s Opus frame buffer, volume, and low-latency Equalizer audio filters."
      />

      {/* Active Session Audio Deck */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
          <div>
            <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Now Playing: {session.currentTrack?.title ?? 'No Track Playing'}</h2>
            <p className="text-xs text-[#63606A] dark:text-[#9895A0]">{session.currentTrack?.artist ?? 'Teaa~ Audio Engine'}</p>
          </div>
          <StatusPill status={session.voice.connected ? 'active' : 'offline'} label={session.status.toUpperCase()} />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void onCommand({ action: session.status === 'playing' ? 'pause' : 'resume' })}
            className="rounded-xl bg-[#FF523B] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#E63926]"
          >
            {session.status === 'playing' ? 'Pause' : 'Resume'}
          </button>
          <button
            type="button"
            onClick={() => void onCommand({ action: 'skip' })}
            className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-4 py-2 text-xs font-semibold text-[#1A191B] hover:bg-[#E8E5DF] dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC]"
          >
            Skip Track
          </button>
        </div>
      </SurfaceCard>

      {/* Visual Equalizer Preset Selector */}
      <SurfaceCard elevated className="p-6 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
          <Volume2 className="h-5 w-5 text-[#FF523B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">Lavalink DSP Equalizer Presets</h2>
            <p className="text-xs text-[#63606A] dark:text-[#9895A0]">Apply real-time 15-band Lavalink frequency filters asynchronously without audio drops.</p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {EQ_PRESETS.map((preset) => {
            const active = selectedEq === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => void handleApplyEq(preset.id)}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  active
                    ? 'border-[#FF523B] bg-[#FF523B]/5 dark:border-[#FF523B] dark:bg-[#FF523B]/10'
                    : 'border-[#E5E2DC] bg-[#F8F7F4] hover:border-[#D8D4CC] dark:border-[#282835] dark:bg-[#12121A]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-[#1A191B] dark:text-[#F3F1EC]">{preset.name}</span>
                    {active && <span className="rounded-full bg-[#FF523B] px-2 py-0.5 text-[10px] font-semibold text-white">Active</span>}
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#63606A] dark:text-[#9895A0] leading-relaxed">{preset.desc}</p>
                </div>

                {/* Visual EQ Frequency Bar Graph */}
                <div className="mt-4 flex items-end gap-1.5 h-10 border-t border-[#E5E2DC] pt-3 dark:border-[#20202B]">
                  {preset.bars.map((height, idx) => (
                    <div
                      key={idx}
                      style={{ height: `${height}%` }}
                      className={`flex-1 rounded-t-sm transition-all duration-300 ${
                        active ? 'bg-[#FF523B]' : 'bg-[#D8D4CC] dark:bg-[#282835]'
                      }`}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </SurfaceCard>
    </div>
  );
}

export function ProfileWatcherView({
  onToast
}: {
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [targets, setTargets] = useState<any[]>([]);
  const [health, setHealth] = useState<{
    workerStatus: 'healthy' | 'degraded' | 'offline';
    workerId: string;
    lastCheckAt: string | null;
    checkedCount: number;
    diffsDetected: number;
    lastError: string | null;
    updatedAt: string | null;
    localBotStatus: 'online' | 'offline';
  } | null>(null);
  const [historyTarget, setHistoryTarget] = useState<any | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [addUserId, setAddUserId] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);

  const loadOverview = async () => {
    try {
      const [targetsRes, healthRes] = await Promise.all([
        sonoraApi.getProfileWatcherTargets(),
        sonoraApi.getProfileWatcherHealth().catch(() => null)
      ]);
      setTargets(targetsRes.targets);
      if (healthRes) setHealth(healthRes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load Profile Watcher data.');
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  async function handleAddTarget() {
    if (!addUserId.trim()) return;
    setSaving(true);
    try {
      await sonoraApi.addProfileWatcherTarget({ userId: addUserId.trim(), username: addUsername.trim() || undefined });
      setAddUserId('');
      setAddUsername('');
      await loadOverview();
      onToast('success', `Added user ${addUserId.trim()} to Profile Watcher.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add target.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveTarget(userId: string) {
    setSaving(true);
    try {
      await sonoraApi.removeProfileWatcherTarget(userId);
      await loadOverview();
      onToast('success', `Removed user ${userId} from Profile Watcher.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove target.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleTarget(userId: string, currentEnabled: boolean) {
    setSaving(true);
    try {
      await sonoraApi.toggleProfileWatcherTarget(userId, !currentEnabled);
      await loadOverview();
      onToast('success', `${!currentEnabled ? 'Enabled' : 'Disabled'} monitoring for target.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to toggle target.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTriggerScan() {
    setScanning(true);
    try {
      const res = await sonoraApi.triggerProfileWatcherScan();
      onToast('success', res.message);
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to trigger scan.');
    } finally {
      setScanning(false);
    }
  }

  async function handleViewHistory(target: any) {
    try {
      const res = await sonoraApi.getProfileWatcherHistory(target.userId);
      setHistoryTarget(res.target ?? target);
      setHistory(res.history);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load change history.');
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Profile Monitoring"
        title="Profile Watcher (Cloud Worker & Snapshots)"
        subtitle="Monitors Discord username, display name, avatar, server nickname, and server avatar. Sends private owner DM alerts on detected changes."
        action={
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleTriggerScan()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] hover:bg-[#CDB8E8] disabled:opacity-40"
          >
            {scanning ? 'Scanning...' : 'Trigger Profile Check'}
          </button>
        }
      />

      {/* Cloud Worker & Service Health Panel */}
      <div className="grid gap-4 sm:grid-cols-3">
        <SurfaceCard elevated className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-[#9895A0]">Cloud Worker Status</span>
            <StatusPill
              status={health?.workerStatus === 'healthy' ? 'online' : health?.workerStatus === 'degraded' ? 'active' : 'offline'}
              label={
                health?.workerStatus === 'healthy'
                  ? 'Cloud Worker Live'
                  : health?.workerStatus === 'degraded'
                    ? 'Degraded / Retrying'
                    : 'Offline / Standby'
              }
            />
          </div>
          <p className="text-xs text-[#9895A0] pt-1">
            {health?.lastCheckAt
              ? `Last scan: ${new Date(health.lastCheckAt).toLocaleString()}`
              : 'Awaiting initial cloud execution'}
          </p>
        </SurfaceCard>

        <SurfaceCard elevated className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-[#9895A0]">Local Bot Gateway</span>
            <StatusPill
              status={health?.localBotStatus === 'online' ? 'online' : 'offline'}
              label={health?.localBotStatus === 'online' ? 'Local Bot Online' : 'Local Bot Offline'}
            />
          </div>
          <p className="text-xs text-[#9895A0] pt-1">
            Cloud worker operates independently when local bot or PC is powered off.
          </p>
        </SurfaceCard>

        <SurfaceCard elevated className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-[#9895A0]">Monitored Targets</span>
            <span className="font-mono text-lg font-bold text-[#F2F0F4]">{targets.length}</span>
          </div>
          <p className="text-xs text-[#9895A0] pt-1">
            {targets.filter((t) => t.enabled).length} active target(s) scheduled for monitoring.
          </p>
        </SurfaceCard>
      </div>

      {/* Add Target Section */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#F2F0F4]">Add Monitored Discord User (Owner Only)</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            value={addUserId}
            onChange={(e) => setAddUserId(e.target.value)}
            placeholder="Discord User ID (15-22 digits)"
            className="font-mono rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
          <input
            type="text"
            value={addUsername}
            onChange={(e) => setAddUsername(e.target.value)}
            placeholder="Username / Label (optional)"
            className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-2 text-xs text-[#F2F0F4]"
          />
        </div>
        <button
          type="button"
          disabled={saving || !addUserId.trim()}
          onClick={() => void handleAddTarget()}
          className="rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E] disabled:opacity-40 hover:bg-[#CDB8E8]"
        >
          Add Monitored Target
        </button>
      </SurfaceCard>

      {/* Monitored Targets List */}
      <SurfaceCard elevated className="p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#F2F0F4]">Monitored Users ({targets.length})</h2>
        {targets.length === 0 ? (
          <p className="text-xs text-[#9895A0]">No Discord profiles currently monitored.</p>
        ) : (
          <div className="space-y-3">
            {targets.map((t) => (
              <div key={t.userId} className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#191920] p-4 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#F2F0F4]">{t.username ?? `User ${t.userId}`}</span>
                    <span className="font-mono text-[#9895A0]">({t.userId})</span>
                    <StatusPill status={t.enabled ? 'active' : 'offline'} label={t.enabled ? 'Enabled' : 'Paused'} />
                  </div>
                  {t.latestSnapshot ? (
                    <p className="text-[11px] text-[#9895A0]">
                      Global Name: <span className="text-[#F2F0F4]">{t.latestSnapshot.displayName ?? 'None'}</span> · Username: <span className="text-[#F2F0F4]">{t.latestSnapshot.globalUsername}</span> · Server Nick: <span className="text-[#F2F0F4]">{t.latestSnapshot.serverNickname ?? 'None'}</span>
                    </p>
                  ) : (
                    <p className="text-[11px] text-[#9895A0]">No snapshot recorded yet. Will capture on next cloud scan.</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleViewHistory(t)}
                    className="rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-xs text-[#F2F0F4] hover:bg-[#22222B]"
                  >
                    View Diff History
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleToggleTarget(t.userId, t.enabled)}
                    className={`rounded-lg border px-3 py-1.5 text-xs ${t.enabled ? 'border-amber-400/30 text-amber-300' : 'border-[#B9A1D6]/40 text-[#CDB8E8]'}`}
                  >
                    {t.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleRemoveTarget(t.userId)}
                    className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-200 hover:bg-red-500/20"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* History Drawer Modal */}
      {historyTarget && (
        <SurfaceCard elevated className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#F2F0F4]/8 pb-3">
            <h2 className="text-sm font-semibold text-[#F2F0F4]">
              Snapshot &amp; Change History: {historyTarget.username ?? historyTarget.userId}
            </h2>
            <button
              type="button"
              onClick={() => {
                setHistoryTarget(null);
                setHistory([]);
              }}
              className="text-xs text-[#9895A0] hover:text-[#F2F0F4]"
            >
              Close History
            </button>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-[#9895A0]">No historical snapshot diffs recorded for this user yet.</p>
          ) : (
            <div className="space-y-3">
              {history.map((snap) => (
                <div key={snap.id} className="rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3.5 text-xs space-y-1">
                  <div className="flex items-center justify-between text-[#9895A0]">
                    <span>Snapshot #{snap.id}</span>
                    <span className="font-mono">{new Date(snap.capturedAt).toLocaleString()}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-[#F2F0F4]">
                    <div>Username: <span className="font-semibold">{snap.globalUsername}</span></div>
                    <div>Display Name: <span className="font-semibold">{snap.displayName ?? 'None'}</span></div>
                    <div>Server Nickname: <span className="font-semibold">{snap.serverNickname ?? 'None'}</span></div>
                    <div>Server Avatar: <span className="font-semibold">{snap.serverAvatarUrl ? 'Custom Set' : 'Default'}</span></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>
      )}
    </div>
  );
}
