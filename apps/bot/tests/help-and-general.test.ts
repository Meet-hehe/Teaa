import { describe, expect, it, vi } from 'vitest';
import { parseConfig, type Reminder } from '@sonora/shared';
import { SONORA_COMMAND_CATALOG, buildSlashCommandPayloads } from '../src/commands.js';
import {
  PollRegistry,
  ReminderScheduler,
  parseReminderDurationMs,
  type ReminderBridgeClient
} from '../src/general-commands.js';
import {
  buildHelpCenterPayload,
  extractHelpComponentCustomIds,
  handleHelpComponentInteraction,
  type HelpPageId
} from '../src/help-center.js';

describe('Help Center Redesign & General Utilities', () => {
  it('registers slash commands for /vc, /game, /settings, /noprefix, and general utilities', () => {
    const names = new Set(buildSlashCommandPayloads().map((c) => c.name));
    for (const req of [
      'game',
      'settings',
      'noprefix',
      'help',
      'about',
      'ping',
      'uptime',
      'invite',
      'support',
      'avatar',
      'banner',
      'userinfo',
      'serverinfo',
      'botinfo',
      'poll',
      'remindme'
    ]) {
      expect(names.has(req), `Missing slash command ${req}`).toBe(true);
    }
    expect(SONORA_COMMAND_CATALOG.length).toBeGreaterThanOrEqual(33);
  });

  it('displays dynamic server prefix, uses generic no-prefix text, and navigates across all 6 pages + Home/Back', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'u1',
      ALLOWED_USER_IDS: 'u1',
      ALLOWED_GUILD_IDS: 'g1'
    });

    const home = buildHelpCenterPayload({ page: 'home', prefix: '!' });
    const homeDesc = home.embeds[0]?.data.description || '';
    expect(homeDesc).toContain('Server Command Prefix:** `!`');
    expect(homeDesc).toContain('`!help');
    expect(homeDesc).not.toContain('after hours');
    expect(home.components).toHaveLength(2); // 6 category buttons in 2 rows

    for (const page of ['music', 'voice', 'games', 'profile', 'general', 'tokens', 'moderation', 'access'] as const) {
      const payload = buildHelpCenterPayload({ page, previousPage: 'home', prefix: '!' });
      expect(payload.embeds).toHaveLength(1);
      expect(payload.components).toHaveLength(3); // Category rows + Home/Back row
      const serialized = JSON.stringify(payload.embeds[0]?.toJSON());
      expect(serialized).not.toContain('after hours');
      expect(serialized).not.toContain('approved users in allowed servers');
      // Verify dynamic prefix examples appear on every category page
      expect(serialized).toContain('`!');
    }

    const voicePage = buildHelpCenterPayload({ page: 'voice', previousPage: 'home', prefix: 's!' });
    const voiceText = JSON.stringify(voicePage.embeds[0]?.toJSON());
    expect(voiceText).toContain('s!vc info');
    expect(voiceText).toContain('s!vc bitrate');

    const gamesPage = buildHelpCenterPayload({ page: 'games', previousPage: 'home', prefix: '!' });
    const gamesText = JSON.stringify(gamesPage.embeds[0]?.toJSON());
    expect(gamesText).toContain('!game tictactoe');
    expect(gamesText).toContain('!game rps');

    // Check unique custom_ids across EVERY (page, previousPage) pair
    const allPages: HelpPageId[] = ['home', 'music', 'voice', 'games', 'profile', 'general', 'tokens', 'moderation', 'access'];
    for (const page of allPages) {
      for (const prev of allPages) {
        const payload = buildHelpCenterPayload({ page, previousPage: prev, prefix: '!' });
        const customIds = extractHelpComponentCustomIds(payload.components);
        expect(customIds.length).toBeGreaterThanOrEqual(6);
        expect(
          new Set(customIds).size,
          `Duplicate component custom_id found on page=${page}, previousPage=${prev}: ${customIds.join(', ')}`
        ).toBe(customIds.length);
      }
    }

    const accessPage = buildHelpCenterPayload({ page: 'access', previousPage: 'home', prefix: 's!', callerAccess: { isOwner: true } });
    const accessSerialized = JSON.stringify(accessPage.embeds[0]?.toJSON());
    expect(accessSerialized).toContain('addadmin');
    expect(accessSerialized).toContain('adminlist');
    expect(accessSerialized).toContain('`s!`');

    let latestPayload = buildHelpCenterPayload({ page: 'home', prefix: 's!' });
    const updateSpy = vi.fn(async (next: typeof latestPayload) => {
      latestPayload = next;
    });
    const replySpy = vi.fn(async () => undefined);

    const click = async (customId: string, userId = 'u1') =>
      handleHelpComponentInteraction(
        {
          customId,
          guildId: 'g1',
          user: { id: userId },
          member: { roles: [] },
          replied: false,
          deferred: false,
          isStringSelectMenu: () => false,
          update: updateSpy,
          reply: replySpy
        } as never,
        config,
        undefined,
        undefined,
        () => 's!'
      );

    // Home -> Access & Prefix
    expect(await click('sonora:help:cat:access:home')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Access & Custom Prefix');
    let currentIds = extractHelpComponentCustomIds(latestPayload.components);
    expect(new Set(currentIds).size).toBe(currentIds.length);

    // Access & Prefix -> Music -> Access & Prefix -> Back (Music) -> Home
    expect(await click('sonora:help:cat:music:access')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Music & Smart Links');
    currentIds = extractHelpComponentCustomIds(latestPayload.components);
    expect(new Set(currentIds).size).toBe(currentIds.length);

    expect(await click('sonora:help:cat:access:music')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Access & Custom Prefix');
    currentIds = extractHelpComponentCustomIds(latestPayload.components);
    expect(new Set(currentIds).size).toBe(currentIds.length);

    expect(await click('sonora:help:back:music:access')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Music & Smart Links');

    expect(await click('sonora:help:home:music')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Teaa~');
    expect(replySpy).not.toHaveBeenCalled();

    // Public guild member can browse Help Center cleanly while unapproved server is blocked
    expect(await click('sonora:help:cat:music:home', 'ordinary-member')).toBe(true);
    expect(latestPayload.embeds[0]?.data.title).toBe('Music & Smart Links');

    const outsideGuildBlocked = await handleHelpComponentInteraction(
      {
        customId: 'sonora:help:cat:access:home',
        guildId: 'g-unapproved',
        user: { id: 'ordinary-member' },
        member: { roles: [] },
        replied: false,
        deferred: false,
        isStringSelectMenu: () => false,
        update: updateSpy,
        reply: replySpy
      } as never,
      config,
      undefined,
      undefined,
      () => 's!'
    );
    expect(outsideGuildBlocked).toBe(true);
    expect(replySpy).toHaveBeenCalledTimes(1);

    // Interaction update rejection is caught cleanly without crashing process
    const logs: string[] = [];
    const crashSafeHandled = await handleHelpComponentInteraction(
      {
        customId: 'sonora:help:cat:access:home',
        guildId: 'g1',
        user: { id: 'u1' },
        member: { roles: [] },
        replied: false,
        deferred: false,
        isStringSelectMenu: () => false,
        update: vi.fn(async () => {
          throw new Error('Invalid Form Body');
        }),
        reply: vi.fn(async () => undefined)
      } as never,
      config,
      undefined,
      undefined,
      () => 's!',
      (msg) => logs.push(msg)
    );
    expect(crashSafeHandled).toBe(true);
    expect(logs[0]).toContain('Invalid Form Body');
  });

  it('parses reminder durations, polls due SQLite reminders, and tallies live polls', async () => {
    expect(parseReminderDurationMs('15m')).toBe(15 * 60_000);
    expect(parseReminderDurationMs('1h 30m')).toBe(90 * 60_000);
    expect(parseReminderDurationMs('invalid text')).toBeNull();
    expect(parseReminderDurationMs('2s')).toBeNull();

    const polls = new PollRegistry();
    const poll = polls.create({
      guildId: 'g1',
      question: 'Next vibe?',
      options: ['Synthwave', 'Ambient'],
      creatorId: 'u1'
    });
    polls.vote(poll.id, 'u1', 0);
    polls.vote(poll.id, 'u2', 0);
    polls.vote(poll.id, 'u2', 1);
    const rendered = polls.render(poll);
    expect(rendered.embeds[0]?.data.description).toContain('50%');
    expect(rendered.embeds[0]?.data.footer?.text).toContain('2 votes');

    const dueReminder: Reminder = {
      id: 7,
      guildId: 'g1',
      channelId: 'ch-1',
      userId: 'u1',
      message: 'Turn down volume at midnight',
      dueAt: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    const markSpy = vi.fn(async () => ({ reminders: [] }));
    const fakeBridge: ReminderBridgeClient = {
      isConnected: () => true,
      reminderOp: vi.fn(async (op) => {
        if (op.action === 'poll_due') return { reminders: [dueReminder] };
        if (op.action === 'mark_delivered') return markSpy();
        return { reminders: [] };
      })
    };
    const deliveredTexts: string[] = [];
    const scheduler = new ReminderScheduler(
      fakeBridge,
      async (r) => {
        deliveredTexts.push(r.message);
        return true;
      },
      () => undefined
    );

    expect(await scheduler.tick()).toBe(1);
    expect(deliveredTexts).toEqual(['Turn down volume at midnight']);
    expect(markSpy).toHaveBeenCalledTimes(1);
  });
});
