export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const INITIAL_MIGRATION: Migration = {
  version: 1,
  name: '001_initial_schema',
  sql: `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approved_users (
      user_id TEXT PRIMARY KEY,
      added_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS servers (
      guild_id TEXT PRIMARY KEY,
      guild_name TEXT NOT NULL,
      is_allowed INTEGER NOT NULL DEFAULT 1,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_settings (
      guild_id TEXT PRIMARY KEY REFERENCES servers(guild_id) ON DELETE CASCADE,
      default_volume INTEGER NOT NULL DEFAULT 80,
      autoplay_enabled INTEGER NOT NULL DEFAULT 0,
      always_on_247 INTEGER NOT NULL DEFAULT 0,
      idle_timeout_seconds INTEGER NOT NULL DEFAULT 300,
      dj_role_id TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      scope TEXT NOT NULL CHECK(scope IN ('personal', 'server')),
      owner_id TEXT NOT NULL,
      guild_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      track_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      artwork_url TEXT,
      source_url TEXT,
      stream_uri TEXT,
      provider TEXT NOT NULL,
      is_stream INTEGER NOT NULL DEFAULT 0,
      added_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist_pos
      ON playlist_tracks(playlist_id, position);

    CREATE TABLE IF NOT EXISTS favourites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      artwork_url TEXT,
      source_url TEXT,
      stream_uri TEXT,
      provider TEXT NOT NULL,
      is_stream INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, track_id)
    );

    CREATE TABLE IF NOT EXISTS listening_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      provider TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      artwork_url TEXT,
      requester_id TEXT,
      played_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_listening_history_played_at
      ON listening_history(played_at DESC);

    CREATE TABLE IF NOT EXISTS activity_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      actor_id TEXT,
      guild_id TEXT,
      summary TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_activity_events_created_at
      ON activity_events(created_at DESC);

    CREATE TABLE IF NOT EXISTS playback_sessions (
      guild_id TEXT PRIMARY KEY,
      guild_name TEXT NOT NULL,
      status TEXT NOT NULL,
      current_track_json TEXT,
      history_json TEXT NOT NULL,
      position_ms INTEGER NOT NULL DEFAULT 0,
      volume INTEGER NOT NULL DEFAULT 80,
      repeat_mode TEXT NOT NULL DEFAULT 'off',
      shuffle INTEGER NOT NULL DEFAULT 0,
      autoplay INTEGER NOT NULL DEFAULT 0,
      voice_json TEXT NOT NULL,
      provider TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS queue_snapshots (
      guild_id TEXT PRIMARY KEY REFERENCES playback_sessions(guild_id) ON DELETE CASCADE,
      queue_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS host_leases (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      host_id TEXT NOT NULL,
      host_name TEXT NOT NULL,
      pid INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'released', 'expired')),
      acquired_at TEXT NOT NULL,
      last_heartbeat_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dashboard_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      details TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
      ON audit_logs(created_at DESC);
  `
};

export const MIGRATION_002: Migration = {
  version: 2,
  name: '002_voice_bans_and_reminders',
  sql: `
    CREATE TABLE IF NOT EXISTS voice_bans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      moderator_id TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(guild_id, channel_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_voice_bans_channel
      ON voice_bans(guild_id, channel_id);

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      message TEXT NOT NULL,
      due_at TEXT NOT NULL,
      delivered_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reminders_pending
      ON reminders(delivered_at, due_at);
  `
};

export const MIGRATION_003: Migration = {
  version: 3,
  name: '003_custom_prefixes_and_no_prefix_grants',
  sql: `
    ALTER TABLE server_settings ADD COLUMN command_prefix TEXT NOT NULL DEFAULT '$';

    CREATE TABLE IF NOT EXISTS no_prefix_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      granted_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(guild_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_no_prefix_user
      ON no_prefix_grants(user_id, guild_id);
  `
};

export const MIGRATION_004: Migration = {
  version: 4,
  name: '004_anu_token_economy_and_subscriptions',
  sql: `
    ALTER TABLE no_prefix_grants ADD COLUMN duration_key TEXT NOT NULL DEFAULT 'permanent';
    ALTER TABLE no_prefix_grants ADD COLUMN expires_at TEXT;
    ALTER TABLE no_prefix_grants ADD COLUMN source TEXT NOT NULL DEFAULT 'owner_grant';
    ALTER TABLE no_prefix_grants ADD COLUMN updated_at TEXT;

    CREATE INDEX IF NOT EXISTS idx_no_prefix_expiry
      ON no_prefix_grants(expires_at);

    CREATE TABLE IF NOT EXISTS token_wallets (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
      total_earned INTEGER NOT NULL DEFAULT 0 CHECK(total_earned >= 0),
      total_spent INTEGER NOT NULL DEFAULT 0 CHECK(total_spent >= 0),
      last_daily_claim_at TEXT,
      daily_streak INTEGER NOT NULL DEFAULT 0 CHECK(daily_streak >= 0),
      last_listening_reward_at TEXT,
      listening_day_key TEXT,
      listening_daily_earned INTEGER NOT NULL DEFAULT 0 CHECK(listening_daily_earned >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS token_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      guild_id TEXT,
      tx_type TEXT NOT NULL CHECK(tx_type IN (
        'daily_claim',
        'listening_reward',
        'shop_purchase',
        'owner_grant',
        'owner_remove',
        'owner_set',
        'promo_reward',
        'refund'
      )),
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
      reason TEXT NOT NULL,
      reference_id TEXT UNIQUE,
      actor_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_token_tx_user
      ON token_transactions(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS token_shop_config (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      price_1m INTEGER NOT NULL DEFAULT 500,
      price_3m INTEGER NOT NULL DEFAULT 1300,
      price_5m INTEGER NOT NULL DEFAULT 2000,
      price_lifetime INTEGER NOT NULL DEFAULT 5000,
      daily_reward_amount INTEGER NOT NULL DEFAULT 100,
      daily_cooldown_hours INTEGER NOT NULL DEFAULT 24,
      listening_reward_amount INTEGER NOT NULL DEFAULT 15,
      listening_cooldown_seconds INTEGER NOT NULL DEFAULT 120,
      listening_daily_cap INTEGER NOT NULL DEFAULT 300,
      global_shop_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    );

    INSERT OR IGNORE INTO token_shop_config (id, updated_at)
    VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

    CREATE TABLE IF NOT EXISTS subscription_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_uid TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      scope TEXT NOT NULL CHECK(scope IN ('guild', 'global')),
      duration_key TEXT NOT NULL CHECK(duration_key IN ('1m', '3m', '5m', 'lifetime')),
      price_tokens INTEGER NOT NULL CHECK(price_tokens >= 0),
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sub_purchases_user
      ON subscription_purchases(user_id, id DESC);
  `
};

export const MIGRATION_005: Migration = {
  version: 5,
  name: '005_all_in_one_expansion',
  sql: `
    CREATE TABLE IF NOT EXISTS server_expansion_settings (
      guild_id TEXT PRIMARY KEY,
      mod_log_channel_id TEXT,
      confession_channel_id TEXT,
      welcome_enabled INTEGER NOT NULL DEFAULT 0,
      welcome_channel_id TEXT,
      welcome_message TEXT NOT NULL DEFAULT 'Welcome to {server}, {user}! You are member #{memberCount}.',
      goodbye_enabled INTEGER NOT NULL DEFAULT 0,
      goodbye_channel_id TEXT,
      goodbye_message TEXT NOT NULL DEFAULT '{username} has left {server}. We are now {memberCount} members.',
      leveling_enabled INTEGER NOT NULL DEFAULT 1,
      level_up_channel_id TEXT,
      xp_per_message_min INTEGER NOT NULL DEFAULT 15,
      xp_per_message_max INTEGER NOT NULL DEFAULT 25,
      xp_cooldown_seconds INTEGER NOT NULL DEFAULT 45,
      temp_vc_lobby_channel_id TEXT,
      temp_vc_category_id TEXT,
      temp_vc_default_name TEXT NOT NULL DEFAULT '{user} Channel',
      temp_vc_default_limit INTEGER NOT NULL DEFAULT 0,
      automod_enabled INTEGER NOT NULL DEFAULT 0,
      automod_config_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mod_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      case_number INTEGER NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_tag TEXT,
      moderator_id TEXT NOT NULL,
      moderator_tag TEXT,
      reason TEXT,
      duration_ms INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      channel_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mod_cases_guild_target
      ON mod_cases(guild_id, target_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_mod_cases_guild_recent
      ON mod_cases(guild_id, case_number DESC);

    CREATE TABLE IF NOT EXISTS afk_statuses (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      reason TEXT NOT NULL,
      set_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS giveaways (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      prize TEXT NOT NULL,
      description TEXT,
      winner_count INTEGER NOT NULL DEFAULT 1,
      host_id TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      ended_at TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'ended', 'cancelled')),
      winners_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_giveaways_due
      ON giveaways(status, ends_at);

    CREATE TABLE IF NOT EXISTS giveaway_entries (
      giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      entered_at TEXT NOT NULL,
      PRIMARY KEY (giveaway_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS persistent_polls (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      creator_id TEXT NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_polls_guild
      ON persistent_polls(guild_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS persistent_poll_votes (
      poll_id TEXT NOT NULL REFERENCES persistent_polls(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      voted_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS temp_voice_channels (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      lobby_channel_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_temp_vc_guild
      ON temp_voice_channels(guild_id);

    CREATE TABLE IF NOT EXISTS member_levels (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      xp INTEGER NOT NULL DEFAULT 0 CHECK(xp >= 0),
      level INTEGER NOT NULL DEFAULT 0 CHECK(level >= 0),
      message_count INTEGER NOT NULL DEFAULT 0 CHECK(message_count >= 0),
      reputation INTEGER NOT NULL DEFAULT 0 CHECK(reputation >= 0),
      last_xp_at TEXT,
      last_message_hash TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_member_levels_rank
      ON member_levels(guild_id, xp DESC, updated_at ASC);

    CREATE TABLE IF NOT EXISTS reputation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      from_user_id TEXT NOT NULL,
      to_user_id TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reputation_cooldown
      ON reputation_logs(guild_id, from_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reaction_role_panels (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'buttons' CHECK(mode IN ('buttons', 'select')),
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rr_panels_guild
      ON reaction_role_panels(guild_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reaction_role_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      panel_id TEXT NOT NULL REFERENCES reaction_role_panels(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL,
      role_name TEXT,
      label TEXT NOT NULL,
      emoji TEXT,
      style TEXT NOT NULL DEFAULT 'secondary',
      UNIQUE(panel_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS custom_aliases (
      guild_id TEXT NOT NULL,
      alias_name TEXT NOT NULL,
      target_command TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, alias_name)
    );

    CREATE TABLE IF NOT EXISTS confessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      confession_number INTEGER NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      author_id TEXT NOT NULL,
      content TEXT NOT NULL,
      reported_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_confessions_guild
      ON confessions(guild_id, confession_number DESC);
  `
};

export const MIGRATION_006: Migration = {
  version: 6,
  name: '006_sticky_now_playing',
  sql: `
    ALTER TABLE server_expansion_settings
      ADD COLUMN sticky_now_playing INTEGER NOT NULL DEFAULT 1;
  `
};

export const MIGRATION_007: Migration = {
  version: 7,
  name: '007_approved_users',
  sql: `
    ALTER TABLE approved_users RENAME TO approved_users_legacy;

    CREATE TABLE approved_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      added_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(guild_id, user_id)
    );

    INSERT OR IGNORE INTO approved_users (
      guild_id, user_id, username, added_by, note, created_at, updated_at
    )
    SELECT '*', user_id, NULL, added_by, note, created_at, created_at
    FROM approved_users_legacy;

    DROP TABLE approved_users_legacy;

    CREATE INDEX IF NOT EXISTS idx_approved_users_lookup
      ON approved_users(user_id, guild_id);
  `
};

export const MIGRATION_008: Migration = {
  version: 8,
  name: '008_public_by_default_dj_mode',
  sql: `
    ALTER TABLE server_settings
      ADD COLUMN dj_only_playback INTEGER NOT NULL DEFAULT 0;
  `
};

export const MIGRATION_009: Migration = {
  version: 9,
  name: '009_welcome_gif',
  sql: `
    ALTER TABLE server_expansion_settings
      ADD COLUMN welcome_gif_url TEXT;
    ALTER TABLE server_expansion_settings
      ADD COLUMN welcome_gif_enabled INTEGER NOT NULL DEFAULT 1;
  `
};

export const MIGRATION_010: Migration = {
  version: 10,
  name: '010_dm_notifications',
  sql: `
    CREATE TABLE IF NOT EXISTS token_transactions_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      guild_id TEXT,
      tx_type TEXT NOT NULL CHECK(tx_type IN (
        'daily_claim',
        'listening_reward',
        'shop_purchase',
        'owner_grant',
        'owner_remove',
        'owner_set',
        'promo_reward',
        'refund',
        'transfer_in',
        'transfer_out'
      )),
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
      reason TEXT NOT NULL,
      reference_id TEXT UNIQUE,
      actor_id TEXT,
      created_at TEXT NOT NULL
    );

    INSERT INTO token_transactions_v2 (
      id, user_id, guild_id, tx_type, amount, balance_after, reason, reference_id, actor_id, created_at
    )
    SELECT id, user_id, guild_id, tx_type, amount, balance_after, reason, reference_id, actor_id, created_at
    FROM token_transactions;

    DROP TABLE token_transactions;
    ALTER TABLE token_transactions_v2 RENAME TO token_transactions;

    CREATE INDEX IF NOT EXISTS idx_token_tx_user
      ON token_transactions(user_id, id DESC);

    ALTER TABLE server_expansion_settings
      ADD COLUMN ban_appeal_url TEXT;
    ALTER TABLE server_expansion_settings
      ADD COLUMN warn_policy_note TEXT;

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY,
      dms_enabled INTEGER NOT NULL DEFAULT 1,
      economy_dms INTEGER NOT NULL DEFAULT 1,
      community_dms INTEGER NOT NULL DEFAULT 1,
      reaction_role_dms INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dm_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      user_id TEXT NOT NULL,
      guild_id TEXT,
      category TEXT NOT NULL CHECK(category IN ('moderation', 'entitlement', 'economy', 'community')),
      event_type TEXT NOT NULL,
      mandatory INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN (
        'pending',
        'scheduled',
        'sent',
        'failed',
        'dm_disabled',
        'unavailable',
        'skipped_preference',
        'canceled'
      )),
      attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
      max_attempts INTEGER NOT NULL DEFAULT 3 CHECK(max_attempts >= 1),
      deliver_at TEXT NOT NULL,
      next_retry_at TEXT,
      discord_error_code INTEGER,
      last_error TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dm_notifications_due
      ON dm_notifications(status, deliver_at, next_retry_at);

    CREATE INDEX IF NOT EXISTS idx_dm_notifications_user
      ON dm_notifications(user_id, id DESC);
  `
};

const MIGRATION_011: Migration = {
  version: 11,
  name: 'community_expansion_tickets_j2c_confessions_suggestions_roles_logs_pranks',
  sql: `
    -- 1. Advanced Ticket System
    CREATE TABLE IF NOT EXISTS ticket_settings (
      guild_id TEXT PRIMARY KEY,
      category_id TEXT,
      panel_channel_id TEXT,
      panel_message_id TEXT,
      log_channel_id TEXT,
      transcript_channel_id TEXT,
      staff_role_ids_json TEXT NOT NULL DEFAULT '[]',
      max_open_per_user INTEGER NOT NULL DEFAULT 2 CHECK(max_open_per_user >= 1 AND max_open_per_user <= 10),
      naming_format TEXT NOT NULL DEFAULT 'ticket-{number}-{user}',
      welcome_message TEXT NOT NULL DEFAULT 'Welcome! A staff member will be with you shortly.',
      categories_json TEXT NOT NULL DEFAULT '["General Support","Report a Member","Technical Support","Partnership","Other"]',
      auto_close_hours INTEGER NOT NULL DEFAULT 0 CHECK(auto_close_hours >= 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      ticket_number INTEGER NOT NULL,
      channel_id TEXT NOT NULL UNIQUE,
      creator_id TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'claimed', 'closed', 'deleted')),
      claimed_by TEXT,
      claimed_at TEXT,
      closed_by TEXT,
      closed_at TEXT,
      last_activity_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(guild_id, ticket_number)
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets(guild_id, status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_creator ON tickets(guild_id, creator_id, status);

    CREATE TABLE IF NOT EXISTS ticket_participants (
      ticket_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      added_by TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (ticket_id, user_id),
      FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ticket_transcripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      generated_by TEXT NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      content_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    -- 2. Join-to-Create (J2C) Multi-Lobby & Permissions
    CREATE TABLE IF NOT EXISTS j2c_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      lobby_channel_id TEXT NOT NULL UNIQUE,
      category_id TEXT,
      naming_template TEXT NOT NULL DEFAULT '{user}''s Room',
      default_limit INTEGER NOT NULL DEFAULT 0 CHECK(default_limit >= 0 AND default_limit <= 99),
      private_by_default INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_j2c_settings_guild ON j2c_settings(guild_id, enabled);

    CREATE TABLE IF NOT EXISTS j2c_channel_permissions (
      channel_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      permission_type TEXT NOT NULL CHECK(permission_type IN ('allow', 'deny')),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (channel_id, target_id)
    );

    -- 3. Anonymous Confession Settings & Reports
    CREATE TABLE IF NOT EXISTS confession_settings (
      guild_id TEXT PRIMARY KEY,
      confession_channel_id TEXT,
      panel_channel_id TEXT,
      panel_message_id TEXT,
      log_channel_id TEXT,
      review_required INTEGER NOT NULL DEFAULT 1,
      cooldown_seconds INTEGER NOT NULL DEFAULT 60 CHECK(cooldown_seconds >= 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS confession_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      confession_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved', 'dismissed')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (confession_id) REFERENCES confessions(id) ON DELETE CASCADE
    );

    -- 4. Server Suggestion System
    CREATE TABLE IF NOT EXISTS suggestion_settings (
      guild_id TEXT PRIMARY KEY,
      suggestion_channel_id TEXT,
      log_channel_id TEXT,
      allow_anonymous INTEGER NOT NULL DEFAULT 0,
      voting_enabled INTEGER NOT NULL DEFAULT 1,
      cooldown_seconds INTEGER NOT NULL DEFAULT 30 CHECK(cooldown_seconds >= 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      anonymous INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'in_progress', 'implemented')),
      staff_reason TEXT,
      reviewed_by TEXT,
      channel_id TEXT,
      message_id TEXT,
      upvotes INTEGER NOT NULL DEFAULT 0,
      downvotes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_suggestions_guild_status ON suggestions(guild_id, status, id DESC);

    CREATE TABLE IF NOT EXISTS suggestion_votes (
      suggestion_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      vote TEXT NOT NULL CHECK(vote IN ('up', 'down')),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (suggestion_id, user_id),
      FOREIGN KEY (suggestion_id) REFERENCES suggestions(id) ON DELETE CASCADE
    );

    -- 5. Advanced Role Panel Configs (extends reaction_role_panels)
    CREATE TABLE IF NOT EXISTS role_panel_configs (
      panel_id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'multiple' CHECK(mode IN ('multiple', 'single', 'toggle')),
      max_selections INTEGER NOT NULL DEFAULT 0 CHECK(max_selections >= 0),
      required_role_id TEXT,
      category TEXT NOT NULL DEFAULT 'General',
      panel_type TEXT NOT NULL DEFAULT 'button' CHECK(panel_type IN ('button', 'select')),
      updated_at TEXT NOT NULL,
      FOREIGN KEY (panel_id) REFERENCES reaction_role_panels(id) ON DELETE CASCADE
    );

    -- 6. Advanced Server Event Logging
    CREATE TABLE IF NOT EXISTS server_log_settings (
      guild_id TEXT PRIMARY KEY,
      default_channel_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      categories_json TEXT NOT NULL DEFAULT '{}',
      channel_overrides_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    -- 7. Voice Prank Preferences (Consent-based)
    CREATE TABLE IF NOT EXISTS voice_prank_preferences (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      opted_in INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );
  `
};

const MIGRATION_012: Migration = {
  version: 12,
  name: 'ticket_category_map',
  sql: `
    ALTER TABLE ticket_settings ADD COLUMN category_map_json TEXT NOT NULL DEFAULT '{}';
  `
};

const MIGRATION_013: Migration = {
  version: 13,
  name: 'confessions_enhancements',
  sql: `
    ALTER TABLE confessions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';
    ALTER TABLE confessions ADD COLUMN reviewed_by TEXT;
    ALTER TABLE confessions ADD COLUMN log_message_id TEXT;
    ALTER TABLE confessions ADD COLUMN replies_json TEXT NOT NULL DEFAULT '[]';
  `
};

const MIGRATION_014: Migration = {
  version: 14,
  name: 'security_audit_and_no_prefix_grants',
  sql: `
    CREATE TABLE IF NOT EXISTS no_prefix_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      progress_json TEXT NOT NULL DEFAULT '{}',
      reviewer_id TEXT,
      reviewer_note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_no_prefix_claims_guild_user ON no_prefix_claims (guild_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_security_audit_events_actor ON security_audit_events (actor_id);
    CREATE INDEX IF NOT EXISTS idx_security_audit_events_guild ON security_audit_events (guild_id);
  `
};

const MIGRATION_015: Migration = {
  version: 15,
  name: 'automod_and_community_v2',
  sql: `
    CREATE TABLE IF NOT EXISTS automod_settings (
      guild_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      rules_json TEXT NOT NULL DEFAULT '{}',
      whitelist_roles_json TEXT NOT NULL DEFAULT '[]',
      whitelist_channels_json TEXT NOT NULL DEFAULT '[]',
      blocked_words_json TEXT NOT NULL DEFAULT '[]',
      allowed_links_json TEXT NOT NULL DEFAULT '[]',
      punishments_json TEXT NOT NULL DEFAULT '{}',
      log_channel_id TEXT,
      test_mode INTEGER NOT NULL DEFAULT 0,
      raid_mode INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sticky_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      content_json TEXT NOT NULL,
      last_message_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(guild_id, channel_id)
    );

    CREATE TABLE IF NOT EXISTS auto_responders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      trigger_text TEXT NOT NULL,
      match_type TEXT NOT NULL DEFAULT 'contains',
      response_text TEXT NOT NULL,
      channels_json TEXT NOT NULL DEFAULT '[]',
      cooldown_sec INTEGER NOT NULL DEFAULT 5,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS starboard_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      threshold INTEGER NOT NULL DEFAULT 3,
      emoji TEXT NOT NULL DEFAULT '⭐',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS starboard_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      source_channel_id TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      starboard_message_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      star_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(guild_id, source_message_id)
    );

    CREATE TABLE IF NOT EXISTS temp_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS birthday_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT,
      role_id TEXT,
      message_template TEXT NOT NULL DEFAULT 'Happy Birthday {user}! 🎉 Wishing you a fantastic day!',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_birthdays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      birth_month INTEGER NOT NULL,
      birth_day INTEGER NOT NULL,
      birth_year INTEGER,
      is_private INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS server_backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      backup_name TEXT NOT NULL,
      created_by TEXT NOT NULL,
      data_json TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_temp_roles_expires ON temp_roles (status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_sticky_messages_guild ON sticky_messages (guild_id);
    CREATE INDEX IF NOT EXISTS idx_auto_responders_guild ON auto_responders (guild_id);
    CREATE INDEX IF NOT EXISTS idx_starboard_messages_guild ON starboard_messages (guild_id, source_message_id);
    CREATE INDEX IF NOT EXISTS idx_member_birthdays_date ON member_birthdays (guild_id, birth_month, birth_day);
    CREATE INDEX IF NOT EXISTS idx_server_backups_guild ON server_backups (guild_id);
  `
};

const MIGRATION_016: Migration = {
  version: 16,
  name: 'owner_protection_settings',
  sql: `
    CREATE TABLE IF NOT EXISTS owner_protection_overrides (
      user_id TEXT PRIMARY KEY,
      allow_moderation INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS global_owner_protection_settings (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `
};

const MIGRATION_017: Migration = {
  version: 17,
  name: 'command_access_authorizations',
  sql: `
    CREATE TABLE IF NOT EXISTS command_user_authorizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      username TEXT,
      scope TEXT NOT NULL DEFAULT 'all',
      categories_json TEXT NOT NULL DEFAULT '[]',
      granted_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_command_user_auth_user ON command_user_authorizations(user_id);
  `
};

const MIGRATION_018: Migration = {
  version: 18,
  name: 'admin_profile_watcher_and_warn_settings',
  sql: `
    CREATE TABLE IF NOT EXISTS bot_administrators (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      added_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warn_settings (
      guild_id TEXT PRIMARY KEY,
      default_message TEXT NOT NULL DEFAULT 'Hey! Just a friendly reminder to follow the server rules. Please be mindful of your behaviour. Thanks for understanding!',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profile_watcher_targets (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      added_by TEXT NOT NULL,
      last_check_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profile_watcher_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      global_username TEXT,
      display_name TEXT,
      avatar_url TEXT,
      server_nickname TEXT,
      server_avatar_url TEXT,
      captured_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pw_snapshots_user ON profile_watcher_snapshots(user_id, captured_at);
  `
};

const MIGRATION_019: Migration = {
  version: 19,
  name: 'profile_watcher_worker_health',
  sql: `
    CREATE TABLE IF NOT EXISTS profile_watcher_worker_health (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      worker_id TEXT NOT NULL,
      status TEXT NOT NULL,
      checked_count INTEGER NOT NULL DEFAULT 0,
      diffs_detected INTEGER NOT NULL DEFAULT 0,
      last_check_at TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    );
  `
};

const MIGRATION_020: Migration = {
  version: 20,
  name: 'bot_secondary_owners',
  sql: `
    CREATE TABLE IF NOT EXISTS bot_secondary_owners (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      added_by TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `
};

const MIGRATION_021: Migration = {
  version: 21,
  name: 'server_logs_2_and_three_level_access',
  sql: `
    CREATE TABLE IF NOT EXISTS server_logs_channels (
      guild_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, event_type)
    );

    CREATE TABLE IF NOT EXISTS server_logs_categories (
      guild_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      category_name TEXT NOT NULL DEFAULT 'TEAA~ SERVER LOGS',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id)
    );

    CREATE TABLE IF NOT EXISTS guild_command_access_rules (
      guild_id TEXT NOT NULL,
      command_name TEXT NOT NULL,
      access_level TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, command_name)
    );
  `
};

export const MIGRATIONS: Migration[] = [
  INITIAL_MIGRATION,
  MIGRATION_002,
  MIGRATION_003,
  MIGRATION_004,
  MIGRATION_005,
  MIGRATION_006,
  MIGRATION_007,
  MIGRATION_008,
  MIGRATION_009,
  MIGRATION_010,
  MIGRATION_011,
  MIGRATION_012,
  MIGRATION_013,
  MIGRATION_014,
  MIGRATION_015,
  MIGRATION_016,
  MIGRATION_017,
  MIGRATION_018,
  MIGRATION_019,
  MIGRATION_020,
  MIGRATION_021
];

