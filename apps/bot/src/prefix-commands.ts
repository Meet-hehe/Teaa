import {
  EmbedBuilder,
  type ActionRowBuilder,
  type AttachmentBuilder,
  type Guild,
  type MessageActionRowComponentBuilder
} from 'discord.js';
import { evaluatePlaybackPermission, nextRepeatMode, parseEqPreset } from '@sonora/music-core';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage, type PlaybackCommand, type PlaybackSessionState, type RepeatMode, type SonoraConfig } from '@sonora/shared';
import { resolveTextCommandDefinition } from './command-registry.js';
import { authorizeControlInteraction } from './controls.js';
import {
  createDefaultCommunityPrefixRepo,
  handleCommunityPrefixCommand,
  type CommunityPrefixRepo
} from './community/prefix-community-handlers.js';
import {
  buildGifReactionEmbed,
  GIF_REACTION_COMMANDS,
  type GifReactionCommand
} from './community/gif-reactions.js';

const FALLBACK_COMMUNITY_REPO = createDefaultCommunityPrefixRepo();
import {
  buildErrorEmbed,
  buildHelpEmbed,
  buildNowPlayingComponents,
  buildNowPlayingEmbed,
  buildPingEmbed,
  buildQueueComponents,
  buildQueueEmbed,
  buildQueuedTrackEmbed,
  computeEstimatedWaitMs,
  resolveBannerPresentation,
  type EmbedBrandContext,
  type QueuedConfirmationInfo
} from './embeds.js';

export type PrefixCommandName =
  | 'join'
  | 'p'
  | 'play'
  | 'pause'
  | 'resume'
  | 'skip'
  | 's'
  | 'previous'
  | 'prev'
  | 'stop'
  | 'leave'
  | 'disconnect'
  | 'dc'
  | 'queue'
  | 'q'
  | 'nowplaying'
  | 'np'
  | 'volume'
  | 'vol'
  | 'shuffle'
  | 'loop'
  | 'repeat'
  | 'autoplay'
  | 'eq'
  | 'filter'
  | 'equalizer'
  | 'remove'
  | 'rm'
  | 'clear'
  | 'help'
  | 'h'
  | 'commands'
  | 'ping'
  | 'status'
  | 'about'
  | 'uptime'
  | 'invite'
  | 'support'
  | 'avatar'
  | 'av'
  | 'banner'
  | 'userinfo'
  | 'ui'
  | 'serverinfo'
  | 'si'
  | 'botinfo'
  | 'bi'
  | 'membercount'
  | 'mc'
  | 'roleinfo'
  | 'ri'
  | 'channelinfo'
  | 'ci'
  | 'emojiinfo'
  | 'ei'
  | 'poll'
  | 'remindme'
  | 'remind'
  | 'timestamp'
  | 'ts'
  | 'choose'
  | '8ball'
  | 'calculator'
  | 'calc'
  | 'say'
  | 'dm'
  | 'roll'
  | 'coinflip'
  | 'cf'
  | 'favourite'
  | 'fav'
  | 'history'
  | 'recent'
  | 'playlist'
  | 'pl'
  | 'wallet'
  | 'balance'
  | 'bal'
  | 'tokens'
  | 'daily'
  | 'rewards'
  | 'leaderboard'
  | 'lb'
  | 'claim'
  | 'token'
  | 'vc'
  | 'game'
  | 'settings'
  | 'access'
  | 'noprefix'
  | 'mod'
  | 'purge'
  | 'clearmsgs'
  | 'slowmode'
  | 'lock'
  | 'unlock'
  | 'warn'
  | 'warnings'
  | 'warns'
  | 'clearwarnings'
  | 'clearwarns'
  | 'timeout'
  | 'mute'
  | 'untimeout'
  | 'unmute'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'modlogs'
  | 'role'
  | 'fun'
  | 'ship'
  | 'roast'
  | 'rate'
  | 'vibecheck'
  | 'truth'
  | 'dare'
  | 'truthdare'
  | 'td'
  | 'wouldyourather'
  | 'wyr'
  | 'meme'
  | 'confess'
  | 'afk'
  | 'snipe'
  | 'editsnipe'
  | 'firstmessage'
  | 'firstmsg'
  | 'serverstats'
  | 'giveaway'
  | 'gw'
  | 'rank'
  | 'level'
  | 'top'
  | 'xpleaderboard'
  | 'rep'
  | 'reputation'
  | 'welcome'
  | 'goodbye'
  | 'reactionrole'
  | 'rr'
  | 'automod'
  | 'prefix'
  | 'alias'
  | 'config'
  | 'notifications'
  | 'addadmin'
  | 'removeadmin'
  | 'adminlist'
  | 'admins'
  | 'nick'
  | 'nickreset';

const MUTATING_COMMANDS = new Set<string>([
  'play',
  'pause',
  'resume',
  'skip',
  'previous',
  'stop',
  'leave',
  'volume',
  'shuffle',
  'loop',
  'autoplay',
  'remove',
  'clear'
]);

const NON_SESSION_REQUIRED_COMMANDS = new Set<string>([
  'help',
  'ping',
  'status',
  'about',
  'uptime',
  'invite',
  'support',
  'avatar',
  'banner',
  'userinfo',
  'serverinfo',
  'botinfo',
  'membercount',
  'roleinfo',
  'channelinfo',
  'emojiinfo',
  'poll',
  'remindme',
  'timestamp',
  'choose',
  '8ball',
  'calculator',
  'say',
  'dm',
  'roll',
  'coinflip',
  'favourite',
  'history',
  'playlist',
  'wallet',
  'daily',
  'rewards',
  'leaderboard',
  'claim',
  'token',
  'pay',
  'notifications',
  'game',
  'settings',
  'access',
  'noprefix',
  'owner',
  'serverlogs',
  'serverconfig',
  'serversecurity',
  'serverautomod',
  'serveranalytics',
  'serveraccess',
  'addadmin',
  'removeadmin',
  'adminlist',
  'admins',
  'nick',
  'nickreset',
  'mod',
  'purge',
  'suggest',
  'roles',
  'logs',
  'ghostping',
  'gping',
  'botprofile',
  ...GIF_REACTION_COMMANDS,
  'slowmode',
  'lock',
  'unlock',
  'warn',
  'warnings',
  'clearwarnings',
  'timeout',
  'untimeout',
  'stfu',
  'bhadmeinja',
  'bhad_mein_ja',
  'kick',
  'ban',
  'unban',
  'modlogs',
  'role',
  'fun',
  'ship',
  'roast',
  'rate',
  'vibecheck',
  'truth',
  'dare',
  'truthdare',
  'td',
  'wouldyourather',
  'wyr',
  'meme',
  'confess',
  'afk',
  'snipe',
  'editsnipe',
  'firstmessage',
  'serverstats',
  'giveaway',
  'rank',
  'top',
  'rep',
  'welcome',
  'goodbye',
  'reactionrole',
  'automod',
  'prefix',
  'alias',
  'config'
]);

export interface ParsedPrefixCommand {
  command: PrefixCommandName;
  rawArgs: string;
  args: string[];
}

export interface ParsedTextCommand extends ParsedPrefixCommand {
  mode: 'prefix' | 'no_prefix';
  canonicalCommand: string;
}

export function parsePrefixCommand(
  content: string,
  prefix = '$',
  options?: { botUserId?: string }
): ParsedPrefixCommand | null {
  const parsed = parseTextCommand(content, prefix, false, options);
  if (!parsed) return null;
  return {
    command: parsed.command,
    rawArgs: parsed.rawArgs,
    args: parsed.args
  };
}

/**
 * Parses either a guild-prefixed command (or `@SONORA` mention prefix) OR an explicit no-prefix command
 * while strictly rejecting ordinary conversational sentences so arbitrary messages never trigger music searches.
 */
export function parseTextCommand(
  content: string,
  prefix = '$',
  allowNoPrefix = false,
  options?: { botUserId?: string }
): ParsedTextCommand | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  const mentionPrefixes = options?.botUserId
    ? [`<@${options.botUserId}>`, `<@!${options.botUserId}>`]
    : [];
  const matchedPrefix = trimmed.startsWith(prefix)
    ? prefix
    : mentionPrefixes.find((mention) => trimmed.startsWith(mention));

  if (matchedPrefix) {
    const withoutPrefix = trimmed.slice(matchedPrefix.length).trimStart();
    if (!withoutPrefix) return null;

    const match = withoutPrefix.match(/^([a-zA-Z0-9]+)(?:\s+([\s\S]*))?$/);
    if (!match) return null;

    const token = match[1]!.toLowerCase();
    // Require explicit alphabetic character in command trigger so pure numeric prefixes don't misfire
    if (!/[a-z]/.test(token)) return null;
    const def = resolveTextCommandDefinition(token);
    if (!def || !def.modes.prefix) {
      return null;
    }

    const rawArgs = (match[2] ?? '').trim();
    const args = rawArgs ? rawArgs.split(/\s+/) : [];
    return {
      mode: 'prefix',
      command: token as PrefixCommandName,
      canonicalCommand: def.name,
      rawArgs,
      args
    };
  }

  if (!allowNoPrefix) return null;

  // Reject multi-line text in no-prefix mode to avoid interpreting pasted paragraphs as commands.
  if (/[\r\n]/.test(trimmed)) return null;

  const match = trimmed.match(/^([a-zA-Z0-9]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;

  const token = match[1]!.toLowerCase();
  if (!/[a-z]/.test(token)) return null;
  const def = resolveTextCommandDefinition(token);
  if (!def || !def.modes.noPrefix) {
    return null;
  }

  const rawArgs = (match[2] ?? '').trim();
  const args = rawArgs ? rawArgs.split(/\s+/) : [];
  const isMentionOrId = (val: string): boolean =>
    /^<@[!&]?\d{15,22}>$/.test(val) || /^<#\d{15,22}>$/.test(val) || /^\d{15,22}$/.test(val);

  switch (def.noPrefixArgMode) {
    case 'forbidden':
      return null;
    case 'none':
      if (rawArgs.length > 0) return null;
      break;
    case 'integer':
      if (def.name === 'queue' || def.name === 'purge') {
        if (!(args.length === 0 || (args.length === 1 && /^\d+$/.test(args[0]!)))) {
          if (
            !(
              def.name === 'purge' &&
              args.length === 2 &&
              ['bots', 'links', 'embeds'].includes(args[0]!.toLowerCase()) &&
              /^\d+$/.test(args[1]!)
            )
          ) {
            return null;
          }
        }
      } else if (def.name === 'volume') {
        if (!(args.length === 1 && /^-?\d+$/.test(args[0]!))) {
          return null;
        }
      } else if (def.name === 'remove' || def.name === 'slowmode') {
        if (!(args.length === 1 && /^\d+$/.test(args[0]!))) {
          return null;
        }
      }
      break;
    case 'enum':
      if (
        !(
          args.length === 0 ||
          (args.length === 1 && Boolean(def.noPrefixEnumValues?.includes(args[0]!.toLowerCase())))
        )
      ) {
        return null;
      }
      break;
    case 'target_or_none':
      if (!(args.length === 0 || (args.length === 1 && isMentionOrId(args[0]!)))) {
        return null;
      }
      break;
    case 'target_required':
      if (args.length === 0 || !isMentionOrId(args[0]!)) {
        return null;
      }
      break;
    case 'subcommand': {
      const first = args[0]?.toLowerCase();
      if (!first || !def.noPrefixEnumValues?.includes(first)) {
        return null;
      }
      if (def.name === 'vc') {
        if (['info', 'members', 'lock', 'unlock', 'hide', 'unhide', 'disconnect', 'bans', 'claim'].includes(first)) {
          if (!(args.length === 1 || (args.length === 2 && isMentionOrId(args[1]!)))) {
            return null;
          }
        } else if (['kick', 'ban', 'unban', 'move', 'mute', 'unmute', 'deafen', 'undeafen', 'permit', 'reject', 'transfer'].includes(first)) {
          if (!args[1] || !isMentionOrId(args[1]!)) return null;
        } else if (['limit', 'bitrate'].includes(first)) {
          if (args.length !== 2 || !/^\d+$/.test(args[1]!)) return null;
        }
      } else if (def.name === 'game') {
        if (['tictactoe', 'ttt', 'connect4', 'c4'].includes(first)) {
          if (args.length !== 2 || !isMentionOrId(args[1]!)) return null;
        } else if (['rps', 'hangman', 'wordchain'].includes(first)) {
          if (args.length > 2) return null;
        }
      } else if (def.name === 'noprefix') {
        if (args.length !== 1) return null;
      }
      break;
    }
    case 'query':
      if (!rawArgs || rawArgs.length > 600) {
        return null;
      }
      break;
  }

  return {
    mode: 'no_prefix',
    command: token as PrefixCommandName,
    canonicalCommand: def.name,
    rawArgs,
    args
  };
}

export interface PrefixMessagePayload {
  content?: string;
  embeds: EmbedBuilder[];
  components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  files?: AttachmentBuilder[];
}

export interface PrefixCommandContext {
  guild?: Guild;
  userTag?: string;
  channelId?: string;
  content: string;
  authorBot: boolean;
  userId: string;
  username: string;
  avatarUrl: string | null;
  guildId: string | null;
  guildName: string;
  userRoleIds: string[];
  isServerAdmin?: boolean;
  userVoiceChannelId: string | null;
  botVoiceChannelId: string | null;
  reply(payload: PrefixMessagePayload): Promise<unknown>;
}

export interface PrefixPlayOutcome {
  session: PlaybackSessionState;
  bannerText?: string;
  alreadySentNotice?: boolean;
  mode?: 'started' | 'queued';
  queued?: QueuedConfirmationInfo;
}

function resolveQueuedConfirmationFromOutcome(
  sessionBefore: PlaybackSessionState | null,
  outcome: PrefixPlayOutcome
): QueuedConfirmationInfo | null {
  if (outcome.mode === 'started') {
    return null;
  }
  if (outcome.mode === 'queued' && outcome.queued) {
    return outcome.queued;
  }
  const after = outcome.session;
  if (
    sessionBefore?.currentTrack &&
    after.currentTrack &&
    after.queue.length > sessionBefore.queue.length
  ) {
    const queuedTrack = after.queue[after.queue.length - 1]!;
    const position = after.queue.length;
    return {
      track: queuedTrack,
      position,
      queueLength: after.queue.length,
      estimatedWaitMs: computeEstimatedWaitMs(after, position)
    };
  }
  return null;
}

export interface PrefixJoinOutcome {
  channelId: string;
  channelName: string;
  session?: PlaybackSessionState;
}

export interface PrefixCommandBackend {
  communityRepo?: CommunityPrefixRepo;
  getSession(guildId: string, guildName: string): Promise<PlaybackSessionState>;
  sendCommand(
    command: PlaybackCommand,
    actor: {
      userId: string;
      guildId: string;
      guildName: string;
      userRoleIds: string[];
      isServerAdmin?: boolean;
    }
  ): Promise<PlaybackSessionState>;
  joinVoice(ctx: PrefixCommandContext): Promise<PrefixJoinOutcome>;
  playFromQuery(ctx: PrefixCommandContext, rawQuery: string): Promise<PrefixPlayOutcome>;
  handleHelp?(ctx: PrefixCommandContext, rawQuery?: string): Promise<void>;
  handleVc?(ctx: PrefixCommandContext, rawArgs: string, prefix: string): Promise<void>;
  handleGame?(ctx: PrefixCommandContext, rawArgs: string, prefix: string): Promise<void>;
  handleSettings?(ctx: PrefixCommandContext, rawArgs: string, prefix: string): Promise<void>;
  handleAccess?(ctx: PrefixCommandContext, rawArgs: string, prefix: string): Promise<void>;
  handleNoPrefix?(ctx: PrefixCommandContext, rawArgs: string, prefix: string): Promise<void>;
  handleModeration?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleFun?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleUtility?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleLeveling?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleWelcome?(ctx: PrefixCommandContext, command: 'welcome' | 'goodbye', rawArgs: string): Promise<void>;
  handleReactionRole?(ctx: PrefixCommandContext, rawArgs: string): Promise<void>;
  handleAutomod?(ctx: PrefixCommandContext, rawArgs: string): Promise<void>;
  handleOwner?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleServerOwner?(ctx: PrefixCommandContext, command: string, rawArgs: string): Promise<void>;
  handleCustomization?(
    ctx: PrefixCommandContext,
    command: 'prefix' | 'alias' | 'config',
    rawArgs: string,
    prefix: string
  ): Promise<void>;
  handleToken?(
    ctx: PrefixCommandContext,
    command: 'wallet' | 'daily' | 'rewards' | 'leaderboard' | 'claim' | 'token' | 'pay',
    rawArgs: string,
    prefix: string
  ): Promise<void>;
  handleNotifications?(
    ctx: PrefixCommandContext,
    rawArgs: string,
    prefix: string
  ): Promise<void>;
  handleRestart?(ctx: PrefixCommandContext): Promise<void>;
  isRestarting?(): boolean;
  requestRestart?(): Promise<void>;
  isEffectiveOwner?(userId: string): boolean;
  handleLibrary?(
    ctx: PrefixCommandContext,
    command: 'favourite' | 'history' | 'playlist',
    rawArgs: string,
    prefix: string
  ): Promise<void>;
  handleAdmin?(
    ctx: PrefixCommandContext,
    command: 'addadmin' | 'removeadmin' | 'adminlist' | 'admins',
    rawArgs: string
  ): Promise<void>;
  handleExtendedGeneral?(
    ctx: PrefixCommandContext,
    command:
      | 'status'
      | 'about'
      | 'uptime'
      | 'invite'
      | 'support'
      | 'avatar'
      | 'banner'
      | 'userinfo'
      | 'serverinfo'
      | 'botinfo'
      | 'membercount'
      | 'roleinfo'
      | 'channelinfo'
      | 'emojiinfo'
      | 'poll'
      | 'remindme'
      | 'timestamp'
      | 'choose'
      | '8ball'
      | 'calculator'
      | 'say'
      | 'dm'
      | 'permissions'
      | 'servericon'
      | 'serverbanner'
      | 'quote'
      | 'botstats',
    rawArgs: string
  ): Promise<void>;
  onNowPlayingMessageSent?(guildId: string, sentMessage: unknown): void;
  onSessionUpdated?(guildId: string, session: PlaybackSessionState): void;
  getServerPrefix?(guildId: string): string;
  getAllowedUserIds?(guildId: string): string[];
  hasNoPrefixAccess?(guildId: string, userId: string): boolean;
  onNoPrefixDiagnostic?(info: {
    outcome: 'executed' | 'denied_grant' | 'denied_allowlist';
    userId: string;
    guildId: string;
    command: string;
    reason: string;
  }): void;
  getTelemetry(): {
    wsPingMs: number;
    bridgeConnected: boolean;
    lavalinkConnected: boolean;
    lavalinkNodeId: string | null;
    lavalinkPingMs: number | null;
  };
  getDjRoleId?(guildId: string): string | null;
  isGuildDjOnlyPlayback?(guildId: string): boolean;
}

function buildFeedbackEmbed(description: string, brand?: EmbedBrandContext): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0xb9a1d6)
    .setAuthor({ name: `${BRAND_NAME} · Playback`, iconURL: brand?.botAvatarUrl || undefined })
    .setDescription(description);
}

/**
 * Legacy helper preserving prefix-only `$` command execution.
 */
export async function processPrefixCommand(
  ctx: PrefixCommandContext,
  backend: PrefixCommandBackend,
  config: SonoraConfig,
  brand?: EmbedBrandContext
): Promise<boolean> {
  return processTextCommand(ctx, backend, config, brand, { allowNoPrefix: false });
}

/**
 * Parses and executes SONORA `$` prefix commands AND no-prefix commands while enforcing
 * owner/allowlist/voice permissions and sharing the exact same backend PlaybackManager
 * as Discord slash commands and the web dashboard.
 */
export async function processTextCommand(
  ctx: PrefixCommandContext,
  backend: PrefixCommandBackend,
  config: SonoraConfig,
  brand?: EmbedBrandContext,
  options: { allowNoPrefix?: boolean; canUseNoPrefix?: boolean; botUserId?: string } = {}
): Promise<boolean> {
  if (ctx.authorBot) return false;
  const prefix =
    (ctx.guildId && backend.getServerPrefix?.(ctx.guildId)) ||
    config.discord.commandPrefix ||
    '$';
  const parsed = parseTextCommand(ctx.content, prefix, options.allowNoPrefix ?? true, {
    botUserId: options.botUserId
  });
  if (!parsed) return false;

  const canonical = parsed.canonicalCommand;

  if (!ctx.guildId) {
    if (parsed.mode === 'no_prefix') return false;
    await ctx.reply({
      embeds: [
        buildErrorEmbed(
          'Server Required',
          `${BRAND_NAME} commands can only be used inside an approved Discord server.`,
          brand
        )
      ]
    });
    return true;
  }

  // No-prefix mode requires an explicit SQLite/runtime no-prefix grant (or configured owner)
  // and enforces the centralized permission policy while silently ignoring casual chat.
  const effectiveAllowedUserIds =
    backend.getAllowedUserIds?.(ctx.guildId) ?? config.discord.allowedUserIds;
  const djOnlyPlayback =
    MUTATING_COMMANDS.has(canonical) && Boolean(backend.isGuildDjOnlyPlayback?.(ctx.guildId));

  if (parsed.mode === 'no_prefix') {
    const baseAccess = evaluatePlaybackPermission({
      userId: ctx.userId,
      guildId: ctx.guildId,
      userRoleIds: ctx.userRoleIds,
      ownerIds: backend.isEffectiveOwner?.(ctx.userId) ? [ctx.userId, ...config.discord.ownerIds] : config.discord.ownerIds,
      allowedUserIds: effectiveAllowedUserIds,
      allowedGuildIds: config.discord.allowedGuildIds,
      djRoleId: backend.getDjRoleId?.(ctx.guildId) ?? null,
      djOnlyPlayback: false,
      isServerAdmin: Boolean(ctx.isServerAdmin)
    });
    const isConfiguredOwner = backend.isEffectiveOwner?.(ctx.userId) ?? config.discord.ownerIds.includes(ctx.userId);
    const granted =
      isConfiguredOwner ||
      (typeof backend.hasNoPrefixAccess === 'function'
        ? backend.hasNoPrefixAccess(ctx.guildId, ctx.userId)
        : Boolean(options.canUseNoPrefix));
    if (!baseAccess.allowed) {
      backend.onNoPrefixDiagnostic?.({
        outcome: 'denied_allowlist',
        userId: ctx.userId,
        guildId: ctx.guildId,
        command: canonical,
        reason: baseAccess.reason
      });
      return false;
    }
    if (!granted) {
      backend.onNoPrefixDiagnostic?.({
        outcome: 'denied_grant',
        userId: ctx.userId,
        guildId: ctx.guildId,
        command: canonical,
        reason: 'No active no-prefix grant in cache for this user/guild.'
      });
      return false;
    }
    backend.onNoPrefixDiagnostic?.({
      outcome: 'executed',
      userId: ctx.userId,
      guildId: ctx.guildId,
      command: canonical,
      reason: 'Authorized via active no-prefix grant.'
    });
  }

  let session: PlaybackSessionState | null = null;
  if (!NON_SESSION_REQUIRED_COMMANDS.has(canonical)) {
    try {
      session = await backend.getSession(ctx.guildId, ctx.guildName);
    } catch (err) {
      try {
        await ctx.reply({
          embeds: [buildErrorEmbed('Backend Unavailable', sanitizeErrorMessage(err), brand)]
        });
      } catch (replyError) {
        console.warn(
          '[Teaa~ Prefix] Failed to send backend-unavailable reply:',
          replyError instanceof Error ? replyError.message : String(replyError)
        );
      }
      return true;
    }
  }

  const effectiveBotVoiceId =
    ctx.botVoiceChannelId ?? (session?.voice.connected ? session.voice.channelId ?? null : null);

  const auth = authorizeControlInteraction({
    userId: ctx.userId,
    guildId: ctx.guildId,
    expectedGuildId: ctx.guildId,
    userRoleIds: ctx.userRoleIds,
    userVoiceChannelId: ctx.userVoiceChannelId,
    botVoiceChannelId: effectiveBotVoiceId,
    ownerIds: config.discord.ownerIds,
    allowedUserIds: effectiveAllowedUserIds,
    allowedGuildIds: config.discord.allowedGuildIds,
    djRoleId: backend.getDjRoleId?.(ctx.guildId) ?? null,
    djOnlyPlayback,
    isServerAdmin: Boolean(ctx.isServerAdmin),
    requiresActiveVoiceMatch: MUTATING_COMMANDS.has(canonical)
  });

  if (!auth.allowed) {
    await ctx.reply({
      embeds: [buildErrorEmbed('Access Denied', auth.reason, brand)]
    });
    return true;
  }

  const banner = resolveBannerPresentation(config.discord.bannerUrl);
  const actor = {
    userId: ctx.userId,
    guildId: ctx.guildId,
    guildName: ctx.guildName,
    userRoleIds: ctx.userRoleIds,
    isServerAdmin: Boolean(ctx.isServerAdmin)
  };

  const isEffectiveOwnerActor = backend.isEffectiveOwner?.(ctx.userId) ?? config.discord.ownerIds.includes(ctx.userId);

  try {
    if (canonical === 'restart' || canonical === 'reboot' || canonical === 'botrestart') {
      if (!isEffectiveOwnerActor) {
        await ctx.reply({ embeds: [], content: 'Only configured Teaa~ bot owners may execute $restart.' });
        return true;
      }
      if (backend.isRestarting?.()) {
        await ctx.reply({ embeds: [], content: 'A bot restart is already in progress. Please wait…' });
        return true;
      }
      await ctx.reply({ embeds: [], content: 'Restarting Teaa~ bot…' });
      if (backend.handleRestart) {
        await backend.handleRestart(ctx);
      } else if (backend.requestRestart) {
        void backend.requestRestart();
      }
      return true;
    }

    if (canonical === 'eq' || canonical === 'filter' || canonical === 'equalizer') {
      const arg = (parsed.args[0] ?? '').trim().toLowerCase();
      const preset = parseEqPreset(arg);
      if (!preset) {
        await ctx.reply({
          embeds: [],
          content: 'Usage: `$eq studio` | `$eq bass` | `$eq vocal` | `$eq treble` | `$eq flat`'
        });
        return true;
      }

      const updated = await backend.sendCommand({ action: 'eq', preset }, actor);
      const nameCap = preset.charAt(0).toUpperCase() + preset.slice(1);
      await ctx.reply({
        embeds: [],
        content: `Equalizer preset set to **${nameCap}** (${preset === 'studio' || preset === 'flat' ? 'Neutral 0 dB' : 'Calibrated Studio Filter'}).`
      });
      return true;
    }

    if (canonical === 'botprofile') {
      if (!isEffectiveOwnerActor) {
        await ctx.reply({ embeds: [], content: 'Only configured Teaa~ bot owners may customize the bot profile.' });
        return true;
      }
      const sub = (parsed.args[0] ?? '').toLowerCase();
      const url = parsed.args[1] ?? '';
      if (sub === 'banner') {
        await ctx.reply({
          embeds: [],
          content:
            'Discord does not expose a supported bot-account banner API (`setBanner` is unsupported for standard bot accounts). Use the Discord Developer Portal to update the application banner.'
        });
        return true;
      }
      if (sub === 'avatar' && /^https:\/\/.+\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url)) {
        const clientUser = ctx.guild?.client.user;
        if (!clientUser) {
          await ctx.reply({ embeds: [], content: 'Bot client user is not ready.' });
          return true;
        }
        await clientUser.setAvatar(url);
        await ctx.reply({ embeds: [], content: 'Updated Teaa~ bot avatar.' });
        return true;
      }
      await ctx.reply({ embeds: [], content: 'Usage: `$botprofile avatar <https://image-url>` (or `$botprofile banner` for API info).' });
      return true;
    }

    if ((GIF_REACTION_COMMANDS as readonly string[]).includes(canonical)) {
      const targetArg = parsed.args.join(' ').trim();
      const embed = await buildGifReactionEmbed({
        command: canonical as GifReactionCommand,
        actorName: ctx.username ?? ctx.userTag ?? ctx.userId,
        targetName: targetArg || null,
        tenorApiKey: process.env.TENOR_API_KEY
      });
      await ctx.reply({ embeds: [embed] });
      return true;
    }

    const isCommunitySubcommand =
      canonical === 'suggest' ||
      canonical === 'roles' ||
      canonical === 'logs' ||
      canonical === 'ghostping' ||
      canonical === 'gping' ||
      canonical === 'confess' ||
      (canonical === 'vc' && ['prank', 'fakeleave'].includes((parsed.args[0] ?? '').toLowerCase()));

    if (isCommunitySubcommand) {
      const handled = await handleCommunityPrefixCommand(canonical, parsed.args, {
        guild: ctx.guild,
        guildId: ctx.guildId,
        userId: ctx.userId,
        userTag: ctx.userTag ?? ctx.username ?? ctx.userId,
        channelId: ctx.channelId ?? '',
        isAdmin: Boolean(ctx.isServerAdmin) || config.discord.ownerIds.includes(ctx.userId),
        ownerIds: config.discord.ownerIds,
        communityRepo: backend.communityRepo ?? FALLBACK_COMMUNITY_REPO,
        reply: (payload) => ctx.reply({ embeds: [], ...payload } as PrefixMessagePayload)
      });
      if (handled) {
        return true;
      }
    }

    switch (canonical) {
      case 'join': {
        if (!ctx.userVoiceChannelId) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Join Voice First',
                `You must join a Discord voice channel before running \`${prefix}join\`.`,
                brand
              )
            ]
          });
          return true;
        }

        if (ctx.botVoiceChannelId && ctx.botVoiceChannelId !== ctx.userVoiceChannelId) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Already Connected',
                `Teaa~ is already connected to <#${ctx.botVoiceChannelId}>. Use \`${prefix}leave\` first if you want to move Teaa~.`,
                brand
              )
            ]
          });
          return true;
        }

        if (ctx.botVoiceChannelId && ctx.botVoiceChannelId === ctx.userVoiceChannelId) {
          await ctx.reply({
            embeds: [
              buildFeedbackEmbed(`Teaa~ is already in your voice channel (<#${ctx.userVoiceChannelId}>).`, brand)
            ]
          });
          return true;
        }

        const joined = await backend.joinVoice(ctx);
        if (joined.session) {
          backend.onSessionUpdated?.(ctx.guildId, joined.session);
        }
        const joinEmbed = new EmbedBuilder()
          .setColor(0xb9a1d6)
          .setAuthor({
            name: `${BRAND_NAME} · Voice Ready`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setDescription(`Connected to **${joined.channelName}**. Waiting for your music.`)
          .setFooter({
            text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${ctx.guildName}`,
            iconURL: brand?.botAvatarUrl || undefined
          });
        if (brand?.botAvatarUrl) {
          joinEmbed.setThumbnail(brand.botAvatarUrl);
        }
        await ctx.reply({ embeds: [joinEmbed] });
        return true;
      }

      case 'play': {
        if (!parsed.rawArgs) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Missing Song Query',
                `Specify a song name or YouTube Music URL.\nExample: \`${prefix}p after hours by the weeknd\``,
                brand
              )
            ]
          });
          return true;
        }
        if (!effectiveBotVoiceId && !ctx.userVoiceChannelId) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Join Voice First',
                `You must join a Discord voice channel before running \`${prefix}${parsed.command}\`.`,
                brand
              )
            ]
          });
          return true;
        }

        const outcome = await backend.playFromQuery(ctx, parsed.rawArgs);
        backend.onSessionUpdated?.(ctx.guildId, outcome.session);
        const queuedInfo = resolveQueuedConfirmationFromOutcome(session, outcome);
        if (queuedInfo) {
          await ctx.reply({
            content: outcome.bannerText,
            embeds: [buildQueuedTrackEmbed(outcome.session, queuedInfo, brand)],
            components: []
          });
          return true;
        }
        const sent = await ctx.reply({
          content: outcome.bannerText,
          embeds: [
            buildNowPlayingEmbed(outcome.session, brand, { bannerImageUrl: banner.imageUrl })
          ],
          components: buildNowPlayingComponents(outcome.session) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>[],
          files: banner.files
        });
        backend.onNowPlayingMessageSent?.(ctx.guildId, sent);
        return true;
      }

      case 'pause': {
        const updated = await backend.sendCommand({ action: 'pause' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({ embeds: [buildFeedbackEmbed('Playback paused.', brand)] });
        return true;
      }

      case 'resume': {
        const updated = await backend.sendCommand({ action: 'resume' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({ embeds: [buildFeedbackEmbed('Playback resumed.', brand)] });
        return true;
      }

      case 'skip': {
        const updated = await backend.sendCommand({ action: 'skip' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        const msg = updated.currentTrack
          ? `Skipped to **${updated.currentTrack.title}** — ${updated.currentTrack.artist}.`
          : 'Skipped current track. Queue is now empty.';
        await ctx.reply({ embeds: [buildFeedbackEmbed(msg, brand)] });
        return true;
      }

      case 'previous': {
        if (session && !session.currentTrack && session.history.length === 0) {
          await ctx.reply({
            embeds: [buildErrorEmbed('No Previous Track', 'There is no recent track in session history.', brand)]
          });
          return true;
        }
        const updated = await backend.sendCommand({ action: 'previous' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [
            buildFeedbackEmbed(
              updated.currentTrack
                ? `Playing previous track: **${updated.currentTrack.title}** — ${updated.currentTrack.artist}.`
                : 'Restarted playback.',
              brand
            )
          ]
        });
        return true;
      }

      case 'stop': {
        const updated = await backend.sendCommand({ action: 'stop' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [
            buildFeedbackEmbed(
              effectiveBotVoiceId
                ? 'Stopped playback and cleared the queue. Staying connected in voice.'
                : 'Stopped playback and cleared the queue.',
              brand
            )
          ]
        });
        return true;
      }

      case 'leave': {
        if (!effectiveBotVoiceId) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Not Connected',
                `${BRAND_NAME} is not currently connected to a voice channel.`,
                brand
              )
            ]
          });
          return true;
        }
        const updated = await backend.sendCommand(
          { action: 'disconnect', reason: `Disconnected by ${ctx.username}` },
          actor
        );
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [buildFeedbackEmbed('Disconnected from the voice channel.', brand)]
        });
        return true;
      }

      case 'queue': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const requestedPage = parsed.args[0] ? Number.parseInt(parsed.args[0], 10) : 1;
        const page = Number.isFinite(requestedPage) && requestedPage >= 1 ? requestedPage : 1;
        await ctx.reply({
          embeds: [buildQueueEmbed(targetSession, page, brand)],
          components: buildQueueComponents(targetSession, page) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>[]
        });
        return true;
      }

      case 'nowplaying': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const sent = await ctx.reply({
          embeds: [
            buildNowPlayingEmbed(targetSession, brand, { bannerImageUrl: banner.imageUrl })
          ],
          components: buildNowPlayingComponents(targetSession) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>[],
          files: banner.files
        });
        backend.onNowPlayingMessageSent?.(ctx.guildId, sent);
        return true;
      }

      case 'volume': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        if (!parsed.args[0]) {
          await ctx.reply({
            embeds: [
              buildFeedbackEmbed(
                `Current volume is **${targetSession.volume}%**. Usage: \`${prefix}volume <0-150>\``,
                brand
              )
            ]
          });
          return true;
        }
        const level = Number(parsed.args[0]);
        if (!Number.isInteger(level) || level < 0 || level > 150) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Invalid Volume',
                `Specify a whole number between \`0\` and \`150\` (example: \`${prefix}volume 85\`).`,
                brand
              )
            ]
          });
          return true;
        }
        const updated = await backend.sendCommand({ action: 'volume', volume: level }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [buildFeedbackEmbed(`Playback volume set to **${level}%**.`, brand)]
        });
        return true;
      }

      case 'shuffle': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const arg = parsed.args[0]?.toLowerCase();
        const enabled =
          arg === 'on' || arg === 'true'
            ? true
            : arg === 'off' || arg === 'false'
              ? false
              : !targetSession.shuffle;
        const updated = await backend.sendCommand({ action: 'shuffle', enabled }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [
            buildFeedbackEmbed(`Queue shuffle is now **${updated.shuffle ? 'On' : 'Off'}**.`, brand)
          ]
        });
        return true;
      }

      case 'loop': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const arg = parsed.args[0]?.toLowerCase();
        let nextMode: RepeatMode;
        if (arg === 'off' || arg === 'queue' || arg === 'track') {
          nextMode = arg;
        } else {
          nextMode = nextRepeatMode(targetSession.repeatMode);
        }
        const updated = await backend.sendCommand({ action: 'repeat', mode: nextMode }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        const label = nextMode === 'track' ? 'Track' : nextMode === 'queue' ? 'Queue' : 'Off';
        await ctx.reply({
          embeds: [buildFeedbackEmbed(`Loop mode set to **${label}**.`, brand)]
        });
        return true;
      }

      case 'autoplay': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const arg = parsed.args[0]?.toLowerCase();
        const enabled =
          arg === 'on' || arg === 'true'
            ? true
            : arg === 'off' || arg === 'false'
              ? false
              : !targetSession.autoplay;
        const updated = await backend.sendCommand({ action: 'autoplay', enabled }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [
            buildFeedbackEmbed(
              `YouTube Music Autoplay is now **${updated.autoplay ? 'On' : 'Off'}**.`,
              brand
            )
          ]
        });
        return true;
      }

      case 'remove': {
        const targetSession = session ?? (await backend.getSession(ctx.guildId, ctx.guildName));
        const pos = Number(parsed.args[0]);
        if (!Number.isInteger(pos) || pos < 1 || pos > targetSession.queue.length) {
          await ctx.reply({
            embeds: [
              buildErrorEmbed(
                'Invalid Queue Position',
                targetSession.queue.length === 0
                  ? 'The upcoming queue is currently empty.'
                  : `Choose a queue number between \`1\` and \`${targetSession.queue.length}\`.`,
                brand
              )
            ]
          });
          return true;
        }
        const targetTrack = targetSession.queue[pos - 1]!;
        const updated = await backend.sendCommand({ action: 'remove', index: pos - 1 }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [
            buildFeedbackEmbed(
              `Removed **#${pos}**: **${targetTrack.title}** — ${targetTrack.artist}.`,
              brand
            )
          ]
        });
        return true;
      }

      case 'clear': {
        const updated = await backend.sendCommand({ action: 'clear' }, actor);
        backend.onSessionUpdated?.(ctx.guildId, updated);
        await ctx.reply({
          embeds: [buildFeedbackEmbed('Cleared all upcoming tracks from the queue.', brand)]
        });
        return true;
      }

      case 'help': {
        if (backend.handleHelp) {
          await backend.handleHelp(ctx, parsed.rawArgs);
          return true;
        }
        await ctx.reply({
          embeds: [buildHelpEmbed(prefix, brand, banner.imageUrl)],
          files: banner.files
        });
        return true;
      }

      case 'ping': {
        const telemetry = backend.getTelemetry();
        await ctx.reply({
          embeds: [
            buildPingEmbed({
              ...telemetry,
              config,
              brand,
              bannerImageUrl: banner.imageUrl
            })
          ],
          files: banner.files
        });
        return true;
      }

      case 'game': {
        if (backend.handleGame) {
          await backend.handleGame(ctx, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'settings': {
        if (backend.handleSettings) {
          await backend.handleSettings(ctx, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'access': {
        if (backend.handleAccess) {
          await backend.handleAccess(ctx, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'noprefix': {
        if (backend.handleNoPrefix) {
          await backend.handleNoPrefix(ctx, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'addadmin':
      case 'removeadmin':
      case 'adminlist':
      case 'admins': {
        if (backend.handleAdmin) {
          await backend.handleAdmin(ctx, canonical as 'addadmin' | 'removeadmin' | 'adminlist' | 'admins', parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'leaderboard': {
        const subArg = parsed.args[0]?.toLowerCase();
        if ((subArg === 'xp' || subArg === 'levels' || subArg === 'rank') && backend.handleLeveling) {
          await backend.handleLeveling(ctx, 'top', '');
          return true;
        }
        if (backend.handleToken) {
          await backend.handleToken(ctx, canonical, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'wallet':
      case 'daily':
      case 'rewards':
      case 'claim':
      case 'token':
      case 'pay': {
        if (backend.handleToken) {
          await backend.handleToken(ctx, canonical, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'notifications': {
        if (backend.handleNotifications) {
          await backend.handleNotifications(ctx, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'favourite':
      case 'history':
      case 'playlist': {
        if (backend.handleLibrary) {
          await backend.handleLibrary(ctx, canonical, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'roll': {
        if (backend.handleGame) {
          await backend.handleGame(ctx, `dice ${parsed.rawArgs}`.trim(), prefix);
          return true;
        }
        return false;
      }

      case 'coinflip': {
        if (backend.handleGame) {
          await backend.handleGame(ctx, `coinflip ${parsed.rawArgs}`.trim(), prefix);
          return true;
        }
        return false;
      }

      case 'status':
      case 'about':
      case 'uptime':
      case 'invite':
      case 'support':
      case 'avatar':
      case 'banner':
      case 'userinfo':
      case 'serverinfo':
      case 'botinfo':
      case 'membercount':
      case 'roleinfo':
      case 'channelinfo':
      case 'emojiinfo':
      case 'poll':
      case 'remindme':
      case 'timestamp':
      case 'choose':
      case '8ball':
      case 'calculator':
      case 'say':
      case 'dm':
      case 'permissions':
      case 'servericon':
      case 'serverbanner':
      case 'quote':
      case 'botstats': {
        if (backend.handleExtendedGeneral) {
          await backend.handleExtendedGeneral(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'mod':
      case 'purge':
      case 'slowmode':
      case 'lock':
      case 'unlock':
      case 'warn':
      case 'warnings':
      case 'clearwarnings':
      case 'timeout':
      case 'untimeout':
      case 'stfu':
      case 'bhadmeinja':
      case 'bhad_mein_ja':
      case 'kick':
      case 'ban':
      case 'unban':
      case 'modlogs':
      case 'role':
      case 'nick':
      case 'nickreset': {
        if (backend.handleModeration) {
          await backend.handleModeration(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'fun':
      case 'ship':
      case 'roast':
      case 'rate':
      case 'vibecheck':
      case 'truth':
      case 'dare':
      case 'truthdare':
      case 'td':
      case 'wouldyourather':
      case 'wyr':
      case 'meme':
      case 'confess': {
        if (backend.handleFun) {
          await backend.handleFun(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'afk':
      case 'snipe':
      case 'editsnipe':
      case 'firstmessage':
      case 'serverstats':
      case 'giveaway': {
        if (backend.handleUtility) {
          await backend.handleUtility(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'rank':
      case 'top':
      case 'rep': {
        const passedCmd =
          parsed.command === 'level' || parsed.command === 'reputation'
            ? parsed.command
            : canonical;
        if (backend.handleLeveling) {
          await backend.handleLeveling(ctx, passedCmd, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'welcome':
      case 'goodbye': {
        if (backend.handleWelcome) {
          await backend.handleWelcome(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'reactionrole': {
        if (backend.handleReactionRole) {
          await backend.handleReactionRole(ctx, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'automod': {
        if (backend.handleAutomod) {
          await backend.handleAutomod(ctx, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'prefix':
      case 'alias':
      case 'config': {
        if (backend.handleCustomization) {
          await backend.handleCustomization(ctx, canonical, parsed.rawArgs, prefix);
          return true;
        }
        return false;
      }

      case 'owner': {
        if (backend.handleOwner) {
          await backend.handleOwner(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      case 'serverlogs':
      case 'serverconfig':
      case 'serversecurity':
      case 'serverautomod':
      case 'serveranalytics':
      case 'serveraccess': {
        if (backend.handleServerOwner) {
          await backend.handleServerOwner(ctx, canonical, parsed.rawArgs);
          return true;
        }
        return false;
      }

      default:
        return false;
    }
  } catch (error) {
    try {
      await ctx.reply({
        embeds: [buildErrorEmbed('Command Failed', sanitizeErrorMessage(error), brand)]
      });
    } catch (replyError) {
      console.warn(
        `[Teaa~ PREFIX] Failed to send error reply for "${canonical}": ${sanitizeErrorMessage(replyError)}`
      );
    }
    return true;
  }
}
