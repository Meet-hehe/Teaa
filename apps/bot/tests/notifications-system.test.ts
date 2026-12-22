import {
  ChannelType,
  PermissionsBitField,
  type EmbedBuilder,
  type Guild,
  type GuildMember,
  type User
} from 'discord.js';
import {
  parseConfig,
  shouldDeliverNotificationForPreferences,
  type DmNotificationRecord,
  type NotificationPreferences
} from '@sonora/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildNotificationDmPayload } from '../src/dm/dm-templates.js';
import {
  DmDeliveryScheduler,
  DmNotificationService,
  describeDmOutcomeForModerator,
  type NotificationBridgeClient
} from '../src/dm/notification-service.js';
import { handleNotificationsPrefixCommand } from '../src/dm/notification-commands.js';
import {
  executeModerationCommand,
  type ExpansionBridgeCaller
} from '../src/expansion/moderation.js';
import { handleVoiceUtilityPrefixCommand } from '../src/voice-utils.js';

function createTestConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '999000000000000001',
    ALLOWED_GUILD_IDS: 'g-test',
    COMMAND_PREFIX: '$'
  });
}

function makeBridgeMock(initialPrefs?: Partial<NotificationPreferences>): {
  bridge: NotificationBridgeClient & ExpansionBridgeCaller;
  records: DmNotificationRecord[];
  canceledPrefixes: string[];
  prefs: NotificationPreferences;
} {
  let nextId = 1;
  const records: DmNotificationRecord[] = [];
  const canceledPrefixes: string[] = [];
  let prefs: NotificationPreferences = {
    userId: 'u-target',
    dmsEnabled: true,
    economyDms: true,
    communityDms: true,
    reactionRoleDms: false,
    updatedAt: new Date().toISOString(),
    ...initialPrefs
  };

  const bridge: NotificationBridgeClient & ExpansionBridgeCaller = {
    isConnected: () => true,
    getGuildExpansionSettings: () => ({
      guildId: 'g-test',
      modLogChannelId: null,
      confessionChannelId: null,
      welcomeEnabled: false,
      welcomeChannelId: null,
      welcomeMessage: '',
      welcomeGifUrl: null,
      welcomeGifEnabled: true,
      goodbyeEnabled: false,
      goodbyeChannelId: null,
      goodbyeMessage: '',
      levelingEnabled: true,
      levelUpChannelId: null,
      xpPerMessageMin: 15,
      xpPerMessageMax: 25,
      xpCooldownSeconds: 45,
      tempVcLobbyChannelId: null,
      tempVcCategoryId: null,
      tempVcDefaultName: '{user} Channel',
      tempVcDefaultLimit: 0,
      stickyNowPlaying: true,
      banAppealUrl: 'https://appeals.example.com/server',
      warnPolicyNote: '3 active warnings trigger a 24h timeout.',
      automod: {
        enabled: false,
        spamWindowSeconds: 6,
        spamMaxMessages: 5,
        duplicateThreshold: 3,
        maxMentions: 5,
        blockInvites: false,
        badWords: [],
        actions: ['delete', 'warn'],
        timeoutSeconds: 120,
        whitelistedRoleIds: [],
        whitelistedChannelIds: []
      },
      updatedAt: ''
    }),
    expansionOp: vi.fn(async (payload) => {
      if (payload.action === 'mod_record') {
        return {
          ok: true,
          modCase: {
            id: 1,
            caseNumber: 14,
            guildId: payload.guildId,
            action: payload.modAction,
            targetId: payload.targetId,
            targetTag: payload.targetTag ?? null,
            moderatorId: payload.moderatorId,
            moderatorTag: payload.moderatorTag ?? null,
            reason: payload.reason ?? null,
            durationMs: payload.durationMs ?? null,
            channelId: payload.channelId ?? null,
            active: true,
            createdAt: new Date().toISOString()
          }
        };
      }
      if (payload.action === 'mod_warnings_list') {
        return {
          ok: true,
          modCases: [
            {
              id: 1,
              caseNumber: 14,
              guildId: payload.guildId,
              action: 'warn' as const,
              targetId: payload.targetId,
              targetTag: 'Target',
              moderatorId: 'u-mod',
              moderatorTag: 'Mod',
              reason: 'Test warn',
              durationMs: null,
              channelId: null,
              active: true,
              createdAt: new Date().toISOString()
            },
            {
              id: 2,
              caseNumber: 15,
              guildId: payload.guildId,
              action: 'warn' as const,
              targetId: payload.targetId,
              targetTag: 'Target',
              moderatorId: 'u-mod',
              moderatorTag: 'Mod',
              reason: 'Second warn',
              durationMs: null,
              channelId: null,
              active: true,
              createdAt: new Date().toISOString()
            }
          ]
        };
      }
      return { ok: true };
    }),
    notificationOp: vi.fn(async (payload) => {
      if (payload.action === 'get_prefs') {
        return { ok: true, preferences: prefs };
      }
      if (payload.action === 'set_prefs') {
        prefs = {
          ...prefs,
          ...payload.patch,
          updatedAt: new Date().toISOString()
        };
        return { ok: true, preferences: prefs };
      }
      if (payload.action === 'enqueue' || payload.action === 'record_delivery') {
        if (
          payload.dedupeKey &&
          records.some((r) => r.dedupeKey === payload.dedupeKey)
        ) {
          const existing = records.find((r) => r.dedupeKey === payload.dedupeKey)!;
          return { ok: true, inserted: false, notification: existing };
        }
        const nowIso = new Date().toISOString();
        const rec: DmNotificationRecord = {
          id: nextId++,
          dedupeKey: payload.dedupeKey ?? null,
          userId: payload.userId,
          guildId: payload.guildId ?? null,
          category: payload.category,
          eventType: payload.eventType,
          mandatory: payload.mandatory ?? false,
          payload: payload.payload,
          status:
            payload.action === 'record_delivery'
              ? payload.status
              : Date.parse(payload.deliverAt ?? nowIso) > Date.now() + 1000
                ? 'scheduled'
                : 'pending',
          attempts: payload.action === 'record_delivery' ? 1 : 0,
          maxAttempts: payload.action === 'enqueue' ? payload.maxAttempts ?? 3 : 3,
          deliverAt: payload.action === 'enqueue' ? payload.deliverAt ?? nowIso : nowIso,
          nextRetryAt: null,
          discordErrorCode:
            payload.action === 'record_delivery' ? payload.discordErrorCode ?? null : null,
          lastError: payload.action === 'record_delivery' ? payload.lastError ?? null : null,
          deliveredAt: payload.action === 'record_delivery' ? payload.deliveredAt ?? null : null,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        records.push(rec);
        return { ok: true, inserted: true, notification: rec };
      }
      if (payload.action === 'poll_due') {
        const due = records.filter(
          (r) => r.status === 'pending' || r.status === 'scheduled'
        );
        return { ok: true, notifications: due };
      }
      if (payload.action === 'mark_result') {
        const rec = records.find((r) => r.id === payload.id);
        if (rec) {
          rec.status = payload.status;
          rec.attempts = payload.attempts;
          rec.nextRetryAt = payload.nextRetryAt ?? null;
          rec.discordErrorCode = payload.discordErrorCode ?? null;
          rec.lastError = payload.lastError ?? null;
          rec.deliveredAt = payload.deliveredAt ?? null;
        }
        return { ok: true, notification: rec ?? null };
      }
      if (payload.action === 'cancel_dedupe_prefix') {
        canceledPrefixes.push(payload.prefix);
        let canceledCount = 0;
        for (const r of records) {
          if (
            r.dedupeKey?.startsWith(payload.prefix) &&
            (r.status === 'pending' || r.status === 'scheduled' || r.status === 'failed')
          ) {
            r.status = 'canceled';
            canceledCount += 1;
          }
        }
        return { ok: true, canceledCount };
      }
      return { ok: true };
    })
  };

  return { bridge, records, canceledPrefixes, prefs };
}

function makeMockGuildMember(params: {
  id: string;
  username: string;
  rolePos?: number;
  dmBehavior?: 'ok' | '50007' | 'transient_error';
}): {
  member: GuildMember;
  dmCalls: Array<{ embeds: EmbedBuilder[]; components?: unknown[] }>;
  eventsOrder: string[];
  kickMock: ReturnType<typeof vi.fn>;
  timeoutMock: ReturnType<typeof vi.fn>;
} {
  const dmCalls: Array<{ embeds: EmbedBuilder[]; components?: unknown[] }> = [];
  const eventsOrder: string[] = [];

  const user = {
    id: params.id,
    username: params.username,
    bot: false,
    displayAvatarURL: () => `https://cdn.example.com/avatars/${params.id}.png`,
    send: vi.fn(async (payload: { embeds: EmbedBuilder[]; components?: unknown[] }) => {
      eventsOrder.push('dm');
      if (params.dmBehavior === '50007') {
        const err = new Error('Cannot send messages to this user');
        (err as { code?: number }).code = 50007;
        throw err;
      }
      if (params.dmBehavior === 'transient_error') {
        throw new Error('503 Discord Upstream Timeout');
      }
      dmCalls.push(payload);
      return { id: 'dm-msg-1' };
    })
  } as unknown as User;

  const kickMock = vi.fn(async () => {
    eventsOrder.push('kick');
  });
  const timeoutMock = vi.fn(async () => {
    eventsOrder.push('timeout');
  });

  const member = {
    id: params.id,
    user,
    roles: { highest: { position: params.rolePos ?? 5 } },
    kickable: true,
    bannable: true,
    kick: kickMock,
    timeout: timeoutMock,
    voice: {
      channel: { id: 'vc-1', name: 'Lounge', permissionsFor: () => ({ has: () => true }) },
      channelId: 'vc-1',
      setMute: vi.fn(async () => undefined)
    }
  } as unknown as GuildMember;

  return { member, dmCalls, eventsOrder, kickMock, timeoutMock };
}

describe('Complete Teaa~ DM Notification & Messaging System', () => {
  it('sends Kick DM BEFORE kicking target and reports Sent feedback accurately', async () => {
    const { bridge, records } = makeBridgeMock();
    const target = makeMockGuildMember({ id: '200000000000000001', username: 'Rookie' });
    const clientMock = { users: { fetch: vi.fn(async () => target.member.user) } } as never;
    const dmService = new DmNotificationService(clientMock, bridge);
    const modReplies: Array<{ embeds: EmbedBuilder[] }> = [];

    const banMock = vi.fn(async () => undefined);
    const guild = {
      id: 'g-test',
      name: 'Teaa~ Studio',
      ownerId: 'owner-guild',
      members: {
        fetch: vi.fn(async () => target.member),
        ban: banMock,
        unban: vi.fn(async () => undefined),
        cache: new Map([['200000000000000001', target.member]])
      },
      roles: { everyone: { id: 'everyone' }, cache: new Map() },
      channels: { fetch: vi.fn(async () => null) }
    } as unknown as Guild;

    const caller = {
      id: '900000000000000001',
      permissions: { has: () => true },
      roles: { highest: { position: 20 } },
      user: { username: 'ModLead' }
    } as unknown as GuildMember;
    const botMember = {
      id: '900000000000000009',
      permissions: { has: () => true },
      roles: { highest: { position: 30 } }
    } as unknown as GuildMember;

    await executeModerationCommand(
      'kick',
      ['200000000000000001', 'Repeated mic spam'],
      '200000000000000001 Repeated mic spam',
      {
        guild,
        caller,
        botMember,
        channel: null,
        config: createTestConfig(),
        bridge,
        dmService
      },
      { send: async (p) => modReplies.push(p) }
    );

    expect(target.eventsOrder).toEqual(['dm', 'kick']);
    expect(target.kickMock).toHaveBeenCalledWith('Repeated mic spam');
    const dmEmbed = target.dmCalls[0]!.embeds[0]!.toJSON();
    expect(dmEmbed.title).toContain('Kicked from Teaa~ Studio');
    expect(JSON.stringify(dmEmbed.fields)).toContain('Repeated mic spam');
    expect(JSON.stringify(dmEmbed.fields)).toContain('ModLead');
    expect(records[0]!.status).toBe('sent');
    expect(JSON.stringify(modReplies[0]!.embeds[0]!.toJSON())).toContain('Sent');
  });

  it('continues kick cleanly when target DMs are closed (50007) and reports Unavailable to moderator', async () => {
    const { bridge, records } = makeBridgeMock();
    const target = makeMockGuildMember({
      id: '200000000000000002',
      username: 'ClosedUser',
      dmBehavior: '50007'
    });
    const clientMock = { users: { fetch: vi.fn(async () => target.member.user) } } as never;
    const dmService = new DmNotificationService(clientMock, bridge);
    const modReplies: Array<{ embeds: EmbedBuilder[] }> = [];

    const guild = {
      id: 'g-test',
      name: 'Teaa~ Studio',
      ownerId: 'owner-guild',
      members: {
        fetch: vi.fn(async () => target.member),
        cache: new Map([['200000000000000002', target.member]])
      },
      channels: { fetch: vi.fn(async () => null) }
    } as unknown as Guild;

    await executeModerationCommand(
      'kick',
      ['200000000000000002', 'Raid behavior'],
      '200000000000000002 Raid behavior',
      {
        guild,
        caller: {
          id: 'u-mod',
          permissions: { has: () => true },
          roles: { highest: { position: 20 } },
          user: { username: 'ModLead' }
        } as unknown as GuildMember,
        botMember: {
          id: 'u-bot',
          permissions: { has: () => true },
          roles: { highest: { position: 30 } }
        } as unknown as GuildMember,
        channel: null,
        config: createTestConfig(),
        bridge,
        dmService
      },
      { send: async (p) => modReplies.push(p) }
    );

    expect(target.kickMock).toHaveBeenCalledTimes(1);
    expect(records[0]!.status).toBe('dm_disabled');
    expect(records[0]!.discordErrorCode).toBe(50007);
    expect(JSON.stringify(modReplies[0]!.embeds[0]!.toJSON())).toContain('50007');
  });

  it('handles temporary Ban DM before ban, schedules temp-ban expiry & auto-unbans, and cancels on early unban', async () => {
    const { bridge, records, canceledPrefixes } = makeBridgeMock();
    const target = makeMockGuildMember({ id: '200000000000000003', username: 'BadActor' });
    const clientMock = {
      users: { fetch: vi.fn(async () => target.member.user) },
      guilds: { cache: new Map(), fetch: vi.fn() }
    } as unknown as never;
    const dmService = new DmNotificationService(clientMock, bridge);
    const modReplies: Array<{ embeds: EmbedBuilder[] }> = [];

    const banOrder: string[] = [];
    const origSend = target.member.user.send;
    target.member.user.send = vi.fn(async (p) => {
      banOrder.push('dm');
      return (origSend as (x: unknown) => Promise<unknown>)(p);
    }) as never;

    const banMock = vi.fn(async () => {
      banOrder.push('ban');
    });
    const unbanMock = vi.fn(async () => undefined);
    const guild = {
      id: 'g-test',
      name: 'Teaa~ Studio',
      ownerId: 'owner-guild',
      members: {
        fetch: vi.fn(async () => target.member),
        ban: banMock,
        unban: unbanMock,
        cache: new Map([['200000000000000003', target.member]])
      },
      channels: { fetch: vi.fn(async () => null) }
    } as unknown as Guild;
    (clientMock as { guilds: { cache: Map<string, Guild> } }).guilds.cache.set('g-test', guild);

    await executeModerationCommand(
      'ban',
      ['200000000000000003', '7d', 'Harassment'],
      '200000000000000003 7d Harassment',
      {
        guild,
        caller: {
          id: '900000000000000001',
          permissions: { has: () => true },
          roles: { highest: { position: 20 } },
          user: { username: 'ModLead' }
        } as unknown as GuildMember,
        botMember: {
          id: '900000000000000009',
          permissions: { has: () => true },
          roles: { highest: { position: 30 } }
        } as unknown as GuildMember,
        channel: null,
        config: createTestConfig(),
        bridge,
        dmService
      },
      { send: async (p) => modReplies.push(p) }
    );

    expect(banOrder).toEqual(['dm', 'ban']);
    const banEmbed = target.dmCalls[0]!.embeds[0]!.toJSON();
    expect(banEmbed.title).toContain('Banned from Teaa~ Studio');
    expect(JSON.stringify(banEmbed.fields)).toContain('Temporary');
    expect(target.dmCalls[0]!.components?.length).toBe(1); // Configured Appeal Ban link button

    const scheduledExpiry = records.find((r) => r.eventType === 'mod_tempban_expiry');
    expect(scheduledExpiry?.status).toBe('scheduled');

    // Simulate due recovery via DmDeliveryScheduler -> executes unban & delivers lift DM
    const scheduler = new DmDeliveryScheduler(bridge, dmService);
    const processed = await scheduler.tick();
    expect(processed).toBeGreaterThanOrEqual(1);
    expect(unbanMock).toHaveBeenCalledWith('200000000000000003', 'Temporary ban duration expired');
    expect(scheduledExpiry?.status).toBe('sent');

    // Early unban cancels any pending tempban_expiry jobs
    await executeModerationCommand(
      'unban',
      ['200000000000000003', 'Appeal approved'],
      '200000000000000003 Appeal approved',
      {
        guild,
        caller: {
          id: '900000000000000001',
          permissions: { has: () => true },
          roles: { highest: { position: 20 } },
          user: { username: 'ModLead' }
        } as unknown as GuildMember,
        botMember: {
          id: '900000000000000009',
          permissions: { has: () => true },
          roles: { highest: { position: 30 } }
        } as unknown as GuildMember,
        channel: null,
        config: createTestConfig(),
        bridge,
        dmService
      },
      { send: async (p) => modReplies.push(p) }
    );
    expect(canceledPrefixes).toContain('tempban_expiry:g-test:200000000000000003:');
  });

  it('sends Warning DM with server escalation policy, Timeout + Expiry DMs, and Voice Mute distinct from timeout', async () => {
    const { bridge, records, canceledPrefixes } = makeBridgeMock();
    const target = makeMockGuildMember({ id: '200000000000000004', username: 'Chatty' });
    const clientMock = { users: { fetch: vi.fn(async () => target.member.user) } } as never;
    const dmService = new DmNotificationService(clientMock, bridge);
    const modReplies: Array<{ embeds: EmbedBuilder[] }> = [];

    const botMember = {
      id: '900000000000000009',
      permissions: { has: () => true },
      roles: { highest: { position: 30 } },
      voice: { channel: null }
    } as unknown as GuildMember;

    const guild = {
      id: 'g-test',
      name: 'Teaa~ Studio',
      ownerId: 'owner-guild',
      members: {
        me: botMember,
        fetch: vi.fn(async () => target.member),
        fetchMe: vi.fn(async () => botMember),
        cache: new Map([['200000000000000004', target.member]])
      },
      channels: { fetch: vi.fn(async () => null) }
    } as unknown as Guild;
    const ctx = {
      guild,
      caller: {
        id: '900000000000000001',
        permissions: { has: () => true },
        roles: { highest: { position: 20 } },
        user: { username: 'ModLead' }
      } as unknown as GuildMember,
      botMember,
      channel: null,
      config: createTestConfig(),
      bridge,
      dmService
    };

    await executeModerationCommand('warn', ['200000000000000004', 'Off-topic spam'], '', ctx, {
      send: async (p) => modReplies.push(p)
    });
    const warnDm = target.dmCalls[0]!.embeds[0]!.toJSON();
    expect(warnDm.title).toContain('Warning Issued');
    expect(JSON.stringify(warnDm.fields)).toContain('Case #14 (2 active)');
    expect(JSON.stringify(warnDm.fields)).toContain('3 active warnings trigger a 24h timeout.');

    await executeModerationCommand('timeout', ['200000000000000004', '10m', 'Cool down'], '', ctx, {
      send: async (p) => modReplies.push(p)
    });
    expect(records.some((r) => r.eventType === 'mod_timeout_expiry' && r.status === 'scheduled')).toBe(true);

    await executeModerationCommand('untimeout', ['200000000000000004', 'Resolved'], '', ctx, {
      send: async (p) => modReplies.push(p)
    });
    expect(canceledPrefixes).toContain('timeout_expiry:g-test:200000000000000004:');
    expect(records.find((r) => r.eventType === 'mod_timeout_expiry')?.status).toBe('canceled');

    // Voice Mute DM explicitly distinguishes Voice Mute from Server Timeout
    const voiceMsg = {
      guild,
      author: { id: '900000000000000001', username: 'ModLead' },
      member: {
        id: '900000000000000001',
        permissions: { has: () => true },
        roles: { highest: { position: 20 }, cache: new Map() },
        user: { username: 'ModLead' },
        voice: { channel: null }
      },
      reply: vi.fn(async (p: { embeds: EmbedBuilder[] }) => p)
    } as never;

    await handleVoiceUtilityPrefixCommand(
      voiceMsg,
      'mute 200000000000000004 Hot mic',
      '$',
      {
        config: createTestConfig(),
        banStore: { voiceBanOp: vi.fn(async () => ({ bans: [] })) },
        dmService
      }
    );
    const voiceMuteDm = target.dmCalls.at(-1)!.embeds[0]!.toJSON();
    expect(voiceMuteDm.title).toContain('Server Voice Mute');
    expect(voiceMuteDm.description).toContain('Unlike a server timeout');
  });

  it('respects user preferences for optional economy/community/reaction-role DMs while preserving mandatory notices', async () => {
    const { bridge } = makeBridgeMock({
      dmsEnabled: true,
      economyDms: false,
      communityDms: true,
      reactionRoleDms: false
    });
    const target = makeMockGuildMember({ id: 'u-target', username: 'Listener' });
    const clientMock = { users: { fetch: vi.fn(async () => target.member.user) } } as never;
    const dmService = new DmNotificationService(clientMock, bridge);

    // 1. Optional economy skipped when economyDms is off
    const eco = await dmService.sendImmediateDm({
      target: target.member.user,
      userId: 'u-target',
      guildId: 'g-test',
      category: 'economy',
      eventType: 'economy_daily',
      payload: { amount: 100, balanceAfter: 250 }
    });
    expect(eco.status).toBe('skipped_preference');
    expect(describeDmOutcomeForModerator(eco)).toContain('Skipped');

    // 2. Opt-in reaction role skipped by default
    const rr = await dmService.sendImmediateDm({
      target: target.member.user,
      userId: 'u-target',
      guildId: 'g-test',
      category: 'community',
      eventType: 'reaction_role',
      payload: { roleName: 'DJ Alerts', operation: 'added' }
    });
    expect(rr.status).toBe('skipped_preference');

    // 3. `$notifications roles on` enables reaction role DMs
    const replies: Array<{ embeds: EmbedBuilder[] }> = [];
    await handleNotificationsPrefixCommand(
      {
        author: target.member.user,
        reply: vi.fn(async (p: { embeds: EmbedBuilder[] }) => {
          replies.push(p);
          return p;
        })
      } as never,
      'roles on',
      { prefix: '$', bridge }
    );
    const rrEnabled = await dmService.sendImmediateDm({
      target: target.member.user,
      userId: 'u-target',
      guildId: 'g-test',
      category: 'community',
      eventType: 'reaction_role',
      payload: { roleName: 'DJ Alerts', operation: 'added', guildName: 'Teaa~ Studio' }
    });
    expect(rrEnabled.status).toBe('sent');

    // 4. `$notifications off` cannot mute mandatory NP entitlement or moderation DMs
    await handleNotificationsPrefixCommand(
      {
        author: target.member.user,
        reply: vi.fn(async () => undefined)
      } as never,
      'off',
      { prefix: '$', bridge }
    );
    expect(
      shouldDeliverNotificationForPreferences({
        category: 'entitlement',
        eventType: 'np_claimed',
        prefs: (await dmService.getPreferencesSafe('u-target'))
      })
    ).toBe(true);

    const npConfirm = await dmService.sendImmediateDm({
      target: target.member.user,
      userId: 'u-target',
      guildId: 'g-test',
      category: 'entitlement',
      eventType: 'np_claimed',
      payload: {
        guildName: 'Teaa~ Studio',
        scope: 'guild',
        durationKey: '1m',
        activatedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
        priceTokens: 500,
        balanceAfter: 1200
      }
    });
    expect(npConfirm.status).toBe('sent');
    expect(npConfirm.label).toBe('DM Sent');

    // Retry bounds check on transient DM failure
    const transient = makeMockGuildMember({
      id: 'u-flaky',
      username: 'Flaky',
      dmBehavior: 'transient_error'
    });
    const flakyClient = { users: { fetch: vi.fn(async () => transient.member.user) } } as never;
    const flakyService = new DmNotificationService(flakyClient, bridge);
    const queued = await bridge.notificationOp({
      action: 'enqueue',
      userId: 'u-flaky',
      guildId: 'g-test',
      category: 'entitlement',
      eventType: 'np_expired',
      mandatory: true,
      payload: { scope: 'guild', durationKey: '1m' },
      maxAttempts: 3
    });
    const retryRes = await flakyService.deliverQueuedRecord(queued.notification!);
    expect(retryRes.status).toBe('failed');
    expect(queued.notification!.attempts).toBe(1);
    expect(queued.notification!.nextRetryAt).toBeTruthy();

    // Template completeness spot check
    const gwEmbed = buildNotificationDmPayload({
      eventType: 'giveaway_won',
      payload: { prize: 'VIP', guildName: 'Teaa~ Studio', guildId: 'g-test', channelId: 'c1', messageId: 'm1' }
    });
    expect(gwEmbed.embeds[0]!.toJSON().title).toContain('Congratulations');
    expect(gwEmbed.components).toHaveLength(1);
  });
});
