import type { DatabaseSync } from 'node:sqlite';

export interface ConfessionSettingsRecord {
  guildId: string;
  confessionChannelId: string | null;
  panelChannelId: string | null;
  panelMessageId: string | null;
  logChannelId: string | null;
  reviewRequired: boolean;
  cooldownSeconds: number;
  updatedAt: string;
}

export interface ConfessionReply {
  id: string;
  content: string;
  createdAt: string;
}

export interface PublicConfessionRecord {
  id: number;
  guildId: string;
  content: string;
  status: 'pending' | 'approved' | 'rejected';
  channelId: string | null;
  messageId: string | null;
  logMessageId: string | null;
  replies: ConfessionReply[];
  createdAt: string;
}

export interface OwnerConfessionRecord extends PublicConfessionRecord {
  authorId: string;
  reviewedBy: string | null;
}

export interface SuggestionSettingsRecord {
  guildId: string;
  suggestionChannelId: string | null;
  logChannelId: string | null;
  allowAnonymous: boolean;
  votingEnabled: boolean;
  cooldownSeconds: number;
  updatedAt: string;
}

export interface SuggestionRecord {
  id: number;
  guildId: string;
  authorId: string;
  anonymous: boolean;
  content: string;
  status: 'pending' | 'approved' | 'rejected' | 'in_progress' | 'implemented';
  staffReason: string | null;
  reviewedBy: string | null;
  channelId: string | null;
  messageId: string | null;
  upvotes: number;
  downvotes: number;
  createdAt: string;
  updatedAt: string;
}

export interface RolePanelConfigRecord {
  panelId: number;
  guildId: string;
  mode: 'multiple' | 'single' | 'toggle';
  maxSelections: number;
  requiredRoleId: string | null;
  category: string;
  panelType: 'button' | 'select';
  updatedAt: string;
}

export interface ServerLogSettingsRecord {
  guildId: string;
  defaultChannelId: string | null;
  enabled: boolean;
  categories: Record<string, boolean>;
  channelOverrides: Record<string, string>;
  updatedAt: string;
}

export interface AutoModSettingsRecord {
  guildId: string;
  enabled: boolean;
  rules: Record<string, boolean>;
  whitelistRoles: string[];
  whitelistChannels: string[];
  blockedWords: string[];
  allowedLinks: string[];
  punishments: Record<string, 'delete' | 'warn' | 'timeout' | 'kick' | 'ban'>;
  logChannelId: string | null;
  testMode: boolean;
  raidMode: boolean;
  updatedAt: string;
}

export interface StickyMessageRecord {
  id: number;
  guildId: string;
  channelId: string;
  contentJson: string;
  lastMessageId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AutoResponderRecord {
  id: number;
  guildId: string;
  triggerText: string;
  matchType: 'contains' | 'exact' | 'startsWith' | 'regex';
  responseText: string;
  channels: string[];
  cooldownSec: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StarboardSettingsRecord {
  guildId: string;
  channelId: string;
  threshold: number;
  emoji: string;
  enabled: boolean;
  updatedAt: string;
}

export interface StarboardMessageRecord {
  id: number;
  guildId: string;
  sourceChannelId: string;
  sourceMessageId: string;
  starboardMessageId: string;
  authorId: string;
  starCount: number;
  createdAt: string;
}

export interface TempRoleRecord {
  id: number;
  guildId: string;
  userId: string;
  roleId: string;
  grantedBy: string;
  expiresAt: string;
  status: 'active' | 'expired' | 'removed';
  createdAt: string;
}

export interface BirthdaySettingsRecord {
  guildId: string;
  channelId: string | null;
  roleId: string | null;
  messageTemplate: string;
  enabled: boolean;
  updatedAt: string;
}

export interface MemberBirthdayRecord {
  id: number;
  guildId: string;
  userId: string;
  birthMonth: number;
  birthDay: number;
  birthYear: number | null;
  isPrivate: boolean;
  createdAt: string;
}

export interface ServerBackupRecord {
  id: number;
  guildId: string;
  backupName: string;
  createdBy: string;
  dataJson: string;
  sizeBytes: number;
  createdAt: string;
}

export class CommunityRepository {
  constructor(private readonly db: DatabaseSync) {}

  private now(): string {
    return new Date().toISOString();
  }

  private safeJsonArray<T>(raw: unknown, fallback: T[]): T[] {
    if (typeof raw !== 'string') return fallback;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : fallback;
    } catch {
      return fallback;
    }
  }

  private safeJsonRecord<T>(raw: unknown, fallback: Record<string, T>): Record<string, T> {
    if (typeof raw !== 'string') return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, T>)
        : fallback;
    } catch {
      return fallback;
    }
  }

  // ==================== CONFESSIONS ====================

  getConfessionSettings(guildId: string): ConfessionSettingsRecord {
    const row = this.db
      .prepare('SELECT * FROM confession_settings WHERE guild_id = ?')
      .get(guildId) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        guildId,
        confessionChannelId: null,
        panelChannelId: null,
        panelMessageId: null,
        logChannelId: null,
        reviewRequired: true,
        cooldownSeconds: 60,
        updatedAt: this.now()
      };
    }
    return {
      guildId: String(row.guild_id),
      confessionChannelId: (row.confession_channel_id as string | null) ?? null,
      panelChannelId: (row.panel_channel_id as string | null) ?? null,
      panelMessageId: (row.panel_message_id as string | null) ?? null,
      logChannelId: (row.log_channel_id as string | null) ?? null,
      reviewRequired: Boolean(row.review_required ?? 1),
      cooldownSeconds: Number(row.cooldown_seconds ?? 60),
      updatedAt: String(row.updated_at)
    };
  }

  upsertConfessionSettings(
    guildId: string,
    patch: Partial<Omit<ConfessionSettingsRecord, 'guildId' | 'updatedAt'>>
  ): ConfessionSettingsRecord {
    const current = this.getConfessionSettings(guildId);
    const next: ConfessionSettingsRecord = {
      ...current,
      ...patch,
      guildId,
      updatedAt: this.now()
    };

    this.db
      .prepare(
        `INSERT INTO confession_settings (
          guild_id, confession_channel_id, panel_channel_id, panel_message_id,
          log_channel_id, review_required, cooldown_seconds, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
          confession_channel_id = excluded.confession_channel_id,
          panel_channel_id = excluded.panel_channel_id,
          panel_message_id = excluded.panel_message_id,
          log_channel_id = excluded.log_channel_id,
          review_required = excluded.review_required,
          cooldown_seconds = excluded.cooldown_seconds,
          updated_at = excluded.updated_at`
      )
      .run(
        next.guildId,
        next.confessionChannelId,
        next.panelChannelId,
        next.panelMessageId,
        next.logChannelId,
        next.reviewRequired ? 1 : 0,
        next.cooldownSeconds,
        next.updatedAt
      );

    return next;
  }

  private mapConfession(row: Record<string, unknown>): OwnerConfessionRecord {
    return {
      id: Number(row.id),
      guildId: String(row.guild_id),
      authorId: String(row.author_id),
      content: String(row.content),
      status: (row.status as PublicConfessionRecord['status']) ?? 'pending',
      channelId: (row.channel_id as string | null) ?? null,
      messageId: (row.message_id as string | null) ?? null,
      logMessageId: (row.log_message_id as string | null) ?? null,
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      replies: this.safeJsonArray<ConfessionReply>(row.replies_json, []),
      createdAt: String(row.created_at)
    };
  }

  createPendingConfession(input: {
    guildId: string;
    authorId: string;
    content: string;
    channelId?: string | null;
    logMessageId?: string | null;
  }): OwnerConfessionRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO confessions (
          guild_id, confession_number, channel_id, author_id, content, status, log_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
      .run(
        input.guildId,
        0,
        input.channelId ?? '',
        input.authorId,
        input.content,
        input.logMessageId ?? null,
        now
      );
    return this.getConfessionById(Number(res.lastInsertRowid))!;
  }

  getConfessionById(id: number): OwnerConfessionRecord | null {
    const row = this.db.prepare('SELECT * FROM confessions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapConfession(row) : null;
  }

  updateConfessionStatus(input: {
    guildId: string;
    id: number;
    status: 'pending' | 'approved' | 'rejected';
    reviewedBy?: string | null;
    channelId?: string | null;
    messageId?: string | null;
    logMessageId?: string | null;
  }): OwnerConfessionRecord | null {
    this.db
      .prepare(
        `UPDATE confessions
         SET status = ?, reviewed_by = COALESCE(?, reviewed_by),
             channel_id = COALESCE(?, channel_id),
             message_id = COALESCE(?, message_id),
             log_message_id = COALESCE(?, log_message_id)
         WHERE guild_id = ? AND id = ?`
      )
      .run(
        input.status,
        input.reviewedBy ?? null,
        input.channelId ?? null,
        input.messageId ?? null,
        input.logMessageId ?? null,
        input.guildId,
        input.id
      );
    return this.getConfessionById(input.id);
  }

  addConfessionReply(input: { confessionId: number; content: string }): OwnerConfessionRecord | null {
    const existing = this.getConfessionById(input.confessionId);
    if (!existing) return null;

    const reply: ConfessionReply = {
      id: String(Date.now()),
      content: input.content,
      createdAt: this.now()
    };

    const updatedReplies = [...existing.replies, reply];
    this.db
      .prepare('UPDATE confessions SET replies_json = ? WHERE id = ?')
      .run(JSON.stringify(updatedReplies), input.confessionId);

    return this.getConfessionById(input.confessionId);
  }

  /**
   * Public/Admin view: NEVER includes author_id or reviewed_by.
   */
  listConfessionsPublic(guildId: string): PublicConfessionRecord[] {
    const rows = this.db
      .prepare(
        "SELECT id, guild_id, content, status, channel_id, message_id, log_message_id, replies_json, created_at FROM confessions WHERE guild_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 100"
      )
      .all(guildId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      guildId: String(r.guild_id),
      content: String(r.content),
      status: 'approved' as const,
      channelId: (r.channel_id as string | null) ?? null,
      messageId: (r.message_id as string | null) ?? null,
      logMessageId: (r.log_message_id as string | null) ?? null,
      replies: this.safeJsonArray<ConfessionReply>(r.replies_json, []),
      createdAt: String(r.created_at)
    }));
  }

  /**
   * Owner-only view: includes author_id. Callers MUST verify DISCORD_OWNER_IDS before invoking.
   */
  listConfessionsOwner(guildId: string): OwnerConfessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM confessions WHERE guild_id = ? ORDER BY id DESC LIMIT 100')
      .all(guildId) as Record<string, unknown>[];

    return rows.map((r) => this.mapConfession(r));
  }

  deleteConfession(guildId: string, confessionId: number): boolean {
    const res = this.db.prepare('DELETE FROM confessions WHERE guild_id = ? AND id = ?').run(guildId, confessionId);
    return Number(res.changes ?? 0) > 0;
  }

  createConfessionReport(guildId: string, confessionId: number, reporterId: string, reason: string): number {
    const res = this.db
      .prepare(
        "INSERT INTO confession_reports (confession_id, guild_id, reporter_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)"
      )
      .run(confessionId, guildId, reporterId, reason, this.now());
    return Number(res.lastInsertRowid);
  }

  // ==================== SUGGESTIONS ====================

  getSuggestionSettings(guildId: string): SuggestionSettingsRecord {
    const row = this.db
      .prepare('SELECT * FROM suggestion_settings WHERE guild_id = ?')
      .get(guildId) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        guildId,
        suggestionChannelId: null,
        logChannelId: null,
        allowAnonymous: false,
        votingEnabled: true,
        cooldownSeconds: 30,
        updatedAt: this.now()
      };
    }
    return {
      guildId: String(row.guild_id),
      suggestionChannelId: (row.suggestion_channel_id as string | null) ?? null,
      logChannelId: (row.log_channel_id as string | null) ?? null,
      allowAnonymous: Boolean(row.allow_anonymous),
      votingEnabled: Boolean(row.voting_enabled),
      cooldownSeconds: Number(row.cooldown_seconds ?? 30),
      updatedAt: String(row.updated_at)
    };
  }

  upsertSuggestionSettings(
    guildId: string,
    patch: Partial<Omit<SuggestionSettingsRecord, 'guildId' | 'updatedAt'>>
  ): SuggestionSettingsRecord {
    const current = this.getSuggestionSettings(guildId);
    const next: SuggestionSettingsRecord = {
      ...current,
      ...patch,
      guildId,
      updatedAt: this.now()
    };

    this.db
      .prepare(
        `INSERT INTO suggestion_settings (
          guild_id, suggestion_channel_id, log_channel_id, allow_anonymous, voting_enabled, cooldown_seconds, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
          suggestion_channel_id = excluded.suggestion_channel_id,
          log_channel_id = excluded.log_channel_id,
          allow_anonymous = excluded.allow_anonymous,
          voting_enabled = excluded.voting_enabled,
          cooldown_seconds = excluded.cooldown_seconds,
          updated_at = excluded.updated_at`
      )
      .run(
        next.guildId,
        next.suggestionChannelId,
        next.logChannelId,
        next.allowAnonymous ? 1 : 0,
        next.votingEnabled ? 1 : 0,
        next.cooldownSeconds,
        next.updatedAt
      );

    return next;
  }

  private mapSuggestion(row: Record<string, unknown>): SuggestionRecord {
    return {
      id: Number(row.id),
      guildId: String(row.guild_id),
      authorId: String(row.author_id),
      anonymous: Boolean(row.anonymous),
      content: String(row.content),
      status: row.status as SuggestionRecord['status'],
      staffReason: (row.staff_reason as string | null) ?? null,
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      channelId: (row.channel_id as string | null) ?? null,
      messageId: (row.message_id as string | null) ?? null,
      upvotes: Number(row.upvotes ?? 0),
      downvotes: Number(row.downvotes ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  createSuggestion(input: {
    guildId: string;
    authorId: string;
    content: string;
    anonymous?: boolean;
    channelId?: string | null;
    messageId?: string | null;
  }): SuggestionRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO suggestions (
          guild_id, author_id, anonymous, content, status, channel_id, message_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
      )
      .run(
        input.guildId,
        input.authorId,
        input.anonymous ? 1 : 0,
        input.content,
        input.channelId ?? null,
        input.messageId ?? null,
        now,
        now
      );
    return this.getSuggestionById(Number(res.lastInsertRowid))!;
  }

  getSuggestionById(id: number): SuggestionRecord | null {
    const row = this.db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapSuggestion(row) : null;
  }

  listSuggestions(guildId: string, status?: SuggestionRecord['status']): SuggestionRecord[] {
    const rows = status
      ? (this.db
          .prepare('SELECT * FROM suggestions WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT 100')
          .all(guildId, status) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM suggestions WHERE guild_id = ? ORDER BY id DESC LIMIT 100')
          .all(guildId) as Record<string, unknown>[]);
    return rows.map((r) => this.mapSuggestion(r));
  }

  updateSuggestionStatus(input: {
    guildId: string;
    id: number;
    status: SuggestionRecord['status'];
    reviewedBy: string;
    staffReason?: string | null;
  }): SuggestionRecord | null {
    this.db
      .prepare(
        'UPDATE suggestions SET status = ?, reviewed_by = ?, staff_reason = ?, updated_at = ? WHERE guild_id = ? AND id = ?'
      )
      .run(input.status, input.reviewedBy, input.staffReason ?? null, this.now(), input.guildId, input.id);
    const updated = this.getSuggestionById(input.id);
    return updated && updated.guildId === input.guildId ? updated : null;
  }

  castSuggestionVote(suggestionId: number, userId: string, vote: 'up' | 'down'): SuggestionRecord | null {
    const existing = this.db
      .prepare('SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?')
      .get(suggestionId, userId) as { vote: 'up' | 'down' } | undefined;

    if (existing?.vote === vote) {
      this.db
        .prepare('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?')
        .run(suggestionId, userId);
    } else {
      this.db
        .prepare(
          `INSERT INTO suggestion_votes (suggestion_id, user_id, vote, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(suggestion_id, user_id) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`
        )
        .run(suggestionId, userId, vote, this.now());
    }

    const counts = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN vote = 'up' THEN 1 ELSE 0 END) AS ups,
          SUM(CASE WHEN vote = 'down' THEN 1 ELSE 0 END) AS downs
         FROM suggestion_votes WHERE suggestion_id = ?`
      )
      .get(suggestionId) as { ups: number | null; downs: number | null };

    this.db
      .prepare('UPDATE suggestions SET upvotes = ?, downvotes = ?, updated_at = ? WHERE id = ?')
      .run(Number(counts.ups ?? 0), Number(counts.downs ?? 0), this.now(), suggestionId);

    return this.getSuggestionById(suggestionId);
  }

  getSuggestionStats(guildId: string): {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    in_progress: number;
    implemented: number;
  } {
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS cnt FROM suggestions WHERE guild_id = ? GROUP BY status')
      .all(guildId) as Array<{ status: string; cnt: number }>;
    const counts: Record<string, number> = {};
    let total = 0;
    for (const r of rows) {
      counts[r.status] = Number(r.cnt);
      total += Number(r.cnt);
    }
    return {
      total,
      pending: counts.pending ?? 0,
      approved: counts.approved ?? 0,
      rejected: counts.rejected ?? 0,
      in_progress: counts.in_progress ?? 0,
      implemented: counts.implemented ?? 0
    };
  }

  // ==================== ROLE PANEL CONFIGS ====================

  getRolePanelConfig(panelId: number): RolePanelConfigRecord | null {
    const row = this.db
      .prepare('SELECT * FROM role_panel_configs WHERE panel_id = ?')
      .get(panelId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      panelId: Number(row.panel_id),
      guildId: String(row.guild_id),
      mode: row.mode as RolePanelConfigRecord['mode'],
      maxSelections: Number(row.max_selections ?? 0),
      requiredRoleId: (row.required_role_id as string | null) ?? null,
      category: String(row.category ?? 'General'),
      panelType: row.panel_type as RolePanelConfigRecord['panelType'],
      updatedAt: String(row.updated_at)
    };
  }

  upsertRolePanelConfig(input: {
    panelId: number;
    guildId: string;
    mode?: 'multiple' | 'single' | 'toggle';
    maxSelections?: number;
    requiredRoleId?: string | null;
    category?: string;
    panelType?: 'button' | 'select';
  }): RolePanelConfigRecord {
    const current = this.getRolePanelConfig(input.panelId);
    const next: RolePanelConfigRecord = {
      panelId: input.panelId,
      guildId: input.guildId,
      mode: input.mode ?? current?.mode ?? 'multiple',
      maxSelections: input.maxSelections ?? current?.maxSelections ?? 0,
      requiredRoleId: input.requiredRoleId !== undefined ? input.requiredRoleId : (current?.requiredRoleId ?? null),
      category: input.category ?? current?.category ?? 'General',
      panelType: input.panelType ?? current?.panelType ?? 'button',
      updatedAt: this.now()
    };

    this.db
      .prepare(
        `INSERT INTO role_panel_configs (
          panel_id, guild_id, mode, max_selections, required_role_id, category, panel_type, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(panel_id) DO UPDATE SET
          mode = excluded.mode,
          max_selections = excluded.max_selections,
          required_role_id = excluded.required_role_id,
          category = excluded.category,
          panel_type = excluded.panel_type,
          updated_at = excluded.updated_at`
      )
      .run(
        next.panelId,
        next.guildId,
        next.mode,
        next.maxSelections,
        next.requiredRoleId,
        next.category,
        next.panelType,
        next.updatedAt
      );

    return next;
  }

  // ==================== SERVER LOG SETTINGS ====================

  getServerLogSettings(guildId: string): ServerLogSettingsRecord {
    const row = this.db
      .prepare('SELECT * FROM server_log_settings WHERE guild_id = ?')
      .get(guildId) as Record<string, unknown> | undefined;

    const v2Channels = this.getServerLogs2Channels(guildId);
    const overrides = this.safeJsonRecord<string>(row?.channel_overrides_json, {});
    const mergedOverrides = { ...v2Channels, ...overrides };
    const firstV2Channel = Object.values(v2Channels)[0] ?? null;
    const defaultCh = (row?.default_channel_id as string | null) ?? firstV2Channel;

    if (!row) {
      return {
        guildId,
        defaultChannelId: defaultCh,
        enabled: true,
        categories: {},
        channelOverrides: mergedOverrides,
        updatedAt: this.now()
      };
    }
    return {
      guildId: String(row.guild_id),
      defaultChannelId: defaultCh,
      enabled: Boolean(row.enabled),
      categories: this.safeJsonRecord<boolean>(row.categories_json, {}),
      channelOverrides: mergedOverrides,
      updatedAt: String(row.updated_at)
    };
  }

  getServerLogs2Channels(guildId: string): Record<string, string> {
    const rows = this.db
      .prepare('SELECT event_type, channel_id FROM server_logs_channels WHERE guild_id = ? AND enabled = 1')
      .all(guildId) as Array<{ event_type: string; channel_id: string }>;
    const result: Record<string, string> = {};
    for (const r of rows) {
      result[r.event_type] = r.channel_id;
    }
    return result;
  }

  saveServerLogs2Channels(
    guildId: string,
    channels: Array<{ eventType: string; channelId: string; enabled?: boolean }>
  ): Record<string, string> {
    const now = this.now();
    const stmt = this.db.prepare(
      `INSERT INTO server_logs_channels (guild_id, event_type, channel_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, event_type) DO UPDATE SET
         channel_id = excluded.channel_id,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    );

    for (const c of channels) {
      stmt.run(guildId, c.eventType, c.channelId, c.enabled === false ? 0 : 1, now, now);
    }

    return this.getServerLogs2Channels(guildId);
  }

  upsertServerLogSettings(
    guildId: string,
    patch: Partial<Omit<ServerLogSettingsRecord, 'guildId' | 'updatedAt'>>
  ): ServerLogSettingsRecord {
    const current = this.getServerLogSettings(guildId);
    const next: ServerLogSettingsRecord = {
      ...current,
      ...patch,
      guildId,
      updatedAt: this.now()
    };

    this.db
      .prepare(
        `INSERT INTO server_log_settings (
          guild_id, default_channel_id, enabled, categories_json, channel_overrides_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
          default_channel_id = excluded.default_channel_id,
          enabled = excluded.enabled,
          categories_json = excluded.categories_json,
          channel_overrides_json = excluded.channel_overrides_json,
          updated_at = excluded.updated_at`
      )
      .run(
        next.guildId,
        next.defaultChannelId,
        next.enabled ? 1 : 0,
        JSON.stringify(next.categories),
        JSON.stringify(next.channelOverrides),
        next.updatedAt
      );

    return next;
  }

  // ==================== VOICE PRANK PREFERENCES ====================

  getVoicePrankOptIn(guildId: string, userId: string): boolean {
    const row = this.db
      .prepare('SELECT opted_in FROM voice_prank_preferences WHERE guild_id = ? AND user_id = ?')
      .get(guildId, userId) as { opted_in: number } | undefined;
    return Boolean(row?.opted_in);
  }

  setVoicePrankOptIn(guildId: string, userId: string, optedIn: boolean): boolean {
    this.db
      .prepare(
        `INSERT INTO voice_prank_preferences (guild_id, user_id, opted_in, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET
           opted_in = excluded.opted_in,
           updated_at = excluded.updated_at`
      )
      .run(guildId, userId, optedIn ? 1 : 0, this.now());
    return optedIn;
  }

  listVoicePrankOptedIn(guildId: string): string[] {
    const rows = this.db
      .prepare('SELECT user_id FROM voice_prank_preferences WHERE guild_id = ? AND opted_in = 1')
      .all(guildId) as Array<{ user_id: string }>;
    return rows.map((r) => r.user_id);
  }

  // ==================== AUTOMOD 2.0 ====================

  getAutoModSettings(guildId: string): AutoModSettingsRecord {
    const row = this.db
      .prepare('SELECT guild_id, enabled, rules_json, whitelist_roles_json, whitelist_channels_json, blocked_words_json, allowed_links_json, punishments_json, log_channel_id, test_mode, raid_mode, updated_at FROM automod_settings WHERE guild_id = ?')
      .get(guildId) as any;

    if (!row) {
      return {
        guildId,
        enabled: true,
        rules: { spam: true, duplicates: true, mentions: true, links: true, words: true, caps: false, emojis: false },
        whitelistRoles: [],
        whitelistChannels: [],
        blockedWords: [],
        allowedLinks: [],
        punishments: { spam: 'warn', duplicates: 'delete', mentions: 'timeout', links: 'delete', words: 'delete' },
        logChannelId: null,
        testMode: false,
        raidMode: false,
        updatedAt: this.now()
      };
    }

    return {
      guildId: row.guild_id,
      enabled: Boolean(row.enabled),
      rules: typeof row.rules_json === 'string' ? JSON.parse(row.rules_json) : {},
      whitelistRoles: typeof row.whitelist_roles_json === 'string' ? JSON.parse(row.whitelist_roles_json) : [],
      whitelistChannels: typeof row.whitelist_channels_json === 'string' ? JSON.parse(row.whitelist_channels_json) : [],
      blockedWords: typeof row.blocked_words_json === 'string' ? JSON.parse(row.blocked_words_json) : [],
      allowedLinks: typeof row.allowed_links_json === 'string' ? JSON.parse(row.allowed_links_json) : [],
      punishments: typeof row.punishments_json === 'string' ? JSON.parse(row.punishments_json) : {},
      logChannelId: row.log_channel_id ?? null,
      testMode: Boolean(row.test_mode),
      raidMode: Boolean(row.raid_mode),
      updatedAt: row.updated_at
    };
  }

  upsertAutoModSettings(guildId: string, patch: Partial<AutoModSettingsRecord>): AutoModSettingsRecord {
    const current = this.getAutoModSettings(guildId);
    const next: AutoModSettingsRecord = {
      ...current,
      ...patch,
      guildId,
      updatedAt: this.now()
    };

    this.db
      .prepare(
        `INSERT INTO automod_settings (
          guild_id, enabled, rules_json, whitelist_roles_json, whitelist_channels_json, blocked_words_json, allowed_links_json, punishments_json, log_channel_id, test_mode, raid_mode, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
          enabled = excluded.enabled,
          rules_json = excluded.rules_json,
          whitelist_roles_json = excluded.whitelist_roles_json,
          whitelist_channels_json = excluded.whitelist_channels_json,
          blocked_words_json = excluded.blocked_words_json,
          allowed_links_json = excluded.allowed_links_json,
          punishments_json = excluded.punishments_json,
          log_channel_id = excluded.log_channel_id,
          test_mode = excluded.test_mode,
          raid_mode = excluded.raid_mode,
          updated_at = excluded.updated_at`
      )
      .run(
        next.guildId,
        next.enabled ? 1 : 0,
        JSON.stringify(next.rules),
        JSON.stringify(next.whitelistRoles),
        JSON.stringify(next.whitelistChannels),
        JSON.stringify(next.blockedWords),
        JSON.stringify(next.allowedLinks),
        JSON.stringify(next.punishments),
        next.logChannelId,
        next.testMode ? 1 : 0,
        next.raidMode ? 1 : 0,
        this.now(),
        next.updatedAt
      );

    return next;
  }

  // ==================== STICKY MESSAGES ====================

  listStickyMessages(guildId: string): StickyMessageRecord[] {
    const rows = this.db
      .prepare('SELECT id, guild_id, channel_id, content_json, last_message_id, enabled, created_at, updated_at FROM sticky_messages WHERE guild_id = ?')
      .all(guildId) as any[];

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      channelId: r.channel_id,
      contentJson: r.content_json,
      lastMessageId: r.last_message_id ?? null,
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  getStickyMessage(guildId: string, channelId: string): StickyMessageRecord | null {
    const row = this.db
      .prepare('SELECT id, guild_id, channel_id, content_json, last_message_id, enabled, created_at, updated_at FROM sticky_messages WHERE guild_id = ? AND channel_id = ?')
      .get(guildId, channelId) as any;

    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      channelId: row.channel_id,
      contentJson: row.content_json,
      lastMessageId: row.last_message_id ?? null,
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  upsertStickyMessage(input: { guildId: string; channelId: string; contentJson: string; enabled?: boolean }): StickyMessageRecord {
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO sticky_messages (guild_id, channel_id, content_json, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, channel_id) DO UPDATE SET
           content_json = excluded.content_json,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(input.guildId, input.channelId, input.contentJson, input.enabled ?? true ? 1 : 0, now, now);

    return this.getStickyMessage(input.guildId, input.channelId)!;
  }

  updateStickyLastMessageId(id: number, lastMessageId: string | null): void {
    this.db
      .prepare('UPDATE sticky_messages SET last_message_id = ?, updated_at = ? WHERE id = ?')
      .run(lastMessageId, this.now(), id);
  }

  deleteStickyMessage(guildId: string, channelId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM sticky_messages WHERE guild_id = ? AND channel_id = ?')
      .run(guildId, channelId);
    return Number(res.changes) > 0;
  }

  // ==================== AUTO RESPONDER ====================

  listAutoResponders(guildId: string): AutoResponderRecord[] {
    const rows = this.db
      .prepare('SELECT id, guild_id, trigger_text, match_type, response_text, channels_json, cooldown_sec, enabled, created_at, updated_at FROM auto_responders WHERE guild_id = ? ORDER BY id DESC')
      .all(guildId) as any[];

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      triggerText: r.trigger_text,
      matchType: r.match_type,
      responseText: r.response_text,
      channels: typeof r.channels_json === 'string' ? JSON.parse(r.channels_json) : [],
      cooldownSec: r.cooldown_sec,
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  createAutoResponder(input: {
    guildId: string;
    triggerText: string;
    matchType?: 'contains' | 'exact' | 'startsWith' | 'regex';
    responseText: string;
    channels?: string[];
    cooldownSec?: number;
  }): AutoResponderRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO auto_responders (guild_id, trigger_text, match_type, response_text, channels_json, cooldown_sec, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        input.guildId,
        input.triggerText,
        input.matchType ?? 'contains',
        input.responseText,
        JSON.stringify(input.channels ?? []),
        input.cooldownSec ?? 5,
        now,
        now
      );

    return {
      id: Number(res.lastInsertRowid),
      guildId: input.guildId,
      triggerText: input.triggerText,
      matchType: input.matchType ?? 'contains',
      responseText: input.responseText,
      channels: input.channels ?? [],
      cooldownSec: input.cooldownSec ?? 5,
      enabled: true,
      createdAt: now,
      updatedAt: now
    };
  }

  deleteAutoResponder(guildId: string, id: number): boolean {
    const res = this.db
      .prepare('DELETE FROM auto_responders WHERE guild_id = ? AND id = ?')
      .run(guildId, id);
    return Number(res.changes) > 0;
  }

  toggleAutoResponder(guildId: string, id: number, enabled: boolean): boolean {
    const res = this.db
      .prepare('UPDATE auto_responders SET enabled = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
      .run(enabled ? 1 : 0, this.now(), guildId, id);
    return Number(res.changes) > 0;
  }

  // ==================== STARBOARD ====================

  getStarboardSettings(guildId: string): StarboardSettingsRecord | null {
    const row = this.db
      .prepare('SELECT guild_id, channel_id, threshold, emoji, enabled, updated_at FROM starboard_settings WHERE guild_id = ?')
      .get(guildId) as any;

    if (!row) return null;
    return {
      guildId: row.guild_id,
      channelId: row.channel_id,
      threshold: row.threshold,
      emoji: row.emoji,
      enabled: Boolean(row.enabled),
      updatedAt: row.updated_at
    };
  }

  upsertStarboardSettings(guildId: string, patch: Partial<StarboardSettingsRecord>): StarboardSettingsRecord {
    const current = this.getStarboardSettings(guildId) ?? {
      guildId,
      channelId: '',
      threshold: 3,
      emoji: '⭐',
      enabled: true,
      updatedAt: this.now()
    };

    const next = { ...current, ...patch, guildId, updatedAt: this.now() };

    this.db
      .prepare(
        `INSERT INTO starboard_settings (guild_id, channel_id, threshold, emoji, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           channel_id = excluded.channel_id,
           threshold = excluded.threshold,
           emoji = excluded.emoji,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(next.guildId, next.channelId, next.threshold, next.emoji, next.enabled ? 1 : 0, this.now(), next.updatedAt);

    return next;
  }

  getStarboardMessage(guildId: string, sourceMessageId: string): StarboardMessageRecord | null {
    const row = this.db
      .prepare('SELECT id, guild_id, source_channel_id, source_message_id, starboard_message_id, author_id, star_count, created_at FROM starboard_messages WHERE guild_id = ? AND source_message_id = ?')
      .get(guildId, sourceMessageId) as any;

    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      sourceChannelId: row.source_channel_id,
      sourceMessageId: row.source_message_id,
      starboardMessageId: row.starboard_message_id,
      authorId: row.author_id,
      starCount: row.star_count,
      createdAt: row.created_at
    };
  }

  createStarboardMessage(input: {
    guildId: string;
    sourceChannelId: string;
    sourceMessageId: string;
    starboardMessageId: string;
    authorId: string;
    starCount: number;
  }): StarboardMessageRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO starboard_messages (guild_id, source_channel_id, source_message_id, starboard_message_id, author_id, star_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.guildId, input.sourceChannelId, input.sourceMessageId, input.starboardMessageId, input.authorId, input.starCount, now);

    return {
      id: Number(res.lastInsertRowid),
      guildId: input.guildId,
      sourceChannelId: input.sourceChannelId,
      sourceMessageId: input.sourceMessageId,
      starboardMessageId: input.starboardMessageId,
      authorId: input.authorId,
      starCount: input.starCount,
      createdAt: now
    };
  }

  updateStarCount(guildId: string, sourceMessageId: string, count: number): void {
    this.db
      .prepare('UPDATE starboard_messages SET star_count = ? WHERE guild_id = ? AND source_message_id = ?')
      .run(count, guildId, sourceMessageId);
  }

  // ==================== TEMP ROLES ====================

  createTempRole(input: {
    guildId: string;
    userId: string;
    roleId: string;
    grantedBy: string;
    expiresAt: string;
  }): TempRoleRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO temp_roles (guild_id, user_id, role_id, granted_by, expires_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(input.guildId, input.userId, input.roleId, input.grantedBy, input.expiresAt, now);

    return {
      id: Number(res.lastInsertRowid),
      guildId: input.guildId,
      userId: input.userId,
      roleId: input.roleId,
      grantedBy: input.grantedBy,
      expiresAt: input.expiresAt,
      status: 'active',
      createdAt: now
    };
  }

  listActiveTempRoles(nowIso = this.now()): TempRoleRecord[] {
    const rows = this.db
      .prepare('SELECT id, guild_id, user_id, role_id, granted_by, expires_at, status, created_at FROM temp_roles WHERE status = "active"')
      .all() as any[];

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      userId: r.user_id,
      roleId: r.role_id,
      grantedBy: r.granted_by,
      expiresAt: r.expires_at,
      status: r.status,
      createdAt: r.created_at
    }));
  }

  expireTempRole(id: number): void {
    this.db.prepare('UPDATE temp_roles SET status = "expired" WHERE id = ?').run(id);
  }

  removeTempRole(guildId: string, userId: string, roleId: string): void {
    this.db
      .prepare('UPDATE temp_roles SET status = "removed" WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = "active"')
      .run(guildId, userId, roleId);
  }

  // ==================== BIRTHDAYS ====================

  getBirthdaySettings(guildId: string): BirthdaySettingsRecord {
    const row = this.db
      .prepare('SELECT guild_id, channel_id, role_id, message_template, enabled, updated_at FROM birthday_settings WHERE guild_id = ?')
      .get(guildId) as any;

    if (!row) {
      return {
        guildId,
        channelId: null,
        roleId: null,
        messageTemplate: 'Happy Birthday {user}! 🎉 Wishing you a fantastic day!',
        enabled: true,
        updatedAt: this.now()
      };
    }

    return {
      guildId: row.guild_id,
      channelId: row.channel_id ?? null,
      roleId: row.role_id ?? null,
      messageTemplate: row.message_template,
      enabled: Boolean(row.enabled),
      updatedAt: row.updated_at
    };
  }

  upsertBirthdaySettings(guildId: string, patch: Partial<BirthdaySettingsRecord>): BirthdaySettingsRecord {
    const current = this.getBirthdaySettings(guildId);
    const next = { ...current, ...patch, guildId, updatedAt: this.now() };

    this.db
      .prepare(
        `INSERT INTO birthday_settings (guild_id, channel_id, role_id, message_template, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           channel_id = excluded.channel_id,
           role_id = excluded.role_id,
           message_template = excluded.message_template,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(next.guildId, next.channelId, next.roleId, next.messageTemplate, next.enabled ? 1 : 0, this.now(), next.updatedAt);

    return next;
  }

  setMemberBirthday(input: {
    guildId: string;
    userId: string;
    birthMonth: number;
    birthDay: number;
    birthYear?: number | null;
    isPrivate?: boolean;
  }): MemberBirthdayRecord {
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO member_birthdays (guild_id, user_id, birth_month, birth_day, birth_year, is_private, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET
           birth_month = excluded.birth_month,
           birth_day = excluded.birth_day,
           birth_year = excluded.birth_year,
           is_private = excluded.is_private`
      )
      .run(input.guildId, input.userId, input.birthMonth, input.birthDay, input.birthYear ?? null, input.isPrivate ? 1 : 0, now);

    return {
      id: 0,
      guildId: input.guildId,
      userId: input.userId,
      birthMonth: input.birthMonth,
      birthDay: input.birthDay,
      birthYear: input.birthYear ?? null,
      isPrivate: Boolean(input.isPrivate),
      createdAt: now
    };
  }

  getMemberBirthday(guildId: string, userId: string): MemberBirthdayRecord | null {
    const row = this.db
      .prepare('SELECT id, guild_id, user_id, birth_month, birth_day, birth_year, is_private, created_at FROM member_birthdays WHERE guild_id = ? AND user_id = ?')
      .get(guildId, userId) as any;

    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      userId: row.user_id,
      birthMonth: row.birth_month,
      birthDay: row.birth_day,
      birthYear: row.birth_year ?? null,
      isPrivate: Boolean(row.is_private),
      createdAt: row.created_at
    };
  }

  deleteMemberBirthday(guildId: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM member_birthdays WHERE guild_id = ? AND user_id = ?')
      .run(guildId, userId);
    return Number(res.changes) > 0;
  }

  listTodayBirthdays(month: number, day: number): MemberBirthdayRecord[] {
    const rows = this.db
      .prepare('SELECT id, guild_id, user_id, birth_month, birth_day, birth_year, is_private, created_at FROM member_birthdays WHERE birth_month = ? AND birth_day = ? AND is_private = 0')
      .all(month, day) as any[];

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      userId: r.user_id,
      birthMonth: r.birth_month,
      birthDay: r.birth_day,
      birthYear: r.birth_year ?? null,
      isPrivate: Boolean(r.is_private),
      createdAt: r.created_at
    }));
  }

  // ==================== SERVER BACKUPS ====================

  createBackup(input: {
    guildId: string;
    backupName: string;
    createdBy: string;
    dataJson: string;
    sizeBytes: number;
  }): ServerBackupRecord {
    const now = this.now();
    const res = this.db
      .prepare(
        `INSERT INTO server_backups (guild_id, backup_name, created_by, data_json, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.guildId, input.backupName, input.createdBy, input.dataJson, input.sizeBytes, now);

    return {
      id: Number(res.lastInsertRowid),
      guildId: input.guildId,
      backupName: input.backupName,
      createdBy: input.createdBy,
      dataJson: input.dataJson,
      sizeBytes: input.sizeBytes,
      createdAt: now
    };
  }

  listBackups(guildId: string): Omit<ServerBackupRecord, 'dataJson'>[] {
    const rows = this.db
      .prepare('SELECT id, guild_id, backup_name, created_by, size_bytes, created_at FROM server_backups WHERE guild_id = ? ORDER BY id DESC LIMIT 50')
      .all(guildId) as any[];

    return rows.map((r) => ({
      id: r.id,
      guildId: r.guild_id,
      backupName: r.backup_name,
      createdBy: r.created_by,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at
    }));
  }

  getBackupById(guildId: string, id: number): ServerBackupRecord | null {
    const row = this.db
      .prepare('SELECT id, guild_id, backup_name, created_by, data_json, size_bytes, created_at FROM server_backups WHERE guild_id = ? AND id = ?')
      .get(guildId, id) as any;

    if (!row) return null;
    return {
      id: row.id,
      guildId: row.guild_id,
      backupName: row.backup_name,
      createdBy: row.created_by,
      dataJson: row.data_json,
      sizeBytes: row.size_bytes,
      createdAt: row.created_at
    };
  }

  deleteBackup(guildId: string, id: number): boolean {
    const res = this.db
      .prepare('DELETE FROM server_backups WHERE guild_id = ? AND id = ?')
      .run(guildId, id);
    return Number(res.changes) > 0;
  }
}
