import { MessageFlags, type ActionRowBuilder, type ButtonBuilder, type EmbedBuilder } from 'discord.js';
import { evaluatePlaybackPermission, nextRepeatMode } from '@sonora/music-core';
import {
  sanitizeErrorMessage,
  type PermissionDecision,
  type PlaybackCommand,
  type PlaybackSessionState
} from '@sonora/shared';
import {
  buildErrorEmbed,
  buildNowPlayingComponents,
  buildNowPlayingEmbed,
  buildQueueComponents,
  buildQueueEmbed,
  QUEUE_PAGE_SIZE,
  type EmbedBrandContext
} from './embeds.js';

export type NowPlayingButtonAction =
  | 'prev'
  | 'toggle'
  | 'skip'
  | 'stop'
  | 'queue'
  | 'vol_down'
  | 'vol_up'
  | 'shuffle'
  | 'repeat'
  | 'autoplay'
  | 'refresh';

export type QueueButtonOp = 'prev' | 'next' | 'refresh';

export type ParsedControlCustomId =
  | { scope: 'np'; action: NowPlayingButtonAction }
  | { scope: 'q'; op: QueueButtonOp; page: number };

const NP_ACTIONS = new Set<NowPlayingButtonAction>([
  'prev',
  'toggle',
  'skip',
  'stop',
  'queue',
  'vol_down',
  'vol_up',
  'shuffle',
  'repeat',
  'autoplay',
  'refresh'
]);

const MUTATING_NP_ACTIONS = new Set<NowPlayingButtonAction>([
  'prev',
  'toggle',
  'skip',
  'stop',
  'vol_down',
  'vol_up',
  'shuffle',
  'repeat',
  'autoplay'
]);

export const MIN_VOLUME_PERCENT = 0;
export const MAX_VOLUME_PERCENT = 150;
export const VOLUME_STEP_PERCENT = 10;

export function parseControlCustomId(customId: string): ParsedControlCustomId | null {
  const parts = customId.split(':');
  if (parts[0] !== 'sonora') return null;

  if (parts[1] === 'np' && parts.length === 3) {
    const action = parts[2] as NowPlayingButtonAction;
    return NP_ACTIONS.has(action) ? { scope: 'np', action } : null;
  }

  if (parts[1] === 'q' && parts.length === 4) {
    const op = parts[2] as QueueButtonOp;
    const page = Number.parseInt(parts[3] ?? '', 10);
    if ((op === 'prev' || op === 'next' || op === 'refresh') && Number.isFinite(page) && page >= 1) {
      return { scope: 'q', op, page };
    }
  }

  return null;
}

export function computeNextVolume(currentVolume: number, delta: number): number {
  const next = Math.round(currentVolume + delta);
  return Math.max(MIN_VOLUME_PERCENT, Math.min(MAX_VOLUME_PERCENT, next));
}

export interface ControlAuthorizationInput {
  userId: string;
  guildId: string | null;
  expectedGuildId?: string | null;
  userRoleIds: string[];
  userVoiceChannelId: string | null;
  botVoiceChannelId: string | null;
  ownerIds: string[];
  allowedUserIds?: string[];
  allowedGuildIds: string[];
  djRoleId?: string | null;
  djOnlyPlayback?: boolean;
  isServerAdmin?: boolean;
  requiresActiveVoiceMatch?: boolean;
}

/**
 * Verifies server allowlist, 4-tier permissions (PUBLIC / DJ / SERVER_ADMIN / BOT_OWNER),
 * plus active voice-channel alignment before mutating Discord playback through interactive controls.
 */
export function authorizeControlInteraction(input: ControlAuthorizationInput): PermissionDecision {
  if (!input.guildId) {
    return {
      allowed: false,
      role: 'denied',
      reason: 'Teaa~ playback controls can only be used inside an approved Discord server.'
    };
  }

  if (input.expectedGuildId && input.guildId !== input.expectedGuildId) {
    return {
      allowed: false,
      role: 'denied',
      reason: 'This control card belongs to a different Discord server.'
    };
  }

  const baseDecision = evaluatePlaybackPermission({
    userId: input.userId,
    guildId: input.guildId,
    userRoleIds: input.userRoleIds,
    ownerIds: input.ownerIds,
    allowedUserIds: input.allowedUserIds,
    allowedGuildIds: input.allowedGuildIds,
    djRoleId: input.djRoleId ?? null,
    djOnlyPlayback: Boolean(input.djOnlyPlayback),
    isServerAdmin: Boolean(input.isServerAdmin)
  });

  if (!baseDecision.allowed) {
    return baseDecision;
  }

  if (input.requiresActiveVoiceMatch !== false && input.botVoiceChannelId) {
    if (!input.userVoiceChannelId) {
      return {
        allowed: false,
        role: 'denied',
        reason: 'Join the active Teaa~ voice channel to use playback controls.'
      };
    }

    if (input.userVoiceChannelId !== input.botVoiceChannelId) {
      return {
        allowed: false,
        role: 'denied',
        reason: 'You must be in the same voice channel as Teaa~ to use playback controls.'
      };
    }
  }

  return baseDecision;
}

export function isExpiredDiscordInteractionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  // 10062: Unknown interaction, 40060: Interaction has already been acknowledged, 10008: Unknown Message
  return code === 10062 || code === 40060 || code === 10008;
}

export interface ControlInteractionMessagePayload {
  embeds: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
  flags?: number;
}

export interface ControlButtonContext {
  customId: string;
  userId: string;
  guildId: string | null;
  guildName: string;
  userRoleIds: string[];
  isServerAdmin?: boolean;
  userVoiceChannelId: string | null;
  botVoiceChannelId: string | null;
  replied?: boolean;
  deferred?: boolean;
  update(payload: ControlInteractionMessagePayload): Promise<unknown>;
  reply(payload: ControlInteractionMessagePayload): Promise<unknown>;
  followUp(payload: ControlInteractionMessagePayload): Promise<unknown>;
}

export interface BotControlBackend {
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
  onSessionUpdated?(guildId: string, session: PlaybackSessionState): void;
  getDjRoleId?(guildId: string): string | null;
  isGuildDjOnlyPlayback?(guildId: string): boolean;
}

async function safeUpdate(
  ctx: ControlButtonContext,
  payload: ControlInteractionMessagePayload,
  onWarn?: (msg: string) => void
): Promise<boolean> {
  try {
    await ctx.update(payload);
    return true;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) {
      onWarn?.('Ignored expired Discord button interaction during update.');
      return false;
    }
    throw error;
  }
}

async function safeEphemeralNotice(
  ctx: ControlButtonContext,
  embed: EmbedBuilder,
  onWarn?: (msg: string) => void,
  forceFollowUp = false
): Promise<void> {
  const payload: ControlInteractionMessagePayload = {
    embeds: [embed],
    flags: MessageFlags.Ephemeral
  };
  try {
    if (forceFollowUp || ctx.replied || ctx.deferred) {
      await ctx.followUp(payload);
    } else {
      await ctx.reply(payload);
    }
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) {
      onWarn?.('Ignored expired Discord interaction while sending notice.');
      return;
    }
    onWarn?.(`Unable to send ephemeral interaction notice: ${sanitizeErrorMessage(error)}`);
  }
}

/**
 * Processes SONORA interactive Now Playing and Queue button clicks against the shared PlaybackManager.
 * Returns true if the customId matched SONORA's control namespace.
 */
export async function processControlButtonInteraction(
  ctx: ControlButtonContext,
  backend: BotControlBackend,
  config: {
    ownerIds: string[];
    allowedUserIds?: string[];
    allowedGuildIds: string[];
    brand?: EmbedBrandContext;
    bannerImageUrl?: string;
  },
  onWarn?: (msg: string) => void
): Promise<boolean> {
  const parsed = parseControlCustomId(ctx.customId);
  if (!parsed) return false;
  const brand = config.brand;

  if (!ctx.guildId) {
    await safeEphemeralNotice(
      ctx,
      buildErrorEmbed('Access Denied', 'Teaa~ playback controls can only be used inside an approved Discord server.', brand),
      onWarn
    );
    return true;
  }

  let session: PlaybackSessionState;
  try {
    session = await backend.getSession(ctx.guildId, ctx.guildName);
  } catch (error) {
    await safeEphemeralNotice(
      ctx,
      buildErrorEmbed('Session Unavailable', sanitizeErrorMessage(error), brand),
      onWarn
    );
    return true;
  }

  const effectiveBotVoiceId =
    ctx.botVoiceChannelId ?? (session.voice.connected ? session.voice.channelId ?? null : null);

  const requiresVoice =
    parsed.scope === 'np' && MUTATING_NP_ACTIONS.has(parsed.action);

  const auth = authorizeControlInteraction({
    userId: ctx.userId,
    guildId: ctx.guildId,
    expectedGuildId: session.guildId,
    userRoleIds: ctx.userRoleIds,
    userVoiceChannelId: ctx.userVoiceChannelId,
    botVoiceChannelId: effectiveBotVoiceId,
    ownerIds: config.ownerIds,
    allowedUserIds: config.allowedUserIds,
    allowedGuildIds: config.allowedGuildIds,
    djRoleId: backend.getDjRoleId?.(ctx.guildId) ?? null,
    djOnlyPlayback: requiresVoice && Boolean(backend.isGuildDjOnlyPlayback?.(ctx.guildId)),
    isServerAdmin: Boolean(ctx.isServerAdmin),
    requiresActiveVoiceMatch: requiresVoice
  });

  if (!auth.allowed) {
    await safeEphemeralNotice(ctx, buildErrorEmbed('Unauthorized Action', auth.reason, brand), onWarn);
    return true;
  }

  try {
    if (parsed.scope === 'q') {
      const totalPages = Math.max(1, Math.ceil(session.queue.length / QUEUE_PAGE_SIZE));
      const requestedPage =
        parsed.op === 'prev'
          ? parsed.page - 1
          : parsed.op === 'next'
            ? parsed.page + 1
            : parsed.page;
      const safePage = Math.max(1, Math.min(requestedPage, totalPages));

      await safeUpdate(
        ctx,
        {
          embeds: [buildQueueEmbed(session, safePage, brand)],
          components: buildQueueComponents(session, safePage)
        },
        onWarn
      );
      return true;
    }

    if (parsed.action === 'queue') {
      await ctx
        .reply({
          embeds: [buildQueueEmbed(session, 1, brand)],
          components: buildQueueComponents(session, 1),
          flags: MessageFlags.Ephemeral
        })
        .catch((error) => {
          if (isExpiredDiscordInteractionError(error)) {
            onWarn?.('Ignored expired Discord interaction when opening queue.');
            return;
          }
          throw error;
        });
      return true;
    }

    if (parsed.action === 'refresh') {
      backend.onSessionUpdated?.(ctx.guildId, session);
      await safeUpdate(
        ctx,
        {
          embeds: [buildNowPlayingEmbed(session, brand)],
          components: buildNowPlayingComponents(session)
        },
        onWarn
      );
      return true;
    }

    // Mutating Now Playing action: reject gracefully if card is stale (track ended / stopped / disconnected)
    if (!session.currentTrack || !session.voice.connected) {
      backend.onSessionUpdated?.(ctx.guildId, session);
      const updated = await safeUpdate(
        ctx,
        {
          embeds: [buildNowPlayingEmbed(session, brand)],
          components: buildNowPlayingComponents(session)
        },
        onWarn
      );
      if (updated) {
        await safeEphemeralNotice(
          ctx,
          buildErrorEmbed(
            'Session No Longer Active',
            !session.voice.connected
              ? 'Teaa~ is disconnected from voice. The controls on that card have been disabled.'
              : 'Playback is already idle. The controls on that card have been disabled.',
            brand
          ),
          onWarn,
          true
        );
      }
      return true;
    }

    let command: PlaybackCommand;
    switch (parsed.action) {
      case 'prev':
        command = { action: 'previous' };
        break;
      case 'toggle':
        command = { action: 'toggle_pause' };
        break;
      case 'skip':
        command = { action: 'skip' };
        break;
      case 'stop':
        command = { action: 'stop' };
        break;
      case 'vol_down':
        command = {
          action: 'volume',
          volume: computeNextVolume(session.volume, -VOLUME_STEP_PERCENT)
        };
        break;
      case 'vol_up':
        command = {
          action: 'volume',
          volume: computeNextVolume(session.volume, VOLUME_STEP_PERCENT)
        };
        break;
      case 'shuffle':
        command = { action: 'shuffle', enabled: !session.shuffle };
        break;
      case 'repeat':
        command = { action: 'repeat', mode: nextRepeatMode(session.repeatMode) };
        break;
      case 'autoplay':
        command = { action: 'autoplay', enabled: !session.autoplay };
        break;
    }

    const updatedSession = await backend.sendCommand(command, {
      userId: ctx.userId,
      guildId: ctx.guildId,
      guildName: ctx.guildName,
      userRoleIds: ctx.userRoleIds,
      isServerAdmin: Boolean(ctx.isServerAdmin)
    });
    backend.onSessionUpdated?.(ctx.guildId, updatedSession);

    await safeUpdate(
      ctx,
      {
        embeds: [buildNowPlayingEmbed(updatedSession, brand)],
        components: buildNowPlayingComponents(updatedSession)
      },
      onWarn
    );
    return true;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) {
      onWarn?.('Ignored expired Discord interaction during control action.');
      return true;
    }
    await safeEphemeralNotice(
      ctx,
      buildErrorEmbed('Action Failed', sanitizeErrorMessage(error), brand),
      onWarn
    );
    return true;
  }
}
