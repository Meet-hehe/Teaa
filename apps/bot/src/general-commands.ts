import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type MessageActionRowComponentBuilder,
  type Role,
  type TextChannel,
  type User
} from 'discord.js';
import {
  PERMISSION_ERRORS,
  evaluatePlaybackPermission
} from '@sonora/music-core';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  formatDurationMs,
  sanitizeErrorMessage,
  type Reminder,
  type SonoraConfig
} from '@sonora/shared';
import {
  parseChannelMentionOrId,
  parsePollArguments,
  parseUserMentionOrId,
  resolveDiscordUserByArg,
  tokenizeCommandArgs
} from './arg-parser.js';
import { COMMAND_REGISTRY } from './command-registry.js';
import { buildBotInviteUrl } from './commands.js';
import {
  buildErrorEmbed,
  buildPingEmbed,
  buildSuccessEmbed,
  resolveBannerPresentation,
  type EmbedBrandContext
} from './embeds.js';
import type { DmNotificationService } from './dm/notification-service.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

export interface ReminderBridgeClient {
  isConnected(): boolean;
  reminderOp(
    payload:
      | {
          action: 'create';
          guildId: string | null;
          channelId: string;
          userId: string;
          message: string;
          dueAt: string;
        }
      | { action: 'list_user'; userId: string }
      | { action: 'poll_due'; nowIso: string; limit: number }
      | { action: 'mark_delivered'; reminderIds: number[]; deliveredAt: string }
  ): Promise<{ reminder?: Reminder | null; reminders: Reminder[] }>;
}

/**
 * Parses compact duration inputs such as `30s`, `15m`, `2h`, `1d`, or `1h30m` into milliseconds.
 * Rejects invalid formats or durations exceeding 30 days.
 */
export function parseReminderDurationMs(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const tokenRegex = /(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)/g;
  let totalMs = 0;
  let matchedChars = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(trimmed)) !== null) {
    matchedChars += match[0].length;
    const value = Number.parseInt(match[1]!, 10);
    const unit = match[2]!;
    if (!Number.isFinite(value) || value <= 0) return null;
    if (unit.startsWith('s')) totalMs += value * 1000;
    else if (unit.startsWith('m')) totalMs += value * 60_000;
    else if (unit.startsWith('h')) totalMs += value * 3_600_000;
    else if (unit.startsWith('d')) totalMs += value * 86_400_000;
  }

  const strippedSpaces = trimmed.replace(/\s+/g, '');
  if (matchedChars === 0) return null;
  // Verify the entire string consisted solely of valid tokens + spaces
  const reconstructed = trimmed.match(tokenRegex)?.join('').replace(/\s+/g, '') ?? '';
  if (reconstructed !== strippedSpaces) return null;

  const MAX_MS = 30 * 86_400_000;
  if (totalMs < 5_000 || totalMs > MAX_MS) return null;
  return totalMs;
}

export function formatUptimeDuration(secondsTotal: number): string {
  const days = Math.floor(secondsTotal / 86_400);
  const hours = Math.floor((secondsTotal % 86_400) / 3600);
  const mins = Math.floor((secondsTotal % 3600) / 60);
  const secs = Math.floor(secondsTotal % 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

// ── Live Poll Registry ──────────────────────────────────────────────────────

interface PollState {
  id: string;
  guildId: string;
  question: string;
  options: string[];
  creatorId: string;
  votes: Record<string, number>;
  closed: boolean;
  createdAtMs: number;
}

export class PollRegistry {
  private readonly polls = new Map<string, PollState>();

  create(params: {
    guildId: string;
    question: string;
    options: string[];
    creatorId: string;
  }): PollState {
    const id = crypto.randomBytes(4).toString('hex');
    const poll: PollState = {
      id,
      guildId: params.guildId,
      question: params.question,
      options: params.options,
      creatorId: params.creatorId,
      votes: {},
      closed: false,
      createdAtMs: Date.now()
    };
    this.polls.set(id, poll);
    if (this.polls.size > 100) {
      const oldestKey = this.polls.keys().next().value;
      if (oldestKey) this.polls.delete(oldestKey);
    }
    return poll;
  }

  get(pollId: string): PollState | undefined {
    return this.polls.get(pollId);
  }

  vote(pollId: string, userId: string, optionIndex: number): PollState | null {
    const poll = this.polls.get(pollId);
    if (!poll || poll.closed) return null;
    if (optionIndex < 0 || optionIndex >= poll.options.length) return null;
    poll.votes[userId] = optionIndex;
    return poll;
  }

  close(pollId: string): PollState | null {
    const poll = this.polls.get(pollId);
    if (!poll) return null;
    poll.closed = true;
    return poll;
  }

  render(poll: PollState, brand?: EmbedBrandContext): {
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  } {
    const counts = Array<number>(poll.options.length).fill(0);
    for (const idx of Object.values(poll.votes)) {
      if (idx >= 0 && idx < counts.length) {
        counts[idx]! += 1;
      }
    }
    const totalVotes = counts.reduce((a, b) => a + b, 0);

    const lines = poll.options.map((opt, idx) => {
      const count = counts[idx] ?? 0;
      const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
      const filled = Math.round((pct / 100) * 10);
      const bar = `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`;
      return `**${idx + 1}. ${opt}**\n\`${bar}\` **${pct}%** (${count})`;
    });

    const embed = new EmbedBuilder()
      .setColor(poll.closed ? SURFACE_COLOR : ACCENT_COLOR)
      .setAuthor({ name: `${BRAND_NAME} · Live Poll`, iconURL: brand?.botAvatarUrl || undefined })
      .setTitle(poll.question)
      .setDescription(lines.join('\n\n'))
      .setFooter({
        text: `${totalVotes} vote${totalVotes === 1 ? '' : 's'} · ${poll.closed ? 'Closed' : 'Select an option below'}`,
        iconURL: brand?.botAvatarUrl || undefined
      });

    const voteRow = new ActionRowBuilder<ButtonBuilder>();
    for (let i = 0; i < poll.options.length; i += 1) {
      voteRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:poll:${poll.id}:vote:${i}`)
          .setLabel(`${i + 1}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(poll.closed)
      );
    }
    voteRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`sonora:poll:${poll.id}:close`)
        .setLabel('Close Poll')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(poll.closed)
    );

    return {
      embeds: [embed],
      components: [voteRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
    };
  }
}

// ── General Embed Builders ──────────────────────────────────────────────────

export interface GeneralTelemetrySnapshot {
  wsPingMs: number;
  bridgeConnected: boolean;
  lavalinkConnected: boolean;
  lavalinkNodeId: string | null;
  lavalinkPingMs: number | null;
  activeGameSessions: number;
  startedAtMs: number;
  guildCount?: number;
  musicSummary?: string;
}

export class DmCooldownTracker {
  private readonly callerLastMs = new Map<string, number>();
  private readonly pairLastMs = new Map<string, number>();
  private readonly hourlyHistory = new Map<string, number[]>();

  constructor(
    private readonly callerCooldownMs = 10_000,
    private readonly pairCooldownMs = 15_000,
    private readonly maxPerHour = 15
  ) {}

  checkAndConsume(
    callerId: string,
    targetId: string,
    nowMs = Date.now()
  ): { allowed: true } | { allowed: false; reason: string } {
    const lastCaller = this.callerLastMs.get(callerId) ?? 0;
    if (nowMs - lastCaller < this.callerCooldownMs) {
      const waitSec = Math.ceil((this.callerCooldownMs - (nowMs - lastCaller)) / 1000);
      return { allowed: false, reason: `Wait ${waitSec}s before sending another direct message.` };
    }

    const pairKey = `${callerId}:${targetId}`;
    const lastPair = this.pairLastMs.get(pairKey) ?? 0;
    if (nowMs - lastPair < this.pairCooldownMs) {
      const waitSec = Math.ceil((this.pairCooldownMs - (nowMs - lastPair)) / 1000);
      return {
        allowed: false,
        reason: `Wait ${waitSec}s before messaging that recipient again.`
      };
    }

    const recent = (this.hourlyHistory.get(callerId) ?? []).filter((ts) => nowMs - ts < 3_600_000);
    if (recent.length >= this.maxPerHour) {
      return {
        allowed: false,
        reason: `Hourly DM safety limit (${this.maxPerHour}/hour) reached. Try again later.`
      };
    }

    recent.push(nowMs);
    this.hourlyHistory.set(callerId, recent);
    this.callerLastMs.set(callerId, nowMs);
    this.pairLastMs.set(pairKey, nowMs);
    return { allowed: true };
  }
}

const defaultDmRateLimiter = new DmCooldownTracker();

export function buildAboutEmbed(
  _config: SonoraConfig,
  brand?: EmbedBrandContext,
  bannerImageUrl?: string
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(`About ${BRAND_NAME}`)
    .setDescription(
      `${BRAND_NAME} is a private, minimal Discord music and community ecosystem combining **YouTube Music** streaming, smart Spotify link matching, token rewards, voice utilities, and synchronized dashboard control.`
    )
    .addFields(
      { name: 'Audio Source', value: 'YouTube Music', inline: true },
      { name: 'Design', value: 'Editorial Obsidian', inline: true },
      {
        name: 'Capabilities',
        value: `${COMMAND_REGISTRY.length} commands across Music, Voice, Games, Tokens & General`,
        inline: false
      },
      {
        name: 'Availability Notice',
        value:
          'Teaa~ operates when the active host session is online and connected to the internet.',
        inline: false
      }
    )
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });
  if (brand?.botAvatarUrl) embed.setThumbnail(brand.botAvatarUrl);
  if (bannerImageUrl) embed.setImage(bannerImageUrl);
  return embed;
}

export function buildUptimeEmbed(
  telemetry: GeneralTelemetrySnapshot,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const uptimeSeconds = Math.max(0, Math.floor((Date.now() - telemetry.startedAtMs) / 1000));
  const startedUnix = Math.floor(telemetry.startedAtMs / 1000);
  return new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Runtime Uptime`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(formatUptimeDuration(uptimeSeconds))
    .addFields(
      { name: 'Started', value: `<t:${startedUnix}:F> (<t:${startedUnix}:R>)`, inline: false },
      {
        name: 'Services',
        value: `API Bridge: \`${telemetry.bridgeConnected ? 'Connected' : 'Offline'}\` · Lavalink: \`${
          telemetry.lavalinkConnected ? 'Online' : 'Offline'
        }\``,
        inline: false
      }
    )
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });
}

export function buildSupportEmbed(
  _config: SonoraConfig,
  brand?: EmbedBrandContext
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Support`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle('Quick Help & Permissions')
    .setDescription(
      `${BRAND_NAME} is a private Discord companion. If audio playback, emojis, or controls seem unavailable, verify the checklist below or contact the bot owner.`
    )
    .addFields(
      {
        name: '1. Voice & Audio',
        value: `Ensure ${BRAND_NAME} holds \`Connect\`, \`Speak\`, and \`View Channel\` permissions in your voice channel.`,
        inline: false
      },
      {
        name: '2. Emojis & Moderation',
        value:
          'Custom emojis require `Use External Emojis` where emojis originate outside this server; voice moderation tools require appropriate channel permissions.',
        inline: false
      },
      {
        name: '3. Private Access',
        value: 'Commands and interactive controls are restricted to approved members in authorized servers.',
        inline: false
      }
    )
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });
}

export function buildServerInfoEmbed(
  guild: Guild,
  config: SonoraConfig,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const voiceCount = guild.channels.cache.filter(
    (ch) => ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice
  ).size;
  const textCount = guild.channels.cache.filter(
    (ch) => ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement
  ).size;
  const allowlisted =
    config.discord.allowedGuildIds.length === 0 ||
    config.discord.allowedGuildIds.includes(guild.id);

  const embed = new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Server Info`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(guild.name)
    .addFields(
      { name: 'Members', value: `${guild.memberCount}`, inline: true },
      { name: 'Voice Channels', value: `${voiceCount}`, inline: true },
      { name: 'Text Channels', value: `${textCount}`, inline: true },
      { name: 'Roles', value: `${guild.roles.cache.size}`, inline: true },
      { name: 'Boost Tier', value: `Level ${guild.premiumTier} (${guild.premiumSubscriptionCount ?? 0} boosts)`, inline: true },
      { name: 'Max Voice Bitrate', value: `${Math.floor(guild.maximumBitrate / 1000)} kbps`, inline: true },
      { name: `${BRAND_NAME} Access`, value: allowlisted ? 'Allowlisted' : 'Restricted', inline: true },
      { name: 'Created', value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:D>`, inline: true }
    )
    .setFooter({ text: `Guild ID: ${guild.id} · ${BRAND_NAME}`, iconURL: brand?.botAvatarUrl || undefined });

  const icon = guild.iconURL({ size: 256 });
  if (icon) embed.setThumbnail(icon);
  return embed;
}

export function buildBotInfoEmbed(
  _config: SonoraConfig,
  telemetry: GeneralTelemetrySnapshot,
  brand?: EmbedBrandContext
): EmbedBuilder {
  const uptime = formatUptimeDuration(
    Math.max(0, Math.floor((Date.now() - telemetry.startedAtMs) / 1000))
  );
  const musicStatus =
    telemetry.musicSummary?.trim() ||
    (telemetry.lavalinkConnected ? 'YouTube Music Ready' : 'Audio Reconnecting');

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(BRAND_NAME)
    .setDescription('Private Discord music, utility, and community companion.')
    .addFields(
      { name: 'Tagline', value: BRAND_TAGLINE, inline: true },
      { name: 'Bot Uptime', value: uptime, inline: true },
      {
        name: 'Servers',
        value:
          typeof telemetry.guildCount === 'number' && telemetry.guildCount >= 0
            ? `${telemetry.guildCount}`
            : '1+',
        inline: true
      },
      { name: 'Commands', value: `${COMMAND_REGISTRY.length} registered`, inline: true },
      { name: 'Music Status', value: musicStatus, inline: true },
      { name: 'Audio Source', value: 'YouTube Music', inline: true }
    )
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

  if (brand?.botAvatarUrl) {
    embed.setThumbnail(brand.botAvatarUrl);
  }
  return embed;
}

// ── Background Reminder Delivery Poller ─────────────────────────────────────

export class ReminderScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private polling = false;

  constructor(
    private readonly bridge: ReminderBridgeClient,
    private readonly sendReminderMessage: (reminder: Reminder) => Promise<boolean>,
    private readonly logWarn: (msg: string) => void
  ) {}

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(nowIso = new Date().toISOString()): Promise<number> {
    if (this.polling || !this.bridge.isConnected()) return 0;
    this.polling = true;
    let deliveredCount = 0;
    try {
      const { reminders } = await this.bridge.reminderOp({
        action: 'poll_due',
        nowIso,
        limit: 20
      });
      if (reminders.length === 0) return 0;

      const deliveredIds: number[] = [];
      for (const reminder of reminders) {
        try {
          const ok = await this.sendReminderMessage(reminder);
          if (ok) {
            deliveredIds.push(reminder.id);
          }
        } catch (err) {
          this.logWarn(
            `[reminders] Delivery error for #${reminder.id}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }

      if (deliveredIds.length > 0) {
        await this.bridge.reminderOp({
          action: 'mark_delivered',
          reminderIds: deliveredIds,
          deliveredAt: new Date().toISOString()
        });
        deliveredCount = deliveredIds.length;
      }
    } catch {
      // Transient bridge outage handled quietly; retry on next tick
    } finally {
      this.polling = false;
    }
    return deliveredCount;
  }
}

// ── Safe Recursive-Descent Math Evaluator (No eval / Function) ──────────────

const EIGHT_BALL_ANSWERS = [
  'It is certain.',
  'Without a doubt.',
  'Most likely.',
  'Outlook good.',
  'Signs point to yes.',
  'Ask again later.',
  'Cannot predict right now.',
  'Concentrate and ask again.',
  'Do not count on it.',
  'My sources say no.',
  'Outlook not so good.',
  'Very doubtful.'
];

/**
 * Safely evaluates arithmetic expressions (+, -, *, /, %, ^, parentheses,
 * sqrt/abs/round/floor/ceil, and pi/e constants) without eval or Function.
 */
export function evaluateSafeMathExpression(raw: string): number {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 150) {
    throw new Error('Provide an arithmetic expression between 1 and 150 characters.');
  }

  type Token =
    | { type: 'num'; value: number }
    | { type: 'op'; value: string }
    | { type: 'ident'; value: string }
    | { type: 'lparen' }
    | { type: 'rparen' };

  const tokens: Token[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let dots = 0;
      while (end < cleaned.length && /[0-9.]/.test(cleaned[end]!)) {
        if (cleaned[end] === '.') dots += 1;
        if (dots > 1) throw new Error(`Invalid number literal near "${cleaned.slice(i, end + 1)}".`);
        end += 1;
      }
      const val = Number(cleaned.slice(i, end));
      if (!Number.isFinite(val)) throw new Error('Invalid number.');
      tokens.push({ type: 'num', value: val });
      i = end;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let end = i;
      while (end < cleaned.length && /[a-zA-Z]/.test(cleaned[end]!)) {
        end += 1;
      }
      tokens.push({ type: 'ident', value: cleaned.slice(i, end).toLowerCase() });
      i = end;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unsupported character "${ch}" in expression.`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[*\/%]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Division by zero is undefined.');
      }
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const exp = parsePower();
      const res = Math.pow(base, exp);
      if (!Number.isFinite(res)) throw new Error('Exponentiation overflow.');
      return res;
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; value: string }).value;
      if (op === '+' || op === '-') {
        consume();
        const val = parseUnary();
        return op === '-' ? -val : val;
      }
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression.');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'ident') {
      consume();
      if (tok.value === 'pi') return Math.PI;
      if (tok.value === 'e') return Math.E;
      if (peek()?.type === 'lparen') {
        consume();
        const arg = parseExpression();
        if (peek()?.type !== 'rparen') throw new Error('Missing closing parenthesis.');
        consume();
        switch (tok.value) {
          case 'sqrt':
            if (arg < 0) throw new Error('Square root of a negative number is not real.');
            return Math.sqrt(arg);
          case 'abs':
            return Math.abs(arg);
          case 'round':
            return Math.round(arg);
          case 'floor':
            return Math.floor(arg);
          case 'ceil':
            return Math.ceil(arg);
          default:
            throw new Error(`Unknown function "${tok.value}".`);
        }
      }
      throw new Error(`Unknown identifier "${tok.value}".`);
    }
    if (tok.type === 'lparen') {
      consume();
      const value = parseExpression();
      if (peek()?.type !== 'rparen') throw new Error('Missing closing parenthesis.');
      consume();
      return value;
    }
    throw new Error('Unexpected token in expression.');
  }

  const result = parseExpression();
  if (pos !== tokens.length) {
    throw new Error('Unexpected trailing input in expression.');
  }
  if (!Number.isFinite(result)) {
    throw new Error('Result is not a finite number.');
  }
  return result;
}

// ── Avatar & Banner Renderers + Buttons ──────────────────────────────────────

export function getBestAvatarUrls(user: User, member: GuildMember | null): {
  globalUrl: string;
  serverUrl: string | null;
  animatedGlobal: boolean;
  animatedServer: boolean;
  hasCustomGlobal: boolean;
} {
  const animatedGlobal = Boolean(user.avatar?.startsWith('a_'));
  const hasCustomGlobal = Boolean(user.avatar);
  const globalUrl = hasCustomGlobal
    ? user.displayAvatarURL({
        size: 4096,
        extension: animatedGlobal ? 'gif' : 'png',
        forceStatic: false
      })
    : user.displayAvatarURL({ size: 512, extension: 'png' });

  const animatedServer = Boolean(member?.avatar?.startsWith('a_'));
  const serverUrl = member?.avatar
    ? (member.avatarURL?.({
        size: 4096,
        extension: animatedServer ? 'gif' : 'png',
        forceStatic: false
      }) ??
        member.displayAvatarURL({
          size: 4096,
          extension: animatedServer ? 'gif' : 'png',
          forceStatic: false
        }))
    : null;
  return { globalUrl, serverUrl, animatedGlobal, animatedServer, hasCustomGlobal };
}

export function buildAvatarPayload(
  user: User,
  member: GuildMember | null,
  preferredMode: 'global' | 'server' = member?.avatar ? 'server' : 'global',
  brand?: EmbedBrandContext
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const { globalUrl, serverUrl, animatedGlobal, animatedServer, hasCustomGlobal } = getBestAvatarUrls(
    user,
    member
  );
  const mode: 'global' | 'server' = preferredMode === 'server' && serverUrl ? 'server' : 'global';
  const activeUrl = mode === 'server' && serverUrl ? serverUrl : globalUrl;
  const isAnimated = mode === 'server' ? animatedServer : animatedGlobal;
  const displayTitle =
    mode === 'server' && member?.displayName
      ? `${member.displayName} (@${user.username})`
      : user.globalName
        ? `${user.globalName} (@${user.username})`
        : `@${user.username}`;

  const formatLabel =
    mode === 'global' && !hasCustomGlobal
      ? 'PNG (Default Discord Avatar)'
      : `${isAnimated ? 'GIF (Animated)' : 'PNG'} · 4096px`;

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({
      name: `${BRAND_NAME} · ${mode === 'server' ? 'Server Avatar' : 'Global Avatar'}`,
      iconURL: brand?.botAvatarUrl || undefined
    })
    .setTitle(displayTitle)
    .setDescription(
      [
        `User: <@${user.id}> (\`${user.id}\`)`,
        `Format: \`${formatLabel}\``,
        serverUrl ? 'Available views: Global Avatar & Server Avatar' : 'View: Global Avatar'
      ].join('\n')
    )
    .setImage(activeUrl)
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`teaa:avatar:main:${user.id}`)
      .setLabel('Main')
      .setStyle(mode === 'global' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(mode === 'global'),
    new ButtonBuilder()
      .setCustomId(`teaa:avatar:server:${user.id}`)
      .setLabel('Server')
      .setStyle(mode === 'server' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(mode === 'server' || !serverUrl)
  );
  row.addComponents(
    new ButtonBuilder()
      .setLabel('Open Full Size')
      .setStyle(ButtonStyle.Link)
      .setURL(activeUrl),
    new ButtonBuilder()
      .setCustomId(`sonora:av:copy:${mode}:${user.id}`)
      .setLabel('Copy Image Link')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

export function buildBannerPayload(
  fullUser: User,
  brand?: EmbedBrandContext
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
} {
  const isAnimated = Boolean(fullUser.banner?.startsWith('a_'));
  const bannerUrl = fullUser.bannerURL({
    size: 4096,
    extension: isAnimated ? 'gif' : 'png',
    forceStatic: false
  });

  if (!bannerUrl) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(fullUser.accentColor ?? SURFACE_COLOR)
          .setAuthor({ name: `${BRAND_NAME} · Profile Banner`, iconURL: brand?.botAvatarUrl || undefined })
          .setTitle(fullUser.tag)
          .setDescription(
            fullUser.hexAccentColor
              ? `<@${fullUser.id}> does not have a Discord profile banner set.\nProfile Accent Color: \`${fullUser.hexAccentColor}\``
              : `<@${fullUser.id}> does not have a Discord profile banner image configured.`
          )
          .setThumbnail(fullUser.displayAvatarURL({ size: 256 }))
          .setTimestamp()
          .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
      ],
      components: []
    };
  }

  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Profile Banner`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(`${fullUser.tag}'s Banner`)
    .setDescription(`User: <@${fullUser.id}> (\`${fullUser.id}\`)\nFormat: \`${isAnimated ? 'GIF' : 'PNG'} · 4096px\``)
    .setImage(bannerUrl)
    .setTimestamp()
    .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel('Open Full Size')
      .setStyle(ButtonStyle.Link)
      .setURL(bannerUrl),
    new ButtonBuilder()
      .setCustomId(`sonora:av:copy:banner:${fullUser.id}`)
      .setLabel('Copy Image Link')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
  };
}

export async function handleAvatarBannerButtonInteraction(
  interaction: ButtonInteraction,
  config: SonoraConfig,
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:av:')) return false;

  const parts = interaction.customId.split(':');
  // sonora:av:view:<global|server>:<userId> OR sonora:av:copy:<global|server|banner>:<userId>
  const op = parts[2];
  const mode = parts[3] as 'global' | 'server' | 'banner' | undefined;
  const userId = parts[4];
  if (!op || !mode || !userId) return false;

  try {
    const guild = interaction.guild;
    const resolvedUser =
      (await interaction.client.users.fetch(userId, { force: true }).catch(() => null)) ??
      interaction.client.users.cache.get(userId) ??
      null;
    if (!resolvedUser) {
      await interaction
        .reply({
          flags: MessageFlags.Ephemeral,
          embeds: [buildErrorEmbed('User Unavailable', 'That Discord user could not be fetched.', brand)]
        })
        .catch(() => undefined);
      return true;
    }
    const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;

    if (op === 'view' && (mode === 'global' || mode === 'server')) {
      const payload = buildAvatarPayload(resolvedUser, member, mode, brand);
      await interaction.update({ embeds: payload.embeds, components: payload.components });
      return true;
    }

    if (op === 'copy') {
      let url: string | null = null;
      if (mode === 'banner') {
        const isAnim = Boolean(resolvedUser.banner?.startsWith('a_'));
        url =
          resolvedUser.bannerURL({
            size: 4096,
            extension: isAnim ? 'gif' : 'png',
            forceStatic: false
          }) ?? null;
      } else {
        const urls = getBestAvatarUrls(resolvedUser, member);
        url = mode === 'server' && urls.serverUrl ? urls.serverUrl : urls.globalUrl;
      }
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        content: url ? `Direct image link:\n${url}` : 'No image URL available for that profile.'
      });
      return true;
    }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 10062 || code === 40060 || code === 10008) {
      return true;
    }
    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply({
          flags: MessageFlags.Ephemeral,
          embeds: [buildErrorEmbed('Interaction Error', sanitizeErrorMessage(error), brand)]
        })
        .catch(() => undefined);
    }
    return true;
  }

  void config;
  return false;
}

// ── Shared General Command Executor (Slash + Prefix) ────────────────────────

export type GeneralCommandName =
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
  | 'botstats';

const HANDLED_GENERAL_COMMANDS = new Set<GeneralCommandName>([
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
  'permissions',
  'servericon',
  'serverbanner',
  'quote',
  'botstats'
]);

export interface GeneralResponder {
  send(payload: {
    content?: string;
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
    files?: ReturnType<typeof resolveBannerPresentation>['files'];
    ephemeral?: boolean;
  }): Promise<unknown>;
}

export interface GeneralCommandDeps {
  config: SonoraConfig;
  brand?: EmbedBrandContext;
  polls: PollRegistry;
  reminderBridge: ReminderBridgeClient;
  getTelemetry: () => GeneralTelemetrySnapshot;
  getDjRoleId?: (guildId: string) => string | null;
  getAllowedUserIds?: (guildId: string) => string[];
  dmRateLimiter?: DmCooldownTracker;
  dmService?: DmNotificationService;
}

export async function executeGeneralCommand(
  input: {
    command: GeneralCommandName;
    guild: Guild;
    channelId: string;
    callerUser: User;
    roleIds: string[];
    targetUser?: User | null;
    rawArg?: string;
    targetRole?: Role | null;
    targetChannelId?: string | null;
    pollQuestion?: string;
    pollOptions?: string[];
    remindWhen?: string;
    remindMessage?: string;
    channelSend?: (payload: {
      content: string;
      allowedMentions: { parse: Array<'users'>; repliedUser: false };
    }) => Promise<unknown>;
    isSlash?: boolean;
  },
  deps: GeneralCommandDeps,
  responder: GeneralResponder
): Promise<boolean> {
  const { config, brand, polls, reminderBridge } = deps;
  const cmd = input.command;
  if (!HANDLED_GENERAL_COMMANDS.has(cmd)) return false;

  const access = evaluatePlaybackPermission({
    userId: input.callerUser.id,
    guildId: input.guild.id,
    userRoleIds: input.roleIds,
    ownerIds: config.discord.ownerIds,
    allowedUserIds: deps.getAllowedUserIds?.(input.guild.id) ?? config.discord.allowedUserIds,
    allowedGuildIds: config.discord.allowedGuildIds,
    djRoleId: deps.getDjRoleId?.(input.guild.id) ?? null
  });

  if (!access.allowed) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
    });
    return true;
  }

  const banner = resolveBannerPresentation(config.discord.bannerUrl);
  const telemetry = deps.getTelemetry();

  switch (cmd) {
    case 'about': {
      await responder.send({
        embeds: [buildAboutEmbed(config, brand, banner.imageUrl)],
        files: banner.files
      });
      return true;
    }

    case 'uptime': {
      await responder.send({ embeds: [buildUptimeEmbed(telemetry, brand)] });
      return true;
    }

    case 'invite': {
      if (access.role !== 'owner') {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Owner Only',
              PERMISSION_ERRORS.botOwnerRequired,
              brand
            )
          ]
        });
        return true;
      }
      if (!config.discord.clientId) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed('Missing Client ID', 'DISCORD_CLIENT_ID is not configured in `.env`.', brand)
          ]
        });
        return true;
      }
      const inviteUrl = buildBotInviteUrl(config.discord.clientId);
      await responder.send({
        ephemeral: true,
        embeds: [
          buildSuccessEmbed(
            'Scoped Invite Link',
            `Add ${BRAND_NAME} to an approved server with \`bot\` + \`applications.commands\`:\n[Open Discord OAuth Authorize](${inviteUrl})`,
            brand
          )
        ]
      });
      return true;
    }

    case 'support': {
      await responder.send({ embeds: [buildSupportEmbed(config, brand)] });
      return true;
    }

    case 'avatar': {
      const targetUser = input.targetUser ?? input.callerUser;
      const fetchedUser =
        (await input.guild.client.users.fetch(targetUser.id, { force: true }).catch(() => null)) ??
        targetUser;
      const member = await input.guild.members.fetch(fetchedUser.id).catch(() => null);
      const payload = buildAvatarPayload(
        fetchedUser,
        member,
        member?.avatar ? 'server' : 'global',
        brand
      );
      await responder.send(payload);
      return true;
    }

    case 'banner': {
      const targetUser = input.targetUser ?? input.callerUser;
      const fullUser =
        (await input.guild.client.users.fetch(targetUser.id, { force: true }).catch(() => null)) ??
        (await targetUser.fetch(true).catch(() => targetUser));
      await responder.send(buildBannerPayload(fullUser, brand));
      return true;
    }

    case 'userinfo': {
      const requested = input.targetUser ?? input.callerUser;
      const targetUser =
        (await input.guild.client.users.fetch(requested.id, { force: true }).catch(() => null)) ??
        requested;
      const member = await input.guild.members.fetch(targetUser.id).catch(() => null);
      const isServerMember = Boolean(member);

      const nonEveryoneRoles = member
        ? [...member.roles.cache.values()]
            .filter((r) => r.id !== input.guild.id)
            .sort((a, b) => b.position - a.position)
        : [];
      const highestRole = nonEveryoneRoles[0] ? `<@&${nonEveryoneRoles[0].id}>` : 'None';
      const roleMentions =
        nonEveryoneRoles.length > 0
          ? nonEveryoneRoles
              .slice(0, 10)
              .map((r) => `<@&${r.id}>`)
              .join(', ') + (nonEveryoneRoles.length > 10 ? ` +${nonEveryoneRoles.length - 10} more` : '')
          : 'None';

      const displayName = member?.displayName ?? targetUser.globalName ?? targetUser.username;
      const usernameDisplay =
        targetUser.discriminator && targetUser.discriminator !== '0'
          ? targetUser.tag
          : `@${targetUser.username}`;
      const avatarUrls = getBestAvatarUrls(targetUser, member);
      const createdUnix = Math.floor(targetUser.createdTimestamp / 1000);

      const fields: Array<{ name: string; value: string; inline: boolean }> = [
        { name: 'Username', value: usernameDisplay, inline: true },
        { name: 'Display Name', value: displayName, inline: true },
        { name: 'User ID', value: `\`${targetUser.id}\``, inline: true },
        { name: 'Account Created', value: `<t:${createdUnix}:D> (<t:${createdUnix}:R>)`, inline: true },
        {
          name: 'Server Membership',
          value: isServerMember ? `Member of **${input.guild.name}**` : `Not a member of **${input.guild.name}**`,
          inline: true
        }
      ];

      if (member) {
        const joinedUnix = member.joinedTimestamp
          ? Math.floor(member.joinedTimestamp / 1000)
          : null;
        fields.push(
          {
            name: 'Joined Server',
            value: joinedUnix ? `<t:${joinedUnix}:D> (<t:${joinedUnix}:R>)` : 'Unavailable',
            inline: true
          },
          { name: 'Highest Role', value: highestRole, inline: true },
          {
            name: `Roles (${nonEveryoneRoles.length})`,
            value: roleMentions.slice(0, 1000),
            inline: false
          }
        );
      } else {
        fields.push({
          name: 'Bot Account',
          value: targetUser.bot ? 'Yes' : 'No',
          inline: true
        });
      }

      const embed = new EmbedBuilder()
        .setColor(member?.displayColor && member.displayColor !== 0 ? member.displayColor : SURFACE_COLOR)
        .setAuthor({
          name: `${BRAND_NAME} · ${isServerMember ? 'Member Information' : 'Global User Information'}`,
          iconURL: brand?.botAvatarUrl || undefined
        })
        .setTitle(displayName)
        .setThumbnail(avatarUrls.serverUrl ?? avatarUrls.globalUrl)
        .addFields(fields)
        .setTimestamp()
        .setFooter({
          text: `ID: ${targetUser.id} · ${BRAND_NAME} · ${BRAND_TAGLINE}`,
          iconURL: brand?.botAvatarUrl || undefined
        });

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'serverinfo': {
      await responder.send({ embeds: [buildServerInfoEmbed(input.guild, config, brand)] });
      return true;
    }

    case 'botinfo': {
      await responder.send({ embeds: [buildBotInfoEmbed(config, telemetry, brand)] });
      return true;
    }

    case 'membercount': {
      const members = [...input.guild.members.cache.values()];
      const cachedTotal = members.length;
      const bots = members.filter((m) => m.user.bot).length;
      const humans = cachedTotal - bots;
      const inVoice = members.filter((m) => Boolean(m.voice.channelId)).length;

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Member Count`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(input.guild.name)
        .addFields(
          { name: 'Total Members', value: `**${input.guild.memberCount.toLocaleString()}**`, inline: true },
          { name: 'Humans (Cached)', value: `${humans}`, inline: true },
          { name: 'Bots (Cached)', value: `${bots}`, inline: true },
          { name: 'In Voice Now', value: `${inVoice}`, inline: true }
        )
        .setTimestamp()
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

      const icon = input.guild.iconURL({ size: 256 });
      if (icon) embed.setThumbnail(icon);
      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'roleinfo': {
      let role: Role | null | undefined = input.targetRole;
      if (!role && input.rawArg) {
        const cleaned = input.rawArg.trim();
        const mentionMatch = cleaned.match(/^<@&(\d{15,22})>$/) ?? cleaned.match(/^(\d{15,22})$/);
        if (mentionMatch) {
          role =
            input.guild.roles.cache.get(mentionMatch[1]!) ??
            (await input.guild.roles.fetch(mentionMatch[1]!).catch(() => null));
        } else {
          const lower = cleaned.toLowerCase();
          const lowerNoAt = cleaned.replace(/^@/, '').toLowerCase();
          role =
            [...input.guild.roles.cache.values()].find(
              (r) =>
                r.name.toLowerCase() === lower ||
                r.name.toLowerCase() === lowerNoAt ||
                r.name.toLowerCase() === `@${lowerNoAt}` ||
                (lowerNoAt === 'everyone' && r.id === input.guild.id)
            ) ?? (lowerNoAt === 'everyone' ? input.guild.roles.everyone : null);
        }
      }
      if (!role) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Role Not Found',
              'Mention a role, provide a role ID, or type the exact role name (e.g. `roleinfo @DJ`).',
              brand
            )
          ]
        });
        return true;
      }

      const keyPerms = new PermissionsBitField(role.permissions.bitfield)
        .toArray()
        .filter((p) =>
          [
            'Administrator',
            'ManageGuild',
            'ManageChannels',
            'ManageRoles',
            'KickMembers',
            'BanMembers',
            'MoveMembers',
            'MuteMembers',
            'DeafenMembers'
          ].includes(p)
        );

      const embed = new EmbedBuilder()
        .setColor(role.color || ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Role Info`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(role.name)
        .addFields(
          { name: 'Role ID', value: `\`${role.id}\``, inline: true },
          { name: 'Color', value: `\`${role.hexColor}\``, inline: true },
          { name: 'Position', value: `${role.position}`, inline: true },
          { name: 'Members', value: `${role.members.size}`, inline: true },
          { name: 'Hoisted', value: role.hoist ? 'Yes' : 'No', inline: true },
          { name: 'Mentionable', value: role.mentionable ? 'Yes' : 'No', inline: true },
          {
            name: 'Key Permissions',
            value: keyPerms.length > 0 ? keyPerms.map((p) => `\`${p}\``).join(', ') : 'Standard member permissions',
            inline: false
          }
        )
        .setTimestamp()
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'channelinfo': {
      let targetChanId = input.targetChannelId ?? null;
      if (!targetChanId && input.rawArg) {
        const parsedId = parseChannelMentionOrId(input.rawArg.trim());
        if (parsedId) {
          targetChanId = parsedId;
        } else {
          const lower = input.rawArg.trim().replace(/^#/, '').toLowerCase();
          const byName = [...input.guild.channels.cache.values()].find(
            (c) => c.name.toLowerCase() === lower
          );
          targetChanId = byName?.id ?? null;
        }
      }
      if (!targetChanId) targetChanId = input.channelId;

      const ch =
        input.guild.channels.cache.get(targetChanId) ??
        (await input.guild.channels.fetch(targetChanId).catch(() => null));
      if (!ch) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed('Channel Not Found', 'Specify a valid `#channel` or channel ID.', brand)
          ]
        });
        return true;
      }

      const typeLabel = ChannelType[ch.type] ?? String(ch.type);
      const extraFields: Array<{ name: string; value: string; inline?: boolean }> = [];
      if ('bitrate' in ch && typeof ch.bitrate === 'number') {
        extraFields.push({
          name: 'Voice Audio',
          value: `${Math.round(ch.bitrate / 1000)} kbps · Limit: ${'userLimit' in ch && ch.userLimit ? ch.userLimit : 'Unlimited'}`,
          inline: true
        });
      }
      if ('rateLimitPerUser' in ch && typeof ch.rateLimitPerUser === 'number') {
        extraFields.push({
          name: 'Slowmode',
          value: ch.rateLimitPerUser > 0 ? `${ch.rateLimitPerUser}s` : 'Off',
          inline: true
        });
      }
      if ('topic' in ch && typeof ch.topic === 'string' && ch.topic.trim()) {
        extraFields.push({ name: 'Topic', value: ch.topic.slice(0, 300), inline: false });
      }

      const embed = new EmbedBuilder()
        .setColor(SURFACE_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Channel Info`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`#${ch.name}`)
        .addFields(
          { name: 'Channel ID', value: `\`${ch.id}\``, inline: true },
          { name: 'Type', value: `\`${typeLabel}\``, inline: true },
          { name: 'Category', value: ch.parent ? ch.parent.name : 'None', inline: true },
          ...extraFields,
          {
            name: 'Created',
            value: ch.createdTimestamp ? `<t:${Math.floor(ch.createdTimestamp / 1000)}:D>` : 'Unknown',
            inline: true
          }
        )
        .setTimestamp()
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'emojiinfo': {
      const raw = (input.rawArg ?? '').trim();
      if (!raw) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Emoji Required',
              'Provide a custom server emoji, emoji ID, or emoji name (e.g. `emojiinfo :anu:`).',
              brand
            )
          ]
        });
        return true;
      }

      const customMatch = raw.match(/^<(a?):([A-Za-z0-9_]+):(\d{15,22})>$/);
      const emojiId = customMatch?.[3] ?? (/^\d{15,22}$/.test(raw) ? raw : null);
      const guildEmoji = emojiId
        ? input.guild.emojis.cache.get(emojiId) ??
          (await input.guild.emojis.fetch(emojiId).catch(() => null))
        : [...input.guild.emojis.cache.values()].find(
            (e) => (e.name ?? '').toLowerCase() === raw.replace(/^:+|:+$/g, '').toLowerCase()
          ) ?? null;

      if (!guildEmoji && !customMatch) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Custom Emoji Not Found',
              `Could not find custom emoji \`${raw}\`. Unicode standard emojis do not have server IDs.`,
              brand
            )
          ]
        });
        return true;
      }

      const animated = guildEmoji ? Boolean(guildEmoji.animated) : Boolean(customMatch?.[1]);
      const id = guildEmoji?.id ?? customMatch![3]!;
      const name = guildEmoji?.name ?? customMatch![2]!;
      const ext = animated ? 'gif' : 'png';
      const cdnUrl = guildEmoji?.imageURL({ size: 256, extension: ext }) ?? `https://cdn.discordapp.com/emojis/${id}.${ext}?size=256`;

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Emoji Info`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`:${name}:`)
        .setThumbnail(cdnUrl)
        .addFields(
          { name: 'Emoji ID', value: `\`${id}\``, inline: true },
          { name: 'Animated', value: animated ? 'Yes (GIF)' : 'No (PNG)', inline: true },
          { name: 'Markdown', value: `\`<${animated ? 'a' : ''}:${name}:${id}>\``, inline: false }
        )
        .setTimestamp()
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel('Open Image URL').setStyle(ButtonStyle.Link).setURL(cdnUrl)
      );

      await responder.send({
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      });
      return true;
    }

    case 'timestamp': {
      const raw = (input.rawArg ?? '').trim();
      let date = new Date();
      if (raw) {
        if (/^-?\d{9,13}$/.test(raw)) {
          const n = Number(raw);
          date = new Date(raw.length <= 10 ? n * 1000 : n);
        } else {
          const parsed = Date.parse(raw);
          if (!Number.isFinite(parsed)) {
            await responder.send({
              ephemeral: true,
              embeds: [
                buildErrorEmbed(
                  'Invalid Date/Timestamp',
                  'Pass `now`, a Unix timestamp (`1700000000`), or an ISO date (`2026-12-31T20:00:00Z`).',
                  brand
                )
              ]
            });
            return true;
          }
          date = new Date(parsed);
        }
      }

      const unix = Math.floor(date.getTime() / 1000);
      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Discord Timestamps`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`Unix ${unix}`)
        .setDescription(
          [
            `• Full Date & Time: \`<t:${unix}:F>\` -> <t:${unix}:F>`,
            `• Relative: \`<t:${unix}:R>\` -> <t:${unix}:R>`,
            `• Short Time: \`<t:${unix}:t>\` -> <t:${unix}:t>`,
            `• Short Date: \`<t:${unix}:d>\` -> <t:${unix}:d>`
          ].join('\n')
        )
        .setFooter({ text: `UTC: ${date.toISOString()} · ${BRAND_NAME}`, iconURL: brand?.botAvatarUrl || undefined });

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'choose': {
      const raw = (input.rawArg ?? '').trim();
      const parts = raw.includes('|')
        ? raw.split('|').map((s) => s.trim()).filter(Boolean)
        : raw.includes(',')
          ? raw.split(',').map((s) => s.trim()).filter(Boolean)
          : tokenizeCommandArgs(raw);
      if (parts.length < 2) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Provide Options',
              'Pass at least two options separated by `|` (example: `choose After Hours | Dawn FM | Starboy`).',
              brand
            )
          ]
        });
        return true;
      }
      const picked = parts[crypto.randomInt(0, parts.length)]!;
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(ACCENT_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Decision`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle(picked)
            .setDescription(`Selected from ${parts.length} options:\n${parts.map((p) => `• ${p}`).join('\n')}`)
            .setFooter({ text: `Requested by ${input.callerUser.username}`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return true;
    }

    case '8ball': {
      const question = (input.rawArg ?? '').trim();
      if (!question) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Question Required', 'Ask a question (example: `8ball Should we queue Dawn FM?`).', brand)]
        });
        return true;
      }
      const replyText = EIGHT_BALL_ANSWERS[crypto.randomInt(0, EIGHT_BALL_ANSWERS.length)]!;
      await responder.send({
        embeds: [
          new EmbedBuilder()
            .setColor(ACCENT_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Oracle 8-Ball`, iconURL: brand?.botAvatarUrl || undefined })
            .addFields(
              { name: 'Question', value: question.slice(0, 300), inline: false },
              { name: 'Answer', value: `**${replyText}**`, inline: false }
            )
            .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        ]
      });
      return true;
    }

    case 'calculator': {
      const expr = (input.rawArg ?? '').trim();
      if (!expr) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Expression Required',
              'Provide a math expression (example: `calc (120 + 35) * 2 / sqrt(25)`).',
              brand
            )
          ]
        });
        return true;
      }
      try {
        const result = evaluateSafeMathExpression(expr);
        const formatted = Number.isInteger(result) ? String(result) : Number(result.toFixed(8)).toString();
        await responder.send({
          embeds: [
            new EmbedBuilder()
              .setColor(ACCENT_COLOR)
              .setAuthor({ name: `${BRAND_NAME} · Calculator`, iconURL: brand?.botAvatarUrl || undefined })
              .addFields(
                { name: 'Expression', value: `\`${expr}\``, inline: false },
                { name: 'Result', value: `\`${formatted}\``, inline: false }
              )
              .setFooter({ text: 'Safe arithmetic parser · No code evaluation', iconURL: brand?.botAvatarUrl || undefined })
          ]
        });
      } catch (err) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Expression', sanitizeErrorMessage(err), brand)]
        });
      }
      return true;
    }

    case 'poll': {
      const question = (input.pollQuestion ?? '').trim();
      const opts = (input.pollOptions ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
      if (!question || opts.length < 2) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Poll',
              'Provide a question and at least two options (example: `poll Favorite track? | Option 1 | Option 2`).',
              brand
            )
          ]
        });
        return true;
      }

      const poll = polls.create({
        guildId: input.guild.id,
        question,
        options: opts.slice(0, 4),
        creatorId: input.callerUser.id
      });
      const rendered = polls.render(poll, brand);
      await responder.send({
        embeds: rendered.embeds,
        components: rendered.components
      });
      return true;
    }

    case 'remindme': {
      const whenRaw = (input.remindWhen ?? '').trim();
      const messageText = (input.remindMessage ?? '').trim();
      const durationMs = parseReminderDurationMs(whenRaw);
      if (!durationMs || !messageText) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Reminder',
              'Specify a delay (`5s`–`30d`) and reminder message, e.g. `remindme 10m Take a break`.',
              brand
            )
          ]
        });
        return true;
      }

      try {
        const dueDate = new Date(Date.now() + durationMs);
        await reminderBridge.reminderOp({
          action: 'create',
          guildId: input.guild.id,
          channelId: input.channelId,
          userId: input.callerUser.id,
          message: messageText.slice(0, 400),
          dueAt: dueDate.toISOString()
        });
        if (deps.dmService) {
          void deps.dmService.sendImmediateDm({
            target: input.callerUser,
            userId: input.callerUser.id,
            guildId: input.guild.id,
            category: 'community',
            eventType: 'reminder_created',
            mandatory: false,
            payload: {
              guildName: input.guild.name,
              channelId: input.channelId,
              message: messageText.slice(0, 400),
              dueAt: dueDate.toISOString()
            }
          });
        }
        const dueUnix = Math.floor(dueDate.getTime() / 1000);
        await responder.send({
          embeds: [
            buildSuccessEmbed(
              'Reminder Scheduled',
              `I will remind <@${input.callerUser.id}> <t:${dueUnix}:R> (<t:${dueUnix}:t>):\n> ${messageText.slice(0, 400)}`,
              brand
            )
          ]
        });
      } catch (err) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Reminder Failed', sanitizeErrorMessage(err), brand)]
        });
      }
      return true;
    }

    case 'say': {
      const content = (input.rawArg ?? '').trim();
      if (!content) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Message Required', 'Provide text for Teaa~ to send (`$say <message>`).', brand)]
        });
        return true;
      }
      if (content.length > 2000) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Message Too Long',
              `Discord limits messages to 2,000 characters (got ${content.length}).`,
              brand
            )
          ]
        });
        return true;
      }

      const sendFn =
        input.channelSend ??
        (async (payload: { content: string; allowedMentions: { parse: Array<'users'>; repliedUser: false } }) => {
          const ch = input.guild.channels.cache.get(input.channelId);
          if (!ch || !('send' in ch)) {
            throw new Error('Cannot send messages in this channel.');
          }
          return (ch as { send: (p: unknown) => Promise<unknown> }).send(payload);
        });

      const channelObj = input.guild.channels.cache.get(input.channelId);
      const botMember = input.guild.members.me;
      if (channelObj && botMember && 'permissionsFor' in channelObj) {
        const perms = channelObj.permissionsFor(botMember);
        if (perms && !perms.has(PermissionsBitField.Flags.SendMessages)) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Missing Channel Permission',
                'Teaa~ does not have permission to send messages in this channel.',
                brand
              )
            ]
          });
          return true;
        }
        const customEmojis = [...content.matchAll(/<a?:[a-zA-Z0-9_]+:(\d{15,22})>/g)].map((m) => m[1]!);
        if (
          customEmojis.length > 0 &&
          perms &&
          !perms.has(PermissionsBitField.Flags.UseExternalEmojis) &&
          customEmojis.some((id) => !input.guild.emojis?.cache?.has(id))
        ) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'External Emoji Permission Missing',
                'Teaa~ needs the **Use External Emojis** permission in this channel to send custom emojis from other servers.',
                brand
              )
            ]
          });
          return true;
        }
      }

      try {
        await sendFn({
          content,
          allowedMentions: { parse: ['users'], repliedUser: false }
        });
        if (input.isSlash) {
          await responder.send({
            ephemeral: true,
            content: 'Message sent.',
            embeds: []
          });
        }
      } catch (err) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Failed to Send Message', sanitizeErrorMessage(err), brand)]
        });
      }
      return true;
    }

    case 'dm': {
      const targetUser = input.targetUser;
      const body = (input.rawArg ?? '').trim();
      if (!targetUser) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Recipient Required', 'Use `$dm @user <message>` or `$dm <userID> <message>`.', brand)]
        });
        return true;
      }
      if (targetUser.bot) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Recipient', 'Teaa~ cannot send direct messages to bot accounts.', brand)]
        });
        return true;
      }
      if (!body) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Message Required', 'Provide a direct message body after the recipient.', brand)]
        });
        return true;
      }
      if (body.length > 2000) {
        await responder.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Message Too Long',
              `Discord DMs are limited to 2,000 characters (got ${body.length}).`,
              brand
            )
          ]
        });
        return true;
      }

      const limiter = deps.dmRateLimiter ?? defaultDmRateLimiter;
      const limitCheck = limiter.checkAndConsume(input.callerUser.id, targetUser.id);
      if (!limitCheck.allowed) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('DM Cooldown Active', limitCheck.reason, brand)]
        });
        return true;
      }

      try {
        await targetUser.send({
          content: body,
          allowedMentions: { parse: [] }
        });
        // Never echo or log DM contents in confirmation messages or server logs
        await responder.send({
          ephemeral: true,
          embeds: [
            buildSuccessEmbed(
              'Direct Message Delivered',
              `Sent a direct message to <@${targetUser.id}>.`,
              brand
            )
          ]
        });
      } catch (err) {
        const code = (err as { code?: unknown } | null)?.code;
        const reason =
          code === 50007
            ? `<@${targetUser.id}> has direct messages disabled or has blocked direct messages from Teaa~.`
            : code === 10013
              ? 'That Discord user no longer exists or is unavailable.'
              : 'Discord rejected the direct message request.';
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Unable to Deliver DM', reason, brand)]
        });
      }
      return true;
    }

    case 'permissions': {
      const targetUser = input.targetUser ?? input.callerUser;
      const member = await input.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Member Required', 'Target member is not in this server.', brand)]
        });
        return true;
      }
      const keyPerms = member.permissions.toArray().filter((p) =>
        [
          'Administrator',
          'ManageGuild',
          'ManageChannels',
          'ManageRoles',
          'ManageMessages',
          'KickMembers',
          'BanMembers',
          'ModerateMembers',
          'MoveMembers',
          'MuteMembers',
          'DeafenMembers'
        ].includes(p)
      );

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Permissions`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`Key Permissions for ${member.displayName}`)
        .setDescription(
          keyPerms.length > 0
            ? keyPerms.map((p) => `• \`${p}\``).join('\n')
            : '*Standard member permissions (no key administrative/moderation permissions).*'
        )
        .setFooter({ text: `${BRAND_NAME} · ${input.guild.name}`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp();

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'servericon': {
      const iconUrl = input.guild.iconURL({ size: 4096, extension: 'png' });
      if (!iconUrl) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('No Icon', `**${input.guild.name}** does not have a server icon set.`, brand)]
        });
        return true;
      }

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Server Icon`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(input.guild.name)
        .setImage(iconUrl)
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp();

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel('Open Full Size').setStyle(ButtonStyle.Link).setURL(iconUrl)
      );

      await responder.send({
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      });
      return true;
    }

    case 'serverbanner': {
      const bannerUrl = input.guild.bannerURL({ size: 4096, extension: 'png' });
      if (!bannerUrl) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('No Banner', `**${input.guild.name}** does not have a server banner artwork set.`, brand)]
        });
        return true;
      }

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: `${BRAND_NAME} · Server Banner`, iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(input.guild.name)
        .setImage(bannerUrl)
        .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp();

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel('Open Full Size').setStyle(ButtonStyle.Link).setURL(bannerUrl)
      );

      await responder.send({
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      });
      return true;
    }

    case 'quote': {
      const msgId = (input.rawArg ?? '').trim();
      if (!msgId || !/^\d{15,22}$/.test(msgId)) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Message ID Required', 'Usage: `$quote <messageId>`', brand)]
        });
        return true;
      }
      const textCh = input.guild.channels.cache.get(input.channelId) as TextChannel | undefined;
      const targetMsg = textCh ? await textCh.messages.fetch(msgId).catch(() => null) : null;
      if (!targetMsg) {
        await responder.send({
          ephemeral: true,
          embeds: [buildErrorEmbed('Message Not Found', `Could not find message \`${msgId}\` in this channel.`, brand)]
        });
        return true;
      }

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({
          name: targetMsg.author.username,
          iconURL: targetMsg.author.displayAvatarURL({ size: 256 })
        })
        .setDescription(targetMsg.content || '*Message content empty or attachment only.*')
        .addFields({ name: 'Jump to Message', value: `[Open Original](${targetMsg.url})`, inline: true })
        .setFooter({ text: `${BRAND_NAME} · Quoted Message`, iconURL: brand?.botAvatarUrl || undefined })
        .setTimestamp(targetMsg.createdTimestamp);

      await responder.send({ embeds: [embed] });
      return true;
    }

    case 'botstats': {
      await responder.send({ embeds: [buildBotInfoEmbed(config, telemetry, brand)] });
      return true;
    }
  }
}

export async function handleGeneralSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: GeneralCommandDeps
): Promise<boolean> {
  const cmd = interaction.commandName as GeneralCommandName;
  if (!HANDLED_GENERAL_COMMANDS.has(cmd)) return false;

  if (!interaction.guildId || !interaction.guild) {
    await interaction.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        buildErrorEmbed(
          'Server Required',
          `General ${BRAND_NAME} commands must be run inside an approved server.`,
          deps.brand
        )
      ]
    });
    return true;
  }

  const roleIds =
    interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
      ? interaction.member.roles
      : interaction.member && 'roles' in interaction.member && 'cache' in interaction.member.roles
        ? [...interaction.member.roles.cache.keys()]
        : [];

  return executeGeneralCommand(
    {
      command: cmd,
      guild: interaction.guild,
      channelId: interaction.channelId,
      callerUser: interaction.user,
      roleIds,
      targetUser:
        cmd === 'dm'
          ? interaction.options.getUser('user', true)
          : cmd === 'avatar' || cmd === 'banner' || cmd === 'userinfo'
            ? interaction.options.getUser('member') ?? interaction.user
            : undefined,
      targetRole:
        cmd === 'roleinfo' ? (interaction.options.getRole('role') as Role | null) : undefined,
      targetChannelId:
        cmd === 'channelinfo' ? interaction.options.getChannel('channel')?.id ?? null : undefined,
      rawArg:
        cmd === 'emojiinfo'
          ? interaction.options.getString('emoji', true)
          : cmd === 'timestamp'
            ? interaction.options.getString('value') ?? ''
            : cmd === 'choose'
              ? interaction.options.getString('options', true)
              : cmd === '8ball'
                ? interaction.options.getString('question', true)
                : cmd === 'calculator'
                  ? interaction.options.getString('expression', true)
                  : cmd === 'say' || cmd === 'dm'
                    ? interaction.options.getString('message', true)
                    : undefined,
      channelSend:
        cmd === 'say' && interaction.channel && 'send' in interaction.channel
          ? (payload) =>
              (interaction.channel as { send: (p: unknown) => Promise<unknown> }).send(payload)
          : undefined,
      isSlash: true,
      pollQuestion: cmd === 'poll' ? interaction.options.getString('question', true) : undefined,
      pollOptions:
        cmd === 'poll'
          ? ([
              interaction.options.getString('option1', true),
              interaction.options.getString('option2', true),
              interaction.options.getString('option3'),
              interaction.options.getString('option4')
            ].filter((v): v is string => Boolean(v)))
          : undefined,
      remindWhen: cmd === 'remindme' ? interaction.options.getString('when', true) : undefined,
      remindMessage: cmd === 'remindme' ? interaction.options.getString('message', true) : undefined
    },
    deps,
    {
      send: (payload) =>
        interaction.reply({
          content: payload.content,
          embeds: payload.embeds,
          components: payload.components,
          files: payload.files,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        })
    }
  );
}

export async function handleGeneralPrefixCommand(
  message: Message,
  command: GeneralCommandName,
  rawArgs: string,
  deps: GeneralCommandDeps
): Promise<boolean> {
  if (!message.guild || !HANDLED_GENERAL_COMMANDS.has(command)) return false;
  const member =
    message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  const roleIds = member?.roles?.cache ? [...member.roles.cache.keys()] : [];

  let targetUser: User | null | undefined;
  let effectiveRawArg = rawArgs;
  let pollQuestion: string | undefined;
  let pollOptions: string[] | undefined;
  let remindWhen: string | undefined;
  let remindMessage: string | undefined;

  if (command === 'avatar' || command === 'banner' || command === 'userinfo') {
    const tokens = tokenizeCommandArgs(rawArgs);
    if (tokens[0]) {
      const explicitId = parseUserMentionOrId(tokens[0]);
      targetUser = explicitId
        ? (await message.guild.client.users.fetch(explicitId, { force: true }).catch(() => null)) ??
          (await resolveDiscordUserByArg(message.guild, tokens[0]))
        : await resolveDiscordUserByArg(message.guild, tokens[0]);
      if (!targetUser) {
        await message.reply({
          embeds: [
            buildErrorEmbed('User Unavailable', `Could not find a Discord user matching \`${tokens[0]}\`.`, deps.brand)
          ]
        });
        return true;
      }
    } else {
      targetUser = message.author;
    }
  } else if (command === 'dm') {
    const dmMatch = rawArgs.trim().match(/^(\S+)(?:\s+([\s\S]+))?$/);
    const recipientToken = dmMatch?.[1];
    if (!recipientToken) {
      await message.reply({
        embeds: [
          buildErrorEmbed(
            'Recipient Required',
            'Use `$dm @user <message>` or `$dm <userID> <message>`.',
            deps.brand
          )
        ]
      });
      return true;
    }
    targetUser = await resolveDiscordUserByArg(message.guild, recipientToken);
    if (!targetUser) {
      await message.reply({
        embeds: [
          buildErrorEmbed(
            'User Unavailable',
            `Could not find a valid Discord user for \`${recipientToken}\`.`,
            deps.brand
          )
        ]
      });
      return true;
    }
    effectiveRawArg = dmMatch?.[2] ?? '';
  } else if (command === 'poll') {
    const parsedPoll = parsePollArguments(rawArgs);
    if ('error' in parsedPoll) {
      await message.reply({
        embeds: [buildErrorEmbed('Poll Usage', parsedPoll.error, deps.brand)]
      });
      return true;
    }
    pollQuestion = parsedPoll.question;
    pollOptions = parsedPoll.options;
  } else if (command === 'remindme') {
    const match = rawArgs.trim().match(/^(\S+)\s+([\s\S]+)$/);
    if (!match) {
      await message.reply({
        embeds: [
          buildErrorEmbed(
            'Reminder Usage',
            'Provide a delay and message, e.g. `remindme 10m Take a break`.',
            deps.brand
          )
        ]
      });
      return true;
    }
    remindWhen = match[1];
    remindMessage = match[2];
  }

  return executeGeneralCommand(
    {
      command,
      guild: message.guild,
      channelId: message.channelId,
      callerUser: message.author,
      roleIds,
      targetUser,
      rawArg: effectiveRawArg,
      pollQuestion,
      pollOptions,
      remindWhen,
      remindMessage,
      channelSend:
        message.channel && 'send' in message.channel
          ? (payload) =>
              (message.channel as { send: (p: unknown) => Promise<unknown> }).send(payload)
          : undefined,
      isSlash: false
    },
    deps,
    {
      send: (payload) =>
        message.reply({
          content: payload.content,
          embeds: payload.embeds,
          components: payload.components,
          files: payload.files
        })
    }
  );
}

export async function handlePollButtonInteraction(
  interaction: ButtonInteraction,
  polls: PollRegistry,
  config: SonoraConfig,
  brand?: EmbedBrandContext,
  getDjRoleId?: (guildId: string) => string | null,
  getAllowedUserIds?: (guildId: string) => string[]
): Promise<boolean> {
  if (!interaction.customId.startsWith('sonora:poll:')) return false;

  const parts = interaction.customId.split(':');
  // sonora:poll:<pollId>:vote:<idx> | sonora:poll:<pollId>:close
  const pollId = parts[2];
  const action = parts[3];
  const arg = parts[4];

  const poll = pollId ? polls.get(pollId) : undefined;
  if (!poll) {
    await interaction.reply({
      ephemeral: true,
      embeds: [buildErrorEmbed('Poll Expired', 'This poll is no longer active in memory.', brand)]
    });
    return true;
  }

  const roleIds =
    interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
      ? interaction.member.roles
      : interaction.member && 'roles' in interaction.member && 'cache' in interaction.member.roles
        ? [...interaction.member.roles.cache.keys()]
        : [];

  const access = evaluatePlaybackPermission({
    userId: interaction.user.id,
    guildId: interaction.guildId ?? poll.guildId,
    userRoleIds: roleIds,
    ownerIds: config.discord.ownerIds,
    allowedUserIds:
      (interaction.guildId ? getAllowedUserIds?.(interaction.guildId) : undefined) ??
      config.discord.allowedUserIds,
    allowedGuildIds: config.discord.allowedGuildIds,
    djRoleId: interaction.guildId ? getDjRoleId?.(interaction.guildId) ?? null : null
  });
  if (!access.allowed) {
    await interaction.reply({
      ephemeral: true,
      embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
    });
    return true;
  }

  if (action === 'close') {
    if (interaction.user.id !== poll.creatorId && access.role !== 'owner') {
      await interaction.reply({
        ephemeral: true,
        embeds: [buildErrorEmbed('Poll Creator Only', 'Only the poll creator or an owner can close it.', brand)]
      });
      return true;
    }
    polls.close(poll.id);
    const rendered = polls.render(poll, brand);
    await interaction.update({ embeds: rendered.embeds, components: rendered.components });
    return true;
  }

  if (action === 'vote') {
    const idx = Number.parseInt(arg ?? '', 10);
    const updated = polls.vote(poll.id, interaction.user.id, idx);
    if (!updated) {
      await interaction.reply({
        ephemeral: true,
        embeds: [buildErrorEmbed('Poll Closed', 'This poll is already closed.', brand)]
      });
      return true;
    }
    const rendered = polls.render(updated, brand);
    await interaction.update({ embeds: rendered.embeds, components: rendered.components });
    return true;
  }

  return false;
}

export function buildExtendedPingEmbedForText(
  telemetry: GeneralTelemetrySnapshot,
  config: SonoraConfig,
  brand?: EmbedBrandContext
): { embeds: EmbedBuilder[]; files: ReturnType<typeof resolveBannerPresentation>['files'] } {
  const banner = resolveBannerPresentation(config.discord.bannerUrl);
  return {
    embeds: [
      buildPingEmbed({
        wsPingMs: telemetry.wsPingMs,
        bridgeConnected: telemetry.bridgeConnected,
        lavalinkConnected: telemetry.lavalinkConnected,
        lavalinkNodeId: telemetry.lavalinkNodeId,
        lavalinkPingMs: telemetry.lavalinkPingMs,
        config,
        brand,
        bannerImageUrl: banner.imageUrl
      })
    ],
    files: banner.files
  };
}
