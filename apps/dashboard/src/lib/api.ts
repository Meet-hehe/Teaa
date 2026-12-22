import type {
  AnalyticsResponse,
  ApprovedUser,
  AuditLogEntry,
  CustomAlias,
  DmNotificationRecord,
  Giveaway,
  GuildExpansionOverview,
  HealthResponse,
  ListeningHistoryItem,
  ModCase,
  NoPrefixGrant,
  NotificationDeliverySummary,
  NotificationPreferences,
  NotificationPreferencesUpdate,
  PersistentPoll,
  PlaybackCommand,
  PlaybackSessionState,
  Playlist,
  PlaylistCreateInput,
  PlaylistWithTracks,
  ProviderId,
  ProviderStatus,
  ReactionRolePanel,
  RedactedConfigSummary,
  ServerExpansionSettingsUpdate,
  ServerSettings,
  ServerSettingsUpdate,
  SubscriptionDurationKey,
  SubscriptionPurchase,
  SubscriptionScope,
  TokenEconomyStats,
  TokenLeaderboardEntry,
  TokenShopConfig,
  TokenTransaction,
  TokenWallet,
  Track
} from '@sonora/shared';

export interface TokenOverviewApiResponse {
  isOwner: boolean;
  guildId: string;
  wallet: TokenWallet;
  shopConfig: TokenShopConfig;
  activeGrant: NoPrefixGrant | null;
  activeGrants: NoPrefixGrant[];
  recentTransactions: TokenTransaction[];
  recentPurchases: SubscriptionPurchase[];
  allPurchases: SubscriptionPurchase[];
  leaderboard: TokenLeaderboardEntry[];
  stats: TokenEconomyStats;
}

export interface AuthSessionState {
  authenticated: boolean;
  userId: string | null;
  role: string | null;
  hostName: string;
  discordOAuthConfigured: boolean;
}

export interface OverviewResponse {
  health: HealthResponse;
  session: PlaybackSessionState;
  counts: {
    playlists: number;
    favourites: number;
    tracksPlayed: number;
    listeningMs: number;
  };
  recentHistory: ListeningHistoryItem[];
  recentActivity: AnalyticsResponse['recentActivity'];
}

export interface SearchResponse {
  query: string;
  tracks: Track[];
  providerResults: Array<{
    provider: ProviderId;
    available: boolean;
    tracks: Track[];
    message?: string;
  }>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {})
    },
    ...init
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(payload.error || `Request failed (${response.status})`, response.status);
  }
  return payload;
}

export const sonoraApi = {
  getHealth: () => request<HealthResponse>('/api/health'),
  getAuthSession: () => request<AuthSessionState>('/api/auth/session'),
  login: (passcode: string) =>
    request<{ authenticated: boolean; userId: string; role: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode })
    }),
  logout: () => request<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  getOverview: () => request<OverviewResponse>('/api/overview'),
  getConfigSummary: () => request<RedactedConfigSummary>('/api/config/summary'),
  getPlayback: () => request<PlaybackSessionState>('/api/playback'),
  sendPlaybackCommand: (command: PlaybackCommand) =>
    request<PlaybackSessionState>('/api/playback/command', {
      method: 'POST',
      body: JSON.stringify(command)
    }),

  getProviders: () => request<{ providers: ProviderStatus[] }>('/api/providers'),
  searchDiscover: (query: string, provider?: ProviderId) => {
    const params = new URLSearchParams({ q: query });
    if (provider) params.set('provider', provider);
    return request<SearchResponse>(`/api/discover/search?${params.toString()}`);
  },

  listPlaylists: () => request<{ playlists: Playlist[] }>('/api/library/playlists'),
  createPlaylist: (input: PlaylistCreateInput) =>
    request<Playlist>('/api/library/playlists', {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  getPlaylist: (id: string) => request<PlaylistWithTracks>(`/api/library/playlists/${id}`),
  addTrackToPlaylist: (playlistId: string, track: Track) =>
    request<PlaylistWithTracks>(`/api/library/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ track })
    }),
  loadPlaylist: (playlistId: string) =>
    request<PlaybackSessionState>(`/api/library/playlists/${playlistId}/load`, {
      method: 'POST'
    }),
  deletePlaylist: (playlistId: string) =>
    request<{ deleted: boolean }>(`/api/library/playlists/${playlistId}`, {
      method: 'DELETE'
    }),

  listFavourites: () => request<{ tracks: Track[] }>('/api/library/favourites'),
  addFavourite: (track: Track) =>
    request<{ tracks: Track[] }>('/api/library/favourites', {
      method: 'POST',
      body: JSON.stringify({ track })
    }),
  removeFavourite: (trackId: string) =>
    request<{ removed: boolean }>(`/api/library/favourites/${encodeURIComponent(trackId)}`, {
      method: 'DELETE'
    }),
  listHistory: () => request<{ items: ListeningHistoryItem[] }>('/api/library/history'),

  listServers: () => request<{ servers: ServerSettings[] }>('/api/servers'),
  updateServerSettings: (guildId: string, patch: ServerSettingsUpdate) =>
    request<ServerSettings>(`/api/servers/${encodeURIComponent(guildId)}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),

  getAnalytics: () => request<AnalyticsResponse>('/api/analytics'),
  getAuditLogs: () => request<{ entries: AuditLogEntry[] }>('/api/audit'),

  createBackup: () =>
    request<{ fileName: string; sizeBytes: number; createdAt: string }>('/api/backup', {
      method: 'POST'
    }),
  releaseHostHandover: () =>
    request<{
      released: unknown;
      backup: { fileName: string; sizeBytes: number; createdAt: string } | null;
    }>('/api/host/handover', {
      method: 'POST'
    }),

  getTokenOverview: (guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<TokenOverviewApiResponse>(`/api/tokens/overview${qs ? `?${qs}` : ''}`);
  },
  claimDailyTokens: (guildId?: string) =>
    request<{
      ok: boolean;
      claimedAmount: number;
      nextClaimAt: string;
      wallet: TokenWallet;
      reason?: string;
    }>('/api/tokens/daily', {
      method: 'POST',
      body: JSON.stringify({ guildId })
    }),
  purchaseSubscription: (input: {
    durationKey: SubscriptionDurationKey;
    scope: SubscriptionScope;
    guildId?: string;
  }) =>
    request<{
      ok: boolean;
      wallet: TokenWallet;
      purchase: SubscriptionPurchase;
      grant: NoPrefixGrant;
    }>('/api/tokens/purchase', {
      method: 'POST',
      body: JSON.stringify({
        ...input,
        purchaseUid: `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      })
    }),
  adminAdjustTokens: (input: {
    action: 'grant' | 'remove' | 'set';
    targetUserId: string;
    amount: number;
    reason?: string;
  }) =>
    request<{ wallet: TokenWallet }>('/api/tokens/admin/adjust', {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  adminUpdateTokenConfig: (patch: Partial<TokenShopConfig>) =>
    request<{ shopConfig: TokenShopConfig }>('/api/tokens/admin/config', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  adminRevokeSubscription: (guildId: string, userId: string) =>
    request<{ removed: boolean; grants: NoPrefixGrant[] }>('/api/tokens/admin/revoke-subscription', {
      method: 'POST',
      body: JSON.stringify({ guildId, userId })
    }),
  adminGrantLifetime: (input: {
    targetUserId: string;
    scope: SubscriptionScope;
    guildId?: string;
    note?: string;
  }) =>
    request<{ ok: boolean; wallet: TokenWallet; grant: NoPrefixGrant; grants: NoPrefixGrant[] }>(
      '/api/tokens/admin/grant-lifetime',
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    ),
  grantNoPrefix: (input: { userId: string; scope: SubscriptionScope; guildId?: string; note?: string }) =>
    request<{ ok: boolean; grant: NoPrefixGrant; grants: NoPrefixGrant[] }>('/api/noprefix/grant', {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  revokeNoPrefix: (input: { userId: string; scope: SubscriptionScope; guildId?: string }) =>
    request<{ ok: boolean; removed: boolean; grants: NoPrefixGrant[] }>('/api/noprefix/revoke', {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  getAccessOverview: (guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<{
      mode: 'public_by_default';
      ownerIds: string[];
      staticAllowedUserIds: string[];
      approvedUsers: ApprovedUser[];
      servers: ServerSettings[];
    }>(`/api/access${qs ? `?${qs}` : ''}`);
  },
  addApprovedUser: (input: {
    userId: string;
    scope: SubscriptionScope;
    guildId?: string;
    note?: string;
  }) =>
    request<{ ok: boolean; approval: ApprovedUser; approvedUsers: ApprovedUser[] }>(
      '/api/access/add',
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    ),
  removeApprovedUser: (input: { userId: string; scope: SubscriptionScope; guildId?: string }) =>
    request<{ ok: boolean; removed: boolean; approvedUsers: ApprovedUser[] }>(
      '/api/access/remove',
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    ),

  getExpansionOverview: (guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<GuildExpansionOverview>(`/api/expansion/overview${qs ? `?${qs}` : ''}`);
  },
  updateExpansionSettings: (patch: ServerExpansionSettingsUpdate, guildId?: string) =>
    request<{ settings: GuildExpansionOverview['settings'] }>('/api/expansion/settings', {
      method: 'PATCH',
      body: JSON.stringify({ guildId, patch })
    }),
  updateGuildPrefix: (prefix: string, guildId?: string) =>
    request<{ guildId: string; prefix: string }>('/api/expansion/prefix', {
      method: 'PATCH',
      body: JSON.stringify({ guildId, prefix })
    }),
  createCustomAlias: (aliasName: string, targetCommand: string, guildId?: string) =>
    request<{ alias: CustomAlias; aliases: CustomAlias[] }>('/api/expansion/aliases', {
      method: 'POST',
      body: JSON.stringify({ guildId, aliasName, targetCommand })
    }),
  deleteCustomAlias: (aliasName: string, guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<{ removed: boolean; aliases: CustomAlias[] }>(
      `/api/expansion/aliases/${encodeURIComponent(aliasName)}${qs ? `?${qs}` : ''}`,
      { method: 'DELETE' }
    );
  },
  clearMemberWarnings: (targetId: string, guildId?: string) =>
    request<{ clearedCount: number; modCases: ModCase[] }>('/api/expansion/mod/clear-warnings', {
      method: 'POST',
      body: JSON.stringify({ guildId, targetId })
    }),
  endGiveaway: (id: string, reroll = false) =>
    request<{ giveaway: Giveaway }>(`/api/expansion/giveaways/${encodeURIComponent(id)}/end`, {
      method: 'POST',
      body: JSON.stringify({ reroll })
    }),
  closePoll: (id: string) =>
    request<{ poll: PersistentPoll }>(`/api/expansion/polls/${encodeURIComponent(id)}/close`, {
      method: 'POST',
      body: JSON.stringify({})
    }),
  deleteReactionPanel: (panelId: string) =>
    request<{ deleted: boolean }>(
      `/api/expansion/reaction-panels/${encodeURIComponent(panelId)}`,
      { method: 'DELETE' }
    ),
  getServerLogSettings: (guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<{
      guildId: string;
      defaultChannelId: string | null;
      enabled: boolean;
      categories: Record<string, boolean>;
      channelOverrides: Record<string, string>;
      updatedAt: string;
    }>(`/api/community/logs/settings${qs ? `?${qs}` : ''}`);
  },
  updateServerLogSettings: (patch: {
    guildId?: string;
    defaultChannelId?: string | null;
    enabled?: boolean;
    categories?: Record<string, boolean>;
    channelOverrides?: Record<string, string>;
  }) =>
    request<{
      guildId: string;
      defaultChannelId: string | null;
      enabled: boolean;
      categories: Record<string, boolean>;
      channelOverrides: Record<string, string>;
      updatedAt: string;
    }>('/api/community/logs/settings', {
      method: 'PUT',
      body: JSON.stringify(patch)
    }),
  sendTestServerLog: (guildId?: string, category?: string) =>
    request<{
      sent: boolean;
      channelId: string;
      guildId: string;
      deliveredAt: string;
    }>('/api/community/logs/test', {
      method: 'POST',
      body: JSON.stringify({ guildId, category })
    }),
  getNotificationOverview: () =>
    request<{
      preferences: NotificationPreferences;
      history: DmNotificationRecord[];
      summary: NotificationDeliverySummary;
    }>('/api/notifications/overview'),
  updateNotificationPreferences: (patch: NotificationPreferencesUpdate) =>
    request<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  getOwnerProtectionSettings: () =>
    request<{
      enabled: boolean;
      owners: Array<{
        userId: string;
        username: string;
        avatarUrl: string | null;
        isProtected: boolean;
        allowModeration: boolean;
      }>;
    }>('/api/security/owner-protection'),
  toggleOwnerProtection: (params: { userId?: string; allowModeration?: boolean; globalEnabled?: boolean }) =>
    request<{
      ok: boolean;
      enabled: boolean;
      owners: Array<{
        userId: string;
        username: string;
        avatarUrl: string | null;
        isProtected: boolean;
        allowModeration: boolean;
      }>;
    }>('/api/security/owner-protection/toggle', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  getAdmins: () =>
    request<{
      configuredOwnerIds: string[];
      admins: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>('/api/security/admins'),
  addAdmin: (params: { userId: string; username?: string; note?: string }) =>
    request<{
      ok: boolean;
      admins: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>('/api/security/admins/add', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  removeAdmin: (userId: string) =>
    request<{
      ok: boolean;
      removed: boolean;
      admins: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>(`/api/security/admins/${encodeURIComponent(userId)}`, {
      method: 'DELETE'
    }),
  getWarnMessage: (guildId?: string) => {
    const params = new URLSearchParams();
    if (guildId) params.set('guildId', guildId);
    const qs = params.toString();
    return request<{ guildId: string; defaultMessage: string }>(`/api/community/warn/settings${qs ? `?${qs}` : ''}`);
  },
  updateWarnMessage: (guildId: string, defaultMessage: string) =>
    request<{ ok: boolean; guildId: string; defaultMessage: string }>('/api/community/warn/settings', {
      method: 'PUT',
      body: JSON.stringify({ guildId, defaultMessage })
    }),
  getProfileWatcherTargets: () =>
    request<{
      targets: Array<{
        userId: string;
        username: string | null;
        enabled: boolean;
        addedBy: string;
        lastCheckAt: string | null;
        createdAt: string;
        latestSnapshot: {
          id: number;
          userId: string;
          globalUsername: string | null;
          displayName: string | null;
          avatarUrl: string | null;
          serverNickname: string | null;
          serverAvatarUrl: string | null;
          capturedAt: string;
        } | null;
      }>;
    }>('/api/security/profile-watcher/targets'),
  addProfileWatcherTarget: (params: { userId: string; username?: string }) =>
    request<{
      ok: boolean;
      targets: Array<{
        userId: string;
        username: string | null;
        enabled: boolean;
        addedBy: string;
        lastCheckAt: string | null;
        createdAt: string;
      }>;
    }>('/api/security/profile-watcher/targets/add', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  removeProfileWatcherTarget: (userId: string) =>
    request<{
      ok: boolean;
      removed: boolean;
      targets: Array<{
        userId: string;
        username: string | null;
        enabled: boolean;
        addedBy: string;
        lastCheckAt: string | null;
        createdAt: string;
      }>;
    }>(`/api/security/profile-watcher/targets/${encodeURIComponent(userId)}`, {
      method: 'DELETE'
    }),
  toggleProfileWatcherTarget: (userId: string, enabled: boolean) =>
    request<{
      ok: boolean;
      toggled: boolean;
      enabled: boolean;
      targets: Array<{
        userId: string;
        username: string | null;
        enabled: boolean;
        addedBy: string;
        lastCheckAt: string | null;
        createdAt: string;
      }>;
    }>(`/api/security/profile-watcher/targets/${encodeURIComponent(userId)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled })
    }),
  getProfileWatcherHistory: (userId: string) =>
    request<{
      userId: string;
      target: {
        userId: string;
        username: string | null;
        enabled: boolean;
        addedBy: string;
        lastCheckAt: string | null;
        createdAt: string;
      } | null;
      history: Array<{
        id: number;
        userId: string;
        globalUsername: string | null;
        displayName: string | null;
        avatarUrl: string | null;
        serverNickname: string | null;
        serverAvatarUrl: string | null;
        capturedAt: string;
      }>;
    }>(`/api/security/profile-watcher/targets/${encodeURIComponent(userId)}/history`),
  getProfileWatcherHealth: () =>
    request<{
      workerStatus: 'healthy' | 'degraded' | 'offline';
      workerId: string;
      lastCheckAt: string | null;
      checkedCount: number;
      diffsDetected: number;
      lastError: string | null;
      updatedAt: string | null;
      localBotStatus: 'online' | 'offline';
    }>('/api/security/profile-watcher/health'),
  triggerProfileWatcherScan: () =>
    request<{
      ok: boolean;
      message: string;
      health: any;
    }>('/api/security/profile-watcher/scan', {
      method: 'POST'
    }),
  executeModerationAction: (params: {
    action: 'warn' | 'timeout' | 'kick' | 'ban' | 'unban' | 'lock_channel' | 'unlock_channel' | 'slowmode';
    guildId?: string;
    targetUserId?: string;
    channelId?: string;
    durationMinutes?: number;
    seconds?: number;
    reason?: string;
  }) =>
    request<{ ok: boolean; action: string; targetUserId?: string; error?: string }>('/api/moderation/action', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  getOwners: () =>
    request<{
      primaryOwnerId: string;
      configuredOwnerIds: string[];
      secondaryOwners: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>('/api/security/owners'),
  addSecondaryOwner: (params: { userId: string; username?: string; note?: string }) =>
    request<{
      ok: boolean;
      owner: any;
      secondaryOwners: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>('/api/security/owners/add', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  removeSecondaryOwner: (userId: string) =>
    request<{
      ok: boolean;
      removed: boolean;
      secondaryOwners: Array<{
        userId: string;
        username: string | null;
        addedBy: string;
        note: string | null;
        createdAt: string;
      }>;
    }>(`/api/security/owners/${encodeURIComponent(userId)}`, {
      method: 'DELETE'
    }),
  getCommandAccessSettings: () =>
    request<{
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
    }>('/api/security/command-access'),
  addCommandAccess: (params: {
    userId: string;
    username?: string;
    scope?: 'all' | 'categories';
    categories?: string[];
    note?: string;
  }) =>
    request<{
      ok: boolean;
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
    }>('/api/security/command-access/add', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  revokeCommandAccess: (userId: string) =>
    request<{
      ok: boolean;
      removed: boolean;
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
    }>(`/api/security/command-access/${encodeURIComponent(userId)}`, {
      method: 'DELETE'
    })
};
