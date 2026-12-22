import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  type Role
} from 'discord.js';

export interface SuggestionRecord {
  id: number;
  authorId: string;
  anonymous: boolean;
  content: string;
  status: string;
  staffReason: string | null;
  upvotes: number;
  downvotes: number;
  createdAt: string;
}

export interface RolePanelConfigRecord {
  mode: 'multiple' | 'single' | 'toggle';
  maxSelections: number;
  panelType: 'button' | 'select';
}

export interface ServerLogSettingsRecord {
  enabled: boolean;
  defaultChannelId: string | null;
  categories: Record<string, boolean>;
  channelOverrides: Record<string, string>;
}

const TEAA_ACCENT = 0xb9a1d6;
const TEAA_SUCCESS = 0x57f287;
const TEAA_WARN = 0xfee75c;
const TEAA_DANGER = 0xed4245;

export const SERVER_LOG_CATEGORIES = [
  'message_delete',
  'message_edit',
  'message_bulk_delete',
  'member_join',
  'member_leave',
  'nickname_changes',
  'member_role_changes',
  'member_username_changes',
  'member_avatar_changes',
  'ban_logs',
  'unban_logs',
  'kick_logs',
  'timeout_logs',
  'warning_logs',
  'moderation_actions',
  'role_create_delete',
  'role_updates',
  'channel_create_delete',
  'channel_updates',
  'channel_permission_changes',
  'voice_join_leave',
  'voice_move',
  'voice_state_changes',
  // Legacy fallbacks
  'member_join_leave',
  'member_profile_update',
  'member_role_change',
  'role_change',
  'channel_change',
  'ban_unban',
  'timeout_change',
  'moderation_action',
  'voice_mute_deafen',
  'confession_moderation',
  'suggestion_decision',
  'role_panel_change'
] as const;

export type ServerLogCategory = (typeof SERVER_LOG_CATEGORIES)[number];

// ==================== CONFESSIONS (OWNER-ONLY IDENTITY) ====================

export function sanitizeConfessionContent(raw: string): string {
  return raw
    .replace(/@everyone/gi, '@\u200beveryone')
    .replace(/@here/gi, '@\u200bhere')
    .replace(/<@&?\d+>/g, '[mention]')
    .trim();
}

export function isConfiguredBotOwner(ownerIds: string[], userId: string): boolean {
  return ownerIds.includes(userId);
}

export function buildPublicConfessionEmbed(confessionId: number, content: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(TEAA_ACCENT)
    .setTitle(`Anonymous Confession #${confessionId}`)
    .setDescription(content)
    .setFooter({ text: 'Teaa~ Anonymous Confessions • Author hidden' })
    .setTimestamp();
}

// ==================== SUGGESTIONS ====================

export function buildSuggestionEmbed(suggestion: SuggestionRecord): EmbedBuilder {
  const statusColor =
    suggestion.status === 'approved' || suggestion.status === 'implemented'
      ? TEAA_SUCCESS
      : suggestion.status === 'rejected'
        ? TEAA_DANGER
        : suggestion.status === 'in_progress'
          ? TEAA_WARN
          : TEAA_ACCENT;

  const embed = new EmbedBuilder()
    .setColor(statusColor)
    .setTitle(`Suggestion #${suggestion.id}`)
    .setDescription(suggestion.content)
    .addFields(
      { name: 'Status', value: suggestion.status.replace('_', ' ').toUpperCase(), inline: true },
      { name: 'Author', value: suggestion.anonymous ? 'Anonymous' : `<@${suggestion.authorId}>`, inline: true },
      { name: 'Votes', value: `👍 ${suggestion.upvotes}  •  👎 ${suggestion.downvotes}`, inline: true }
    )
    .setTimestamp(new Date(suggestion.createdAt));

  if (suggestion.staffReason) {
    embed.addFields({ name: 'Staff Response', value: suggestion.staffReason });
  }
  return embed;
}

export function buildSuggestionButtons(suggestionId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`teaa:suggest:up:${suggestionId}`)
      .setLabel('Upvote')
      .setEmoji('👍')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`teaa:suggest:down:${suggestionId}`)
      .setLabel('Downvote')
      .setEmoji('👎')
      .setStyle(ButtonStyle.Secondary)
  );
}

// ==================== ROLE PANELS ====================

const DANGEROUS_ROLE_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks
];

export function validateAssignableRole(
  role: Pick<Role, 'id' | 'name' | 'position' | 'permissions'>,
  botHighestPosition: number
): { ok: boolean; reason?: string } {
  for (const perm of DANGEROUS_ROLE_PERMS) {
    if (role.permissions.has(perm)) {
      return {
        ok: false,
        reason: `Role "${role.name}" has dangerous administrative/moderation permissions and cannot be assigned via a public panel.`
      };
    }
  }
  if (role.position >= botHighestPosition) {
    return {
      ok: false,
      reason: `Role "${role.name}" is above or equal to Teaa~'s highest role.`
    };
  }
  return { ok: true };
}

export function buildRolePanelComponents(
  panelId: number,
  config: RolePanelConfigRecord | null,
  items: Array<{ roleId: string; label: string; emoji: string | null }>
) {
  const mode = config?.mode ?? 'multiple';
  const panelType = config?.panelType ?? 'button';

  if (panelType === 'select') {
    const maxValues =
      mode === 'single' ? 1 : config?.maxSelections && config.maxSelections > 0 ? Math.min(config.maxSelections, items.length) : items.length;
    const select = new StringSelectMenuBuilder()
      .setCustomId(`teaa:rolepanel:select:${panelId}`)
      .setPlaceholder('Select roles...')
      .setMinValues(0)
      .setMaxValues(Math.max(1, maxValues))
      .addOptions(
        items.slice(0, 25).map((item) => ({
          label: item.label,
          value: item.roleId,
          ...(item.emoji ? { emoji: item.emoji } : {})
        }))
      );
    return [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)];
  }

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < items.length && rows.length < 5; i += 5) {
    const slice = items.slice(i, i + 5);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      slice.map((item) => {
        const btn = new ButtonBuilder()
          .setCustomId(`teaa:rolepanel:btn:${panelId}:${item.roleId}`)
          .setLabel(item.label)
          .setStyle(ButtonStyle.Secondary);
        if (item.emoji) btn.setEmoji(item.emoji);
        return btn;
      })
    );
    rows.push(row);
  }
  return rows;
}

// ==================== SERVER LOGGING ====================

const CATEGORY_COLORS: Record<string, number> = {
  member_join_leave: 0x2ecc71,
  member_profile_update: 0x3498db,
  member_role_change: 0x9b59b6,
  message_delete: 0xe74c3c,
  message_edit: 0xf1c40f,
  message_bulk_delete: 0xc0392b,
  voice_join_leave: 0x34495e,
  voice_move: 0x7f8c8d,
  voice_mute_deafen: 0xd35400,
  role_change: 0x8e44ad,
  channel_change: 0x1abc9c,
  channel_permission_change: 0x16a085,
  server_settings_change: 0xb9a1d6,
  ban_unban: 0xe67e22,
  timeout_change: 0xe67e22,
  moderation_action: 0xd35400,
  confession_moderation: 0x9b59b6,
  suggestion_decision: 0x3498db,
  role_panel_change: 0x8e44ad
};

export class ServerLogDispatcher {
  private readonly recentDedupe = new Map<string, number>();

  shouldLog(settings: ServerLogSettingsRecord, category: ServerLogCategory, dedupeKey?: string): string | null {
    if (!settings.enabled) return null;
    if (settings.categories[category] === false) return null;

    if (dedupeKey) {
      const now = Date.now();
      const prev = this.recentDedupe.get(dedupeKey);
      if (prev && now - prev < 5_000) {
        return null;
      }
      this.recentDedupe.set(dedupeKey, now);
      if (this.recentDedupe.size > 500) {
        for (const [k, ts] of this.recentDedupe) {
          if (now - ts > 15_000) this.recentDedupe.delete(k);
        }
      }
    }

    const channelId = settings.channelOverrides[category] || settings.defaultChannelId;
    return channelId ?? 'RESOLVE_DISCOVERY';
  }

  buildLogEmbed(
    category: ServerLogCategory,
    title: string,
    description: string,
    fields?: Array<{ name: string; value: string; inline?: boolean }>,
    color?: number
  ): EmbedBuilder {
    const embedColor = color ?? CATEGORY_COLORS[category] ?? TEAA_ACCENT;
    const embed = new EmbedBuilder()
      .setColor(embedColor)
      .setAuthor({ name: `Teaa~ Server Logs · ${category.replaceAll('_', ' ').toUpperCase()}` })
      .setTitle(title)
      .setDescription(description)
      .setFooter({ text: `Teaa~ · Where Your Community Comes Alive.` })
      .setTimestamp();
    if (fields?.length) {
      embed.addFields(fields);
    }
    return embed;
  }
}

// ==================== VOICE PRANKS ====================

export class VoicePrankCoordinator {
  private readonly activePranks = new Map<string, { targetUserId: string; cancelled: boolean }>();

  isRunning(guildId: string): boolean {
    return this.activePranks.has(guildId);
  }

  start(guildId: string, targetUserId: string): { cancelled: boolean } {
    const state = { targetUserId, cancelled: false };
    this.activePranks.set(guildId, state);
    return state;
  }

  stop(guildId: string): boolean {
    const state = this.activePranks.get(guildId);
    if (!state) return false;
    state.cancelled = true;
    this.activePranks.delete(guildId);
    return true;
  }

  finish(guildId: string): void {
    this.activePranks.delete(guildId);
  }
}

export function buildGhostPingEmbed(requesterTag: string, targetMention?: string): EmbedBuilder {
  const targetText = targetMention ? ` at ${targetMention}` : '';
  return new EmbedBuilder()
    .setColor(TEAA_WARN)
    .setTitle('👻 Teaa~ Ghost Ping')
    .setDescription(`**${requesterTag}** sent a simulated ghost notification${targetText}! *(Harmless bot simulation.)*`)
    .setFooter({ text: 'Teaa~ Social & Fun' })
    .setTimestamp();
}
