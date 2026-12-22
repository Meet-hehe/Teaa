import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type RESTPostAPIApplicationCommandsJSONBody
} from 'discord.js';
import { sanitizeErrorMessage, type SonoraConfig } from '@sonora/shared';

export interface SlashCommandSpec {
  name: string;
  category: 'playback' | 'queue' | 'voice' | 'games' | 'general' | 'access' | 'server';
  description: string;
}

export interface CommandGuildFailure {
  guildId: string;
  status?: number;
  code?: number | string;
  reason: string;
}

export interface CommandRegistrationReport {
  mode: 'guild' | 'global';
  commandCount: number;
  registeredGuilds: string[];
  failedGuilds: CommandGuildFailure[];
  inviteUrl: string;
}

export interface RestPutClient {
  put(fullRoute: `/${string}`, options: { body: unknown }): Promise<unknown>;
}

export const SONORA_M2_COMMANDS = [
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Join your voice channel without playing music'),
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play or enqueue a song or link from YouTube Music')
    .addStringOption((opt) =>
      opt
        .setName('query')
        .setDescription('Song name, artist, or YouTube Music link')
        .setRequired(true)
    ),
  new SlashCommandBuilder().setName('pause').setDescription('Pause active playback'),
  new SlashCommandBuilder().setName('resume').setDescription('Resume paused playback'),
  new SlashCommandBuilder().setName('skip').setDescription('Skip to the next queued track'),
  new SlashCommandBuilder().setName('previous').setDescription('Return to the previous track'),
  new SlashCommandBuilder().setName('stop').setDescription('Stop playback and clear the queue'),
  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Inspect the shared Teaa~ playback queue')
    .addIntegerOption((opt) =>
      opt.setName('page').setDescription('Queue page number').setMinValue(1).setMaxValue(50)
    ),
  new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Set playback volume (0-150%)')
    .addIntegerOption((opt) =>
      opt
        .setName('level')
        .setDescription('Volume percentage (0-150)')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(150)
    ),
  new SlashCommandBuilder().setName('shuffle').setDescription('Toggle queue shuffle'),
  new SlashCommandBuilder().setName('loop').setDescription('Cycle loop mode (Off / Queue / Track)'),
  new SlashCommandBuilder()
    .setName('autoplay')
    .setDescription('Toggle YouTube Music Autoplay when queue empties')
    .addBooleanOption((opt) =>
      opt.setName('enabled').setDescription('Optional explicit state (toggles if omitted)')
    ),
  new SlashCommandBuilder()
    .setName('eq')
    .setDescription('Apply an equalizer preset (studio, bass, vocal, treble, flat)')
    .addStringOption((opt) =>
      opt
        .setName('preset')
        .setDescription('Equalizer preset name')
        .setRequired(true)
        .addChoices(
          { name: 'Studio (Neutral 0 dB)', value: 'studio' },
          { name: 'Bass (Low-Frequency Boost)', value: 'bass' },
          { name: 'Vocal (Mid-Frequency Boost)', value: 'vocal' },
          { name: 'Treble (High-Frequency Boost)', value: 'treble' },
          { name: 'Flat (Reset Filters)', value: 'flat' }
        )
    ),
  new SlashCommandBuilder()
    .setName('remove')
    .setDescription('Remove a track from the queue by position')
    .addIntegerOption((opt) =>
      opt
        .setName('position')
        .setDescription('1-based queue position')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(500)
    ),
  new SlashCommandBuilder().setName('clear').setDescription('Clear upcoming queued tracks'),
  new SlashCommandBuilder()
    .setName('nowplaying')
    .setDescription('Show the interactive Now Playing card'),
  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Leave the current voice channel'),
  new SlashCommandBuilder()
    .setName('disconnect')
    .setDescription('Disconnect Teaa~ from the voice channel'),
  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check Discord, API bridge, and Lavalink latency'),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('Inspect Discord, Lavalink, and host lock status'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('Open Teaa~ interactive Command Center or search commands')
    .addStringOption((o) => o.setName('query').setDescription('Optional keyword or command name to search')),

  // ── Games (/game) ─────────────────────────────────────────────────────────
  new SlashCommandBuilder()
    .setName('game')
    .setDescription('Launch lightweight interactive Discord games')
    .addSubcommand((sub) =>
      sub
        .setName('tictactoe')
        .setDescription('Play two-player Tic-Tac-Toe')
        .addUserOption((o) => o.setName('opponent').setDescription('Approved opponent').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('rps').setDescription('Play Rock Paper Scissors vs Teaa~'))
    .addSubcommand((sub) =>
      sub
        .setName('connect4')
        .setDescription('Play two-player Connect Four')
        .addUserOption((o) => o.setName('opponent').setDescription('Approved opponent').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('guess')
        .setDescription('Play Guess the Number against Teaa~')
        .addStringOption((o) =>
          o
            .setName('difficulty')
            .setDescription('Difficulty range (Easy 1-50, Normal 1-100, Hard 1-500)')
            .addChoices(
              { name: 'Easy (1-50)', value: 'easy' },
              { name: 'Normal (1-100)', value: 'normal' },
              { name: 'Hard (1-500)', value: 'hard' }
            )
        )
        .addIntegerOption((o) =>
          o.setName('max').setDescription('Optional custom upper bound (10-1000)').setMinValue(10).setMaxValue(1000)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('trivia')
        .setDescription('Play multiple-choice music & tech trivia')
        .addIntegerOption((o) =>
          o.setName('rounds').setDescription('Number of questions (1-10, default 5)').setMinValue(1).setMaxValue(10)
        )
        .addStringOption((o) =>
          o
            .setName('difficulty')
            .setDescription('Question difficulty (defaults to Mixed)')
            .addChoices(
              { name: 'Mixed', value: 'mixed' },
              { name: 'Easy', value: 'easy' },
              { name: 'Medium', value: 'medium' },
              { name: 'Hard', value: 'hard' }
            )
        )
    )
    .addSubcommand((sub) => sub.setName('hangman').setDescription('Play interactive button Hangman'))
    .addSubcommand((sub) =>
      sub
        .setName('wordchain')
        .setDescription('Start a live Word Chain session in this channel')
        .addStringOption((o) =>
          o.setName('start_word').setDescription('Optional starting word (default: TEAA)').setMinLength(2).setMaxLength(20)
        )
    )
    .addSubcommand((sub) => sub.setName('coinflip').setDescription('Flip a coin (Heads or Tails)'))
    .addSubcommand((sub) =>
      sub
        .setName('dice')
        .setDescription('Roll custom dice (e.g. d20, 2d6, 4d8)')
        .addStringOption((o) => o.setName('notation').setDescription('Dice notation (default: 1d20)').setMaxLength(16))
    ),

  // ── General & Utilities ───────────────────────────────────────────────────
  new SlashCommandBuilder().setName('about').setDescription('Learn about Teaa~ and its architecture'),
  new SlashCommandBuilder().setName('uptime').setDescription('Show bot uptime and service health'),
  new SlashCommandBuilder().setName('invite').setDescription('Owner-only bot OAuth invite link'),
  new SlashCommandBuilder().setName('support').setDescription('View Teaa~ troubleshooting checklist'),
  new SlashCommandBuilder()
    .setName('avatar')
    .setDescription('View a member avatar in full resolution')
    .addUserOption((o) => o.setName('member').setDescription('Target member (defaults to you)')),
  new SlashCommandBuilder()
    .setName('banner')
    .setDescription('View a member profile banner if set')
    .addUserOption((o) => o.setName('member').setDescription('Target member (defaults to you)')),
  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('Inspect member account, server join date, and Teaa~ tier')
    .addUserOption((o) => o.setName('member').setDescription('Target member (defaults to you)')),
  new SlashCommandBuilder().setName('serverinfo').setDescription('Inspect current server metadata & voice limits'),
  new SlashCommandBuilder().setName('botinfo').setDescription('View public Teaa~ info, uptime, servers, and music status'),
  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create an interactive live-tally poll')
    .addStringOption((o) => o.setName('question').setDescription('Poll question').setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName('option1').setDescription('Option 1').setRequired(true).setMaxLength(80))
    .addStringOption((o) => o.setName('option2').setDescription('Option 2').setRequired(true).setMaxLength(80))
    .addStringOption((o) => o.setName('option3').setDescription('Option 3').setMaxLength(80))
    .addStringOption((o) => o.setName('option4').setDescription('Option 4').setMaxLength(80)),
  new SlashCommandBuilder()
    .setName('remindme')
    .setDescription('Schedule a persistent reminder delivered in this channel')
    .addStringOption((o) =>
      o.setName('when').setDescription('Delay like 30s, 15m, 2h, 1d').setRequired(true).setMaxLength(24)
    )
    .addStringOption((o) =>
      o.setName('message').setDescription('Reminder text').setRequired(true).setMaxLength(400)
    ),

  // ── Server Settings & No-Prefix Access ────────────────────────────────────
  new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Configure server-specific Teaa~ options')
    .addSubcommandGroup((group) =>
      group
        .setName('prefix')
        .setDescription('Manage the custom command prefix for this server')
        .addSubcommand((sub) =>
          sub.setName('show').setDescription('Show the active prefix and controls for this server')
        )
        .addSubcommand((sub) =>
          sub
            .setName('set')
            .setDescription('Set a custom command prefix (e.g. !, ., ?, s!, music!)')
            .addStringOption((o) =>
              o
                .setName('value')
                .setDescription('New command prefix (1-8 chars, no spaces)')
                .setRequired(true)
                .setMinLength(1)
                .setMaxLength(8)
            )
        )
        .addSubcommand((sub) =>
          sub.setName('reset').setDescription('Reset the server command prefix back to $')
        )
    ),
  new SlashCommandBuilder()
    .setName('noprefix')
    .setDescription('Manage owner-approved no-prefix command access')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Grant a user permission to run commands without a prefix')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Grant scope (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global (Owner Only)', value: 'global' }
            )
        )
        .addStringOption((o) =>
          o.setName('note').setDescription('Optional reason or note').setMaxLength(200)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Revoke a user no-prefix command access immediately')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Grant scope to revoke (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global', value: 'global' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('grant')
        .setDescription('Grant a user permission to run commands without a prefix')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Grant scope (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global (Owner Only)', value: 'global' }
            )
        )
        .addStringOption((o) =>
          o.setName('note').setDescription('Optional reason or note').setMaxLength(200)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('revoke')
        .setDescription('Revoke a user no-prefix command access immediately')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Grant scope to revoke (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global', value: 'global' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('List all users approved for no-prefix commands')
    )
    .addSubcommand((sub) =>
      sub
        .setName('check')
        .setDescription('Check whether a user has no-prefix access')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
    ),
  new SlashCommandBuilder()
    .setName('access')
    .setDescription('Manage owner-approved Teaa~ user access')
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('List configured owners and approved users')
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Approve a user to control Teaa~ commands')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Access scope (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global (All Allowed Servers)', value: 'global' }
            )
        )
        .addStringOption((o) =>
          o.setName('note').setDescription('Optional note').setMaxLength(200)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove an approved user access entry (protects owners)')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Access scope to remove (defaults to this server)')
            .addChoices(
              { name: 'This Server', value: 'guild' },
              { name: 'Global', value: 'global' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('check')
        .setDescription('Check a user access tier, scope, and separate no-prefix status')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
    ),

  // ── Profile, Server & Extra General Commands ──────────────────────────────
  new SlashCommandBuilder().setName('membercount').setDescription('Display server member counts and voice activity'),
  new SlashCommandBuilder()
    .setName('roleinfo')
    .setDescription('Inspect a role color, member count, and key permissions')
    .addRoleOption((o) => o.setName('role').setDescription('Target role').setRequired(true)),
  new SlashCommandBuilder()
    .setName('channelinfo')
    .setDescription('Inspect channel type, category, voice bitrate, or slowmode')
    .addChannelOption((o) => o.setName('channel').setDescription('Target channel (defaults to current)')),
  new SlashCommandBuilder()
    .setName('emojiinfo')
    .setDescription('Inspect a custom server emoji ID, format, and direct URL')
    .addStringOption((o) => o.setName('emoji').setDescription('Custom emoji, name, or ID').setRequired(true)),
  new SlashCommandBuilder()
    .setName('timestamp')
    .setDescription('Convert a date/time or now into Discord timestamp formats')
    .addStringOption((o) => o.setName('value').setDescription('Unix seconds, ISO date, or omit for now')),
  new SlashCommandBuilder()
    .setName('choose')
    .setDescription('Pick fairly between multiple options separated by |')
    .addStringOption((o) => o.setName('options').setDescription('Options separated by |').setRequired(true)),
  new SlashCommandBuilder()
    .setName('8ball')
    .setDescription('Ask Teaa~ Oracle 8-Ball a question')
    .addStringOption((o) => o.setName('question').setDescription('Your question').setRequired(true)),
  new SlashCommandBuilder()
    .setName('calculator')
    .setDescription('Evaluate an arithmetic expression safely')
    .addStringOption((o) => o.setName('expression').setDescription('Math expression (e.g. (12+8)*3)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('say')
    .setDescription('Have Teaa~ send a message in this channel (mass mentions disabled)')
    .addStringOption((o) =>
      o.setName('message').setDescription('Text or custom emojis to send').setRequired(true).setMaxLength(2000)
    ),
  new SlashCommandBuilder()
    .setName('dm')
    .setDescription('Send a private direct message via Teaa~ to a specific user')
    .addUserOption((o) => o.setName('user').setDescription('Recipient Discord user').setRequired(true))
    .addStringOption((o) =>
      o.setName('message').setDescription('Direct message content').setRequired(true).setMaxLength(2000)
    ),

  // ── Music Library (Favourites, History, Playlists) ────────────────────────
  new SlashCommandBuilder()
    .setName('favourite')
    .setDescription('Save or list your favourite tracks')
    .addStringOption((o) =>
      o
        .setName('action')
        .setDescription('Toggle current track or list saved tracks')
        .addChoices({ name: 'Toggle Current', value: 'toggle' }, { name: 'List Favourites', value: 'list' })
    ),
  new SlashCommandBuilder().setName('history').setDescription('View recently played tracks'),
  new SlashCommandBuilder()
    .setName('playlist')
    .setDescription('Manage and load saved Teaa~ playlists')
    .addSubcommand((sub) => sub.setName('list').setDescription('List all saved playlists'))
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a new empty playlist')
        .addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('save')
        .setDescription('Save the active queue to a playlist')
        .addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('load')
        .setDescription('Load a saved playlist into the active queue')
        .addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('View tracks inside a saved playlist')
        .addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a saved playlist')
        .addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true))
    ),

  // ── Token Economy & No-Prefix Subscriptions ───────────────────────────────
  new SlashCommandBuilder().setName('wallet').setDescription('Inspect your token balance and active no-prefix subscription'),
  new SlashCommandBuilder().setName('daily').setDescription('Claim your daily Teaa~ token reward'),
  new SlashCommandBuilder().setName('rewards').setDescription('View token earning methods and your daily progress'),
  new SlashCommandBuilder().setName('leaderboard').setDescription('View top token balances in this server'),
  new SlashCommandBuilder()
    .setName('claim')
    .setDescription('Open the Teaa~ Token Shop or claim a no-prefix subscription')
    .addStringOption((o) =>
      o
        .setName('duration')
        .setDescription('Subscription tier')
        .addChoices(
          { name: '1 Month', value: '1m' },
          { name: '3 Months', value: '3m' },
          { name: '5 Months', value: '5m' }
        )
    )
    .addStringOption((o) =>
      o
        .setName('scope')
        .setDescription('Access scope (global only if enabled by owner)')
        .addChoices({ name: 'This Server', value: 'guild' }, { name: 'Global', value: 'global' })
    ),
  new SlashCommandBuilder()
    .setName('token')
    .setDescription('Open the Token Shop, inspect transaction history, or manage owner settings')
    .addSubcommand((sub) => sub.setName('shop').setDescription('Open the interactive no-prefix Token Shop'))
    .addSubcommand((sub) => sub.setName('history').setDescription('View your recent token transactions'))
    .addSubcommand((sub) => sub.setName('prices').setDescription('Display current shop prices & reward rates'))
    .addSubcommand((sub) => sub.setName('stats').setDescription('Owner: view token economy metrics'))
    .addSubcommand((sub) =>
      sub
        .setName('grant')
        .setDescription('Owner: grant tokens to a user')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Tokens to grant').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Optional note'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Owner: remove tokens from a user')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Tokens to remove').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Optional note'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Owner: set a user exact token balance')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('New balance').setRequired(true).setMinValue(0))
        .addStringOption((o) => o.setName('reason').setDescription('Optional note'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('price')
        .setDescription('Owner: configure a Token Shop subscription tier price')
        .addStringOption((o) =>
          o
            .setName('duration')
            .setDescription('Tier to update')
            .setRequired(true)
            .addChoices(
              { name: '1 Month', value: '1m' },
              { name: '3 Months', value: '3m' },
              { name: '5 Months', value: '5m' }
            )
        )
        .addIntegerOption((o) => o.setName('amount').setDescription('Token price').setRequired(true).setMinValue(1))
    )
    .addSubcommand((sub) =>
      sub
        .setName('config')
        .setDescription('Owner: update daily or listening reward settings')
        .addStringOption((o) =>
          o
            .setName('setting')
            .setDescription('Setting key')
            .setRequired(true)
            .addChoices(
              { name: 'Daily Amount', value: 'daily' },
              { name: 'Daily Cooldown Hours', value: 'cooldown' },
              { name: 'Listening Amount', value: 'listening' },
              { name: 'Listening Cooldown Secs', value: 'listencooldown' },
              { name: 'Listening Daily Cap', value: 'cap' },
              { name: 'Global Shop (on/off)', value: 'global' }
            )
        )
        .addStringOption((o) => o.setName('value').setDescription('New numeric or on/off value').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('inspect')
        .setDescription('Owner: inspect a member wallet and purchase history')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('revoke')
        .setDescription('Owner: revoke a user active no-prefix subscription')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('grant_lifetime')
        .setDescription('Owner: grant permanent lifetime no-prefix access to a user')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('scope')
            .setDescription('Entitlement scope')
            .addChoices({ name: 'This Server', value: 'guild' }, { name: 'Global', value: 'global' })
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('send')
        .setDescription('Send tokens from your wallet to another server member')
        .addUserOption((o) => o.setName('user').setDescription('Recipient member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Tokens to send').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Optional transfer note').setMaxLength(150))
    )
    .addSubcommand((sub) =>
      sub
        .setName('refund')
        .setDescription('Owner: issue an idempotent token refund or reversal to a user')
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Tokens to refund').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Refund reason').setMaxLength(150))
    ),

  // ── Advanced Moderation (/mod) ───────────────────────────────────────────
  new SlashCommandBuilder()
    .setName('mod')
    .setDescription('Moderation tools (purge, warn, timeout, kick, ban, lock, slowmode, roles)')
    .addSubcommand((sub) =>
      sub
        .setName('purge')
        .setDescription('Bulk-delete recent messages with optional filter')
        .addIntegerOption((o) => o.setName('amount').setDescription('Messages to delete (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
        .addStringOption((o) =>
          o
            .setName('filter')
            .setDescription('Optional message filter')
            .addChoices(
              { name: 'All', value: 'all' },
              { name: 'Bots Only', value: 'bots' },
              { name: 'Links Only', value: 'links' },
              { name: 'Embeds Only', value: 'embeds' },
              { name: 'Specific User', value: 'user' }
            )
        )
        .addUserOption((o) => o.setName('user').setDescription('Target user when filter is Specific User'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('slowmode')
        .setDescription('Set channel slowmode delay in seconds')
        .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds (0-21600)').setRequired(true).setMinValue(0).setMaxValue(21600))
    )
    .addSubcommand((sub) =>
      sub
        .setName('lock')
        .setDescription('Lock a text channel for @everyone')
        .addChannelOption((o) => o.setName('channel').setDescription('Channel to lock').addChannelTypes(ChannelType.GuildText))
    )
    .addSubcommand((sub) =>
      sub
        .setName('unlock')
        .setDescription('Unlock a text channel for @everyone')
        .addChannelOption((o) => o.setName('channel').setDescription('Channel to unlock').addChannelTypes(ChannelType.GuildText))
    )
    .addSubcommand((sub) =>
      sub
        .setName('warn')
        .setDescription('Issue a persistent SQLite warning to a member')
        .addUserOption((o) => o.setName('user').setDescription('Member to warn').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Warning reason').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('warnings')
        .setDescription('View active warnings for a member')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('clearwarnings')
        .setDescription('Clear active warnings for a member')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('timeout')
        .setDescription('Timeout a member for a duration (e.g. 10m, 1h, 1d)')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
        .addStringOption((o) => o.setName('duration').setDescription('Duration (5s to 28d)').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Optional reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('untimeout')
        .setDescription('Remove an active timeout from a member')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Optional reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('kick')
        .setDescription('Kick a member from the server')
        .addUserOption((o) => o.setName('user').setDescription('Member to kick').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Optional reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ban')
        .setDescription('Ban a user permanently or temporarily from the server')
        .addUserOption((o) => o.setName('user').setDescription('User to ban').setRequired(true))
        .addStringOption((o) => o.setName('duration').setDescription('Optional duration for temporary ban (e.g. 24h, 7d)'))
        .addStringOption((o) => o.setName('reason').setDescription('Optional reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('unban')
        .setDescription('Unban a user by Discord ID')
        .addStringOption((o) => o.setName('userid').setDescription('Discord User ID').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Optional reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('modlogs')
        .setDescription('View moderation logs for a member or the server')
        .addUserOption((o) => o.setName('user').setDescription('Optional filter member'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('role_add')
        .setDescription('Add a role to a member')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role to add').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('role_remove')
        .setDescription('Remove a role from a member')
        .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role to remove').setRequired(true))
    ),

  // ── Fun & Social (/fun) ──────────────────────────────────────────────────
  new SlashCommandBuilder()
    .setName('fun')
    .setDescription('Fun & community interactions (ship, roast, rate, vibe, truth, dare, meme, confess)')
    .addSubcommand((sub) =>
      sub
        .setName('ship')
        .setDescription('Check playful compatibility between two members')
        .addUserOption((o) => o.setName('user').setDescription('First member').setRequired(true))
        .addUserOption((o) => o.setName('second_user').setDescription('Optional second member'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('roast')
        .setDescription('Playful lighthearted banter')
        .addUserOption((o) => o.setName('user').setDescription('Target member'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('rate')
        .setDescription('Rate a member or topic on a 0-100 scale')
        .addStringOption((o) => o.setName('target').setDescription('What to rate').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('vibecheck')
        .setDescription('Check someone’s vibe & clarity score')
        .addUserOption((o) => o.setName('user').setDescription('Target member'))
    )
    .addSubcommand((sub) => sub.setName('truth').setDescription('Get a Truth prompt'))
    .addSubcommand((sub) => sub.setName('dare').setDescription('Get a safe Dare prompt'))
    .addSubcommand((sub) => sub.setName('truthdare').setDescription('Get a combined Truth or Dare prompt'))
    .addSubcommand((sub) => sub.setName('wouldyourather').setDescription('Interactive Would You Rather prompt'))
    .addSubcommand((sub) => sub.setName('meme').setDescription('Show a curated community meme'))
    .addSubcommand((sub) =>
      sub
        .setName('confess')
        .setDescription('Post a confession to the configured channel without showing your public identity')
        .addStringOption((o) => o.setName('message').setDescription('Confession text').setRequired(true))
    ),

  new SlashCommandBuilder()
    .setName('notifications')
    .setDescription('Manage your Teaa~ DM notification preferences')
    .addStringOption((o) =>
      o
        .setName('mode')
        .setDescription('Action or toggle (e.g. settings, on, off, economy on, community off, roles on)')
    ),

  // ── Server Utilities ──────────────────────────────────────────────────────
  new SlashCommandBuilder()
    .setName('afk')
    .setDescription('Set an AFK status that clears automatically when you speak again')
    .addStringOption((o) => o.setName('reason').setDescription('Optional AFK reason')),
  new SlashCommandBuilder().setName('snipe').setDescription('View the latest deleted message in this channel'),
  new SlashCommandBuilder().setName('editsnipe').setDescription('View the latest edited message in this channel'),
  new SlashCommandBuilder()
    .setName('firstmessage')
    .setDescription('Fetch and link the first message in a channel')
    .addChannelOption((o) => o.setName('channel').setDescription('Target text channel').addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName('serverstats').setDescription('Show live server counts, boosts, and activity'),
  new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Create and manage persistent giveaways')
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start a new giveaway')
        .addStringOption((o) => o.setName('duration').setDescription('Duration (e.g. 10m, 2h, 1d)').setRequired(true))
        .addIntegerOption((o) => o.setName('winners').setDescription('Number of winners').setRequired(true).setMinValue(1).setMaxValue(20))
        .addStringOption((o) => o.setName('prize').setDescription('Giveaway prize').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('End an active giveaway immediately')
        .addStringOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('reroll')
        .setDescription('Reroll winners for a finished giveaway')
        .addStringOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true))
    ),

  // ── Leveling & Reputation ─────────────────────────────────────────────────
  new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Check your XP level card or top server XP leaderboard')
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('View a member rank and XP progress bar')
        .addUserOption((o) => o.setName('user').setDescription('Optional member'))
    )
    .addSubcommand((sub) => sub.setName('top').setDescription('Show top server XP and reputation members')),
  new SlashCommandBuilder()
    .setName('rep')
    .setDescription('Give +1 reputation point to another member (24h cooldown)')
    .addUserOption((o) => o.setName('user').setDescription('Member to thank').setRequired(true))
    .addStringOption((o) => o.setName('note').setDescription('Optional appreciation note')),
  new SlashCommandBuilder()
    .setName('nick')
    .setDescription('Change a member server nickname')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true))
    .addStringOption((o) => o.setName('nickname').setDescription('New nickname (1-32 chars)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('nickreset')
    .setDescription('Reset a member server nickname back to default username')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .addUserOption((o) => o.setName('user').setDescription('Target member').setRequired(true)),

  // ── Welcome, Goodbye, Reaction Roles, AutoMod, Configuration ─────────────
  new SlashCommandBuilder()
    .setName('welcome')
    .setDescription('Configure member welcome embeds')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Set welcome channel and optional message template')
        .addChannelOption((o) => o.setName('channel').setDescription('Destination channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((o) => o.setName('message').setDescription('Template using {user}, {server}, {memberCount}'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('gif')
        .setDescription('Set, toggle, clear, or inspect the welcome GIF')
        .addStringOption((o) =>
          o.setName('url').setDescription('HTTPS GIF URL (Tenor, Giphy, Discord CDN, or direct .gif)')
        )
        .addStringOption((o) =>
          o
            .setName('action')
            .setDescription('Action when not supplying a URL')
            .addChoices(
              { name: 'Status', value: 'status' },
              { name: 'Enable', value: 'enable' },
              { name: 'Disable', value: 'disable' },
              { name: 'Clear / Remove', value: 'clear' }
            )
        )
    )
    .addSubcommand((sub) => sub.setName('test').setDescription('Send a test welcome embed'))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Disable welcome messages')),
  new SlashCommandBuilder()
    .setName('serverlogs')
    .setDescription('Auto-configure TEAA~ SERVER LOGS category and 22 private channels')
    .addSubcommand((sub) => sub.setName('setup').setDescription('Auto-create or repair TEAA~ SERVER LOGS channels')),
  new SlashCommandBuilder()
    .setName('goodbye')
    .setDescription('Configure member farewell embeds')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Set goodbye channel and optional message template')
        .addChannelOption((o) => o.setName('channel').setDescription('Destination channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((o) => o.setName('message').setDescription('Template using {username}, {server}, {memberCount}'))
    )
    .addSubcommand((sub) => sub.setName('test').setDescription('Send a test goodbye embed'))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Disable goodbye messages')),
  new SlashCommandBuilder()
    .setName('reactionrole')
    .setDescription('Manage interactive self-assignable role panels')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a new button role panel in this channel')
        .addStringOption((o) => o.setName('title').setDescription('Panel title').setRequired(true))
        .addStringOption((o) => o.setName('description').setDescription('Panel instructions'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a role button to an existing panel')
        .addStringOption((o) => o.setName('panel_id').setDescription('Panel ID').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role to grant/remove').setRequired(true))
        .addStringOption((o) => o.setName('label').setDescription('Optional button label'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a role button from a panel')
        .addStringOption((o) => o.setName('panel_id').setDescription('Panel ID').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role to remove').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a reaction role panel')
        .addStringOption((o) => o.setName('panel_id').setDescription('Panel ID').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List active reaction role panels')),
  new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Configure anti-spam, mention limits, invite blocking & whitelists')
    .addSubcommand((sub) => sub.setName('status').setDescription('Inspect current AutoMod rules'))
    .addSubcommand((sub) => sub.setName('enable').setDescription('Enable server AutoMod'))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Disable server AutoMod'))
    .addSubcommand((sub) =>
      sub
        .setName('config')
        .setDescription('Update an AutoMod threshold or filter rule')
        .addStringOption((o) =>
          o
            .setName('setting')
            .setDescription('Rule setting')
            .setRequired(true)
            .addChoices(
              { name: 'Max Mentions', value: 'mentions' },
              { name: 'Block Invites (on/off)', value: 'invites' },
              { name: 'Spam Threshold (count secs)', value: 'spam' },
              { name: 'Duplicate Threshold', value: 'duplicate' },
              { name: 'Timeout Seconds', value: 'timeout' },
              { name: 'Actions (delete/warn/timeout/all)', value: 'action' },
              { name: 'Add Bad Word', value: 'addword' },
              { name: 'Remove Bad Word', value: 'removeword' }
            )
        )
        .addStringOption((o) => o.setName('value').setDescription('New value').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('whitelist')
        .setDescription('Exempt or inspect AutoMod whitelisted roles and channels')
        .addStringOption((o) =>
          o
            .setName('mode')
            .setDescription('Action')
            .setRequired(true)
            .addChoices({ name: 'List', value: 'list' }, { name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' })
        )
        .addRoleOption((o) => o.setName('role').setDescription('Optional role to exempt'))
        .addChannelOption((o) => o.setName('channel').setDescription('Optional channel to exempt'))
    ),
  new SlashCommandBuilder()
    .setName('alias')
    .setDescription('Manage server custom command aliases')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a custom server alias')
        .addStringOption((o) => o.setName('name').setDescription('Short alias name').setRequired(true))
        .addStringOption((o) => o.setName('target').setDescription('Target command without prefix').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a custom server alias')
        .addStringOption((o) => o.setName('name').setDescription('Alias name').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List server aliases')),
  new SlashCommandBuilder()
    .setName('config')
    .setDescription('Configure Teaa~ channels and automation modules for this server')
    .addSubcommand((sub) => sub.setName('overview').setDescription('Show current server configuration'))
    .addSubcommand((sub) =>
      sub
        .setName('logs')
        .setDescription('Set or disable the moderation log channel')
        .addChannelOption((o) => o.setName('channel').setDescription('Text channel').addChannelTypes(ChannelType.GuildText))
        .addStringOption((o) => o.setName('value').setDescription('Optional "off" to disable'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('confession')
        .setDescription('Set or disable the confession destination channel')
        .addChannelOption((o) => o.setName('channel').setDescription('Text channel').addChannelTypes(ChannelType.GuildText))
        .addStringOption((o) => o.setName('value').setDescription('Optional "off" to disable'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('leveling')
        .setDescription('Configure XP leveling settings')
        .addStringOption((o) => o.setName('value').setDescription('e.g. on, off, cooldown 45, xp 15 25').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('tempvc')
        .setDescription('Configure Join-to-Create Temp VC lobby or defaults')
        .addChannelOption((o) => o.setName('channel').setDescription('Voice lobby channel').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
        .addStringOption((o) => o.setName('value').setDescription('Optional: off, limit <n>, name <template>'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('sticky')
        .setDescription('Enable or disable sticky Now Playing controls at channel bottom')
        .addStringOption((o) =>
          o
            .setName('value')
            .setDescription('on or off')
            .setRequired(true)
            .addChoices({ name: 'Enable Sticky Controls', value: 'on' }, { name: 'Disable Sticky Controls', value: 'off' })
        )
    )
];

export const SONORA_COMMAND_CATALOG: SlashCommandSpec[] = [
  { name: 'join', category: 'playback', description: 'Join your voice channel without playing music' },
  { name: 'play', category: 'playback', description: 'Play or enqueue a song or link from YouTube Music' },
  { name: 'pause', category: 'playback', description: 'Pause active playback' },
  { name: 'resume', category: 'playback', description: 'Resume paused playback' },
  { name: 'skip', category: 'playback', description: 'Skip to the next queued track' },
  { name: 'previous', category: 'playback', description: 'Return to the previous track' },
  { name: 'stop', category: 'playback', description: 'Stop music and clear the queue while staying connected' },
  { name: 'queue', category: 'queue', description: 'Inspect the shared Teaa~ playback queue' },
  { name: 'volume', category: 'playback', description: 'Set playback volume (0-150%)' },
  { name: 'shuffle', category: 'queue', description: 'Toggle queue shuffle' },
  { name: 'loop', category: 'queue', description: 'Cycle loop mode (Off / Queue / Track)' },
  { name: 'autoplay', category: 'queue', description: 'Toggle YouTube Music Autoplay' },
  { name: 'remove', category: 'queue', description: 'Remove a queued track by position' },
  { name: 'clear', category: 'queue', description: 'Clear upcoming queued tracks' },
  { name: 'nowplaying', category: 'playback', description: 'Show the interactive Now Playing card' },
  { name: 'leave', category: 'playback', description: 'Leave the current voice channel' },
  { name: 'disconnect', category: 'playback', description: 'Disconnect Teaa~ from the voice channel' },
  { name: 'ping', category: 'server', description: 'Check Discord, API bridge, and Lavalink latency' },
  { name: 'status', category: 'server', description: 'Owner: inspect Discord, Lavalink, and host diagnostics' },
  { name: 'help', category: 'general', description: 'Open Teaa~ interactive Command Center' },
  { name: 'game', category: 'games', description: 'Nine interactive games (Tic-Tac-Toe, RPS, Connect4, Trivia, Hangman, etc.)' },
  { name: 'about', category: 'general', description: 'Learn about Teaa~ and its architecture' },
  { name: 'uptime', category: 'general', description: 'Show bot uptime and service health' },
  { name: 'invite', category: 'general', description: 'Owner-only bot OAuth invite link' },
  { name: 'support', category: 'general', description: 'View Teaa~ troubleshooting checklist' },
  { name: 'avatar', category: 'general', description: 'View a member avatar in full resolution' },
  { name: 'banner', category: 'general', description: 'View a member profile banner if set' },
  { name: 'userinfo', category: 'general', description: 'Inspect member account, join date, and Teaa~ tier' },
  { name: 'serverinfo', category: 'general', description: 'Inspect current server metadata & voice limits' },
  { name: 'botinfo', category: 'general', description: 'View public Teaa~ identity, uptime, servers, and music status' },
  { name: 'membercount', category: 'general', description: 'View total members, humans, bots, and voice users' },
  { name: 'roleinfo', category: 'general', description: 'Inspect role metadata and key permissions' },
  { name: 'channelinfo', category: 'general', description: 'Inspect channel settings, bitrate, or slowmode' },
  { name: 'emojiinfo', category: 'general', description: 'Inspect a custom server emoji and image URL' },
  { name: 'timestamp', category: 'general', description: 'Format dates and times into Discord timestamps' },
  { name: 'choose', category: 'general', description: 'Fair random selection across options' },
  { name: '8ball', category: 'general', description: 'Ask Teaa~ Oracle 8-Ball' },
  { name: 'calculator', category: 'general', description: 'Safe arithmetic expression evaluator' },
  { name: 'say', category: 'general', description: 'Send a channel message via Teaa~ with mass mentions disabled' },
  { name: 'dm', category: 'general', description: 'Send a private direct message via Teaa~ to one user' },
  { name: 'favourite', category: 'queue', description: 'Save or list your favourite tracks' },
  { name: 'history', category: 'queue', description: 'View recently played tracks' },
  { name: 'playlist', category: 'queue', description: 'Create, save, load, and manage SQLite playlists' },
  { name: 'wallet', category: 'access', description: 'View token balance and active no-prefix subscription' },
  { name: 'daily', category: 'access', description: 'Claim your daily Teaa~ token reward' },
  { name: 'rewards', category: 'access', description: 'Inspect token reward rates and daily progress' },
  { name: 'leaderboard', category: 'access', description: 'View top token holders in this server' },
  { name: 'claim', category: 'access', description: 'Claim a no-prefix subscription from the Token Shop' },
  { name: 'token', category: 'access', description: 'Token Shop, transfers, history, prices, and owner administration' },
  { name: 'notifications', category: 'general', description: 'Manage optional Teaa~ DM notifications' },
  { name: 'poll', category: 'general', description: 'Create an interactive live-tally poll' },
  { name: 'remindme', category: 'general', description: 'Schedule a persistent reminder delivered in this channel' },
  { name: 'settings', category: 'access', description: 'Configure server custom command prefixes (/settings prefix)' },
  { name: 'access', category: 'access', description: 'Manage owner-approved user access ($access / /access)' },
  { name: 'noprefix', category: 'access', description: 'Grant, revoke, list, or check no-prefix access' },
  { name: 'mod', category: 'server', description: 'Server moderation (purge, warn, timeout, kick, ban, lock, roles)' },
  { name: 'fun', category: 'general', description: 'Fun & social commands (ship, roast, vibecheck, truth, dare, meme, confess)' },
  { name: 'afk', category: 'general', description: 'Set auto-clearing AFK status' },
  { name: 'snipe', category: 'general', description: 'View recently deleted message' },
  { name: 'editsnipe', category: 'general', description: 'View recently edited message' },
  { name: 'firstmessage', category: 'general', description: 'Link the first message in a channel' },
  { name: 'serverstats', category: 'server', description: 'Inspect live server statistics and XP/mod counts' },
  { name: 'giveaway', category: 'general', description: 'Manage persistent interactive giveaways' },
  { name: 'rank', category: 'general', description: 'View XP rank cards and server leaderboard' },
  { name: 'rep', category: 'general', description: 'Award reputation points with 24h cooldown' },
  { name: 'welcome', category: 'server', description: 'Configure automated welcome embeds' },
  { name: 'goodbye', category: 'server', description: 'Configure automated farewell embeds' },
  { name: 'reactionrole', category: 'server', description: 'Create interactive button-based role panels' },
  { name: 'automod', category: 'server', description: 'Configure anti-spam and invite/bad-word automod' },
  { name: 'alias', category: 'access', description: 'Manage server custom command aliases' },
  { name: 'config', category: 'server', description: 'Central server configuration (logs, confessions, leveling, temp VCs)' },
  { name: 'suggest', category: 'general', description: 'Server suggestions with voting and staff review workflow' },
  { name: 'roles', category: 'server', description: 'Advanced interactive role panels (buttons & select menus)' },
  { name: 'logs', category: 'server', description: 'Advanced server event logging with 21 configurable categories' },
  { name: 'ghostping', category: 'general', description: 'Send a single harmless simulated ghost notification' }
];

export function buildSlashCommandPayloads(): RESTPostAPIApplicationCommandsJSONBody[] {
  return SONORA_M2_COMMANDS.map((cmd) => cmd.toJSON());
}

/**
 * Generates the Discord OAuth2 invite URL requesting both `bot` and `applications.commands` scopes.
 */
export function buildBotInviteUrl(clientId: string): string {
  const perms =
    PermissionFlagsBits.ViewChannel |
    PermissionFlagsBits.SendMessages |
    PermissionFlagsBits.EmbedLinks |
    PermissionFlagsBits.Connect |
    PermissionFlagsBits.Speak |
    PermissionFlagsBits.UseVAD |
    PermissionFlagsBits.ManageChannels |
    PermissionFlagsBits.MoveMembers |
    PermissionFlagsBits.MuteMembers |
    PermissionFlagsBits.DeafenMembers |
    PermissionFlagsBits.ManageMessages |
    PermissionFlagsBits.ModerateMembers |
    PermissionFlagsBits.KickMembers |
    PermissionFlagsBits.BanMembers |
    PermissionFlagsBits.ManageRoles |
    PermissionFlagsBits.SetVoiceChannelStatus;
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}&permissions=${perms.toString()}&scope=bot%20applications.commands`;
}

function formatDiscordRegistrationError(
  error: unknown,
  guildId: string,
  inviteUrl: string
): CommandGuildFailure {
  if (error instanceof DiscordAPIError) {
    const code = error.code;
    const status = error.status;
    let hint = sanitizeErrorMessage(error.message);
    if (code === 50001 || status === 403) {
      hint =
        `Discord returned HTTP ${status} (code ${code}: Missing Access) for guild ${guildId}. ` +
        `Confirm the bot is a member of that server and was invited with BOTH "bot" and "applications.commands" scopes: ${inviteUrl}`;
    } else if (code === 10004 || status === 404) {
      hint = `Discord returned HTTP ${status} (code ${code}: Unknown Guild) for guild ${guildId}. Verify the guild ID in ALLOWED_GUILD_IDS.`;
    }
    return { guildId, status, code, reason: hint };
  }

  const anyErr = error as { status?: number; code?: number | string; message?: string };
  const status = typeof anyErr?.status === 'number' ? anyErr.status : undefined;
  const code = anyErr?.code;
  const baseMessage = sanitizeErrorMessage(anyErr?.message || error);

  if (status === 403 || code === 50001 || /Missing Access/i.test(baseMessage)) {
    return {
      guildId,
      status: status ?? 403,
      code: code ?? 50001,
      reason:
        `Discord returned HTTP ${status ?? 403} (code ${code ?? 50001}: Missing Access) for guild ${guildId}. ` +
        `Confirm the bot is a member of that server and was invited with BOTH "bot" and "applications.commands" scopes: ${inviteUrl}`
    };
  }

  return {
    guildId,
    status,
    code,
    reason: `Discord API error for guild ${guildId}${status ? ` (HTTP ${status})` : ''}: ${baseMessage}`
  };
}

/**
 * Registers active Milestone 2 slash commands to allowlisted guilds (never silently falling back
 * to global commands when guild IDs are configured) or globally when no allowlisted guilds exist.
 */
export async function registerSlashCommands(
  config: SonoraConfig,
  logInfo: (msg: string) => void,
  logWarn: (msg: string) => void = logInfo,
  options?: {
    restClient?: RestPutClient;
    memberGuildIds?: ReadonlySet<string>;
    overrideGuildIds?: string[];
  }
): Promise<CommandRegistrationReport> {
  if (!config.discord.configured) {
    throw new Error('Cannot register slash commands without DISCORD_TOKEN and DISCORD_CLIENT_ID.');
  }

  const rest: RestPutClient =
    options?.restClient ?? new REST({ version: '10' }).setToken(config.discord.token);
  const body = buildSlashCommandPayloads();
  const inviteUrl = buildBotInviteUrl(config.discord.clientId);

  const targetGuilds = (
    options?.overrideGuildIds ?? config.discord.allowedGuildIds
  ).filter((id) => id && id !== 'local-preview');

  if (targetGuilds.length > 0) {
    const registeredGuilds: string[] = [];
    const failedGuilds: CommandGuildFailure[] = [];

    for (const guildId of targetGuilds) {
      if (options?.memberGuildIds && !options.memberGuildIds.has(guildId)) {
        const reason =
          `Bot is not currently a member of allowlisted guild ${guildId} (0 matching joined guilds). ` +
          `Invite the bot with both "bot" and "applications.commands" scopes: ${inviteUrl}`;
        failedGuilds.push({ guildId, status: 403, code: 50001, reason });
        logWarn(reason);
        continue;
      }

      try {
        await rest.put(Routes.applicationGuildCommands(config.discord.clientId, guildId), {
          body
        });
        registeredGuilds.push(guildId);
        logInfo(`Registered ${body.length} slash commands for guild ${guildId}`);
      } catch (error) {
        const failure = formatDiscordRegistrationError(error, guildId, inviteUrl);
        failedGuilds.push(failure);
        logWarn(failure.reason);
      }
    }

    return {
      mode: 'guild',
      commandCount: body.length,
      registeredGuilds,
      failedGuilds,
      inviteUrl
    };
  }

  await rest.put(Routes.applicationCommands(config.discord.clientId), { body });
  logInfo(`Registered ${body.length} global slash commands`);
  return {
    mode: 'global',
    commandCount: body.length,
    registeredGuilds: [],
    failedGuilds: [],
    inviteUrl
  };
}
