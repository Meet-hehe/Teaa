import { describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits, type Guild, type GuildMember, type VoiceChannel } from 'discord.js';
import { parseConfig, type SonoraConfig } from '@sonora/shared';
import { executeNoPrefixAction, type PrefixNoPrefixStore } from '../src/access-and-prefix.js';
import { executeVoiceUtility } from '../src/voice-utils.js';

function createTestConfig(): SonoraConfig {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: 'owner-1',
    ALLOWED_USER_IDS: 'owner-1',
    ALLOWED_GUILD_IDS: 'g-test'
  });
}

function makeMockGuild(params?: { name?: string; ownerId?: string }) {
  const members = new Map<string, GuildMember>();
  return {
    id: 'g-test',
    name: params?.name ?? 'Teaa~ Studio',
    ownerId: params?.ownerId ?? 'owner-1',
    maximumBitrate: 96000,
    members: {
      cache: members,
      fetch: vi.fn(async (id: string) => {
        const m = members.get(id);
        if (!m) throw new Error('Unknown Member');
        return m;
      })
    },
    channels: {
      cache: new Map(),
      fetch: vi.fn(async () => null)
    },
    roles: { everyone: { id: 'everyone-role' }, cache: new Map() }
  } as unknown as Guild;
}

describe('Teaa~ Part 1 — Security, No-Prefix System & Voice Utilities', () => {
  it('evaluates no-prefix eligibility criteria and prevents ineligible claims', async () => {
    const config = createTestConfig();
    const guild = makeMockGuild();
    const replies: Array<{ embeds: any[] }> = [];

    const mockStore: PrefixNoPrefixStore = {
      getGuildPrefix: () => '$',
      noprefixOp: vi.fn(async (op) => {
        if (op.action === 'check') return { hasAccess: false, grant: null };
        return { ok: true };
      }),
      prefixOp: vi.fn(async () => ({ ok: true }))
    };

    // Young account (< 7 days) gets rejected
    const youngMember = {
      id: 'young-1',
      displayName: 'YoungUser',
      user: { id: 'young-1', username: 'YoungUser', createdTimestamp: Date.now() - 2 * 24 * 3600 * 1000 },
      isCommunicationDisabled: () => false
    } as unknown as GuildMember;
    (guild.members.cache as Map<string, GuildMember>).set(youngMember.id, youngMember);

    await executeNoPrefixAction(
      {
        guild,
        userId: 'young-1',
        roleIds: [],
        subcommand: 'claim'
      },
      { config, store: mockStore },
      { send: async (p) => replies.push(p) }
    );

    const replyEmbed = replies[0]!.embeds[0]!.toJSON();
    expect(replyEmbed.title).toContain('Eligibility Requirements Not Met');
    expect(replyEmbed.description).toContain('account age');
  });

  it('allows eligible accounts to claim no-prefix access and inspect requirements', async () => {
    const config = createTestConfig();
    const guild = makeMockGuild();
    const replies: Array<{ embeds: any[] }> = [];

    const mockStore: PrefixNoPrefixStore = {
      getGuildPrefix: () => '$',
      noprefixOp: vi.fn(async () => ({ hasAccess: false, grant: null })),
      prefixOp: vi.fn(async () => ({ ok: true }))
    };

    // Eligible account (> 7 days)
    const eligibleMember = {
      id: 'eligible-1',
      displayName: 'EligibleUser',
      user: { id: 'eligible-1', username: 'EligibleUser', createdTimestamp: Date.now() - 30 * 24 * 3600 * 1000 },
      isCommunicationDisabled: () => false
    } as unknown as GuildMember;
    (guild.members.cache as Map<string, GuildMember>).set(eligibleMember.id, eligibleMember);

    await executeNoPrefixAction(
      {
        guild,
        userId: 'eligible-1',
        roleIds: [],
        subcommand: 'claim'
      },
      { config, store: mockStore },
      { send: async (p) => replies.push(p) }
    );

    const claimEmbed = replies[0]!.embeds[0]!.toJSON();
    expect(claimEmbed.title).toContain('Claim Status & Progress');
    expect(JSON.stringify(claimEmbed.fields)).toContain('Passed >= 7 days');

    // Inspect requirements
    replies.length = 0;
    await executeNoPrefixAction(
      {
        guild,
        userId: 'eligible-1',
        roleIds: [],
        subcommand: 'requirements'
      },
      { config, store: mockStore },
      { send: async (p) => replies.push(p) }
    );
    const reqEmbed = replies[0]!.embeds[0]!.toJSON();
    expect(reqEmbed.title).toContain('No-Prefix Requirements');
    expect(JSON.stringify(reqEmbed.fields)).toContain('7+ days');
  });
});
