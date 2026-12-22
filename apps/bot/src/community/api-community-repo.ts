import { createHmac } from 'node:crypto';
import type { CommunityPrefixRepo } from './prefix-community-handlers.js';

export function computeBotBridgeHmac(sessionSecret: string): string {
  return createHmac('sha256', sessionSecret)
    .update('sonora:internal:bot-bridge:v1')
    .digest('hex');
}

export interface BotActorHeaders {
  userId?: string;
  isServerAdmin?: boolean;
}

export function createApiCommunityPrefixRepo(
  apiBaseUrl: string,
  sessionSecret: string,
  actor?: BotActorHeaders
): CommunityPrefixRepo {
  const base = apiBaseUrl.replace(/\/+$/, '');
  const hmacToken = computeBotBridgeHmac(sessionSecret);

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'x-sonora-bridge-auth': hmacToken,
        ...(actor?.userId ? { 'x-sonora-actor-id': actor.userId } : {}),
        ...(actor?.isServerAdmin !== undefined
          ? { 'x-sonora-actor-admin': actor.isServerAdmin ? '1' : '0' }
          : {}),
        ...(init?.headers ?? {})
      }
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const msg = (body as { error?: string }).error || `API request failed (${res.status})`;
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }

  return {
    getSuggestionStats: async (guildId) => {
      const res = await request<{ stats: { total: number; pending: number; approved: number; in_progress: number; implemented: number; rejected: number } }>(
        `/api/community/suggestions?guildId=${encodeURIComponent(guildId)}`
      );
      return res.stats;
    },
    upsertSuggestionSettings: (guildId, patch) =>
      request('/api/community/suggestions/settings', {
        method: 'PUT',
        body: JSON.stringify({ guildId, ...patch })
      }),
    updateSuggestionStatus: (input) =>
      request(`/api/community/suggestions/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          guildId: input.guildId,
          status: input.status,
          staffReason: input.staffReason
        })
      }),
    createSuggestion: (input) =>
      request('/api/community/suggestions', {
        method: 'POST',
        body: JSON.stringify(input)
      }),
    castSuggestionVote: (suggestionId, userId, vote) =>
      request(`/api/community/suggestions/${suggestionId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ userId, vote })
      }),
    upsertServerLogSettings: (guildId, patch) =>
      request('/api/community/logs/settings', {
        method: 'PUT',
        body: JSON.stringify({ guildId, ...patch })
      }),
    getServerLogSettings: (guildId) =>
      request(`/api/community/logs/settings?guildId=${encodeURIComponent(guildId)}`),
    listConfessionsOwner: async (guildId, status) => {
      const res = await request<{ confessions: Array<{ id: number; authorId: string; content: string; status: string }> }>(
        `/api/community/confessions/owner-review?guildId=${encodeURIComponent(guildId)}`
      );
      return status ? res.confessions.filter((c) => c.status === status) : res.confessions;
    },
    createPendingConfession: (input) =>
      request('/api/community/confessions', {
        method: 'POST',
        body: JSON.stringify(input)
      }),
    getConfessionById: (id) =>
      request(`/api/community/confessions/${id}`),
    updateConfessionStatus: (input) =>
      request(`/api/community/confessions/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),
    addConfessionReply: (input) =>
      request(`/api/community/confessions/${input.confessionId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: input.content })
      }),
    upsertConfessionSettings: (guildId, patch) =>
      request('/api/community/confessions/settings', {
        method: 'PUT',
        body: JSON.stringify({ guildId, ...patch })
      }),
    getConfessionSettings: (guildId) =>
      request(`/api/community/confessions/settings?guildId=${encodeURIComponent(guildId)}`),
    getVoicePrankOptIn: async (guildId, userId) => {
      const res = await request<{ optedInUserIds: string[] }>(
        `/api/community/voice-pranks?guildId=${encodeURIComponent(guildId)}`
      );
      return res.optedInUserIds.includes(userId);
    },
    setVoicePrankOptIn: async (guildId, userId, optedIn) => {
      const res = await request<{ optedIn: boolean }>('/api/community/voice-pranks/opt-in', {
        method: 'POST',
        body: JSON.stringify({ guildId, userId, optedIn })
      });
      return res.optedIn;
    }
  };
}
