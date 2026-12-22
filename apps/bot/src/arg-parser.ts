import type { Guild, GuildMember, StageChannel, User, VoiceChannel } from 'discord.js';
import { ChannelType } from 'discord.js';

/**
 * Splits a prefix command argument string into tokens while preserving `"double quoted"` and
 * `'single quoted'` phrases intact without outer quote characters.
 */
export function tokenizeCommandArgs(raw: string): string[] {
  const tokens: string[] = [];
  const input = raw.trim();
  if (!input) return tokens;

  let current = '';
  let quoteChar: '"' | "'" | null = null;
  let hasTokenStarted = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quoteChar) {
      if (ch === quoteChar) {
        quoteChar = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      hasTokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasTokenStarted || current.length > 0) {
        tokens.push(current);
        current = '';
        hasTokenStarted = false;
      }
      continue;
    }

    current += ch;
    hasTokenStarted = true;
  }

  if (hasTokenStarted || current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function parseUserMentionOrId(token: string | undefined): string | null {
  if (!token) return null;
  const trimmed = token.trim();
  const mentionMatch = trimmed.match(/^<@!?(\d{15,22})>$/);
  if (mentionMatch) return mentionMatch[1]!;
  const idMatch = trimmed.match(/^(\d{15,22})$/);
  return idMatch ? idMatch[1]! : null;
}

export function parseChannelMentionOrId(token: string | undefined): string | null {
  if (!token) return null;
  const trimmed = token.trim();
  const mentionMatch = trimmed.match(/^<#(\d{15,22})>$/);
  if (mentionMatch) return mentionMatch[1]!;
  const idMatch = trimmed.match(/^(\d{15,22})$/);
  return idMatch ? idMatch[1]! : null;
}

export function parseRoleMentionOrId(token: string | undefined): string | null {
  if (!token) return null;
  const trimmed = token.trim();
  const mentionMatch = trimmed.match(/^<@&(\d{15,22})>$/);
  if (mentionMatch) return mentionMatch[1]!;
  const idMatch = trimmed.match(/^(\d{15,22})$/);
  return idMatch ? idMatch[1]! : null;
}

/**
 * Normalizes bitrate input given either in kbps (`96`) or bps (`96000`).
 */
export function normalizeBitrateKbps(rawValue: number | string): number {
  const numeric = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
  if (!Number.isFinite(numeric)) return NaN;
  if (numeric >= 1000) {
    return Math.round(numeric / 1000);
  }
  return Math.round(numeric);
}

/**
 * Parses `$poll Question | Option 1 | Option 2 [| Option 3 | Option 4]` or quoted arguments.
 */
export function parsePollArguments(
  rawArgs: string
): { question: string; options: string[] } | { error: string } {
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return {
      error: 'Usage: `poll Question | Option 1 | Option 2 [| Option 3 | Option 4]`'
    };
  }

  const parts = trimmed.includes('|')
    ? trimmed.split('|').map((p) => p.trim()).filter(Boolean)
    : tokenizeCommandArgs(trimmed);

  if (parts.length < 3) {
    return {
      error: 'Provide a question and at least two options separated by `|`, e.g. `Best track? | Option A | Option B`.'
    };
  }

  const question = parts[0]!.slice(0, 200);
  const options = parts.slice(1, 5).map((opt) => opt.slice(0, 80)).filter(Boolean);
  if (options.length < 2) {
    return { error: 'Provide at least two non-empty poll options.' };
  }
  return { question, options };
}

/**
 * Resolves a guild member from a `@mention`, user ID, or case-insensitive username/display name.
 */
export async function resolveGuildMemberByArg(
  guild: Guild,
  token: string | undefined
): Promise<GuildMember | null> {
  if (!token) return null;
  const id = parseUserMentionOrId(token);
  if (id) {
    return guild.members.fetch(id).catch(() => null);
  }

  const normalized = token.trim().replace(/^@/, '').toLowerCase();
  if (!normalized) return null;

  const cached = [...guild.members.cache.values()].find(
    (m) =>
      m.user.username.toLowerCase() === normalized ||
      m.user.tag.toLowerCase() === normalized ||
      m.displayName.toLowerCase() === normalized
  );
  if (cached) return cached;

  // Query Gateway member chunk only briefly to avoid 10s hangs when GuildMembers intent is disabled
  const queried = await Promise.race([
    guild.members.fetch({ query: normalized, limit: 5 }).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200))
  ]);
  if (!queried) return null;
  const values = [...queried.values()];
  return (
    values.find(
      (m) =>
        m.user.username.toLowerCase() === normalized ||
        m.user.tag.toLowerCase() === normalized ||
        m.displayName.toLowerCase() === normalized
    ) ??
    values[0] ??
    null
  );
}

/**
 * Resolves a Discord User (including external user IDs when needed by `$av`, `$userinfo`, `$dm`, `/noprefix`, or `/banner`).
 */
export async function resolveDiscordUserByArg(
  guild: Guild,
  token: string | undefined
): Promise<User | null> {
  if (!token) return null;
  const id = parseUserMentionOrId(token);
  if (id) {
    const cachedMember = guild.members.cache.get(id);
    if (cachedMember) return cachedMember.user;
    const member = await guild.members.fetch(id).catch(() => null);
    if (member) return member.user;
    return guild.client.users.fetch(id).catch(() => null);
  }
  const member = await resolveGuildMemberByArg(guild, token);
  if (member) return member.user;

  const normalized = token.trim().replace(/^@/, '').toLowerCase();
  return (
    [...guild.client.users.cache.values()].find(
      (u) =>
        u.username.toLowerCase() === normalized ||
        u.globalName?.toLowerCase() === normalized ||
        u.tag.toLowerCase() === normalized
    ) ?? null
  );
}

/**
 * Resolves a guild voice or stage channel from `<#id>`, raw channel ID, or channel name.
 */
export function resolveVoiceChannelByArg(
  guild: Guild,
  token: string | undefined
): VoiceChannel | StageChannel | null {
  if (!token) return null;
  const id = parseChannelMentionOrId(token);
  const isVoice = (ch: unknown): ch is VoiceChannel | StageChannel => {
    if (!ch || typeof ch !== 'object') return false;
    const t = (ch as { type?: number }).type;
    return t === ChannelType.GuildVoice || t === ChannelType.GuildStageVoice;
  };

  if (id) {
    const ch = guild.channels.cache.get(id);
    return isVoice(ch) ? ch : null;
  }

  const normalized = token.trim().replace(/^#/, '').toLowerCase();
  if (!normalized) return null;
  const found = [...guild.channels.cache.values()].find(
    (ch) => isVoice(ch) && ch.name.toLowerCase() === normalized
  );
  return isVoice(found) ? found : null;
}
