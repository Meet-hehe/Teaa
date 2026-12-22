export type CommandCategory =
  | 'music'
  | 'voice'
  | 'games'
  | 'profile'
  | 'general'
  | 'tokens'
  | 'moderation'
  | 'utilities'
  | 'fun'
  | 'leveling'
  | 'automation'
  | 'configuration'
  | 'access'
  | 'owner';

export type NoPrefixArgMode =
  | 'forbidden'
  | 'none'
  | 'integer'
  | 'enum'
  | 'query'
  | 'target_or_none'
  | 'target_required'
  | 'subcommand';

export interface CommandDefinition {
  id: string;
  name: string;
  aliases: readonly string[];
  category: CommandCategory;
  description: string;
  usage: string;
  permissionSummary: string;
  modes: {
    slash: boolean;
    prefix: boolean;
    noPrefix: boolean;
  };
  noPrefixArgMode: NoPrefixArgMode;
  noPrefixEnumValues?: readonly string[];
}

export const COMMAND_REGISTRY: readonly CommandDefinition[] = [
  // ── Music ─────────────────────────────────────────────────────────────────
  {
    id: 'play',
    name: 'play',
    aliases: ['p'],
    category: 'music',
    description: 'Search YouTube Music, join voice if needed, and play immediately or enqueue.',
    usage: '$p <song> | $play <song> | /play | p <song>',
    permissionSummary: 'Everyone (or DJ Role if DJ-Only Mode is on)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'query'
  },
  {
    id: 'join',
    name: 'join',
    aliases: [],
    category: 'music',
    description: 'Join your current voice channel silently without starting music.',
    usage: '$join | /join | join',
    permissionSummary: 'Everyone (must be in a voice channel)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'pause',
    name: 'pause',
    aliases: [],
    category: 'music',
    description: 'Pause the active track while keeping your position and queue.',
    usage: '$pause | /pause | pause',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'resume',
    name: 'resume',
    aliases: [],
    category: 'music',
    description: 'Resume a paused track in the active voice session.',
    usage: '$resume | /resume | resume',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'skip',
    name: 'skip',
    aliases: ['s'],
    category: 'music',
    description: 'Skip the current track and advance to the next queued song.',
    usage: '$skip | $s | /skip | skip',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'previous',
    name: 'previous',
    aliases: ['prev'],
    category: 'music',
    description: 'Replay the previously played track from this session.',
    usage: '$previous | $prev | /previous | previous',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'stop',
    name: 'stop',
    aliases: [],
    category: 'music',
    description: 'Stop playback and clear the queue while staying connected in voice.',
    usage: '$stop | /stop | stop',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'leave',
    name: 'leave',
    aliases: ['disconnect', 'dc'],
    category: 'music',
    description: 'Stop playback and disconnect Teaa~ from the voice channel.',
    usage: '$leave | $disconnect | /leave | leave',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'nowplaying',
    name: 'nowplaying',
    aliases: ['np'],
    category: 'music',
    description: 'Show the interactive Now Playing card with artwork and playback controls.',
    usage: '$nowplaying | $np | /nowplaying | np',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'queue',
    name: 'queue',
    aliases: ['q'],
    category: 'music',
    description: 'View the paginated playback queue with current and upcoming tracks.',
    usage: '$queue [page] | $q | /queue | queue',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'integer'
  },
  {
    id: 'volume',
    name: 'volume',
    aliases: ['vol'],
    category: 'music',
    description: 'Set player output volume from 0% to 150%.',
    usage: '$volume <0-150> | $vol <0-150> | /volume | volume <0-150>',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'integer'
  },
  {
    id: 'shuffle',
    name: 'shuffle',
    aliases: [],
    category: 'music',
    description: 'Shuffle all upcoming tracks in the queue.',
    usage: '$shuffle | /shuffle | shuffle',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'loop',
    name: 'loop',
    aliases: ['repeat'],
    category: 'music',
    description: 'Cycle or select repeat mode (off, queue, or track).',
    usage: '$loop [off|queue|track] | /loop | loop',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['off', 'queue', 'track']
  },
  {
    id: 'autoplay',
    name: 'autoplay',
    aliases: [],
    category: 'music',
    description: 'Toggle automatic YouTube Music track recommendations when the queue ends.',
    usage: '$autoplay [on|off] | /autoplay | autoplay',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['on', 'off', 'toggle']
  },
  {
    id: 'remove',
    name: 'remove',
    aliases: ['rm'],
    category: 'music',
    description: 'Remove an upcoming track from the queue by its position number.',
    usage: '$remove <position> | $rm <pos> | /remove | remove <position>',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'integer'
  },
  {
    id: 'clear',
    name: 'clear',
    aliases: [],
    category: 'music',
    description: 'Remove all upcoming queued tracks without interrupting the current song.',
    usage: '$clear | /clear | clear',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },

  // ── Voice Utilities ───────────────────────────────────────────────────────
  {
    id: 'vc_info',
    name: 'vc info',
    aliases: [],
    category: 'voice',
    description: 'Inspect channel bitrate, user limit, region override, and current voice-ban count.',
    usage: '$vc info [channel] | /vc info',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_members',
    name: 'vc members',
    aliases: [],
    category: 'voice',
    description: 'List active listeners, mute/deafen states, and voice moderators in the channel.',
    usage: '$vc members [channel] | /vc members',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_limit',
    name: 'vc limit',
    aliases: [],
    category: 'voice',
    description: 'Set the voice channel user cap (0 removes the limit, max 99).',
    usage: '$vc limit <0-99> [channel] | /vc limit',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_bitrate',
    name: 'vc bitrate',
    aliases: [],
    category: 'voice',
    description: 'Adjust voice bitrate (kbps or bps, e.g. 96 or 96000) within your server boost ceiling.',
    usage: '$vc bitrate <kbps|bps> [channel] | /vc bitrate',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_lock',
    name: 'vc lock / unlock',
    aliases: [],
    category: 'voice',
    description: 'Deny or restore the @everyone Connect permission overwrite on the voice channel.',
    usage: '$vc lock [channel] · $vc unlock [channel] | /vc lock',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_hide',
    name: 'vc hide / unhide',
    aliases: [],
    category: 'voice',
    description: 'Hide or reveal the voice channel via @everyone ViewChannel overwrites.',
    usage: '$vc hide [channel] · $vc unhide [channel] | /vc hide',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_rename',
    name: 'vc rename',
    aliases: [],
    category: 'voice',
    description: 'Rename the target voice channel (subject to Discord channel rename rate limits).',
    usage: '$vc rename <name> | /vc rename',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_disconnect',
    name: 'vc disconnect',
    aliases: [],
    category: 'voice',
    description: 'Disconnect yourself cleanly from your current voice channel.',
    usage: '$vc disconnect | /vc disconnect',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_kick',
    name: 'vc kick',
    aliases: [],
    category: 'moderation',
    description: 'Disconnect a member from voice without restricting future rejoin.',
    usage: '$vc kick <@member> [reason] | /vc kick',
    permissionSummary: 'Moderator (Move Members)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_ban',
    name: 'vc ban / unban / bans',
    aliases: [],
    category: 'moderation',
    description:
      'Restrict a member from one specific voice channel via channel overwrites & SQLite ban registry (never server-bans).',
    usage: '$vc ban <@member> · $vc unban <@member> · $vc bans | /vc ban',
    permissionSummary: 'Moderator (Manage Channels & Move Members)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_move',
    name: 'vc move',
    aliases: [],
    category: 'moderation',
    description: 'Move a connected member into another voice channel (defaults to yours).',
    usage: '$vc move <@member> [#channel] | /vc move',
    permissionSummary: 'Moderator (Move Members)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'vc_mute_deafen',
    name: 'vc mute / unmute / deafen / undeafen',
    aliases: [],
    category: 'moderation',
    description: 'Toggle server-side voice mute or deafen on a connected member.',
    usage: '$vc mute <@user> · $vc unmute <@user> · $vc deafen <@user> · $vc undeafen <@user>',
    permissionSummary: 'Moderator (Mute Members & Deafen Members)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Games ─────────────────────────────────────────────────────────────────
  {
    id: 'game_tictactoe',
    name: 'game tictactoe',
    aliases: [],
    category: 'games',
    description: 'Two-player Tic-Tac-Toe on an interactive 3×3 button grid.',
    usage: '$game tictactoe <@opponent> | /game tictactoe',
    permissionSummary: 'Everyone (only the two players may click)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_rps',
    name: 'game rps',
    aliases: [],
    category: 'games',
    description: 'Play Rock Paper Scissors against Teaa~ with interactive buttons.',
    usage: '$game rps | /game rps',
    permissionSummary: 'Everyone (creator-locked session)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_connect4',
    name: 'game connect4',
    aliases: [],
    category: 'games',
    description: 'Two-player Connect Four (7×6 board) with column drop controls.',
    usage: '$game connect4 <@opponent> | /game connect4',
    permissionSummary: 'Everyone (only the two players may click)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_guess',
    name: 'game guess',
    aliases: [],
    category: 'games',
    description: 'Guess Teaa~’s secret number using higher/lower hints via reply or modal.',
    usage: '$game guess [easy|normal|hard] | /game guess',
    permissionSummary: 'Everyone (creator-locked session)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_trivia',
    name: 'game trivia',
    aliases: [],
    category: 'games',
    description: 'Multi-round multiple-choice music & tech trivia with live scoring.',
    usage: '$game trivia [rounds] [difficulty] | /game trivia',
    permissionSummary: 'Everyone (creator-locked session)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_hangman',
    name: 'game hangman',
    aliases: [],
    category: 'games',
    description: 'Guess the hidden word interactively using paginated letter buttons.',
    usage: '$game hangman | /game hangman',
    permissionSummary: 'Everyone (creator-locked session)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_wordchain',
    name: 'game wordchain',
    aliases: [],
    category: 'games',
    description: 'Continue a word chain where each new word starts with the previous word’s last letter.',
    usage: '$game wordchain [start_word] | /game wordchain',
    permissionSummary: 'Everyone (channel word-chain session)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_coinflip',
    name: 'game coinflip',
    aliases: [],
    category: 'games',
    description: 'Cryptographically fair Heads or Tails flip.',
    usage: '$game coinflip [heads|tails] | /game coinflip',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'game_dice',
    name: 'game dice',
    aliases: [],
    category: 'games',
    description: 'Roll custom dice notation such as d20, 2d6, or 4d8.',
    usage: '$game dice [notation] | /game dice',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── General & System ──────────────────────────────────────────────────────
  {
    id: 'help',
    name: 'help',
    aliases: ['h', 'commands'],
    category: 'general',
    description: 'Open Teaa~’s interactive Command Center with category navigation.',
    usage: '$help | $h | /help | help',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'ping',
    name: 'ping',
    aliases: [],
    category: 'general',
    description: 'Inspect Discord gateway latency, Lavalink health, and API bridge status.',
    usage: '$ping | /ping | ping',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'status',
    name: 'status',
    aliases: [],
    category: 'moderation',
    description: 'Owner diagnostic view of host identity, API bridge, and Lavalink health.',
    usage: '$status | /status',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'about',
    name: 'about',
    aliases: [],
    category: 'general',
    description: 'Learn about Teaa~’s private architecture, visual identity, and YouTube Music engine.',
    usage: '$about | /about | about',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'uptime',
    name: 'uptime',
    aliases: [],
    category: 'general',
    description: 'Check how long the Teaa~ bot runtime has been online.',
    usage: '$uptime | /uptime | uptime',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'invite',
    name: 'invite',
    aliases: [],
    category: 'general',
    description: 'Display Teaa~’s scoped OAuth invite URL for authorized server owners.',
    usage: '$invite | /invite',
    permissionSummary: 'Owners only',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'restart',
    name: 'restart',
    aliases: ['reboot', 'botrestart'],
    category: 'access',
    description: 'Restarts the Teaa~ bot process gracefully (Owner Only).',
    usage: '$restart | /restart',
    permissionSummary: 'Owners only',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'eq',
    name: 'eq',
    aliases: ['filter', 'equalizer'],
    category: 'music',
    description: 'Apply an equalizer preset (studio, bass, vocal, treble, flat) to active music playback.',
    usage: '$eq [studio|bass|vocal|treble|flat] | /eq',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'support',
    name: 'support',
    aliases: [],
    category: 'general',
    description: 'View troubleshooting guidance, host checklist, and operator contact notes.',
    usage: '$support | /support | support',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'avatar',
    name: 'avatar',
    aliases: ['av'],
    category: 'profile',
    description: 'Display a member’s high-resolution global and server avatar (supports GIFs & full-size buttons).',
    usage: '$av [@member|userID] | $avatar | /avatar | av [@member]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'banner',
    name: 'banner',
    aliases: [],
    category: 'profile',
    description: 'Fetch a member’s Discord profile banner in full resolution (or clean accent fallback).',
    usage: '$banner [@member|userID] | /banner | banner [@member]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'userinfo',
    name: 'userinfo',
    aliases: ['ui'],
    category: 'profile',
    description: 'Display member join dates, roles, voice state, and Teaa~ access tier.',
    usage: '$userinfo [@member] | $ui | /userinfo | ui [@member]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'serverinfo',
    name: 'serverinfo',
    aliases: ['si'],
    category: 'profile',
    description: 'Show guild metadata, boost tier, member/channel counts, and server allowlist status.',
    usage: '$serverinfo | $si | /serverinfo | serverinfo',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'botinfo',
    name: 'botinfo',
    aliases: ['bi'],
    category: 'profile',
    description: 'Display Teaa~ identity, uptime, server count, command count, and music status.',
    usage: '$botinfo | $bi | /botinfo | botinfo',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'membercount',
    name: 'membercount',
    aliases: ['mc'],
    category: 'profile',
    description: 'Display total server members, humans, bots, and active voice listeners.',
    usage: '$membercount | $mc | /membercount | mc',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'roleinfo',
    name: 'roleinfo',
    aliases: ['ri'],
    category: 'profile',
    description: 'Inspect a server role color, member count, position, and key permissions.',
    usage: '$roleinfo <@role|id|name> | $ri | /roleinfo',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'channelinfo',
    name: 'channelinfo',
    aliases: ['ci'],
    category: 'profile',
    description: 'Inspect channel type, category, voice bitrate, or slowmode configuration.',
    usage: '$channelinfo [#channel] | $ci | /channelinfo',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'emojiinfo',
    name: 'emojiinfo',
    aliases: ['ei'],
    category: 'profile',
    description: 'Inspect a custom server emoji ID, format, markdown, and image URL.',
    usage: '$emojiinfo <emoji|id|name> | $ei | /emojiinfo',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'poll',
    name: 'poll',
    aliases: [],
    category: 'general',
    description: 'Create an interactive button-driven poll with live vote tallies.',
    usage: '$poll Question | Option 1 | Option 2 · /poll',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'remindme',
    name: 'remindme',
    aliases: ['remind'],
    category: 'general',
    description: 'Schedule a persistent SQLite reminder delivered automatically in this channel.',
    usage: '$remindme <when e.g. 10m> <message> | /remindme',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'timestamp',
    name: 'timestamp',
    aliases: ['ts'],
    category: 'general',
    description: 'Format Unix, ISO, or current timestamps into copyable Discord <t:...> tags.',
    usage: '$timestamp [unix|iso] | $ts | /timestamp',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'choose',
    name: 'choose',
    aliases: [],
    category: 'general',
    description: 'Pick fairly between options separated by | or commas.',
    usage: '$choose Option A | Option B | /choose',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: '8ball',
    name: '8ball',
    aliases: [],
    category: 'general',
    description: 'Ask Teaa~ Oracle 8-Ball a yes/no question.',
    usage: '$8ball <question> | /8ball | 8ball <question>',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'query'
  },
  {
    id: 'say',
    name: 'say',
    aliases: [],
    category: 'general',
    description: 'Have Teaa~ send an exact message or custom emojis in the channel.',
    usage: '$say <message> | /say',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'dm',
    name: 'dm',
    aliases: [],
    category: 'general',
    description: 'Send a private direct message via Teaa~ to a specific user (with anti-abuse cooldown).',
    usage: '$dm <@user|userID> <message> | /dm | dm <@user|id> <message>',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'calculator',
    name: 'calculator',
    aliases: ['calc'],
    category: 'general',
    description: 'Evaluate math expressions safely (+, -, *, /, ^, sqrt, pi) without eval.',
    usage: '$calc <expression> | $calculator | /calculator',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'query'
  },
  {
    id: 'roll_quick',
    name: 'roll',
    aliases: [],
    category: 'general',
    description: 'Roll custom dice notation (e.g. $roll 2d6 or $roll d20).',
    usage: '$roll [notation] | /game dice',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'coinflip_quick',
    name: 'coinflip',
    aliases: ['cf'],
    category: 'general',
    description: 'Flip a cryptographically fair coin ($coinflip [heads|tails]).',
    usage: '$coinflip [heads|tails] | /game coinflip | cf [heads|tails]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: false, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['heads', 'tails', 'h', 't']
  },

  // ── Library (Favourites, History, Playlists) ──────────────────────────────
  {
    id: 'favourite',
    name: 'favourite',
    aliases: ['fav', 'favorites', 'favourites'],
    category: 'music',
    description: 'Save or remove the current song in your personal favourites list.',
    usage: '$fav [list] | /favourite | fav [list]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['toggle', 'list']
  },
  {
    id: 'history',
    name: 'history',
    aliases: ['recent'],
    category: 'music',
    description: 'View recently played tracks recorded in SQLite.',
    usage: '$history | $recent | /history | history',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'playlist',
    name: 'playlist',
    aliases: ['pl'],
    category: 'music',
    description: 'Create, save active queues into, load, inspect, or delete playlists.',
    usage: '$playlist <list|create|save|load|view|delete> [name] | /playlist',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: ['list', 'create', 'save', 'load', 'view', 'delete']
  },

  // ── Tokens & Rewards ──────────────────────────────────────────────────────
  {
    id: 'wallet',
    name: 'wallet',
    aliases: ['balance', 'bal', 'tokens'],
    category: 'tokens',
    description: 'View your Teaa~ token balance, earnings/spending totals, and no-prefix subscription.',
    usage: '$wallet [@user] · $balance · $tokens | /wallet | wallet',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'daily',
    name: 'daily',
    aliases: [],
    category: 'tokens',
    description: 'Claim your daily Teaa~ token reward with streak tracking.',
    usage: '$daily | /daily | daily',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'rewards',
    name: 'rewards',
    aliases: [],
    category: 'tokens',
    description: 'Inspect configurable daily and verified listening reward rates & daily cap.',
    usage: '$rewards | /rewards | rewards',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'leaderboard',
    name: 'leaderboard',
    aliases: ['lb'],
    category: 'tokens',
    description: 'Show top token holders and active subscription tiers.',
    usage: '$leaderboard | $lb | /leaderboard | lb',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['xp', 'levels', 'rank', 'tokens']
  },
  {
    id: 'claim',
    name: 'claim',
    aliases: [],
    category: 'tokens',
    description: 'Open the Token Shop or confirm a 1m, 3m, or 5m no-prefix subscription (lifetime is owner-granted only).',
    usage: '$claim [1m|3m|5m] [guild|global] | /claim',
    permissionSummary: 'Everyone (Global requires owner opt-in)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'enum',
    noPrefixEnumValues: ['1m', '3m', '5m']
  },
  {
    id: 'token_shop',
    name: 'token shop / history / prices',
    aliases: [],
    category: 'tokens',
    description: 'Open the interactive no-prefix Token Shop, transaction history, or shop pricing.',
    usage: '$token shop · $token history · $token prices | /token',
    permissionSummary: 'Everyone (Admin ops: Teaa~ Owner)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'token_admin',
    name: 'token grant / remove / set / price / config / stats',
    aliases: [],
    category: 'tokens',
    description: 'Owner tools to adjust balances, grant lifetime no-prefix, configure shop, inspect, or revoke subs.',
    usage: '$token grant @user <amt|lifetime> · $token price <1m|3m|5m> <amt>',
    permissionSummary: 'Teaa~ Owner only',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Access & Prefix ───────────────────────────────────────────────────────
  {
    id: 'settings_prefix_show',
    name: 'settings prefix show',
    aliases: [],
    category: 'access',
    description: 'Display the active custom command prefix configured for this server.',
    usage: '$settings prefix show | /settings prefix show',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'settings_prefix_set',
    name: 'settings prefix set',
    aliases: [],
    category: 'access',
    description: 'Set a server-specific command prefix (e.g. `!`, `.`, `?`, `s!`, `music!`).',
    usage: '$settings prefix set <prefix> | /settings prefix set',
    permissionSummary: 'Manage Server or Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'settings_prefix_reset',
    name: 'settings prefix reset',
    aliases: [],
    category: 'access',
    description: 'Reset the current server command prefix back to default `$`.',
    usage: '$settings prefix reset | /settings prefix reset',
    permissionSummary: 'Manage Server or Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'access_list',
    name: 'access list',
    aliases: [],
    category: 'access',
    description: 'List configured owners, SQLite approved users, DJ role, and access separation.',
    usage: '$access list | /access list',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'access_add',
    name: 'access add',
    aliases: [],
    category: 'access',
    description: 'Authorize a Discord user to run permitted Teaa~ commands.',
    usage: '$access add <@user> [global] | /access add',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'access_remove',
    name: 'access remove',
    aliases: [],
    category: 'access',
    description: 'Remove an approved user access entry (configured owners remain protected).',
    usage: '$access remove <@user> [global] | /access remove',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'access_check',
    name: 'access check',
    aliases: [],
    category: 'access',
    description: 'Inspect a user command access tier and separate no-prefix status.',
    usage: '$access check <@user> | /access check',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'noprefix_grant',
    name: 'noprefix grant / add',
    aliases: [],
    category: 'access',
    description: 'Grant a user permission to run registered commands without a prefix.',
    usage: '$noprefix add <@user> [global] | $noprefix grant <@user> [global] | /noprefix add',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'noprefix_revoke',
    name: 'noprefix revoke / remove',
    aliases: [],
    category: 'access',
    description: 'Revoke a user’s no-prefix command access immediately (protects owners).',
    usage: '$noprefix remove <@user> [global] | $noprefix revoke <@user> [global] | /noprefix remove',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'noprefix_list',
    name: 'noprefix list',
    aliases: [],
    category: 'access',
    description: 'List all users approved for no-prefix commands and their scope.',
    usage: '$noprefix list | /noprefix list',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'noprefix_check',
    name: 'noprefix check',
    aliases: [],
    category: 'access',
    description: 'Check whether a member holds an active no-prefix grant.',
    usage: '$noprefix check <@user> | /noprefix check',
    permissionSummary: 'Teaa~ Owner (or self-check)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Advanced Voice Temp VC ────────────────────────────────────────────────
  {
    id: 'vc_temp',
    name: 'vc create / claim / permit / reject / transfer',
    aliases: [],
    category: 'voice',
    description: 'Create and manage personal temporary voice rooms and room access.',
    usage: '$vc create [name] · $vc claim · $vc permit @user · $vc reject @user · $vc transfer @user',
    permissionSummary: 'Everyone (Room Owner for permit/reject/transfer)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Advanced Moderation ───────────────────────────────────────────────────
  {
    id: 'purge',
    name: 'purge',
    aliases: ['clearmsgs'],
    category: 'moderation',
    description: 'Bulk-delete messages with optional filters (bots, links, embeds, user).',
    usage: '$purge [bots|links|embeds|user @u] <amount> | /mod purge',
    permissionSummary: 'Moderator (Manage Messages)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'integer'
  },
  {
    id: 'slowmode',
    name: 'slowmode',
    aliases: [],
    category: 'moderation',
    description: 'Configure channel slowmode delay in seconds (0 disables).',
    usage: '$slowmode <seconds> | /mod slowmode',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'integer'
  },
  {
    id: 'lock',
    name: 'lock',
    aliases: [],
    category: 'moderation',
    description: 'Lock a text channel for @everyone and record an audit case.',
    usage: '$lock [#channel] | /mod lock',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'unlock',
    name: 'unlock',
    aliases: [],
    category: 'moderation',
    description: 'Unlock a text channel for @everyone.',
    usage: '$unlock [#channel] | /mod unlock',
    permissionSummary: 'Moderator (Manage Channels)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'warn',
    name: 'warn',
    aliases: [],
    category: 'moderation',
    description: 'Issue a persistent warning to a member and log to mod-logs.',
    usage: '$warn @user <reason> | /mod warn',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'warnings',
    name: 'warnings',
    aliases: ['warns'],
    category: 'moderation',
    description: 'View active persistent warnings for a member.',
    usage: '$warnings @user | /mod warnings',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'clearwarnings',
    name: 'clearwarnings',
    aliases: ['clearwarns'],
    category: 'moderation',
    description: 'Clear active warnings for a member.',
    usage: '$clearwarnings @user | /mod clearwarnings',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'timeout',
    name: 'timeout',
    aliases: ['mute'],
    category: 'moderation',
    description: 'Temporarily timeout a member (e.g. 10m, 2h, 1d).',
    usage: '$timeout @user <duration> [reason] | /mod timeout',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'stfu',
    name: 'stfu',
    aliases: [],
    category: 'moderation',
    description: 'Issue a timeout to a member (max 28 days, default 24 hours).',
    usage: '$stfu @user [duration] [reason]',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'bhadmeinja',
    name: 'bhadmeinja',
    aliases: ['bhad_mein_ja'],
    category: 'moderation',
    description: 'Playful moderation action issuing a 1-hour timeout.',
    usage: '$bhadmeinja @user',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'untimeout',
    name: 'untimeout',
    aliases: ['unmute'],
    category: 'moderation',
    description: 'Remove an active Discord timeout from a member.',
    usage: '$untimeout @user [reason] | /mod untimeout',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'kick',
    name: 'kick',
    aliases: [],
    category: 'moderation',
    description: 'Kick a member from the server with role-hierarchy & owner protections.',
    usage: '$kick @user [reason] | /mod kick',
    permissionSummary: 'Moderator (Kick Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'ban',
    name: 'ban',
    aliases: [],
    category: 'moderation',
    description: 'Ban a user from the server and record a moderation case.',
    usage: '$ban @user [reason] | /mod ban',
    permissionSummary: 'Moderator (Ban Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'unban',
    name: 'unban',
    aliases: [],
    category: 'moderation',
    description: 'Unban a previously banned user ID.',
    usage: '$unban <userID> [reason] | /mod unban',
    permissionSummary: 'Moderator (Ban Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'modlogs',
    name: 'modlogs',
    aliases: [],
    category: 'moderation',
    description: 'View moderation case history for a user or server.',
    usage: '$modlogs [@user] | /mod modlogs',
    permissionSummary: 'Moderator (Moderate Members)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'role',
    name: 'role',
    aliases: [],
    category: 'moderation',
    description: 'Assign or remove a role from a member with hierarchy validation.',
    usage: '$role <add|remove> @user @role | /mod role_add',
    permissionSummary: 'Moderator (Manage Roles)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: ['add', 'remove']
  },

  // ── Fun & Social ──────────────────────────────────────────────────────────
  {
    id: 'ship',
    name: 'ship',
    aliases: [],
    category: 'fun',
    description: 'Calculate playful compatibility between two members.',
    usage: '$ship @user [@user2] | /fun ship',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'roast',
    name: 'roast',
    aliases: [],
    category: 'fun',
    description: 'Send safe, lighthearted banter toward a member.',
    usage: '$roast [@user] | /fun roast',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'rate',
    name: 'rate',
    aliases: [],
    category: 'fun',
    description: 'Rate a member or topic on a 0–100 scale.',
    usage: '$rate <@user|text> | /fun rate',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  {
    id: 'vibecheck',
    name: 'vibecheck',
    aliases: [],
    category: 'fun',
    description: 'Inspect a member’s current vibe & clarity score.',
    usage: '$vibecheck [@user] | /fun vibecheck',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'truth',
    name: 'truth',
    aliases: [],
    category: 'fun',
    description: 'Draw an interactive Truth prompt card.',
    usage: '$truth | /fun truth',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'dare',
    name: 'dare',
    aliases: [],
    category: 'fun',
    description: 'Draw a safe, friendly interactive Dare prompt card.',
    usage: '$dare | /fun dare',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'truthdare',
    name: 'truthdare',
    aliases: ['td'],
    category: 'fun',
    description: 'Start an interactive Truth or Dare prompt card.',
    usage: '$truthdare | $td | /fun truthdare',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'wouldyourather',
    name: 'wouldyourather',
    aliases: ['wyr'],
    category: 'fun',
    description: 'Launch an interactive two-option Would You Rather vote.',
    usage: '$wouldyourather | $wyr | /fun wouldyourather',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'meme',
    name: 'meme',
    aliases: [],
    category: 'fun',
    description: 'Browse curated community memes with an interactive Next Meme button.',
    usage: '$meme | /fun meme',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'confess',
    name: 'confess',
    aliases: [],
    category: 'fun',
    description: 'Post a confession without showing your public identity (moderated & reportable).',
    usage: '$confess <message> | /fun confess',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Server Utilities ──────────────────────────────────────────────────────
  {
    id: 'afk',
    name: 'afk',
    aliases: [],
    category: 'utilities',
    description: 'Set an AFK reason that clears automatically when you speak again.',
    usage: '$afk [reason] | /afk | afk',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'snipe',
    name: 'snipe',
    aliases: [],
    category: 'utilities',
    description: 'View the most recent deleted message in this channel (secret-redacted, 15m TTL).',
    usage: '$snipe | /snipe | snipe',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'editsnipe',
    name: 'editsnipe',
    aliases: [],
    category: 'utilities',
    description: 'View the before/after content of the most recently edited message.',
    usage: '$editsnipe | /editsnipe | editsnipe',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'firstmessage',
    name: 'firstmessage',
    aliases: ['firstmsg'],
    category: 'utilities',
    description: 'Fetch and link the very first message sent in a text channel.',
    usage: '$firstmessage [#channel] | /firstmessage | firstmessage',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'serverstats',
    name: 'serverstats',
    aliases: [],
    category: 'utilities',
    description: 'Show live server counts, boosts, mod cases, and XP activity.',
    usage: '$serverstats | /serverstats | serverstats',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'giveaway',
    name: 'giveaway',
    aliases: ['gw'],
    category: 'utilities',
    description: 'Start, end, or reroll persistent SQLite giveaways with interactive entry.',
    usage: '$giveaway <start|end|reroll> | /giveaway',
    permissionSummary: 'Manage Server / Manage Events',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: ['start', 'end', 'reroll']
  },

  // ── Leveling & XP ─────────────────────────────────────────────────────────
  {
    id: 'rank',
    name: 'rank',
    aliases: ['level'],
    category: 'leveling',
    description: 'Inspect your or another member’s level, XP progress bar, and server rank.',
    usage: '$rank [@user] · $level [@user] | /rank view | rank [@user]',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'top',
    name: 'top',
    aliases: ['xpleaderboard'],
    category: 'leveling',
    description: 'Display top XP and reputation earners in this server.',
    usage: '$top · $leaderboard xp | /rank top | top',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'none'
  },
  {
    id: 'rep',
    name: 'rep',
    aliases: ['reputation'],
    category: 'leveling',
    description: 'Award +1 reputation point (24h cooldown) or inspect reputation score.',
    usage: '$rep @user [note] · $reputation [@user] | /rep | rep @user',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },

  // ── Automation (Welcome, Goodbye, Reaction Roles, AutoMod, Server Logs) ───
  {
    id: 'owner',
    name: 'owner',
    aliases: [],
    category: 'owner',
    description: 'Bot Owner Control Center (security, access, diagnostics, maintenance).',
    usage: '$owner <security|access|diagnostics|maintenance|noprefix|restart>',
    permissionSummary: 'Bot Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'serverlogs',
    name: 'serverlogs',
    aliases: ['serverconfig'],
    category: 'automation',
    description: 'Auto-configure TEAA~ SERVER LOGS category and 22 private logging channels in Discord chat.',
    usage: '$serverlogs setup | /serverlogs',
    permissionSummary: 'Server Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'welcome',
    name: 'welcome',
    aliases: [],
    category: 'automation',
    description: 'Configure, preview, or disable member welcome cards and welcome GIFs.',
    usage: '$welcome <setup #ch [msg]|gif <url|on|off|clear>|test|disable> | /welcome',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'goodbye',
    name: 'goodbye',
    aliases: [],
    category: 'automation',
    description: 'Configure, preview, or disable member farewell cards.',
    usage: '$goodbye <setup #ch [msg]|test|disable> | /goodbye',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'reactionrole',
    name: 'reactionrole',
    aliases: ['rr'],
    category: 'automation',
    description: 'Create and manage interactive button-based self-assignable role panels.',
    usage: '$reactionrole <create|add|remove|delete|list> | /reactionrole',
    permissionSummary: 'Manage Roles',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'automod',
    name: 'automod',
    aliases: [],
    category: 'automation',
    description: 'Configure anti-spam, duplicate filter, mention limit, invite blocking & whitelists.',
    usage: '$automod <status|enable|disable|setup|rule|test|logs|config|whitelist> | /automod',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },

  // ── Configuration ─────────────────────────────────────────────────────────
  {
    id: 'prefix',
    name: 'prefix',
    aliases: [],
    category: 'configuration',
    description: 'View, change, or reset the server’s custom command prefix.',
    usage: '$prefix [set <p>|reset|show] | /settings prefix',
    permissionSummary: 'Manage Server or Teaa~ Owner',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'alias',
    name: 'alias',
    aliases: [],
    category: 'configuration',
    description: 'Create, delete, or list server-specific custom command aliases.',
    usage: '$alias <create|delete|list> | /alias',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'config',
    name: 'config',
    aliases: [],
    category: 'configuration',
    description: 'Inspect and configure logs, confessions, leveling, welcome, automod, and Temp VCs.',
    usage: '$config [logs|confession|leveling|welcome|automod|tempvc] | /config',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'suggest',
    name: 'suggest',
    aliases: ['suggestion'],
    category: 'general',
    description: 'Submit server suggestions, vote, and manage staff review status.',
    usage: '$suggest <text|setup|approve|reject|implement|consider|stats|settings>',
    permissionSummary: 'Everyone (submit) / Manage Server (review)',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'roles',
    name: 'roles',
    aliases: ['rolepanel'],
    category: 'configuration',
    description: 'Create and manage interactive button/select role panels.',
    usage: '$roles <setup|panel|create|edit|delete|list|refresh>',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'logs',
    name: 'logs',
    aliases: [],
    category: 'configuration',
    description: 'Configure advanced server event logging across 21 event categories.',
    usage: '$logs <setup|channel|enable|disable|settings|test>',
    permissionSummary: 'Manage Server',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'ghostping',
    name: 'ghostping',
    aliases: ['gping'],
    category: 'fun',
    description: 'Send a single harmless simulated ghost notification for a mentioned user.',
    usage: '$ghostping <@user> | $ghostping stop',
    permissionSummary: 'Everyone',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'target_or_none'
  },
  {
    id: 'botprofile',
    name: 'botprofile',
    aliases: [],
    category: 'access',
    description: 'Customize Teaa~ bot avatar (owner-only).',
    usage: '$botprofile <avatar> <https://...>',
    permissionSummary: 'Bot Owner',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'addadmin',
    name: 'addadmin',
    aliases: [],
    category: 'access',
    description: 'Register a Discord user as a bot administrator (owner-only).',
    usage: '$addadmin @user [note]',
    permissionSummary: 'Bot Owner',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'removeadmin',
    name: 'removeadmin',
    aliases: [],
    category: 'access',
    description: 'Remove a Discord user from bot administrators (owner-only).',
    usage: '$removeadmin @user',
    permissionSummary: 'Bot Owner',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'adminlist',
    name: 'adminlist',
    aliases: ['admins'],
    category: 'access',
    description: 'List all registered Teaa~ bot administrators (owner-only).',
    usage: '$adminlist',
    permissionSummary: 'Bot Owner',
    modes: { slash: false, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'nick',
    name: 'nick',
    aliases: ['nickname'],
    category: 'moderation',
    description: 'Change a member server nickname.',
    usage: '$nick @user <NewNickname>',
    permissionSummary: 'Manage Nicknames',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  {
    id: 'nickreset',
    name: 'nickreset',
    aliases: ['resetnick', 'resetnickname'],
    category: 'moderation',
    description: 'Reset a member server nickname back to default username.',
    usage: '$nickreset @user',
    permissionSummary: 'Manage Nicknames',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  ...([
    'slap', 'hug', 'pat', 'kiss', 'poke', 'cuddle', 'highfive', 'bite', 'bonk', 'dance',
    'cry', 'laugh', 'smug', 'wave', 'kill', 'happy', 'sad', 'angry', 'blush', 'smile',
    'wink', 'pout', 'panic', 'confused', 'facepalm', 'sleep', 'shrug', 'clap', 'cheer', 'thumbsup'
  ] as const).map((name) => ({
    id: name,
    name,
    aliases: [],
    category: 'fun' as const,
    description: `Send an animated ${name} reaction GIF.`,
    usage: `$${name} [@user]`,
    permissionSummary: 'Everyone',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden' as const
  }))
];

const PARENT_PREFIX_DISPATCHERS: Record<string, CommandDefinition> = {
  game: {
    id: 'game',
    name: 'game',
    aliases: [],
    category: 'games',
    description: 'Launch interactive Teaa~ Discord games.',
    usage: '$game <name> | /game',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: [
      'tictactoe', 'ttt', 'rps', 'connect4', 'c4', 'guess', 'trivia', 'hangman',
      'wordchain', 'coinflip', 'cf', 'dice', 'roll'
    ]
  },
  settings: {
    id: 'settings',
    name: 'settings',
    aliases: [],
    category: 'access',
    description: 'Configure server-specific Teaa~ options such as custom prefix.',
    usage: '$settings prefix <show|set|reset> | /settings prefix',
    permissionSummary: 'Manage Server or Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  noprefix: {
    id: 'noprefix',
    name: 'noprefix',
    aliases: [],
    category: 'access',
    description: 'Manage owner-approved no-prefix access.',
    usage: '$noprefix <add|remove|grant|revoke|list|check> | /noprefix | noprefix list',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: ['list']
  },
  access: {
    id: 'access',
    name: 'access',
    aliases: [],
    category: 'access',
    description: 'Manage owner-approved Teaa~ user access.',
    usage: '$access <list|add|remove|check> | /access',
    permissionSummary: 'Teaa~ Owner',
    modes: { slash: true, prefix: true, noPrefix: false },
    noPrefixArgMode: 'forbidden'
  },
  token: {
    id: 'token',
    name: 'token',
    aliases: [],
    category: 'tokens',
    description: 'Open Token Shop, inspect history/prices, or manage owner token config.',
    usage: '$token <shop|history|prices|stats|grant|remove|set|price|config|inspect|revoke>',
    permissionSummary: 'Everyone / Teaa~ Owner Admin',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: [
      'shop', 'history', 'prices', 'send', 'refund', 'stats', 'grant', 'remove', 'set', 'price',
      'config', 'inspect', 'revoke', 'grant_lifetime'
    ]
  },
  pay: {
    id: 'pay',
    name: 'pay',
    aliases: [],
    category: 'tokens',
    description: 'Send tokens from your wallet to another server member.',
    usage: '$pay @user <amount> [reason] | /token send',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: false, prefix: true, noPrefix: true },
    noPrefixArgMode: 'target_required'
  },
  notifications: {
    id: 'notifications',
    name: 'notifications',
    aliases: ['notif', 'notifs'],
    category: 'general',
    description: 'View or toggle optional economy, community, and reaction-role DM notifications.',
    usage: '$notifications [settings|on|off|economy on|community on|roles on] | /notifications',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: ['settings', 'status', 'show', 'on', 'off', 'economy', 'community', 'roles']
  },
  mod: {
    id: 'mod',
    name: 'mod',
    aliases: [],
    category: 'moderation',
    description: 'Execute moderation commands under the unified Teaa~ mod engine.',
    usage: '$mod <purge|slowmode|lock|unlock|warn|warnings|clearwarnings|timeout|untimeout|kick|ban|unban|modlogs|role>',
    permissionSummary: 'Server Moderators',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: [
      'purge', 'slowmode', 'lock', 'unlock', 'warn', 'warnings', 'clearwarnings',
      'timeout', 'untimeout', 'kick', 'ban', 'unban', 'modlogs', 'role', 'role_add', 'role_remove'
    ]
  },
  fun: {
    id: 'fun',
    name: 'fun',
    aliases: [],
    category: 'fun',
    description: 'Social & fun commands (ship, roast, rate, vibecheck, truth, dare, wyr, meme, confess).',
    usage: '$fun <subcommand> | /fun <subcommand>',
    permissionSummary: 'Everyone (Public)',
    modes: { slash: true, prefix: true, noPrefix: true },
    noPrefixArgMode: 'subcommand',
    noPrefixEnumValues: [
      'ship', 'roast', 'rate', 'vibecheck', 'truth', 'dare', 'wouldyourather', 'wyr', 'meme', 'confess'
    ]
  }
};

export function getCommandsByCategory(category: CommandCategory): CommandDefinition[] {
  return COMMAND_REGISTRY.filter((entry) => entry.category === category);
}

/**
 * Resolves a command trigger token (`$p` -> `p`, `$vc` -> `vc`, or bare `stop`) against the shared command registry.
 * Used identically by prefix mode and no-prefix mode.
 */
export function resolveTextCommandDefinition(token: string): CommandDefinition | null {
  const normalized = token.trim().toLowerCase();
  if (!normalized) return null;

  if (normalized in PARENT_PREFIX_DISPATCHERS) {
    return PARENT_PREFIX_DISPATCHERS[normalized]!;
  }

  for (const entry of COMMAND_REGISTRY) {
    if (!entry.modes.prefix && !entry.modes.noPrefix) continue;
    if (entry.name === normalized || entry.aliases.includes(normalized)) {
      return entry;
    }
  }
  return null;
}

export interface RegisteredSlashOperation {
  key: string;
  topLevel: string;
  group?: string;
  subcommand?: string;
  prefixExample: string;
}

interface SlashOptionLike {
  type?: number;
  name?: string;
  options?: SlashOptionLike[];
}

interface SlashJsonLike {
  name: string;
  options?: SlashOptionLike[];
}

const SLASH_SUBCOMMAND_TYPE = 1;
const SLASH_SUBCOMMAND_GROUP_TYPE = 2;

const SLASH_PREFIX_EXAMPLES: Record<string, string> = {
  join: '$join',
  play: '$play after hours',
  pause: '$pause',
  resume: '$resume',
  skip: '$skip',
  previous: '$previous',
  stop: '$stop',
  queue: '$queue',
  volume: '$volume 80',
  shuffle: '$shuffle',
  loop: '$loop track',
  autoplay: '$autoplay on',
  remove: '$remove 2',
  clear: '$clear',
  nowplaying: '$nowplaying',
  leave: '$leave',
  disconnect: '$disconnect',
  ping: '$ping',
  status: '$status',
  help: '$help',
  about: '$about',
  uptime: '$uptime',
  invite: '$invite',
  support: '$support',
  avatar: '$avatar @user',
  banner: '$banner @user',
  userinfo: '$userinfo @user',
  serverinfo: '$serverinfo',
  botinfo: '$botinfo',
  poll: '$poll Question | Option 1 | Option 2',
  remindme: '$remindme 10m Take a break',
  'vc info': '$vc info',
  'vc members': '$vc members',
  'vc limit': '$vc limit 10',
  'vc bitrate': '$vc bitrate 96000',
  'vc lock': '$vc lock',
  'vc unlock': '$vc unlock',
  'vc hide': '$vc hide',
  'vc unhide': '$vc unhide',
  'vc rename': '$vc rename Music Room',
  'vc kick': '$vc kick @user',
  'vc ban': '$vc ban @user',
  'vc unban': '$vc unban @user',
  'vc bans': '$vc bans',
  'vc disconnect': '$vc disconnect',
  'vc move': '$vc move @user',
  'vc mute': '$vc mute @user',
  'vc unmute': '$vc unmute @user',
  'vc deafen': '$vc deafen @user',
  'vc undeafen': '$vc undeafen @user',
  'game tictactoe': '$game tictactoe @user',
  'game rps': '$game rps',
  'game connect4': '$game connect4 @user',
  'game guess': '$game guess',
  'game trivia': '$game trivia',
  'game hangman': '$game hangman',
  'game wordchain': '$game wordchain',
  'game coinflip': '$game coinflip heads',
  'game dice': '$game dice 2d6',
  'settings prefix show': '$settings prefix show',
  'settings prefix set': '$settings prefix set !',
  'settings prefix reset': '$settings prefix reset',
  'noprefix grant': '$noprefix grant @user',
  'noprefix add': '$noprefix add @user',
  'noprefix revoke': '$noprefix revoke @user',
  'noprefix remove': '$noprefix remove @user',
  'noprefix list': '$noprefix list',
  'noprefix check': '$noprefix check @user',
  'access list': '$access list',
  'access add': '$access add @user',
  'access remove': '$access remove @user',
  'access check': '$access check @user',
  membercount: '$membercount',
  roleinfo: '$roleinfo @role',
  channelinfo: '$channelinfo #general',
  emojiinfo: '$emojiinfo :anu:',
  timestamp: '$timestamp now',
  choose: '$choose After Hours | Dawn FM',
  '8ball': '$8ball Will today be great?',
  calculator: '$calculator (10 + 5) * 2',
  say: '$say Hello everyone!',
  dm: '$dm @user Hello there',
  favourite: '$favourite',
  history: '$history',
  'playlist list': '$playlist list',
  'playlist create': '$playlist create Late Night',
  'playlist save': '$playlist save Late Night',
  'playlist load': '$playlist load Late Night',
  'playlist view': '$playlist view Late Night',
  'playlist delete': '$playlist delete Late Night',
  wallet: '$wallet',
  daily: '$daily',
  rewards: '$rewards',
  leaderboard: '$leaderboard',
  claim: '$claim 1m',
  'token shop': '$token shop',
  'token history': '$token history',
  'token prices': '$token prices',
  'token stats': '$token stats',
  'token grant': '$token grant @user 250',
  'token remove': '$token remove @user 50',
  'token set': '$token set @user 500',
  'token price': '$token price 1m 500',
  'token config': '$token config daily 120',
  'token inspect': '$token inspect @user',
  'token revoke': '$token revoke @user',
  'token grant_lifetime': '$token grant @user lifetime',
  'token send': '$token send @user 50 Thanks',
  'token refund': '$token refund @user 100 Shop reversal',
  notifications: '$notifications settings',
  'vc create': '$vc create Chill Room',
  'vc claim': '$vc claim',
  'vc permit': '$vc permit @user',
  'vc reject': '$vc reject @user',
  'vc transfer': '$vc transfer @user',
  'mod purge': '$purge 10',
  'mod slowmode': '$slowmode 5',
  'mod lock': '$lock',
  'mod unlock': '$unlock',
  'mod warn': '$warn @user Spamming',
  'mod warnings': '$warnings @user',
  'mod clearwarnings': '$clearwarnings @user',
  'mod timeout': '$timeout @user 10m Spam',
  'mod untimeout': '$untimeout @user',
  'mod kick': '$kick @user Rule violation',
  'mod ban': '$ban @user Severe abuse',
  'mod unban': '$unban 123456789012345678',
  'mod modlogs': '$modlogs @user',
  'mod role_add': '$role add @user @role',
  'mod role_remove': '$role remove @user @role',
  'fun ship': '$ship @user @user2',
  'fun roast': '$roast @user',
  'fun rate': '$rate Teaa~',
  'fun vibecheck': '$vibecheck @user',
  'fun truth': '$truth',
  'fun dare': '$dare',
  'fun truthdare': '$truthdare',
  'fun wouldyourather': '$wouldyourather',
  'fun meme': '$meme',
  'fun confess': '$confess Late night music hits different',
  afk: '$afk Studying for exams',
  snipe: '$snipe',
  editsnipe: '$editsnipe',
  firstmessage: '$firstmessage',
  serverstats: '$serverstats',
  'giveaway start': '$giveaway start 1h 1 Teaa~ Nitro',
  'giveaway end': '$giveaway end abcd1234',
  'giveaway reroll': '$giveaway reroll abcd1234',
  'rank view': '$rank @user',
  'rank top': '$top',
  rep: '$rep @user Helpful host',
  'welcome setup': '$welcome setup #welcome Welcome {user}!',
  'welcome gif': '$welcome gif https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
  'welcome test': '$welcome test',
  'welcome disable': '$welcome disable',
  'serverlogs setup': '$serverlogs setup',
  'goodbye setup': '$goodbye setup #goodbye Goodbye {username}!',
  'goodbye test': '$goodbye test',
  'goodbye disable': '$goodbye disable',
  'reactionrole create': '$reactionrole create Roles | Pick your roles',
  'reactionrole add': '$reactionrole add panel1 @role Member',
  'reactionrole remove': '$reactionrole remove panel1 @role',
  'reactionrole delete': '$reactionrole delete panel1',
  'reactionrole list': '$reactionrole list',
  'automod status': '$automod status',
  'automod enable': '$automod enable',
  'automod disable': '$automod disable',
  'automod config': '$automod config invites on',
  'automod whitelist': '$automod whitelist list',
  'nick': '$nick @user NewNickname',
  'nickreset': '$nickreset @user',
  'eq': '$eq studio',
  'alias create': '$alias create np2 nowplaying',
  'alias delete': '$alias delete np2',
  'alias list': '$alias list',
  'config overview': '$config',
  'config logs': '$config logs #mod-logs',
  'config confession': '$config confession #confessions',
  'config leveling': '$config leveling on',
  'config tempvc': '$config tempvc off',
  'config sticky': '$config sticky on'
};

export function buildPrefixExampleForSlashOperation(key: string, prefix = '$'): string | null {
  const template = SLASH_PREFIX_EXAMPLES[key];
  if (!template) return null;
  return `${prefix}${template.slice(1)}`;
}

/**
 * Enumerates every executable slash operation (leaf command, subcommand, or group subcommand)
 * from raw Discord SlashCommand JSON payloads, paired with its canonical prefix example.
 */
export function listRegisteredSlashOperations(
  slashPayloads: readonly SlashJsonLike[],
  prefix = '$'
): RegisteredSlashOperation[] {
  const operations: RegisteredSlashOperation[] = [];

  for (const cmd of slashPayloads) {
    const opts = cmd.options ?? [];
    const subEntries = opts.filter(
      (opt) => opt.type === SLASH_SUBCOMMAND_TYPE || opt.type === SLASH_SUBCOMMAND_GROUP_TYPE
    );

    if (subEntries.length === 0) {
      operations.push({
        key: cmd.name,
        topLevel: cmd.name,
        prefixExample: buildPrefixExampleForSlashOperation(cmd.name, prefix) ?? ''
      });
      continue;
    }

    for (const entry of subEntries) {
      if (entry.type === SLASH_SUBCOMMAND_TYPE && entry.name) {
        const key = `${cmd.name} ${entry.name}`;
        operations.push({
          key,
          topLevel: cmd.name,
          subcommand: entry.name,
          prefixExample: buildPrefixExampleForSlashOperation(key, prefix) ?? ''
        });
      } else if (entry.type === SLASH_SUBCOMMAND_GROUP_TYPE && entry.name) {
        const nestedSubs = (entry.options ?? []).filter((o) => o.type === SLASH_SUBCOMMAND_TYPE);
        for (const nested of nestedSubs) {
          if (!nested.name) continue;
          const key = `${cmd.name} ${entry.name} ${nested.name}`;
          operations.push({
            key,
            topLevel: cmd.name,
            group: entry.name,
            subcommand: nested.name,
            prefixExample: buildPrefixExampleForSlashOperation(key, prefix) ?? ''
          });
        }
      }
    }
  }

  return operations;
}

/**
 * Verifies every slash operation maps to an active prefix dispatcher and valid parsed command.
 * Returns any slash operations missing a prefix mapping or parser resolution.
 */
export function findMissingSlashToPrefixMappings(
  slashPayloads: readonly SlashJsonLike[],
  parseFn: (example: string, prefix: string) => { command: string; mode: string } | null
): RegisteredSlashOperation[] {
  const operations = listRegisteredSlashOperations(slashPayloads, '$');
  const missing: RegisteredSlashOperation[] = [];

  for (const op of operations) {
    if (!op.prefixExample) {
      missing.push(op);
      continue;
    }
    const parsed = parseFn(op.prefixExample, '$');
    const resolved = resolveTextCommandDefinition(op.topLevel);
    if (!parsed || parsed.mode !== 'prefix' || !resolved || !resolved.modes.prefix) {
      missing.push(op);
    }
  }

  return missing;
}
