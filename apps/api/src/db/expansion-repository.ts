import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  AutomodConfigSchema,
  DEFAULT_AUTOMOD_CONFIG,
  computeLevelProgress,
  isValidPublicHttpsUrl,
  validateWelcomeGifUrl,
  type AfkStatus,
  type AutomodConfig,
  type ConfessionSummary,
  type CustomAlias,
  type Giveaway,
  type MemberLevel,
  type ModActionType,
  type ModCase,
  type PersistentPoll,
  type ReactionRoleItem,
  type ReactionRolePanel,
  type ServerExpansionSettings,
  type ServerExpansionSettingsUpdate,
  type TempVoiceChannel
} from '@sonora/shared';

function nowIso(): string {
  return new Date().toISOString();
}

export class ExpansionRepository {
  constructor(private readonly db: DatabaseSync) {}

  private runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
  }

  // ── Server Expansion Settings & AutoMod ──────────────────────────────────

  getSettings(guildId: string): ServerExpansionSettings {
    const existing = this.db
      .prepare('SELECT * FROM server_expansion_settings WHERE guild_id = ?')
      .get(guildId) as Record<string, unknown> | undefined;

    if (!existing) {
      const ts = nowIso();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO server_expansion_settings (guild_id, automod_config_json, updated_at)
           VALUES (?, ?, ?)`
        )
        .run(guildId, JSON.stringify(DEFAULT_AUTOMOD_CONFIG), ts);
      const inserted = this.db
        .prepare('SELECT * FROM server_expansion_settings WHERE guild_id = ?')
        .get(guildId) as Record<string, unknown>;
      return this.mapSettingsRow(inserted);
    }

    return this.mapSettingsRow(existing);
  }

  listAllSettings(): ServerExpansionSettings[] {
    const rows = this.db
      .prepare('SELECT * FROM server_expansion_settings')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSettingsRow(r));
  }

  updateSettings(
    guildId: string,
    patch: ServerExpansionSettingsUpdate
  ): ServerExpansionSettings {
    const current = this.getSettings(guildId);
    const mergedAutomod: AutomodConfig = AutomodConfigSchema.parse({
      ...current.automod,
      ...(patch.automod ?? {})
    });

    const minXp = patch.xpPerMessageMin ?? current.xpPerMessageMin;
    const maxXp = Math.max(minXp, patch.xpPerMessageMax ?? current.xpPerMessageMax);
    let nextWelcomeGifUrl = current.welcomeGifUrl;
    if (patch.welcomeGifUrl !== undefined) {
      if (patch.welcomeGifUrl === null) {
        nextWelcomeGifUrl = null;
      } else {
        const check = validateWelcomeGifUrl(patch.welcomeGifUrl);
        if (!check.ok) {
          throw new Error(check.reason);
        }
        nextWelcomeGifUrl = check.url;
      }
    }
    let nextBanAppealUrl = current.banAppealUrl;
    if (patch.banAppealUrl !== undefined) {
      if (patch.banAppealUrl === null || patch.banAppealUrl.trim() === '') {
        nextBanAppealUrl = null;
      } else {
        const candidate = patch.banAppealUrl.trim();
        if (!isValidPublicHttpsUrl(candidate)) {
          throw new Error('Ban appeal URL must be a valid public https:// URL.');
        }
        nextBanAppealUrl = candidate;
      }
    }
    const nextWarnPolicyNote =
      patch.warnPolicyNote !== undefined
        ? patch.warnPolicyNote?.trim() || null
        : current.warnPolicyNote;
    const ts = nowIso();

    this.db
      .prepare(
        `UPDATE server_expansion_settings
         SET mod_log_channel_id = ?,
             confession_channel_id = ?,
             welcome_enabled = ?,
             welcome_channel_id = ?,
             welcome_message = ?,
             welcome_gif_url = ?,
             welcome_gif_enabled = ?,
             goodbye_enabled = ?,
             goodbye_channel_id = ?,
             goodbye_message = ?,
             leveling_enabled = ?,
             level_up_channel_id = ?,
             xp_per_message_min = ?,
             xp_per_message_max = ?,
             xp_cooldown_seconds = ?,
             temp_vc_lobby_channel_id = ?,
             temp_vc_category_id = ?,
             temp_vc_default_name = ?,
             temp_vc_default_limit = ?,
             sticky_now_playing = ?,
             ban_appeal_url = ?,
             warn_policy_note = ?,
             automod_enabled = ?,
             automod_config_json = ?,
             updated_at = ?
         WHERE guild_id = ?`
      )
      .run(
        patch.modLogChannelId !== undefined ? patch.modLogChannelId : current.modLogChannelId,
        patch.confessionChannelId !== undefined
          ? patch.confessionChannelId
          : current.confessionChannelId,
        (patch.welcomeEnabled ?? current.welcomeEnabled) ? 1 : 0,
        patch.welcomeChannelId !== undefined ? patch.welcomeChannelId : current.welcomeChannelId,
        patch.welcomeMessage ?? current.welcomeMessage,
        nextWelcomeGifUrl,
        (patch.welcomeGifEnabled ?? current.welcomeGifEnabled) ? 1 : 0,
        (patch.goodbyeEnabled ?? current.goodbyeEnabled) ? 1 : 0,
        patch.goodbyeChannelId !== undefined ? patch.goodbyeChannelId : current.goodbyeChannelId,
        patch.goodbyeMessage ?? current.goodbyeMessage,
        (patch.levelingEnabled ?? current.levelingEnabled) ? 1 : 0,
        patch.levelUpChannelId !== undefined ? patch.levelUpChannelId : current.levelUpChannelId,
        minXp,
        maxXp,
        patch.xpCooldownSeconds ?? current.xpCooldownSeconds,
        patch.tempVcLobbyChannelId !== undefined
          ? patch.tempVcLobbyChannelId
          : current.tempVcLobbyChannelId,
        patch.tempVcCategoryId !== undefined ? patch.tempVcCategoryId : current.tempVcCategoryId,
        patch.tempVcDefaultName ?? current.tempVcDefaultName,
        patch.tempVcDefaultLimit ?? current.tempVcDefaultLimit,
        (patch.stickyNowPlaying ?? current.stickyNowPlaying) ? 1 : 0,
        nextBanAppealUrl,
        nextWarnPolicyNote,
        mergedAutomod.enabled ? 1 : 0,
        JSON.stringify(mergedAutomod),
        ts,
        guildId
      );

    return this.getSettings(guildId);
  }

  private mapSettingsRow(row: Record<string, unknown>): ServerExpansionSettings {
    let parsedAutomod = DEFAULT_AUTOMOD_CONFIG;
    try {
      const raw = JSON.parse(String(row.automod_config_json || '{}'));
      parsedAutomod = AutomodConfigSchema.parse({
        ...DEFAULT_AUTOMOD_CONFIG,
        ...raw,
        enabled:
          typeof raw.enabled === 'boolean' ? raw.enabled : Boolean(Number(row.automod_enabled ?? 0))
      });
    } catch {
      parsedAutomod = {
        ...DEFAULT_AUTOMOD_CONFIG,
        enabled: Boolean(Number(row.automod_enabled ?? 0))
      };
    }

    return {
      guildId: String(row.guild_id),
      modLogChannelId: (row.mod_log_channel_id as string | null) ?? null,
      confessionChannelId: (row.confession_channel_id as string | null) ?? null,
      welcomeEnabled: Boolean(row.welcome_enabled),
      welcomeChannelId: (row.welcome_channel_id as string | null) ?? null,
      welcomeMessage: String(row.welcome_message),
      welcomeGifUrl: (row.welcome_gif_url as string | null) ?? null,
      welcomeGifEnabled:
        row.welcome_gif_enabled === undefined ? true : Boolean(Number(row.welcome_gif_enabled)),
      goodbyeEnabled: Boolean(row.goodbye_enabled),
      goodbyeChannelId: (row.goodbye_channel_id as string | null) ?? null,
      goodbyeMessage: String(row.goodbye_message),
      levelingEnabled: Boolean(row.leveling_enabled),
      levelUpChannelId: (row.level_up_channel_id as string | null) ?? null,
      xpPerMessageMin: Number(row.xp_per_message_min ?? 15),
      xpPerMessageMax: Number(row.xp_per_message_max ?? 25),
      xpCooldownSeconds: Number(row.xp_cooldown_seconds ?? 45),
      tempVcLobbyChannelId: (row.temp_vc_lobby_channel_id as string | null) ?? null,
      tempVcCategoryId: (row.temp_vc_category_id as string | null) ?? null,
      tempVcDefaultName: String(row.temp_vc_default_name || '{user} Channel'),
      tempVcDefaultLimit: Number(row.temp_vc_default_limit ?? 0),
      stickyNowPlaying:
        row.sticky_now_playing === undefined ? true : Boolean(Number(row.sticky_now_playing)),
      banAppealUrl: (row.ban_appeal_url as string | null) ?? null,
      warnPolicyNote: (row.warn_policy_note as string | null) ?? null,
      automod: parsedAutomod,
      updatedAt: String(row.updated_at)
    };
  }

  // ── Moderation Cases & Warnings ──────────────────────────────────────────

  recordModCase(params: {
    guildId: string;
    action: ModActionType;
    targetId: string;
    targetTag?: string | null;
    moderatorId: string;
    moderatorTag?: string | null;
    reason?: string | null;
    durationMs?: number | null;
    channelId?: string | null;
  }): ModCase {
    return this.runTransaction(() => {
      const nextNumRow = this.db
        .prepare('SELECT COALESCE(MAX(case_number), 0) + 1 AS next_num FROM mod_cases WHERE guild_id = ?')
        .get(params.guildId) as { next_num: number };
      const caseNumber = nextNumRow.next_num;
      const createdAt = nowIso();

      const info = this.db
        .prepare(
          `INSERT INTO mod_cases (
             guild_id, case_number, action, target_id, target_tag,
             moderator_id, moderator_tag, reason, duration_ms, active, channel_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.guildId,
          caseNumber,
          params.action,
          params.targetId,
          params.targetTag ?? null,
          params.moderatorId,
          params.moderatorTag ?? null,
          params.reason ?? null,
          params.durationMs ?? null,
          1,
          params.channelId ?? null,
          createdAt
        );

      return this.mapModCaseRow(
        this.db.prepare('SELECT * FROM mod_cases WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<
          string,
          unknown
        >
      );
    });
  }

  listWarnings(guildId: string, targetId: string): ModCase[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM mod_cases
         WHERE guild_id = ? AND target_id = ? AND action = 'warn' AND active = 1
         ORDER BY id DESC LIMIT 50`
      )
      .all(guildId, targetId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapModCaseRow(r));
  }

  clearWarnings(guildId: string, targetId: string): number {
    const result = this.db
      .prepare(
        `UPDATE mod_cases
         SET active = 0
         WHERE guild_id = ? AND target_id = ? AND action = 'warn' AND active = 1`
      )
      .run(guildId, targetId);
    return Number(result.changes ?? 0);
  }

  listModLogs(guildId: string, targetId?: string | null, limit = 20): ModCase[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = targetId
      ? (this.db
          .prepare(
            `SELECT * FROM mod_cases
             WHERE guild_id = ? AND target_id = ?
             ORDER BY id DESC LIMIT ?`
          )
          .all(guildId, targetId, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            `SELECT * FROM mod_cases
             WHERE guild_id = ?
             ORDER BY id DESC LIMIT ?`
          )
          .all(guildId, safeLimit) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapModCaseRow(r));
  }

  private mapModCaseRow(row: Record<string, unknown>): ModCase {
    return {
      id: Number(row.id),
      guildId: String(row.guild_id),
      caseNumber: Number(row.case_number),
      action: String(row.action) as ModActionType,
      targetId: String(row.target_id),
      targetTag: (row.target_tag as string | null) ?? null,
      moderatorId: String(row.moderator_id),
      moderatorTag: (row.moderator_tag as string | null) ?? null,
      reason: (row.reason as string | null) ?? null,
      durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
      active: Boolean(row.active),
      channelId: (row.channel_id as string | null) ?? null,
      createdAt: String(row.created_at)
    };
  }

  // ── AFK Status ───────────────────────────────────────────────────────────

  setAfk(guildId: string, userId: string, username: string | null, reason: string): AfkStatus {
    const setAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO afk_statuses (guild_id, user_id, username, reason, set_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET
           username = excluded.username,
           reason = excluded.reason,
           set_at = excluded.set_at`
      )
      .run(guildId, userId, username, reason.slice(0, 200), setAt);
    return { guildId, userId, username, reason: reason.slice(0, 200), setAt };
  }

  clearAfk(guildId: string, userId: string): AfkStatus | null {
    const row = this.db
      .prepare('SELECT * FROM afk_statuses WHERE guild_id = ? AND user_id = ?')
      .get(guildId, userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    this.db
      .prepare('DELETE FROM afk_statuses WHERE guild_id = ? AND user_id = ?')
      .run(guildId, userId);
    return {
      guildId: String(row.guild_id),
      userId: String(row.user_id),
      username: (row.username as string | null) ?? null,
      reason: String(row.reason),
      setAt: String(row.set_at)
    };
  }

  getAfkForUsers(guildId: string, userIds: string[]): AfkStatus[] {
    if (userIds.length === 0) return [];
    const unique = Array.from(new Set(userIds)).slice(0, 20);
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT * FROM afk_statuses WHERE guild_id = ? AND user_id IN (${placeholders})`
      )
      .all(guildId, ...unique) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      guildId: String(row.guild_id),
      userId: String(row.user_id),
      username: (row.username as string | null) ?? null,
      reason: String(row.reason),
      setAt: String(row.set_at)
    }));
  }

  // ── Giveaways ────────────────────────────────────────────────────────────

  createGiveaway(params: {
    guildId: string;
    channelId: string;
    prize: string;
    description?: string | null;
    winnerCount: number;
    hostId: string;
    endsAt: string;
  }): Giveaway {
    const id = crypto.randomBytes(5).toString('hex');
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO giveaways (
           id, guild_id, channel_id, prize, description, winner_count, host_id, ends_at, status, winners_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]', ?)`
      )
      .run(
        id,
        params.guildId,
        params.channelId,
        params.prize,
        params.description ?? null,
        params.winnerCount,
        params.hostId,
        params.endsAt,
        createdAt
      );
    return this.getGiveaway(id)!;
  }

  setGiveawayMessageId(giveawayId: string, messageId: string): Giveaway | null {
    this.db
      .prepare('UPDATE giveaways SET message_id = ? WHERE id = ?')
      .run(messageId, giveawayId);
    return this.getGiveaway(giveawayId);
  }

  getGiveaway(giveawayId: string): Giveaway | null {
    const row = this.db
      .prepare(
        `SELECT g.*, (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) AS entry_count
         FROM giveaways g WHERE g.id = ?`
      )
      .get(giveawayId) as Record<string, unknown> | undefined;
    return row ? this.mapGiveawayRow(row) : null;
  }

  listGiveaways(guildId: string, limit = 25): Giveaway[] {
    const rows = this.db
      .prepare(
        `SELECT g.*, (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) AS entry_count
         FROM giveaways g WHERE g.guild_id = ? ORDER BY g.created_at DESC LIMIT ?`
      )
      .all(guildId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGiveawayRow(r));
  }

  listDueGiveaways(nowIsoStr: string): Giveaway[] {
    const rows = this.db
      .prepare(
        `SELECT g.*, (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) AS entry_count
         FROM giveaways g WHERE g.status = 'active' AND g.ends_at <= ? ORDER BY g.ends_at ASC LIMIT 25`
      )
      .all(nowIsoStr) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGiveawayRow(r));
  }

  toggleGiveawayEntry(giveawayId: string, userId: string): {
    entered: boolean;
    giveaway: Giveaway | null;
  } {
    return this.runTransaction(() => {
      const giveaway = this.getGiveaway(giveawayId);
      if (!giveaway || giveaway.status !== 'active') {
        return { entered: false, giveaway };
      }
      const existing = this.db
        .prepare('SELECT 1 FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?')
        .get(giveawayId, userId);

      if (existing) {
        this.db
          .prepare('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?')
          .run(giveawayId, userId);
        return { entered: false, giveaway: this.getGiveaway(giveawayId) };
      }

      this.db
        .prepare('INSERT INTO giveaway_entries (giveaway_id, user_id, entered_at) VALUES (?, ?, ?)')
        .run(giveawayId, userId, nowIso());
      return { entered: true, giveaway: this.getGiveaway(giveawayId) };
    });
  }

  endGiveaway(giveawayId: string, reroll = false): Giveaway | null {
    return this.runTransaction(() => {
      const current = this.getGiveaway(giveawayId);
      if (!current) return null;
      if (current.status === 'cancelled') return current;
      if (current.status === 'ended' && !reroll) return current;

      const entryRows = this.db
        .prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?')
        .all(giveawayId) as Array<{ user_id: string }>;
      const pool = entryRows.map((r) => r.user_id);

      // Cryptographically unbiased Fisher-Yates shuffle
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(0, i + 1);
        const tmp = pool[i]!;
        pool[i] = pool[j]!;
        pool[j] = tmp;
      }

      const winners = pool.slice(0, Math.min(current.winnerCount, pool.length));
      const endedAt = nowIso();

      this.db
        .prepare(
          `UPDATE giveaways
           SET status = 'ended', ended_at = ?, winners_json = ?
           WHERE id = ?`
        )
        .run(endedAt, JSON.stringify(winners), giveawayId);

      return this.getGiveaway(giveawayId);
    });
  }

  private mapGiveawayRow(row: Record<string, unknown>): Giveaway {
    let winners: string[] = [];
    try {
      winners = JSON.parse(String(row.winners_json || '[]')) as string[];
    } catch {
      winners = [];
    }
    return {
      id: String(row.id),
      guildId: String(row.guild_id),
      channelId: String(row.channel_id),
      messageId: (row.message_id as string | null) ?? null,
      prize: String(row.prize),
      description: (row.description as string | null) ?? null,
      winnerCount: Number(row.winner_count ?? 1),
      hostId: String(row.host_id),
      endsAt: String(row.ends_at),
      endedAt: (row.ended_at as string | null) ?? null,
      status: String(row.status) as Giveaway['status'],
      winners,
      entryCount: Number(row.entry_count ?? 0),
      createdAt: String(row.created_at)
    };
  }

  // ── Persistent Polls ─────────────────────────────────────────────────────

  createPoll(params: {
    guildId: string;
    channelId: string;
    messageId?: string | null;
    question: string;
    options: string[];
    creatorId: string;
  }): PersistentPoll {
    const id = crypto.randomBytes(4).toString('hex');
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO persistent_polls (id, guild_id, channel_id, message_id, question, options_json, creator_id, closed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        id,
        params.guildId,
        params.channelId,
        params.messageId ?? null,
        params.question,
        JSON.stringify(params.options),
        params.creatorId,
        createdAt
      );
    return this.getPoll(id)!;
  }

  setPollMessageId(pollId: string, messageId: string): PersistentPoll | null {
    this.db
      .prepare('UPDATE persistent_polls SET message_id = ? WHERE id = ?')
      .run(messageId, pollId);
    return this.getPoll(pollId);
  }

  getPoll(pollId: string): PersistentPoll | null {
    const row = this.db
      .prepare('SELECT * FROM persistent_polls WHERE id = ?')
      .get(pollId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const options = JSON.parse(String(row.options_json || '[]')) as string[];
    const counts = new Array<number>(options.length).fill(0);
    const voteRows = this.db
      .prepare('SELECT option_index, COUNT(*) AS cnt FROM persistent_poll_votes WHERE poll_id = ? GROUP BY option_index')
      .all(pollId) as Array<{ option_index: number; cnt: number }>;
    let totalVotes = 0;
    for (const v of voteRows) {
      if (v.option_index >= 0 && v.option_index < counts.length) {
        counts[v.option_index] = Number(v.cnt);
        totalVotes += Number(v.cnt);
      }
    }
    return {
      id: String(row.id),
      guildId: String(row.guild_id),
      channelId: String(row.channel_id),
      messageId: (row.message_id as string | null) ?? null,
      question: String(row.question),
      options,
      creatorId: String(row.creator_id),
      closed: Boolean(row.closed),
      counts,
      totalVotes,
      createdAt: String(row.created_at)
    };
  }

  listPolls(guildId: string, limit = 20): PersistentPoll[] {
    const rows = this.db
      .prepare('SELECT id FROM persistent_polls WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(guildId, limit) as Array<{ id: string }>;
    return rows.map((r) => this.getPoll(r.id)).filter((p): p is PersistentPoll => Boolean(p));
  }

  votePoll(pollId: string, userId: string, optionIndex: number): PersistentPoll | null {
    return this.runTransaction(() => {
      const poll = this.getPoll(pollId);
      if (!poll || poll.closed || optionIndex < 0 || optionIndex >= poll.options.length) {
        return null;
      }
      this.db
        .prepare(
          `INSERT INTO persistent_poll_votes (poll_id, user_id, option_index, voted_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(poll_id, user_id) DO UPDATE SET
             option_index = excluded.option_index,
             voted_at = excluded.voted_at`
        )
        .run(pollId, userId, optionIndex, nowIso());
      return this.getPoll(pollId);
    });
  }

  closePoll(pollId: string): PersistentPoll | null {
    this.db.prepare('UPDATE persistent_polls SET closed = 1 WHERE id = ?').run(pollId);
    return this.getPoll(pollId);
  }

  // ── Temporary Voice Channels ─────────────────────────────────────────────

  registerTempVc(params: {
    guildId: string;
    channelId: string;
    ownerId: string;
    lobbyChannelId?: string | null;
  }): TempVoiceChannel {
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO temp_voice_channels (channel_id, guild_id, owner_id, lobby_channel_id, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           owner_id = excluded.owner_id,
           lobby_channel_id = excluded.lobby_channel_id`
      )
      .run(
        params.channelId,
        params.guildId,
        params.ownerId,
        params.lobbyChannelId ?? null,
        createdAt
      );
    return {
      channelId: params.channelId,
      guildId: params.guildId,
      ownerId: params.ownerId,
      lobbyChannelId: params.lobbyChannelId ?? null,
      createdAt
    };
  }

  transferTempVc(guildId: string, channelId: string, newOwnerId: string): TempVoiceChannel | null {
    const res = this.db
      .prepare('UPDATE temp_voice_channels SET owner_id = ? WHERE guild_id = ? AND channel_id = ?')
      .run(newOwnerId, guildId, channelId);
    if ((res.changes ?? 0) === 0) return null;
    const row = this.db
      .prepare('SELECT * FROM temp_voice_channels WHERE channel_id = ?')
      .get(channelId) as Record<string, unknown> | undefined;
    return row ? this.mapTempVcRow(row) : null;
  }

  unregisterTempVc(channelId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM temp_voice_channels WHERE channel_id = ?')
      .run(channelId);
    return Number(res.changes ?? 0) > 0;
  }

  listTempVcs(guildId?: string): TempVoiceChannel[] {
    const rows = guildId
      ? (this.db
          .prepare('SELECT * FROM temp_voice_channels WHERE guild_id = ? ORDER BY created_at DESC')
          .all(guildId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM temp_voice_channels ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapTempVcRow(r));
  }

  private mapTempVcRow(row: Record<string, unknown>): TempVoiceChannel {
    return {
      channelId: String(row.channel_id),
      guildId: String(row.guild_id),
      ownerId: String(row.owner_id),
      lobbyChannelId: (row.lobby_channel_id as string | null) ?? null,
      createdAt: String(row.created_at)
    };
  }

  // ── Leveling & Reputation ────────────────────────────────────────────────

  awardMessageXp(params: {
    guildId: string;
    userId: string;
    username?: string | null;
    amount: number;
    messageHash: string;
    now?: Date;
  }): { memberLevel: MemberLevel; xpAwarded: boolean; leveledUp: boolean } {
    return this.runTransaction(() => {
      const settings = this.getSettings(params.guildId);
      const now = params.now ?? new Date();
      const nowStr = now.toISOString();

      if (!settings.levelingEnabled) {
        const existing = this.getMemberLevel(params.guildId, params.userId);
        return { memberLevel: existing, xpAwarded: false, leveledUp: false };
      }

      const row = this.db
        .prepare('SELECT * FROM member_levels WHERE guild_id = ? AND user_id = ?')
        .get(params.guildId, params.userId) as Record<string, unknown> | undefined;

      if (!row) {
        const progress = computeLevelProgress(params.amount);
        this.db
          .prepare(
            `INSERT INTO member_levels (
               guild_id, user_id, username, xp, level, message_count, reputation, last_xp_at, last_message_hash, updated_at
             ) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`
          )
          .run(
            params.guildId,
            params.userId,
            params.username ?? null,
            progress.totalXp,
            progress.level,
            nowStr,
            params.messageHash,
            nowStr
          );
        return {
          memberLevel: this.getMemberLevel(params.guildId, params.userId),
          xpAwarded: true,
          leveledUp: progress.level > 0
        };
      }

      const prevXpAtMs = row.last_xp_at ? Date.parse(String(row.last_xp_at)) : 0;
      const cooldownMs = settings.xpCooldownSeconds * 1000;
      const onCooldown = Number.isFinite(prevXpAtMs) && now.getTime() - prevXpAtMs < cooldownMs;
      const isDuplicateMessage =
        Boolean(row.last_message_hash) && String(row.last_message_hash) === params.messageHash;

      if (onCooldown || isDuplicateMessage) {
        this.db
          .prepare(
            `UPDATE member_levels
             SET message_count = message_count + 1,
                 username = COALESCE(?, username),
                 updated_at = ?
             WHERE guild_id = ? AND user_id = ?`
          )
          .run(params.username ?? null, nowStr, params.guildId, params.userId);
        return {
          memberLevel: this.getMemberLevel(params.guildId, params.userId),
          xpAwarded: false,
          leveledUp: false
        };
      }

      const prevLevel = Number(row.level ?? 0);
      const nextTotalXp = Number(row.xp ?? 0) + Math.max(1, Math.floor(params.amount));
      const progress = computeLevelProgress(nextTotalXp);

      this.db
        .prepare(
          `UPDATE member_levels
           SET username = COALESCE(?, username),
               xp = ?,
               level = ?,
               message_count = message_count + 1,
               last_xp_at = ?,
               last_message_hash = ?,
               updated_at = ?
           WHERE guild_id = ? AND user_id = ?`
        )
        .run(
          params.username ?? null,
          progress.totalXp,
          progress.level,
          nowStr,
          params.messageHash,
          nowStr,
          params.guildId,
          params.userId
        );

      return {
        memberLevel: this.getMemberLevel(params.guildId, params.userId),
        xpAwarded: true,
        leveledUp: progress.level > prevLevel
      };
    });
  }

  getMemberLevel(guildId: string, userId: string): MemberLevel {
    const row = this.db
      .prepare('SELECT * FROM member_levels WHERE guild_id = ? AND user_id = ?')
      .get(guildId, userId) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        guildId,
        userId,
        username: null,
        xp: 0,
        level: 0,
        messageCount: 0,
        reputation: 0,
        lastXpAt: null,
        updatedAt: nowIso()
      };
    }
    return this.mapMemberLevelRow(row);
  }

  getMemberRank(guildId: string, userId: string): { memberLevel: MemberLevel; rank: number | null } {
    const memberLevel = this.getMemberLevel(guildId, userId);
    if (memberLevel.xp === 0 && memberLevel.messageCount === 0 && memberLevel.reputation === 0) {
      return { memberLevel, rank: null };
    }
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS ahead FROM member_levels WHERE guild_id = ? AND xp > ?')
      .get(guildId, memberLevel.xp) as { ahead: number };
    return { memberLevel, rank: Number(countRow.ahead ?? 0) + 1 };
  }

  getXpLeaderboard(guildId: string, limit = 10): MemberLevel[] {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM member_levels
         WHERE guild_id = ? AND (xp > 0 OR reputation > 0)
         ORDER BY xp DESC, reputation DESC, updated_at ASC
         LIMIT ?`
      )
      .all(guildId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemberLevelRow(r));
  }

  giveReputation(params: {
    guildId: string;
    fromUserId: string;
    toUserId: string;
    toUsername?: string | null;
    note?: string | null;
    cooldownHours?: number;
    now?: Date;
  }): { ok: boolean; error?: string; memberLevel?: MemberLevel; nextRepAt?: string | null } {
    if (params.fromUserId === params.toUserId) {
      return { ok: false, error: 'You cannot give reputation points to yourself.' };
    }

    return this.runTransaction(() => {
      const now = params.now ?? new Date();
      const cooldownMs = (params.cooldownHours ?? 24) * 3_600_000;

      const lastRow = this.db
        .prepare(
          `SELECT created_at FROM reputation_logs
           WHERE guild_id = ? AND from_user_id = ?
           ORDER BY id DESC LIMIT 1`
        )
        .get(params.guildId, params.fromUserId) as { created_at: string } | undefined;

      if (lastRow) {
        const lastMs = Date.parse(lastRow.created_at);
        if (Number.isFinite(lastMs) && now.getTime() - lastMs < cooldownMs) {
          const nextRepAt = new Date(lastMs + cooldownMs).toISOString();
          return {
            ok: false,
            error: `You can give reputation again <t:${Math.floor((lastMs + cooldownMs) / 1000)}:R>.`,
            nextRepAt
          };
        }
      }

      const nowStr = now.toISOString();
      this.db
        .prepare(
          `INSERT INTO member_levels (
             guild_id, user_id, username, xp, level, message_count, reputation, updated_at
           ) VALUES (?, ?, ?, 0, 0, 0, 1, ?)
           ON CONFLICT(guild_id, user_id) DO UPDATE SET
             username = COALESCE(excluded.username, member_levels.username),
             reputation = member_levels.reputation + 1,
             updated_at = excluded.updated_at`
        )
        .run(params.guildId, params.toUserId, params.toUsername ?? null, nowStr);

      this.db
        .prepare(
          `INSERT INTO reputation_logs (guild_id, from_user_id, to_user_id, note, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(params.guildId, params.fromUserId, params.toUserId, params.note ?? null, nowStr);

      return {
        ok: true,
        memberLevel: this.getMemberLevel(params.guildId, params.toUserId),
        nextRepAt: new Date(now.getTime() + cooldownMs).toISOString()
      };
    });
  }

  private mapMemberLevelRow(row: Record<string, unknown>): MemberLevel {
    return {
      guildId: String(row.guild_id),
      userId: String(row.user_id),
      username: (row.username as string | null) ?? null,
      xp: Number(row.xp ?? 0),
      level: Number(row.level ?? 0),
      messageCount: Number(row.message_count ?? 0),
      reputation: Number(row.reputation ?? 0),
      lastXpAt: (row.last_xp_at as string | null) ?? null,
      updatedAt: String(row.updated_at)
    };
  }

  // ── Reaction Roles ───────────────────────────────────────────────────────

  createReactionPanel(params: {
    guildId: string;
    channelId: string;
    title: string;
    description: string;
    mode?: 'buttons' | 'select';
    createdBy: string;
  }): ReactionRolePanel {
    const id = crypto.randomBytes(4).toString('hex');
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO reaction_role_panels (id, guild_id, channel_id, title, description, mode, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.guildId,
        params.channelId,
        params.title,
        params.description,
        params.mode ?? 'buttons',
        params.createdBy,
        createdAt
      );
    return this.getReactionPanel(id)!;
  }

  setReactionPanelMessageId(panelId: string, messageId: string): ReactionRolePanel | null {
    this.db
      .prepare('UPDATE reaction_role_panels SET message_id = ? WHERE id = ?')
      .run(messageId, panelId);
    return this.getReactionPanel(panelId);
  }

  addReactionRoleItem(params: {
    panelId: string;
    roleId: string;
    roleName?: string | null;
    label: string;
    emoji?: string | null;
    style?: ReactionRoleItem['style'];
  }): ReactionRolePanel | null {
    const panel = this.getReactionPanel(params.panelId);
    if (!panel) return null;
    if (panel.items.length >= 15 && !panel.items.some((i) => i.roleId === params.roleId)) {
      throw new Error('Reaction role panels support up to 15 roles.');
    }
    this.db
      .prepare(
        `INSERT INTO reaction_role_items (panel_id, role_id, role_name, label, emoji, style)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(panel_id, role_id) DO UPDATE SET
           role_name = COALESCE(excluded.role_name, reaction_role_items.role_name),
           label = excluded.label,
           emoji = excluded.emoji,
           style = excluded.style`
      )
      .run(
        params.panelId,
        params.roleId,
        params.roleName ?? null,
        params.label,
        params.emoji ?? null,
        params.style ?? 'secondary'
      );
    return this.getReactionPanel(params.panelId);
  }

  removeReactionRoleItem(panelId: string, roleId: string): ReactionRolePanel | null {
    this.db
      .prepare('DELETE FROM reaction_role_items WHERE panel_id = ? AND role_id = ?')
      .run(panelId, roleId);
    return this.getReactionPanel(panelId);
  }

  deleteReactionPanel(guildId: string, panelId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM reaction_role_panels WHERE guild_id = ? AND id = ?')
      .run(guildId, panelId);
    return Number(res.changes ?? 0) > 0;
  }

  getReactionPanel(panelId: string): ReactionRolePanel | null {
    const row = this.db
      .prepare('SELECT * FROM reaction_role_panels WHERE id = ?')
      .get(panelId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const itemRows = this.db
      .prepare('SELECT * FROM reaction_role_items WHERE panel_id = ? ORDER BY id ASC')
      .all(panelId) as Array<Record<string, unknown>>;
    return {
      id: String(row.id),
      guildId: String(row.guild_id),
      channelId: String(row.channel_id),
      messageId: (row.message_id as string | null) ?? null,
      title: String(row.title),
      description: String(row.description),
      mode: (row.mode as ReactionRolePanel['mode']) || 'buttons',
      createdBy: String(row.created_by),
      items: itemRows.map((i) => ({
        id: Number(i.id),
        panelId: String(i.panel_id),
        roleId: String(i.role_id),
        roleName: (i.role_name as string | null) ?? null,
        label: String(i.label),
        emoji: (i.emoji as string | null) ?? null,
        style: (i.style as ReactionRoleItem['style']) || 'secondary'
      })),
      createdAt: String(row.created_at)
    };
  }

  listReactionPanels(guildId: string): ReactionRolePanel[] {
    const rows = this.db
      .prepare('SELECT id FROM reaction_role_panels WHERE guild_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(guildId) as Array<{ id: string }>;
    return rows
      .map((r) => this.getReactionPanel(r.id))
      .filter((p): p is ReactionRolePanel => Boolean(p));
  }

  // ── Custom Server Aliases ────────────────────────────────────────────────

  setAlias(params: {
    guildId: string;
    aliasName: string;
    targetCommand: string;
    createdBy: string;
  }): CustomAlias {
    const normalizedAlias = params.aliasName.trim().toLowerCase();
    const normalizedTarget = params.targetCommand.trim();
    if (!/^[a-z0-9_-]{1,32}$/.test(normalizedAlias)) {
      throw new Error('Alias name must contain 1-32 alphanumeric, hyphen, or underscore characters.');
    }
    if (!normalizedTarget || normalizedTarget.length > 100) {
      throw new Error('Target command must be between 1 and 100 characters.');
    }
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO custom_aliases (guild_id, alias_name, target_command, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, alias_name) DO UPDATE SET
           target_command = excluded.target_command,
           created_by = excluded.created_by,
           created_at = excluded.created_at`
      )
      .run(params.guildId, normalizedAlias, normalizedTarget, params.createdBy, createdAt);
    return {
      guildId: params.guildId,
      aliasName: normalizedAlias,
      targetCommand: normalizedTarget,
      createdBy: params.createdBy,
      createdAt
    };
  }

  deleteAlias(guildId: string, aliasName: string): boolean {
    const res = this.db
      .prepare('DELETE FROM custom_aliases WHERE guild_id = ? AND alias_name = ?')
      .run(guildId, aliasName.trim().toLowerCase());
    return Number(res.changes ?? 0) > 0;
  }

  listAliases(guildId: string): CustomAlias[] {
    const rows = this.db
      .prepare('SELECT * FROM custom_aliases WHERE guild_id = ? ORDER BY alias_name ASC')
      .all(guildId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      guildId: String(r.guild_id),
      aliasName: String(r.alias_name),
      targetCommand: String(r.target_command),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at)
    }));
  }

  listAllAliases(): Record<string, CustomAlias[]> {
    const rows = this.db
      .prepare('SELECT * FROM custom_aliases ORDER BY guild_id, alias_name ASC')
      .all() as Array<Record<string, unknown>>;
    const grouped: Record<string, CustomAlias[]> = {};
    for (const r of rows) {
      const guildId = String(r.guild_id);
      if (!grouped[guildId]) grouped[guildId] = [];
      grouped[guildId]!.push({
        guildId,
        aliasName: String(r.alias_name),
        targetCommand: String(r.target_command),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at)
      });
    }
    return grouped;
  }

  // ── Confessions (no public author exposure) ──────────────────────────────

  createConfession(params: {
    guildId: string;
    channelId: string;
    authorId: string;
    content: string;
  }): ConfessionSummary {
    return this.runTransaction(() => {
      const nextRow = this.db
        .prepare(
          'SELECT COALESCE(MAX(confession_number), 0) + 1 AS next_num FROM confessions WHERE guild_id = ?'
        )
        .get(params.guildId) as { next_num: number };
      const confessionNumber = nextRow.next_num;
      const createdAt = nowIso();
      const info = this.db
        .prepare(
          `INSERT INTO confessions (
             guild_id, confession_number, channel_id, author_id, content, reported_count, created_at
           ) VALUES (?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          params.guildId,
          confessionNumber,
          params.channelId,
          params.authorId,
          params.content,
          createdAt
        );
      return {
        id: Number(info.lastInsertRowid),
        guildId: params.guildId,
        confessionNumber,
        channelId: params.channelId,
        messageId: null,
        content: params.content,
        reportedCount: 0,
        createdAt
      };
    });
  }

  setConfessionMessageId(confessionId: number, messageId: string): void {
    this.db
      .prepare('UPDATE confessions SET message_id = ? WHERE id = ?')
      .run(messageId, confessionId);
  }

  reportConfession(confessionId: number): ConfessionSummary | null {
    this.db
      .prepare('UPDATE confessions SET reported_count = reported_count + 1 WHERE id = ?')
      .run(confessionId);
    const row = this.db
      .prepare(
        'SELECT id, guild_id, confession_number, channel_id, message_id, content, reported_count, created_at FROM confessions WHERE id = ?'
      )
      .get(confessionId) as Record<string, unknown> | undefined;
    return row ? this.mapConfessionSummaryRow(row) : null;
  }

  listRecentConfessions(guildId: string, limit = 15): ConfessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, guild_id, confession_number, channel_id, message_id, content, reported_count, created_at
         FROM confessions WHERE guild_id = ? ORDER BY id DESC LIMIT ?`
      )
      .all(guildId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapConfessionSummaryRow(r));
  }

  private mapConfessionSummaryRow(row: Record<string, unknown>): ConfessionSummary {
    return {
      id: Number(row.id),
      guildId: String(row.guild_id),
      confessionNumber: Number(row.confession_number),
      channelId: String(row.channel_id),
      messageId: (row.message_id as string | null) ?? null,
      content: String(row.content),
      reportedCount: Number(row.reported_count ?? 0),
      createdAt: String(row.created_at)
    };
  }
}
