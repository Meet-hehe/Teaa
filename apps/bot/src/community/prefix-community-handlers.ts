import { EmbedBuilder, type Guild } from 'discord.js';
import {
  runAutonomousConfessSetup,
  runAutonomousLogsSetup,
  runAutonomousSuggestSetup
} from './autonomous-setup.js';
type MaybePromise<T> = T | Promise<T>;

export interface CommunityPrefixRepo {
  getSuggestionStats(guildId: string): MaybePromise<{ total: number; pending: number; approved: number; in_progress: number; implemented: number; rejected: number }>;
  upsertSuggestionSettings(guildId: string, patch: { suggestionChannelId?: string }): MaybePromise<unknown>;
  updateSuggestionStatus(input: { guildId: string; id: number; status: 'approved' | 'rejected' | 'implemented' | 'in_progress'; reviewedBy: string; staffReason: string | null }): MaybePromise<any>;
  createSuggestion(input: { guildId: string; authorId: string; content: string; channelId?: string | null }): MaybePromise<any>;
  castSuggestionVote(suggestionId: number, userId: string, vote: 'up' | 'down'): MaybePromise<any>;
  upsertServerLogSettings(guildId: string, patch: { defaultChannelId?: string; enabled?: boolean; categories?: Record<string, boolean> }): MaybePromise<unknown>;
  getServerLogSettings(guildId: string): MaybePromise<{ enabled: boolean; defaultChannelId: string | null; categories: Record<string, boolean> }>;
  listConfessionsOwner(guildId: string, status?: 'pending'): MaybePromise<Array<{ id: number; authorId: string; content: string; status: string }>>;
  createPendingConfession(input: { guildId: string; authorId: string; content: string }): MaybePromise<any>;
  getConfessionById(id: number): MaybePromise<any>;
  updateConfessionStatus(input: { guildId: string; id: number; status: 'pending' | 'approved' | 'rejected'; reviewedBy: string; channelId?: string | null; messageId?: string | null; logMessageId?: string | null }): MaybePromise<any>;
  addConfessionReply(input: { confessionId: number; content: string }): MaybePromise<any>;
  upsertConfessionSettings(guildId: string, patch: { confessionChannelId?: string }): MaybePromise<unknown>;
  getConfessionSettings(guildId: string): MaybePromise<{ confessionChannelId: string | null; reviewRequired: boolean; cooldownSeconds: number }>;
  getVoicePrankOptIn(guildId: string, userId: string): MaybePromise<boolean>;
  setVoicePrankOptIn(guildId: string, userId: string, optedIn: boolean): MaybePromise<boolean>;
}

import {
  buildGhostPingEmbed,
  buildPublicConfessionEmbed,
  buildSuggestionButtons,
  buildSuggestionEmbed,
  isConfiguredBotOwner,
  sanitizeConfessionContent,
  SERVER_LOG_CATEGORIES,
  type ServerLogCategory
} from './community-service.js';

const TEAA_ACCENT = 0xb9a1d6;

export interface CommunityPrefixContext {
  guild?: Guild;
  guildId: string;
  userId: string;
  userTag: string;
  channelId: string;
  isAdmin: boolean;
  ownerIds: string[];
  communityRepo: CommunityPrefixRepo;
  reply: (payload: Record<string, unknown>) => Promise<unknown>;
}

export function createDefaultCommunityPrefixRepo(): CommunityPrefixRepo {
  const logSettings = new Map<string, { enabled: boolean; defaultChannelId: string | null; categories: Record<string, boolean> }>();
  const prankOptIns = new Map<string, boolean>();
  let suggestionSeq = 1;
  let confessionSeq = 1;

  return {
    getSuggestionStats: () => ({ total: 0, pending: 0, approved: 0, in_progress: 0, implemented: 0, rejected: 0 }),
    upsertSuggestionSettings: () => ({}),
    updateSuggestionStatus: () => null,
    createSuggestion: (input) => ({
      id: suggestionSeq++,
      authorId: input.authorId,
      anonymous: false,
      content: input.content,
      status: 'pending',
      staffReason: null,
      upvotes: 0,
      downvotes: 0,
      createdAt: new Date().toISOString()
    }),
    castSuggestionVote: () => null,
    upsertServerLogSettings: (guildId, patch) => {
      const cur = logSettings.get(guildId) ?? { enabled: true, defaultChannelId: null, categories: {} };
      const next = { ...cur, ...patch };
      logSettings.set(guildId, next);
      return next;
    },
    getServerLogSettings: (guildId) => logSettings.get(guildId) ?? { enabled: true, defaultChannelId: null, categories: {} },
    listConfessionsOwner: () => [],
    createPendingConfession: (input) => ({
      id: confessionSeq++,
      guildId: input.guildId,
      authorId: input.authorId,
      content: input.content,
      status: 'pending',
      createdAt: new Date().toISOString()
    }),
    getConfessionById: () => null,
    updateConfessionStatus: () => null,
    addConfessionReply: () => null,
    upsertConfessionSettings: () => ({}),
    getConfessionSettings: () => ({ confessionChannelId: null, reviewRequired: true, cooldownSeconds: 60 }),
    getVoicePrankOptIn: (guildId, userId) => Boolean(prankOptIns.get(`${guildId}:${userId}`)),
    setVoicePrankOptIn: (guildId, userId, optedIn) => {
      prankOptIns.set(`${guildId}:${userId}`, optedIn);
      return optedIn;
    }
  };
}

export async function handleCommunityPrefixCommand(
  canonical: string,
  args: string[],
  ctx: CommunityPrefixContext
): Promise<boolean> {
  const sub = (args[0] ?? '').toLowerCase();

  // ==================== $ghostping ====================
  if (canonical === 'ghostping' || canonical === 'gping') {
    const targetArg = args.join(' ').trim();
    if (sub === 'stop') {
      await ctx.reply({ content: 'Stopped active ghostping simulation.' });
      return true;
    }
    if (!targetArg || !targetArg.includes('<@')) {
      await ctx.reply({ content: 'Usage: `$ghostping @user` — Mention a member for a single harmless simulated ghost notification.' });
      return true;
    }
    await ctx.reply({ embeds: [buildGhostPingEmbed(ctx.userTag, targetArg)] });
    return true;
  }

  // ==================== $suggest ====================
  if (canonical === 'suggest') {
    const { communityRepo, guildId } = ctx;
    if (sub === 'stats') {
      const stats = await communityRepo.getSuggestionStats(guildId);
      const embed = new EmbedBuilder()
        .setColor(TEAA_ACCENT)
        .setTitle('Teaa~ Suggestion Statistics')
        .addFields(
          { name: 'Total', value: String(stats.total), inline: true },
          { name: 'Pending', value: String(stats.pending), inline: true },
          { name: 'Approved', value: String(stats.approved), inline: true },
          { name: 'In Progress', value: String(stats.in_progress), inline: true },
          { name: 'Implemented', value: String(stats.implemented), inline: true },
          { name: 'Rejected', value: String(stats.rejected), inline: true }
        );
      await ctx.reply({ embeds: [embed] });
      return true;
    }

    if (sub === 'setup') {
      if (!ctx.isAdmin) {
        await ctx.reply({ content: 'Only server administrators can configure suggestions.' });
        return true;
      }
      if (ctx.guild) {
        const result = await runAutonomousSuggestSetup(ctx.guild, communityRepo);
        const details = result.createdResources.length
          ? `\nCreated: ${result.createdResources.join(', ')}`
          : '\nReused existing #suggestions channel.';
        await ctx.reply({ content: `${result.summary}${details}` });
        return true;
      }
      const channelId = args[1]?.replace(/[<#>]/g, '') || ctx.channelId;
      await communityRepo.upsertSuggestionSettings(guildId, { suggestionChannelId: channelId });
      await ctx.reply({ content: `Suggestion channel set to <#${channelId}>.` });
      return true;
    }

    if (['approve', 'reject', 'implement', 'consider'].includes(sub)) {
      if (!ctx.isAdmin) {
        await ctx.reply({ content: 'Only server administrators can review suggestions.' });
        return true;
      }
      const id = Number(args[1]);
      if (!Number.isInteger(id) || id <= 0) {
        await ctx.reply({ content: `Usage: \`$suggest ${sub} <id> [reason]\`` });
        return true;
      }
      const statusMap = {
        approve: 'approved',
        reject: 'rejected',
        implement: 'implemented',
        consider: 'in_progress'
      } as const;
      const reason = args.slice(2).join(' ').trim() || null;
      const updated = await communityRepo.updateSuggestionStatus({
        guildId,
        id,
        status: statusMap[sub as keyof typeof statusMap],
        reviewedBy: ctx.userId,
        staffReason: reason
      });
      if (!updated) {
        await ctx.reply({ content: `Suggestion #${id} not found.` });
        return true;
      }
      await ctx.reply({
        embeds: [buildSuggestionEmbed(updated)],
        components: [buildSuggestionButtons(updated.id)]
      });
      return true;
    }

    const content = args.join(' ').trim();
    if (!content) {
      await ctx.reply({ content: 'Usage: `$suggest <your suggestion>` or click **Submit Suggestion** on the panel.' });
      return true;
    }
    const created = await communityRepo.createSuggestion({
      guildId,
      authorId: ctx.userId,
      content,
      channelId: ctx.channelId
    });
    await ctx.reply({
      embeds: [buildSuggestionEmbed(created)],
      components: [buildSuggestionButtons(created.id)]
    });
    return true;
  }

  // ==================== $logs ====================
  if (canonical === 'logs') {
    const { communityRepo, guildId } = ctx;
    if (!ctx.isAdmin) {
      await ctx.reply({ content: 'Only server administrators can manage server event logs.' });
      return true;
    }
    if (sub === 'access') {
      if (!isConfiguredBotOwner(ctx.ownerIds, ctx.userId)) {
        await ctx.reply({ content: 'Only configured Teaa~ bot owners may manage server log access.' });
        return true;
      }
      const action = (args[1] ?? 'list').toLowerCase();
      await ctx.reply({
        content: `Server Logs access (\`${action}\`) is restricted to configured bot owners and authorized viewers.`
      });
      return true;
    }
    if (sub === 'setup' || sub === 'channel') {
      if (sub === 'setup' && ctx.guild) {
        const result = await runAutonomousLogsSetup(ctx.guild, communityRepo);
        const details = result.createdResources.length
          ? `\nCreated: ${result.createdResources.join(', ')}`
          : '\nReused existing #teaa-logs channel.';
        await ctx.reply({ content: `${result.summary}${details}` });
        return true;
      }
      const channelId = args[1]?.replace(/[<#>]/g, '') || ctx.channelId;
      await communityRepo.upsertServerLogSettings(guildId, { defaultChannelId: channelId, enabled: true });
      await ctx.reply({ content: `Server event logs configured for <#${channelId}>.` });
      return true;
    }
    if (sub === 'enable' || sub === 'disable') {
      const cat = args[1] as ServerLogCategory | undefined;
      if (cat && SERVER_LOG_CATEGORIES.includes(cat)) {
        const current = await communityRepo.getServerLogSettings(guildId);
        await communityRepo.upsertServerLogSettings(guildId, {
          categories: { ...current.categories, [cat]: sub === 'enable' }
        });
        await ctx.reply({ content: `Server log category \`${cat}\` ${sub}d.` });
        return true;
      }
      await communityRepo.upsertServerLogSettings(guildId, { enabled: sub === 'enable' });
      await ctx.reply({ content: `Server event logging ${sub}d.` });
      return true;
    }
    const settings = await communityRepo.getServerLogSettings(guildId);
    const embed = new EmbedBuilder()
      .setColor(TEAA_ACCENT)
      .setTitle('Teaa~ Server Log Settings')
      .addFields(
        { name: 'Enabled', value: settings.enabled ? 'Yes' : 'No', inline: true },
        {
          name: 'Default Channel',
          value: settings.defaultChannelId ? `<#${settings.defaultChannelId}>` : 'Not set',
          inline: true
        },
        { name: 'Available Categories', value: `${SERVER_LOG_CATEGORIES.length} event categories` }
      );
    await ctx.reply({ embeds: [embed] });
    return true;
  }

  // ==================== $roles ====================
  if (canonical === 'roles') {
    if (!ctx.isAdmin) {
      await ctx.reply({ content: 'Only server administrators can manage role panels.' });
      return true;
    }
    await ctx.reply({
      content:
        'Use `$reactionrole` or the **Role Panels** section in the Teaa~ Dashboard to create, edit, and publish button/select role panels.'
    });
    return true;
  }

  // ==================== $confess (owner-only identity) ====================
  if (canonical === 'confess') {
    const { communityRepo, guildId } = ctx;
    if (sub === 'pending' || sub === 'approve' || sub === 'reject') {
      if (!isConfiguredBotOwner(ctx.ownerIds, ctx.userId)) {
        await ctx.reply({
          content: 'Access denied. Only configured Teaa~ bot owners may review confession identities.'
        });
        return true;
      }
      if (sub === 'pending') {
        const pending = await communityRepo.listConfessionsOwner(guildId, 'pending');
        await ctx.reply({
          content: pending.length
            ? pending.map((c) => `#${c.id} (Author: <@${c.authorId}>): ${c.content.slice(0, 120)}`).join('\n')
            : 'No pending confessions.'
        });
        return true;
      }
    }

    if (sub === 'access') {
      if (!isConfiguredBotOwner(ctx.ownerIds, ctx.userId)) {
        await ctx.reply({ content: 'Only configured Teaa~ bot owners may manage confession reviewer access.' });
        return true;
      }
      const action = (args[1] ?? 'list').toLowerCase();
      await ctx.reply({
        content: `Confession access (\`${action}\`) is restricted to configured bot owners; reviewers can never view submitter identities.`
      });
      return true;
    }

    if (sub === 'settings' || sub === 'setup') {
      if (!ctx.isAdmin && !isConfiguredBotOwner(ctx.ownerIds, ctx.userId)) {
        await ctx.reply({ content: 'Only server administrators or bot owners can configure confessions.' });
        return true;
      }
      if (sub === 'setup') {
        if (ctx.guild) {
          const result = await runAutonomousConfessSetup(ctx.guild, communityRepo);
          const details = result.createdResources.length
            ? `\nCreated: ${result.createdResources.join(', ')}`
            : '\nReused existing #confessions channel.';
          await ctx.reply({ content: `${result.summary}${details}` });
          return true;
        }
        const channelId = args[1]?.replace(/[<#>]/g, '') || ctx.channelId;
        await communityRepo.upsertConfessionSettings(guildId, { confessionChannelId: channelId });
        await ctx.reply({ content: `Anonymous confessions configured for <#${channelId}>.` });
        return true;
      }
      const settings = await communityRepo.getConfessionSettings(guildId);
      await ctx.reply({
        content: `Confessions: channel=${settings.confessionChannelId ? `<#${settings.confessionChannelId}>` : 'unset'}, reviewRequired=${settings.reviewRequired}, cooldown=${settings.cooldownSeconds}s`
      });
      return true;
    }

    if (sub === 'submit' && args.length > 1) {
      const sanitized = sanitizeConfessionContent(args.slice(1).join(' '));
      const created = await communityRepo.createPendingConfession({
        guildId,
        authorId: ctx.userId,
        content: sanitized
      });
      await ctx.reply({
        embeds: [buildPublicConfessionEmbed(created.id, sanitized)]
      });
      return true;
    }
  }

  // ==================== $vc prank / fakeleave ====================
  if (canonical === 'vc' && sub === 'prank') {
    const action = (args[1] ?? '').toLowerCase();
    if (action === 'join') {
      const next = !(await ctx.communityRepo.getVoicePrankOptIn(ctx.guildId, ctx.userId));
      await ctx.communityRepo.setVoicePrankOptIn(ctx.guildId, ctx.userId, next);
      await ctx.reply({
        content: next
          ? 'You have **opted in** to consent-based voice pranks in this server.'
          : 'You have **opted out** of voice pranks in this server.'
      });
      return true;
    }
    if (action === 'stop') {
      await ctx.reply({ content: 'Stopped any active voice prank sequence.' });
      return true;
    }
  }

  return false;
}
