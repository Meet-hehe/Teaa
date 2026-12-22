import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { HostLeaseStore, PlaybackPersistence } from '@sonora/music-core';
import {
  DEFAULT_COMMAND_PREFIX,
  type AnalyticsResponse,
  type ApprovedUser,
  type AuditLogEntry,
  type HostLease,
  type ListeningHistoryItem,
  type NoPrefixGrant,
  type PlaybackSessionState,
  type Playlist,
  type PlaylistCreateInput,
  type PlaylistWithTracks,
  type ProviderId,
  type Reminder,
  type ServerSettings,
  type ServerSettingsUpdate,
  type Track,
  type VoiceBan
} from '@sonora/shared';

export class SqliteHostLeaseStore implements HostLeaseStore {
  constructor(private readonly db: DatabaseSync) {}

  getLatestLease(): HostLease | null {
    const row = this.db
      .prepare(
        'SELECT host_id, host_name, pid, status, acquired_at, last_heartbeat_at, expires_at FROM host_leases WHERE id = 1'
      )
      .get() as
      | {
          host_id: string;
          host_name: string;
          pid: number;
          status: HostLease['status'];
          acquired_at: string;
          last_heartbeat_at: string;
          expires_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      hostId: row.host_id,
      hostName: row.host_name,
      pid: row.pid,
      status: row.status,
      acquiredAt: row.acquired_at,
      lastHeartbeatAt: row.last_heartbeat_at,
      expiresAt: row.expires_at
    };
  }

  upsertLease(lease: HostLease): void {
    this.db
      .prepare(
        `INSERT INTO host_leases (id, host_id, host_name, pid, status, acquired_at, last_heartbeat_at, expires_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           host_id = excluded.host_id,
           host_name = excluded.host_name,
           pid = excluded.pid,
           status = excluded.status,
           acquired_at = excluded.acquired_at,
           last_heartbeat_at = excluded.last_heartbeat_at,
           expires_at = excluded.expires_at`
      )
      .run(
        lease.hostId,
        lease.hostName,
        lease.pid,
        lease.status,
        lease.acquiredAt,
        lease.lastHeartbeatAt,
        lease.expiresAt
      );
  }
}

export class SqlitePlaybackPersistence implements PlaybackPersistence {
  constructor(private readonly db: DatabaseSync) {}

  loadSessions(): PlaybackSessionState[] {
    const rows = this.db
      .prepare(
        `SELECT ps.*, qs.queue_json
         FROM playback_sessions ps
         LEFT JOIN queue_snapshots qs ON qs.guild_id = ps.guild_id`
      )
      .all() as Array<{
      guild_id: string;
      guild_name: string;
      status: PlaybackSessionState['status'];
      current_track_json: string | null;
      history_json: string;
      position_ms: number;
      volume: number;
      repeat_mode: PlaybackSessionState['repeatMode'];
      shuffle: number;
      autoplay: number;
      voice_json: string;
      provider: ProviderId | null;
      last_error: string | null;
      updated_at: string;
      queue_json: string | null;
    }>;

    return rows.map((row) => ({
      guildId: row.guild_id,
      guildName: row.guild_name,
      status: row.status === 'playing' ? 'paused' : row.status,
      currentTrack: row.current_track_json ? (JSON.parse(row.current_track_json) as Track) : null,
      queue: row.queue_json ? (JSON.parse(row.queue_json) as Track[]) : [],
      history: JSON.parse(row.history_json) as Track[],
      positionMs: row.position_ms,
      volume: row.volume,
      repeatMode: row.repeat_mode,
      shuffle: Boolean(row.shuffle),
      autoplay: Boolean(row.autoplay),
      eqPreset: (row as any).eq_preset || 'studio',
      voice: JSON.parse(row.voice_json) as PlaybackSessionState['voice'],
      provider: row.provider,
      audioEngineConnected: false,
      lastError: row.last_error,
      updatedAt: row.updated_at
    }));
  }

  saveSession(session: PlaybackSessionState): void {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(
          `INSERT INTO playback_sessions (
             guild_id, guild_name, status, current_track_json, history_json,
             position_ms, volume, repeat_mode, shuffle, autoplay,
             voice_json, provider, last_error, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(guild_id) DO UPDATE SET
             guild_name = excluded.guild_name,
             status = excluded.status,
             current_track_json = excluded.current_track_json,
             history_json = excluded.history_json,
             position_ms = excluded.position_ms,
             volume = excluded.volume,
             repeat_mode = excluded.repeat_mode,
             shuffle = excluded.shuffle,
             autoplay = excluded.autoplay,
             voice_json = excluded.voice_json,
             provider = excluded.provider,
             last_error = excluded.last_error,
             updated_at = excluded.updated_at`
        )
        .run(
          session.guildId,
          session.guildName,
          session.status,
          session.currentTrack ? JSON.stringify(session.currentTrack) : null,
          JSON.stringify(session.history),
          session.positionMs,
          session.volume,
          session.repeatMode,
          session.shuffle ? 1 : 0,
          session.autoplay ? 1 : 0,
          JSON.stringify(session.voice),
          session.provider,
          session.lastError,
          session.updatedAt
        );

      this.db
        .prepare(
          `INSERT INTO queue_snapshots (guild_id, queue_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(guild_id) DO UPDATE SET
             queue_json = excluded.queue_json,
             updated_at = excluded.updated_at`
        )
        .run(session.guildId, JSON.stringify(session.queue), session.updatedAt);

      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
  }

  recordTrackPlay(guildId: string, track: Track): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO listening_history (
           guild_id, track_id, title, artist, provider, duration_ms, artwork_url, requester_id, played_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        guildId,
        track.id,
        track.title,
        track.artist,
        track.provider,
        track.durationMs,
        track.artworkUrl ?? null,
        track.requesterId ?? null,
        now
      );

    this.db
      .prepare(
        `INSERT INTO activity_events (event_type, actor_id, guild_id, summary, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        'track_queued_or_started',
        track.requesterId ?? 'local-owner',
        guildId,
        `Loaded "${track.title}" by ${track.artist}`,
        JSON.stringify({ provider: track.provider, trackId: track.id }),
        now
      );
  }
}

export class LibraryRepository {
  constructor(private readonly db: DatabaseSync) {}

  listPlaylists(): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT p.*,
                COUNT(pt.id) AS track_count,
                COALESCE(SUM(pt.duration_ms), 0) AS total_duration_ms
         FROM playlists p
         LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
         GROUP BY p.id
         ORDER BY p.updated_at DESC`
      )
      .all() as Array<{
      id: string;
      name: string;
      description: string;
      scope: 'personal' | 'server';
      owner_id: string;
      guild_id: string | null;
      created_at: string;
      updated_at: string;
      track_count: number;
      total_duration_ms: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      scope: row.scope,
      ownerId: row.owner_id,
      guildId: row.guild_id,
      trackCount: row.track_count,
      totalDurationMs: row.total_duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  getPlaylist(id: string): PlaylistWithTracks | null {
    const playlist = this.listPlaylists().find((item) => item.id === id);
    if (!playlist) return null;

    const rows = this.db
      .prepare('SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC')
      .all(id) as Array<{
      track_id: string;
      title: string;
      artist: string;
      album: string | null;
      duration_ms: number;
      artwork_url: string | null;
      source_url: string | null;
      stream_uri: string | null;
      provider: ProviderId;
      is_stream: number;
      added_at: string;
    }>;

    return {
      ...playlist,
      tracks: rows.map((row) => ({
        id: row.track_id,
        title: row.title,
        artist: row.artist,
        album: row.album ?? undefined,
        durationMs: row.duration_ms,
        artworkUrl: row.artwork_url ?? undefined,
        sourceUrl: row.source_url ?? undefined,
        streamUri: row.stream_uri ?? undefined,
        provider: row.provider,
        isStream: Boolean(row.is_stream),
        addedAt: row.added_at
      }))
    };
  }

  createPlaylist(input: PlaylistCreateInput, ownerId: string): Playlist {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO playlists (id, name, description, scope, owner_id, guild_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.description,
        input.scope,
        ownerId,
        input.scope === 'server' ? input.guildId ?? null : null,
        now,
        now
      );

    return {
      id,
      name: input.name,
      description: input.description,
      scope: input.scope,
      ownerId,
      guildId: input.scope === 'server' ? input.guildId ?? null : null,
      trackCount: 0,
      totalDurationMs: 0,
      createdAt: now,
      updatedAt: now
    };
  }

  addTrackToPlaylist(playlistId: string, track: Track): PlaylistWithTracks | null {
    const existing = this.getPlaylist(playlistId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextPosition = existing.tracks.length;
    this.db
      .prepare(
        `INSERT INTO playlist_tracks (
           playlist_id, position, track_id, title, artist, album,
           duration_ms, artwork_url, source_url, stream_uri, provider, is_stream, added_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        playlistId,
        nextPosition,
        track.id,
        track.title,
        track.artist,
        track.album ?? null,
        track.durationMs,
        track.artworkUrl ?? null,
        track.sourceUrl ?? null,
        track.streamUri ?? null,
        track.provider,
        track.isStream ? 1 : 0,
        now
      );

    this.db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now, playlistId);
    return this.getPlaylist(playlistId);
  }

  deletePlaylist(id: string): boolean {
    const res = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  listFavourites(userId: string): Track[] {
    const rows = this.db
      .prepare('SELECT * FROM favourites WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<{
      track_id: string;
      title: string;
      artist: string;
      album: string | null;
      duration_ms: number;
      artwork_url: string | null;
      source_url: string | null;
      stream_uri: string | null;
      provider: ProviderId;
      is_stream: number;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.track_id,
      title: row.title,
      artist: row.artist,
      album: row.album ?? undefined,
      durationMs: row.duration_ms,
      artworkUrl: row.artwork_url ?? undefined,
      sourceUrl: row.source_url ?? undefined,
      streamUri: row.stream_uri ?? undefined,
      provider: row.provider,
      isStream: Boolean(row.is_stream),
      addedAt: row.created_at
    }));
  }

  addFavourite(userId: string, track: Track): Track[] {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO favourites (
           user_id, track_id, title, artist, album, duration_ms,
           artwork_url, source_url, stream_uri, provider, is_stream, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, track_id) DO NOTHING`
      )
      .run(
        userId,
        track.id,
        track.title,
        track.artist,
        track.album ?? null,
        track.durationMs,
        track.artworkUrl ?? null,
        track.sourceUrl ?? null,
        track.streamUri ?? null,
        track.provider,
        track.isStream ? 1 : 0,
        now
      );
    return this.listFavourites(userId);
  }

  removeFavourite(userId: string, trackId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM favourites WHERE user_id = ? AND track_id = ?')
      .run(userId, trackId);
    return Number(res.changes) > 0;
  }

  listHistory(limit = 50): ListeningHistoryItem[] {
    const rows = this.db
      .prepare('SELECT * FROM listening_history ORDER BY played_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: number;
      guild_id: string;
      track_id: string;
      title: string;
      artist: string;
      provider: ProviderId;
      duration_ms: number;
      artwork_url: string | null;
      requester_id: string | null;
      played_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      guildId: row.guild_id,
      trackId: row.track_id,
      title: row.title,
      artist: row.artist,
      provider: row.provider,
      durationMs: row.duration_ms,
      artworkUrl: row.artwork_url,
      requesterId: row.requester_id,
      playedAt: row.played_at
    }));
  }
}

export class ServerRepository {
  constructor(private readonly db: DatabaseSync) {}

  ensureServer(guildId: string, guildName: string): ServerSettings {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO servers (guild_id, guild_name, is_allowed, last_seen_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           guild_name = excluded.guild_name,
           last_seen_at = excluded.last_seen_at`
      )
      .run(guildId, guildName, now);

    this.db
      .prepare(
        `INSERT INTO server_settings (
           guild_id, default_volume, autoplay_enabled, always_on_247, idle_timeout_seconds, dj_role_id, dj_only_playback, command_prefix, updated_at
         ) VALUES (?, 80, 0, 0, 300, NULL, 0, ?, ?)
         ON CONFLICT(guild_id) DO NOTHING`
      )
      .run(guildId, DEFAULT_COMMAND_PREFIX, now);

    return this.listServers().find((server) => server.guildId === guildId)!;
  }

  listServers(): ServerSettings[] {
    const rows = this.db
      .prepare(
        `SELECT s.guild_id, s.guild_name, ss.default_volume, ss.autoplay_enabled,
                ss.always_on_247, ss.idle_timeout_seconds, ss.dj_role_id, ss.dj_only_playback, ss.command_prefix, ss.updated_at
         FROM servers s
         JOIN server_settings ss ON ss.guild_id = s.guild_id
         ORDER BY s.last_seen_at DESC`
      )
      .all() as Array<{
      guild_id: string;
      guild_name: string;
      default_volume: number;
      autoplay_enabled: number;
      always_on_247: number;
      idle_timeout_seconds: number;
      dj_role_id: string | null;
      dj_only_playback: number | null;
      command_prefix: string | null;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      guildId: row.guild_id,
      guildName: row.guild_name,
      defaultVolume: row.default_volume,
      autoplayEnabled: Boolean(row.autoplay_enabled),
      alwaysOn247: Boolean(row.always_on_247),
      idleTimeoutSeconds: row.idle_timeout_seconds,
      djRoleId: row.dj_role_id,
      djOnlyPlayback: Boolean(row.dj_only_playback),
      commandPrefix: row.command_prefix || DEFAULT_COMMAND_PREFIX,
      updatedAt: row.updated_at
    }));
  }

  getGuildPrefix(guildId: string): string {
    const row = this.db
      .prepare('SELECT command_prefix FROM server_settings WHERE guild_id = ?')
      .get(guildId) as { command_prefix: string | null } | undefined;
    return row?.command_prefix || DEFAULT_COMMAND_PREFIX;
  }

  getPrefixMap(): Record<string, string> {
    const rows = this.db
      .prepare('SELECT guild_id, command_prefix FROM server_settings')
      .all() as Array<{ guild_id: string; command_prefix: string | null }>;
    const map: Record<string, string> = {};
    for (const row of rows) {
      map[row.guild_id] = row.command_prefix || DEFAULT_COMMAND_PREFIX;
    }
    return map;
  }

  getDjRoleMap(): Record<string, string | null> {
    const rows = this.db
      .prepare('SELECT guild_id, dj_role_id FROM server_settings')
      .all() as Array<{ guild_id: string; dj_role_id: string | null }>;
    const map: Record<string, string | null> = {};
    for (const row of rows) {
      map[row.guild_id] = row.dj_role_id ?? null;
    }
    return map;
  }

  getDjPolicyMap(): Record<string, boolean> {
    const rows = this.db
      .prepare('SELECT guild_id, dj_only_playback FROM server_settings')
      .all() as Array<{ guild_id: string; dj_only_playback: number | null }>;
    const map: Record<string, boolean> = {};
    for (const row of rows) {
      map[row.guild_id] = Boolean(row.dj_only_playback);
    }
    return map;
  }

  setGuildPrefix(guildId: string, guildName: string, prefix: string): ServerSettings {
    this.ensureServer(guildId, guildName);
    const updated = this.updateSettings(guildId, { commandPrefix: prefix });
    return updated!;
  }

  updateSettings(guildId: string, patch: ServerSettingsUpdate): ServerSettings | null {
    const existing = this.listServers().find((s) => s.guildId === guildId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const next: ServerSettings = {
      ...existing,
      defaultVolume: patch.defaultVolume ?? existing.defaultVolume,
      autoplayEnabled: patch.autoplayEnabled ?? existing.autoplayEnabled,
      alwaysOn247: patch.alwaysOn247 ?? existing.alwaysOn247,
      idleTimeoutSeconds: patch.idleTimeoutSeconds ?? existing.idleTimeoutSeconds,
      djRoleId: patch.djRoleId === undefined ? existing.djRoleId : patch.djRoleId,
      djOnlyPlayback: patch.djOnlyPlayback ?? existing.djOnlyPlayback,
      commandPrefix: patch.commandPrefix ?? existing.commandPrefix,
      updatedAt: now
    };

    this.db
      .prepare(
        `UPDATE server_settings SET
           default_volume = ?,
           autoplay_enabled = ?,
           always_on_247 = ?,
           idle_timeout_seconds = ?,
           dj_role_id = ?,
           dj_only_playback = ?,
           command_prefix = ?,
           updated_at = ?
         WHERE guild_id = ?`
      )
      .run(
        next.defaultVolume,
        next.autoplayEnabled ? 1 : 0,
        next.alwaysOn247 ? 1 : 0,
        next.idleTimeoutSeconds,
        next.djRoleId,
        next.djOnlyPlayback ? 1 : 0,
        next.commandPrefix,
        now,
        guildId
      );

    return next;
  }
}

export class AnalyticsRepository {
  constructor(private readonly db: DatabaseSync) {}

  getSummary(): AnalyticsResponse {
    const totals = this.db
      .prepare(
        `SELECT COUNT(*) AS total_tracks,
                COALESCE(SUM(duration_ms), 0) AS total_ms,
                COUNT(DISTINCT artist) AS unique_artists
         FROM listening_history`
      )
      .get() as { total_tracks: number; total_ms: number; unique_artists: number };

    const topTracks = this.db
      .prepare(
        `SELECT title, artist, provider, COUNT(*) AS play_count
         FROM listening_history
         GROUP BY track_id, title, artist, provider
         ORDER BY play_count DESC
         LIMIT 10`
      )
      .all() as Array<{
      title: string;
      artist: string;
      provider: ProviderId;
      play_count: number;
    }>;

    const topArtists = this.db
      .prepare(
        `SELECT artist, COUNT(*) AS play_count
         FROM listening_history
         GROUP BY artist
         ORDER BY play_count DESC
         LIMIT 10`
      )
      .all() as Array<{ artist: string; play_count: number }>;

    const recentActivity = this.db
      .prepare(
        `SELECT id, event_type, summary, created_at
         FROM activity_events
         ORDER BY created_at DESC
         LIMIT 20`
      )
      .all() as Array<{
      id: number;
      event_type: string;
      summary: string;
      created_at: string;
    }>;

    return {
      totalTracksPlayed: totals.total_tracks,
      totalListeningMs: totals.total_ms,
      uniqueArtists: totals.unique_artists,
      topTracks: topTracks.map((row) => ({
        title: row.title,
        artist: row.artist,
        provider: row.provider,
        playCount: row.play_count
      })),
      topArtists: topArtists.map((row) => ({
        artist: row.artist,
        playCount: row.play_count
      })),
      recentActivity: recentActivity.map((row) => ({
        id: row.id,
        eventType: row.event_type,
        summary: row.summary,
        createdAt: row.created_at
      }))
    };
  }
}

export class SecurityRepository {
  constructor(private readonly db: DatabaseSync) {}

  createSession(tokenHash: string, userId: string, role: string, expiresAt: string): void {
    this.db
      .prepare(
        `INSERT INTO dashboard_sessions (token_hash, user_id, role, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(tokenHash, userId, role, new Date().toISOString(), expiresAt);
  }

  getSession(tokenHash: string): { userId: string; role: string; expiresAt: string } | null {
    const row = this.db
      .prepare('SELECT user_id, role, expires_at FROM dashboard_sessions WHERE token_hash = ?')
      .get(tokenHash) as { user_id: string; role: string; expires_at: string } | undefined;

    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      this.deleteSession(tokenHash);
      return null;
    }

    return {
      userId: row.user_id,
      role: row.role,
      expiresAt: row.expires_at
    };
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare('DELETE FROM dashboard_sessions WHERE token_hash = ?').run(tokenHash);
  }

  recordAudit(actorId: string, action: string, target?: string, details?: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO audit_logs (actor_id, action, target, details, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(actorId, action, target ?? null, details ?? null, now);

    this.db
      .prepare(
        `INSERT INTO activity_events (event_type, actor_id, guild_id, summary, metadata_json, created_at)
         VALUES (?, ?, NULL, ?, NULL, ?)`
      )
      .run(`audit:${action}`, actorId, details ? `${action}: ${details}` : action, now);
  }

  listAuditLogs(limit = 50): AuditLogEntry[] {
    const rows = this.db
      .prepare('SELECT id, actor_id, action, target, details, created_at FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<{
      id: number;
      actor_id: string;
      action: string;
      target: string | null;
      details: string | null;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      action: row.action,
      target: row.target,
      details: row.details,
      createdAt: row.created_at
    }));
  }

  recordSecurityEvent(input: {
    guildId?: string | null;
    actorId: string;
    action: string;
    target?: string | null;
    details?: string | null;
    ipAddress?: string | null;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO security_audit_events (guild_id, actor_id, action, target, details, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.guildId ?? null,
        input.actorId,
        input.action,
        input.target ?? null,
        input.details ?? null,
        input.ipAddress ?? null,
        now
      );
  }

  listSecurityAuditEvents(limit = 100): Array<{
    id: number;
    guildId: string | null;
    actorId: string;
    action: string;
    target: string | null;
    details: string | null;
    ipAddress: string | null;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare('SELECT id, guild_id, actor_id, action, target, details, ip_address, created_at FROM security_audit_events ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<{
      id: number;
      guild_id: string | null;
      actor_id: string;
      action: string;
      target: string | null;
      details: string | null;
      ip_address: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      actorId: r.actor_id,
      action: r.action,
      target: r.target,
      details: r.details,
      ipAddress: r.ip_address,
      createdAt: r.created_at
    }));
  }

  getOwnerProtectionSettings(): { enabled: boolean; overrides: Record<string, boolean> } {
    try {
      const globalRow = this.db
        .prepare('SELECT enabled FROM global_owner_protection_settings WHERE id = 1')
        .get() as { enabled: number } | undefined;
      const enabled = globalRow ? Boolean(globalRow.enabled) : true;

      const overrideRows = this.db
        .prepare('SELECT user_id, allow_moderation FROM owner_protection_overrides')
        .all() as Array<{ user_id: string; allow_moderation: number }>;

      const overrides: Record<string, boolean> = {};
      for (const row of overrideRows) {
        overrides[row.user_id] = Boolean(row.allow_moderation);
      }

      return { enabled, overrides };
    } catch {
      return { enabled: true, overrides: {} };
    }
  }

  setGlobalOwnerProtection(enabled: boolean, updatedBy: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO global_owner_protection_settings (id, enabled, updated_by, updated_at)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           enabled = excluded.enabled,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(enabled ? 1 : 0, updatedBy, now);
  }

  setOwnerProtectionOverride(userId: string, allowModeration: boolean, updatedBy: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO owner_protection_overrides (user_id, allow_moderation, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           allow_moderation = excluded.allow_moderation,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(userId, allowModeration ? 1 : 0, updatedBy, now);
  }

  isUserProtectedOwner(userId: string, configuredOwnerIds: string[]): boolean {
    if (!configuredOwnerIds.includes(userId)) return false;
    const { enabled, overrides } = this.getOwnerProtectionSettings();
    if (!enabled) return false;
    if (overrides[userId] === true) return false;
    return true;
  }
}

/**
 * Persistent channel-scoped voice ban storage used by /vc ban, /vc unban, and /vc bans.
 * Never alters server-wide ban state.
 */
export class VoiceBanRepository {
  constructor(private readonly db: DatabaseSync) {}

  banUser(input: {
    guildId: string;
    channelId: string;
    userId: string;
    username: string | null;
    moderatorId: string;
    reason: string | null;
  }): VoiceBan {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
        INSERT INTO voice_bans (guild_id, channel_id, user_id, username, moderator_id, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, channel_id, user_id) DO UPDATE SET
          username = COALESCE(excluded.username, voice_bans.username),
          moderator_id = excluded.moderator_id,
          reason = excluded.reason,
          created_at = excluded.created_at
        `
      )
      .run(
        input.guildId,
        input.channelId,
        input.userId,
        input.username,
        input.moderatorId,
        input.reason,
        now
      );

    const row = this.db
      .prepare(
        'SELECT id, guild_id, channel_id, user_id, username, moderator_id, reason, created_at FROM voice_bans WHERE guild_id = ? AND channel_id = ? AND user_id = ?'
      )
      .get(input.guildId, input.channelId, input.userId) as {
      id: number;
      guild_id: string;
      channel_id: string;
      user_id: string;
      username: string | null;
      moderator_id: string;
      reason: string | null;
      created_at: string;
    };

    return this.mapRow(row);
  }

  unbanUser(guildId: string, channelId: string, userId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM voice_bans WHERE guild_id = ? AND channel_id = ? AND user_id = ?')
      .run(guildId, channelId, userId);
    return Number(result.changes) > 0;
  }

  listChannelBans(guildId: string, channelId: string): VoiceBan[] {
    const rows = this.db
      .prepare(
        'SELECT id, guild_id, channel_id, user_id, username, moderator_id, reason, created_at FROM voice_bans WHERE guild_id = ? AND channel_id = ? ORDER BY id DESC'
      )
      .all(guildId, channelId) as Array<{
      id: number;
      guild_id: string;
      channel_id: string;
      user_id: string;
      username: string | null;
      moderator_id: string;
      reason: string | null;
      created_at: string;
    }>;

    return rows.map((row) => this.mapRow(row));
  }

  listGuildBans(guildId: string): VoiceBan[] {
    const rows = this.db
      .prepare(
        'SELECT id, guild_id, channel_id, user_id, username, moderator_id, reason, created_at FROM voice_bans WHERE guild_id = ? ORDER BY id DESC'
      )
      .all(guildId) as Array<{
      id: number;
      guild_id: string;
      channel_id: string;
      user_id: string;
      username: string | null;
      moderator_id: string;
      reason: string | null;
      created_at: string;
    }>;

    return rows.map((row) => this.mapRow(row));
  }

  private mapRow(row: {
    id: number;
    guild_id: string;
    channel_id: string;
    user_id: string;
    username: string | null;
    moderator_id: string;
    reason: string | null;
    created_at: string;
  }): VoiceBan {
    return {
      id: row.id,
      guildId: row.guild_id,
      channelId: row.channel_id,
      userId: row.user_id,
      username: row.username,
      moderatorId: row.moderator_id,
      reason: row.reason,
      createdAt: row.created_at
    };
  }
}

/**
 * Persistent reminder storage backing /remindme scheduling across bot restarts.
 */
export class ReminderRepository {
  constructor(private readonly db: DatabaseSync) {}

  createReminder(input: {
    guildId: string | null;
    channelId: string;
    userId: string;
    message: string;
    dueAt: string;
  }): Reminder {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        'INSERT INTO reminders (guild_id, channel_id, user_id, message, due_at, delivered_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
      )
      .run(input.guildId, input.channelId, input.userId, input.message, input.dueAt, now);

    const insertedId = Number(result.lastInsertRowid);
    const row = this.db
      .prepare('SELECT id, guild_id, channel_id, user_id, message, due_at, created_at FROM reminders WHERE id = ?')
      .get(insertedId) as {
      id: number;
      guild_id: string | null;
      channel_id: string;
      user_id: string;
      message: string;
      due_at: string;
      created_at: string;
    };

    return this.mapRow(row);
  }

  listDueReminders(nowIso: string, limit = 20): Reminder[] {
    const rows = this.db
      .prepare(
        'SELECT id, guild_id, channel_id, user_id, message, due_at, created_at FROM reminders WHERE delivered_at IS NULL AND due_at <= ? ORDER BY due_at ASC LIMIT ?'
      )
      .all(nowIso, limit) as Array<{
      id: number;
      guild_id: string | null;
      channel_id: string;
      user_id: string;
      message: string;
      due_at: string;
      created_at: string;
    }>;

    return rows.map((row) => this.mapRow(row));
  }

  listUserReminders(userId: string, limit = 15): Reminder[] {
    const rows = this.db
      .prepare(
        'SELECT id, guild_id, channel_id, user_id, message, due_at, created_at FROM reminders WHERE delivered_at IS NULL AND user_id = ? ORDER BY due_at ASC LIMIT ?'
      )
      .all(userId, limit) as Array<{
      id: number;
      guild_id: string | null;
      channel_id: string;
      user_id: string;
      message: string;
      due_at: string;
      created_at: string;
    }>;

    return rows.map((row) => this.mapRow(row));
  }

  markDelivered(reminderIds: number[], deliveredAt = new Date().toISOString()): number {
    let updated = 0;
    const stmt = this.db.prepare('UPDATE reminders SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL');
    for (const id of reminderIds) {
      const res = stmt.run(deliveredAt, id);
      updated += Number(res.changes);
    }
    return updated;
  }

  private mapRow(row: {
    id: number;
    guild_id: string | null;
    channel_id: string;
    user_id: string;
    message: string;
    due_at: string;
    created_at: string;
  }): Reminder {
    return {
      id: row.id,
      guildId: row.guild_id,
      channelId: row.channel_id,
      userId: row.user_id,
      message: row.message,
      dueAt: row.due_at,
      createdAt: row.created_at
    };
  }
}

export { TokenEconomyRepository } from './token-repository.js';

/**
 * Owner-managed and Token Shop no-prefix command grants persisted in SQLite (`guild_id = '*'` for global grants,
 * or specific Discord guild IDs for server-scoped grants). Supports permanent grants and UTC-expiring subscriptions.
 */
export class NoPrefixRepository {
  constructor(private readonly db: DatabaseSync) {}

  grantAccess(input: {
    guildId: string;
    userId: string;
    username: string | null;
    grantedBy: string;
    note: string | null;
    durationKey?: NoPrefixGrant['durationKey'];
    expiresAt?: string | null;
    source?: NoPrefixGrant['source'];
  }): NoPrefixGrant {
    const now = new Date().toISOString();
    const durationKey = input.durationKey ?? 'permanent';
    const expiresAt = input.expiresAt ?? null;
    const source = input.source ?? 'owner_grant';

    this.db
      .prepare(
        `
        INSERT INTO no_prefix_grants (
          guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id) DO UPDATE SET
          username = COALESCE(excluded.username, no_prefix_grants.username),
          granted_by = excluded.granted_by,
          note = excluded.note,
          duration_key = excluded.duration_key,
          expires_at = excluded.expires_at,
          source = excluded.source,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at
        `
      )
      .run(
        input.guildId,
        input.userId,
        input.username,
        input.grantedBy,
        input.note,
        durationKey,
        expiresAt,
        source,
        now,
        now
      );

    const row = this.db
      .prepare(
        'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants WHERE guild_id = ? AND user_id = ?'
      )
      .get(input.guildId, input.userId) as {
      id: number;
      guild_id: string;
      user_id: string;
      username: string | null;
      granted_by: string;
      note: string | null;
      duration_key: NoPrefixGrant['durationKey'];
      expires_at: string | null;
      source: NoPrefixGrant['source'];
      created_at: string;
    };

    return this.mapRow(row);
  }

  revokeAccess(guildId: string, userId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM no_prefix_grants WHERE guild_id = ? AND user_id = ?')
      .run(guildId, userId);
    return Number(result.changes) > 0;
  }

  hasAccess(guildId: string, userId: string, nowIso = new Date().toISOString()): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS ok FROM no_prefix_grants
         WHERE user_id = ?
           AND (guild_id = ? OR guild_id = '*')
           AND (expires_at IS NULL OR expires_at > ?)
         LIMIT 1`
      )
      .get(userId, guildId, nowIso) as { ok: number } | undefined;
    return row?.ok === 1;
  }

  cleanExpiredGrants(nowIso = new Date().toISOString()): number {
    const result = this.db
      .prepare('DELETE FROM no_prefix_grants WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(nowIso);
    return Number(result.changes);
  }

  createClaim(input: {
    guildId: string;
    userId: string;
    username: string | null;
    progressJson?: string;
  }): {
    id: number;
    guildId: string;
    userId: string;
    username: string | null;
    status: 'pending' | 'approved' | 'rejected';
    progressJson: string;
    reviewerId: string | null;
    reviewerNote: string | null;
    createdAt: string;
    updatedAt: string;
  } {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO no_prefix_claims (guild_id, user_id, username, status, progress_json, reviewer_id, reviewer_note, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, NULL, NULL, ?, ?)`
      )
      .run(
        input.guildId,
        input.userId,
        input.username ?? null,
        input.progressJson ?? '{}',
        now,
        now
      );

    return {
      id: Number(result.lastInsertRowid),
      guildId: input.guildId,
      userId: input.userId,
      username: input.username ?? null,
      status: 'pending',
      progressJson: input.progressJson ?? '{}',
      reviewerId: null,
      reviewerNote: null,
      createdAt: now,
      updatedAt: now
    };
  }

  getClaim(guildId: string, userId: string): {
    id: number;
    guildId: string;
    userId: string;
    username: string | null;
    status: 'pending' | 'approved' | 'rejected';
    progressJson: string;
    reviewerId: string | null;
    reviewerNote: string | null;
    createdAt: string;
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare(
        'SELECT id, guild_id, user_id, username, status, progress_json, reviewer_id, reviewer_note, created_at, updated_at FROM no_prefix_claims WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(guildId, userId) as {
      id: number;
      guild_id: string;
      user_id: string;
      username: string | null;
      status: 'pending' | 'approved' | 'rejected';
      progress_json: string;
      reviewer_id: string | null;
      reviewer_note: string | null;
      created_at: string;
      updated_at: string;
    } | undefined;

    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      userId: row.user_id,
      username: row.username,
      status: row.status,
      progressJson: row.progress_json,
      reviewerId: row.reviewer_id,
      reviewerNote: row.reviewer_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listClaims(guildId: string, status?: 'pending' | 'approved' | 'rejected'): Array<{
    id: number;
    guildId: string;
    userId: string;
    username: string | null;
    status: 'pending' | 'approved' | 'rejected';
    progressJson: string;
    reviewerId: string | null;
    reviewerNote: string | null;
    createdAt: string;
    updatedAt: string;
  }> {
    let sql = 'SELECT id, guild_id, user_id, username, status, progress_json, reviewer_id, reviewer_note, created_at, updated_at FROM no_prefix_claims WHERE guild_id = ?';
    const params: (string | number)[] = [guildId];
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    sql += ' ORDER BY id DESC LIMIT 100';

    const rows = this.db.prepare(sql).all(...params) as Array<{
      id: number;
      guild_id: string;
      user_id: string;
      username: string | null;
      status: 'pending' | 'approved' | 'rejected';
      progress_json: string;
      reviewer_id: string | null;
      reviewer_note: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      guildId: row.guild_id,
      userId: row.user_id,
      username: row.username,
      status: row.status,
      progressJson: row.progress_json,
      reviewerId: row.reviewer_id,
      reviewerNote: row.reviewer_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  updateClaimStatus(input: {
    claimId: number;
    status: 'approved' | 'rejected';
    reviewerId: string;
    reviewerNote?: string | null;
  }): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE no_prefix_claims
         SET status = ?, reviewer_id = ?, reviewer_note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(input.status, input.reviewerId, input.reviewerNote ?? null, now, input.claimId);
    return Number(res.changes) > 0;
  }

  getEffectiveGrant(
    guildId: string,
    userId: string,
    nowIso = new Date().toISOString()
  ): NoPrefixGrant | null {
    const row = this.db
      .prepare(
        `SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at
         FROM no_prefix_grants
         WHERE user_id = ?
           AND (guild_id = ? OR guild_id = '*')
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY
           CASE WHEN expires_at IS NULL THEN 0 ELSE 1 END,
           CASE WHEN guild_id = '*' THEN 0 ELSE 1 END,
           expires_at DESC
         LIMIT 1`
      )
      .get(userId, guildId, nowIso) as
      | {
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          granted_by: string;
          note: string | null;
          duration_key: NoPrefixGrant['durationKey'];
          expires_at: string | null;
          source: NoPrefixGrant['source'];
          created_at: string;
        }
      | undefined;
    return row ? this.mapRow(row) : null;
  }

  listGrants(guildId?: string, includeExpired = false, nowIso = new Date().toISOString()): NoPrefixGrant[] {
    const activeClause = includeExpired ? '' : ' AND (expires_at IS NULL OR expires_at > ?)';
    const rows = guildId
      ? (this.db
          .prepare(
            `SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at
             FROM no_prefix_grants
             WHERE (guild_id = ? OR guild_id = '*')${activeClause}
             ORDER BY id DESC`
          )
          .all(...(includeExpired ? [guildId] : [guildId, nowIso])) as Array<{
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          granted_by: string;
          note: string | null;
          duration_key: NoPrefixGrant['durationKey'];
          expires_at: string | null;
          source: NoPrefixGrant['source'];
          created_at: string;
        }>)
      : (this.db
          .prepare(
            includeExpired
              ? 'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants ORDER BY id DESC'
              : 'SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at FROM no_prefix_grants WHERE (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC'
          )
          .all(...(includeExpired ? [] : [nowIso])) as Array<{
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          granted_by: string;
          note: string | null;
          duration_key: NoPrefixGrant['durationKey'];
          expires_at: string | null;
          source: NoPrefixGrant['source'];
          created_at: string;
        }>);

    return rows.map((row) => this.mapRow(row));
  }

  cleanupExpiredGrants(nowIso = new Date().toISOString()): NoPrefixGrant[] {
    const expiredRows = this.db
      .prepare(
        `SELECT id, guild_id, user_id, username, granted_by, note, duration_key, expires_at, source, created_at
         FROM no_prefix_grants
         WHERE expires_at IS NOT NULL AND expires_at <= ?`
      )
      .all(nowIso) as Array<{
      id: number;
      guild_id: string;
      user_id: string;
      username: string | null;
      granted_by: string;
      note: string | null;
      duration_key: NoPrefixGrant['durationKey'];
      expires_at: string | null;
      source: NoPrefixGrant['source'];
      created_at: string;
    }>;

    if (expiredRows.length === 0) return [];

    this.db
      .prepare('DELETE FROM no_prefix_grants WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(nowIso);

    return expiredRows.map((row) => this.mapRow(row));
  }

  private mapRow(row: {
    id: number;
    guild_id: string;
    user_id: string;
    username: string | null;
    granted_by: string;
    note: string | null;
    duration_key?: NoPrefixGrant['durationKey'];
    expires_at?: string | null;
    source?: NoPrefixGrant['source'];
    created_at: string;
  }): NoPrefixGrant {
    return {
      id: row.id,
      guildId: row.guild_id,
      userId: row.user_id,
      username: row.username,
      grantedBy: row.granted_by,
      note: row.note,
      durationKey: row.duration_key ?? 'permanent',
      expiresAt: row.expires_at ?? null,
      source: row.source ?? 'owner_grant',
      createdAt: row.created_at
    };
  }
}

export class ApprovedUserRepository {
  constructor(private readonly db: DatabaseSync) {}

  addUser(input: {
    guildId: string;
    userId: string;
    username: string | null;
    addedBy: string;
    note: string | null;
  }): ApprovedUser {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
        INSERT INTO approved_users (
          guild_id, user_id, username, added_by, note, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id) DO UPDATE SET
          username = COALESCE(excluded.username, approved_users.username),
          added_by = excluded.added_by,
          note = excluded.note,
          updated_at = excluded.updated_at
        `
      )
      .run(input.guildId, input.userId, input.username, input.addedBy, input.note, now, now);

    const row = this.db
      .prepare(
        'SELECT id, guild_id, user_id, username, added_by, note, created_at, updated_at FROM approved_users WHERE guild_id = ? AND user_id = ?'
      )
      .get(input.guildId, input.userId) as {
      id: number;
      guild_id: string;
      user_id: string;
      username: string | null;
      added_by: string;
      note: string | null;
      created_at: string;
      updated_at: string;
    };

    return this.mapRow(row);
  }

  removeUser(guildId: string, userId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM approved_users WHERE guild_id = ? AND user_id = ?')
      .run(guildId, userId);
    return Number(result.changes) > 0;
  }

  hasAccess(guildId: string, userId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS ok FROM approved_users
         WHERE user_id = ? AND (guild_id = ? OR guild_id = '*')
         LIMIT 1`
      )
      .get(userId, guildId) as { ok: number } | undefined;
    return row?.ok === 1;
  }

  getEffectiveApproval(guildId: string, userId: string): ApprovedUser | null {
    const row = this.db
      .prepare(
        `SELECT id, guild_id, user_id, username, added_by, note, created_at, updated_at
         FROM approved_users
         WHERE user_id = ? AND (guild_id = ? OR guild_id = '*')
         ORDER BY CASE WHEN guild_id = '*' THEN 0 ELSE 1 END, id DESC
         LIMIT 1`
      )
      .get(userId, guildId) as
      | {
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          added_by: string;
          note: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    return row ? this.mapRow(row) : null;
  }

  listUsers(guildId?: string): ApprovedUser[] {
    const rows = guildId
      ? (this.db
          .prepare(
            `SELECT id, guild_id, user_id, username, added_by, note, created_at, updated_at
             FROM approved_users
             WHERE guild_id = ? OR guild_id = '*'
             ORDER BY id DESC`
          )
          .all(guildId) as Array<{
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          added_by: string;
          note: string | null;
          created_at: string;
          updated_at: string;
        }>)
      : (this.db
          .prepare(
            'SELECT id, guild_id, user_id, username, added_by, note, created_at, updated_at FROM approved_users ORDER BY id DESC'
          )
          .all() as Array<{
          id: number;
          guild_id: string;
          user_id: string;
          username: string | null;
          added_by: string;
          note: string | null;
          created_at: string;
          updated_at: string;
        }>);

    return rows.map((row) => this.mapRow(row));
  }

  listEffectiveUserIds(guildId?: string): string[] {
    const entries = guildId ? this.listUsers(guildId) : this.listUsers();
    return Array.from(new Set(entries.map((entry) => entry.userId)));
  }

  private mapRow(row: {
    id: number;
    guild_id: string;
    user_id: string;
    username: string | null;
    added_by: string;
    note: string | null;
    created_at: string;
    updated_at: string;
  }): ApprovedUser {
    return {
      id: row.id,
      guildId: row.guild_id,
      userId: row.user_id,
      username: row.username,
      addedBy: row.added_by,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}

export interface CommandUserAuthorization {
  id: number;
  userId: string;
  username: string | null;
  scope: 'all' | 'categories';
  categories: string[];
  grantedBy: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CommandAccessRepository {
  constructor(private readonly db: DatabaseSync) {}

  addAuthorization(input: {
    userId: string;
    username?: string | null;
    scope?: 'all' | 'categories';
    categories?: string[];
    grantedBy: string;
    note?: string | null;
  }): CommandUserAuthorization {
    const now = new Date().toISOString();
    const scope = input.scope ?? 'all';
    const categoriesJson = JSON.stringify(input.categories ?? []);

    this.db
      .prepare(
        `INSERT INTO command_user_authorizations (
          user_id, username, scope, categories_json, granted_by, note, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          username = COALESCE(excluded.username, command_user_authorizations.username),
          scope = excluded.scope,
          categories_json = excluded.categories_json,
          granted_by = excluded.granted_by,
          note = excluded.note,
          updated_at = excluded.updated_at`
      )
      .run(
        input.userId,
        input.username ?? null,
        scope,
        categoriesJson,
        input.grantedBy,
        input.note ?? null,
        now,
        now
      );

    return this.getAuthorization(input.userId)!;
  }

  removeAuthorization(userId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM command_user_authorizations WHERE user_id = ?')
      .run(userId);
    return Number(result.changes) > 0;
  }

  getAuthorization(userId: string): CommandUserAuthorization | null {
    const row = this.db
      .prepare(
        'SELECT id, user_id, username, scope, categories_json, granted_by, note, created_at, updated_at FROM command_user_authorizations WHERE user_id = ?'
      )
      .get(userId) as any;

    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      username: row.username ?? null,
      scope: row.scope as 'all' | 'categories',
      categories: typeof row.categories_json === 'string' ? JSON.parse(row.categories_json) : [],
      grantedBy: row.granted_by,
      note: row.note ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listAuthorizations(): CommandUserAuthorization[] {
    const rows = this.db
      .prepare(
        'SELECT id, user_id, username, scope, categories_json, granted_by, note, created_at, updated_at FROM command_user_authorizations ORDER BY id DESC'
      )
      .all() as any[];

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      username: row.username ?? null,
      scope: row.scope as 'all' | 'categories',
      categories: typeof row.categories_json === 'string' ? JSON.parse(row.categories_json) : [],
      grantedBy: row.granted_by,
      note: row.note ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  isUserAuthorized(userId: string, category?: string): boolean {
    const auth = this.getAuthorization(userId);
    if (!auth) return false;
    if (auth.scope === 'all') return true;
    if (category && auth.categories.includes(category)) return true;
    return false;
  }
}

export interface BotAdministratorRecord {
  userId: string;
  username: string | null;
  addedBy: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AdminManagementRepository {
  constructor(private readonly db: DatabaseSync) {}

  addAdmin(input: {
    userId: string;
    username?: string | null;
    addedBy: string;
    note?: string | null;
  }): BotAdministratorRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO bot_administrators (user_id, username, added_by, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           username = COALESCE(excluded.username, bot_administrators.username),
           added_by = excluded.added_by,
           note = excluded.note,
           updated_at = excluded.updated_at`
      )
      .run(input.userId, input.username ?? null, input.addedBy, input.note ?? null, now, now);

    return this.getAdmin(input.userId)!;
  }

  removeAdmin(userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM bot_administrators WHERE user_id = ?')
      .run(userId);
    return Number(res.changes) > 0;
  }

  getAdmin(userId: string): BotAdministratorRecord | null {
    const row = this.db
      .prepare('SELECT user_id, username, added_by, note, created_at, updated_at FROM bot_administrators WHERE user_id = ?')
      .get(userId) as any;

    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username ?? null,
      addedBy: row.added_by,
      note: row.note ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listAdmins(): BotAdministratorRecord[] {
    const rows = this.db
      .prepare('SELECT user_id, username, added_by, note, created_at, updated_at FROM bot_administrators ORDER BY user_id ASC')
      .all() as any[];

    return rows.map((r) => ({
      userId: r.user_id,
      username: r.username ?? null,
      addedBy: r.added_by,
      note: r.note ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  isAdmin(userId: string): boolean {
    return Boolean(this.getAdmin(userId));
  }

  addSecondaryOwner(input: {
    userId: string;
    username?: string | null;
    addedBy: string;
    note?: string | null;
  }): SecondaryOwnerRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO bot_secondary_owners (user_id, username, added_by, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           username = COALESCE(excluded.username, bot_secondary_owners.username),
           added_by = excluded.added_by,
           note = excluded.note,
           updated_at = excluded.updated_at`
      )
      .run(input.userId, input.username ?? null, input.addedBy, input.note ?? null, now, now);

    return this.getSecondaryOwner(input.userId)!;
  }

  removeSecondaryOwner(userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM bot_secondary_owners WHERE user_id = ?')
      .run(userId);
    return Number(res.changes) > 0;
  }

  getSecondaryOwner(userId: string): SecondaryOwnerRecord | null {
    const row = this.db
      .prepare('SELECT user_id, username, added_by, note, created_at, updated_at FROM bot_secondary_owners WHERE user_id = ?')
      .get(userId) as any;

    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username ?? null,
      addedBy: row.added_by,
      note: row.note ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listSecondaryOwners(): SecondaryOwnerRecord[] {
    const rows = this.db
      .prepare('SELECT user_id, username, added_by, note, created_at, updated_at FROM bot_secondary_owners ORDER BY created_at ASC')
      .all() as any[];

    return rows.map((r) => ({
      userId: r.user_id,
      username: r.username ?? null,
      addedBy: r.added_by,
      note: r.note ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  isSecondaryOwner(userId: string): boolean {
    return Boolean(this.getSecondaryOwner(userId));
  }
}

export interface SecondaryOwnerRecord {
  userId: string;
  username: string | null;
  addedBy: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export class WarnSettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  getWarnMessage(guildId: string): string {
    const row = this.db
      .prepare('SELECT default_message FROM warn_settings WHERE guild_id = ?')
      .get(guildId) as { default_message: string } | undefined;
    return row?.default_message ?? 'Hey! Just a friendly reminder to follow the server rules. Please be mindful of your behaviour. Thanks for understanding!';
  }

  setWarnMessage(guildId: string, message: string): string {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO warn_settings (guild_id, default_message, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           default_message = excluded.default_message,
           updated_at = excluded.updated_at`
      )
      .run(guildId, message, now);
    return message;
  }
}

export interface ProfileWatcherTargetRecord {
  userId: string;
  username: string | null;
  enabled: boolean;
  addedBy: string;
  lastCheckAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileWatcherSnapshotRecord {
  id: number;
  userId: string;
  globalUsername: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  serverNickname: string | null;
  serverAvatarUrl: string | null;
  capturedAt: string;
}

export class ProfileWatcherRepository {
  constructor(private readonly db: DatabaseSync) {}

  addTarget(input: { userId: string; username?: string | null; addedBy: string }): ProfileWatcherTargetRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO profile_watcher_targets (user_id, username, enabled, added_by, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           username = COALESCE(excluded.username, profile_watcher_targets.username),
           enabled = 1,
           updated_at = excluded.updated_at`
      )
      .run(input.userId, input.username ?? null, input.addedBy, now, now);

    return this.getTarget(input.userId)!;
  }

  removeTarget(userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM profile_watcher_targets WHERE user_id = ?')
      .run(userId);
    this.db.prepare('DELETE FROM profile_watcher_snapshots WHERE user_id = ?').run(userId);
    return Number(res.changes) > 0;
  }

  toggleTarget(userId: string, enabled: boolean): boolean {
    const res = this.db
      .prepare('UPDATE profile_watcher_targets SET enabled = ?, updated_at = ? WHERE user_id = ?')
      .run(enabled ? 1 : 0, new Date().toISOString(), userId);
    return Number(res.changes) > 0;
  }

  getTarget(userId: string): ProfileWatcherTargetRecord | null {
    const row = this.db
      .prepare('SELECT user_id, username, enabled, added_by, last_check_at, created_at, updated_at FROM profile_watcher_targets WHERE user_id = ?')
      .get(userId) as any;

    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username ?? null,
      enabled: Boolean(row.enabled),
      addedBy: row.added_by,
      lastCheckAt: row.last_check_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listTargets(): ProfileWatcherTargetRecord[] {
    const rows = this.db
      .prepare('SELECT user_id, username, enabled, added_by, last_check_at, created_at, updated_at FROM profile_watcher_targets ORDER BY created_at DESC')
      .all() as any[];

    return rows.map((r) => ({
      userId: r.user_id,
      username: r.username ?? null,
      enabled: Boolean(r.enabled),
      addedBy: r.added_by,
      lastCheckAt: r.last_check_at ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  recordSnapshot(input: {
    userId: string;
    globalUsername?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    serverNickname?: string | null;
    serverAvatarUrl?: string | null;
  }): ProfileWatcherSnapshotRecord {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO profile_watcher_snapshots (user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.userId,
        input.globalUsername ?? null,
        input.displayName ?? null,
        input.avatarUrl ?? null,
        input.serverNickname ?? null,
        input.serverAvatarUrl ?? null,
        now
      );

    this.db
      .prepare('UPDATE profile_watcher_targets SET last_check_at = ? WHERE user_id = ?')
      .run(now, input.userId);

    return {
      id: Number(res.lastInsertRowid),
      userId: input.userId,
      globalUsername: input.globalUsername ?? null,
      displayName: input.displayName ?? null,
      avatarUrl: input.avatarUrl ?? null,
      serverNickname: input.serverNickname ?? null,
      serverAvatarUrl: input.serverAvatarUrl ?? null,
      capturedAt: now
    };
  }

  getLatestSnapshot(userId: string): ProfileWatcherSnapshotRecord | null {
    const row = this.db
      .prepare('SELECT id, user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at FROM profile_watcher_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(userId) as any;

    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      globalUsername: row.global_username ?? null,
      displayName: row.display_name ?? null,
      avatarUrl: row.avatar_url ?? null,
      serverNickname: row.server_nickname ?? null,
      serverAvatarUrl: row.server_avatar_url ?? null,
      capturedAt: row.captured_at
    };
  }

  getSnapshotHistory(userId: string, limit = 10): ProfileWatcherSnapshotRecord[] {
    const rows = this.db
      .prepare('SELECT id, user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at FROM profile_watcher_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(userId, limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      globalUsername: r.global_username ?? null,
      displayName: r.display_name ?? null,
      avatarUrl: r.avatar_url ?? null,
      serverNickname: r.server_nickname ?? null,
      serverAvatarUrl: r.server_avatar_url ?? null,
      capturedAt: r.captured_at
    }));
  }

  recordWorkerHeartbeat(input: {
    workerId: string;
    status: 'healthy' | 'degraded' | 'offline';
    checkedCount: number;
    diffsDetected: number;
    lastError?: string | null;
  }): ProfileWatcherWorkerHealthRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO profile_watcher_worker_health (id, worker_id, status, checked_count, diffs_detected, last_check_at, last_error, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           worker_id = excluded.worker_id,
           status = excluded.status,
           checked_count = excluded.checked_count,
           diffs_detected = excluded.diffs_detected,
           last_check_at = excluded.last_check_at,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`
      )
      .run(
        input.workerId,
        input.status,
        input.checkedCount,
        input.diffsDetected,
        now,
        input.lastError ?? null,
        now
      );

    return this.getWorkerHealth()!;
  }

  getWorkerHealth(): ProfileWatcherWorkerHealthRecord | null {
    const row = this.db
      .prepare('SELECT worker_id, status, checked_count, diffs_detected, last_check_at, last_error, updated_at FROM profile_watcher_worker_health WHERE id = 1')
      .get() as any;

    if (!row) return null;
    return {
      workerId: row.worker_id,
      status: row.status,
      checkedCount: Number(row.checked_count),
      diffsDetected: Number(row.diffs_detected),
      lastCheckAt: row.last_check_at ?? null,
      lastError: row.last_error ?? null,
      updatedAt: row.updated_at
    };
  }
}

export interface ProfileWatcherWorkerHealthRecord {
  workerId: string;
  status: 'healthy' | 'degraded' | 'offline';
  checkedCount: number;
  diffsDetected: number;
  lastCheckAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export { ExpansionRepository } from './expansion-repository.js';
export { NotificationRepository } from './notification-repository.js';
