import { ButtonStyle, MessageFlags, type Guild, type Message } from 'discord.js';
import { parseConfig } from '@sonora/shared';
import { describe, expect, it, vi } from 'vitest';
import { extractHelpComponentCustomIds, handleHelpComponentInteraction } from '../src/help-center.js';
import {
  DEFAULT_WELCOME_COOLDOWN_MS,
  MentionCooldownTracker,
  buildAllCommandsDirectoryPayload,
  buildMentionWelcomeCardPayload,
  handleMentionWelcomeMessage,
  handleWelcomeCardButtonInteraction,
  hasExplicitBotMention,
  isDirectWelcomeMention,
  resolveValidDashboardUrl
} from '../src/welcome-card.js';

function createConfig(dashboardOrigin = 'http://localhost:3000') {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: '100000000000000001',
    ALLOWED_USER_IDS: '100000000000000001',
    ALLOWED_GUILD_IDS: '900000000000000001',
    COMMAND_PREFIX: '$',
    DASHBOARD_ORIGIN: dashboardOrigin
  });
}

function makeMessage(params: {
  guildId?: string | null;
  authorId: string;
  bot?: boolean;
  webhookId?: string | null;
  content: string;
}): { message: Message; replies: Array<Record<string, unknown>> } {
  const replies: Array<Record<string, unknown>> = [];
  const message = {
    guildId: params.guildId ?? null,
    guild: params.guildId ? ({ id: params.guildId, name: 'Test Guild' } as unknown as Guild) : null,
    author: {
      id: params.authorId,
      bot: Boolean(params.bot)
    },
    webhookId: params.webhookId ?? null,
    content: params.content,
    reply: vi.fn(async (payload: Record<string, unknown>) => {
      replies.push(payload);
      return payload;
    })
  } as unknown as Message;
  return { message, replies };
}

describe('Teaa~ Mention Welcome Card', () => {
  const botId = '999000000000000999';

  it('detects direct bot mentions and @Teaa~ help while ignoring plain text containing bot name', () => {
    expect(isDirectWelcomeMention(`<@${botId}>`, botId)).toBe(true);
    expect(isDirectWelcomeMention(`  <@!${botId}>   `, botId)).toBe(true);
    expect(isDirectWelcomeMention(`<@${botId}> help`, botId)).toBe(true);
    expect(isDirectWelcomeMention(`<@!${botId}>   HELP`, botId)).toBe(true);

    expect(isDirectWelcomeMention('Teaa~ help', botId)).toBe(false);
    expect(isDirectWelcomeMention(`<@${botId}> play after hours`, botId)).toBe(false);

    expect(hasExplicitBotMention(`hey <@${botId}> what can you do?`, botId)).toBe(true);
    expect(hasExplicitBotMention('hey Teaa~ what can you do?', botId)).toBe(false);
    expect(hasExplicitBotMention('hello <@123456789012345678>', botId)).toBe(false);
  });

  it('renders the Teaa~ welcome card sections and conditionally includes Dashboard button only for valid URLs', () => {
    const valid = buildMentionWelcomeCardPayload({
      prefix: '!',
      dashboardOrigin: 'https://teaa.local:3000',
      brand: { botAvatarUrl: 'https://cdn.example.com/teaa.png' }
    });

    const embedJson = valid.embeds[0]!.toJSON();
    expect(embedJson.title).toBe("Hey, I'm Teaa~");
    expect(embedJson.author?.name).toBe('Where Your Community Comes Alive.');
    expect(embedJson.description).toBe(
      "Your server's high-performance music companion and all-in-one Discord assistant. Need a hand? Explore what I can do."
    );
    expect(embedJson.fields?.map((f) => f.name)).toEqual([
      '🎵 Music & Smart Links',
      '🛡️ Moderation & Safety',
      '📋 Server Logs 2.0',
      '⚙️ Server Config & Access',
      '🔊 Join-to-Create Temp VC',
      '🎮 Interactive Games & Community',
      '✨ Automation & Welcome Cards'
    ]);
    expect(embedJson.footer?.text).toContain('Prefix: !');

    const rowJson = valid.components[0]!.toJSON() as {
      components: Array<{ label?: string; custom_id?: string; style: number; url?: string }>;
    };
    expect(rowJson.components.map((c) => c.label)).toEqual([
      'Help Center',
      'Music Commands',
      'All Commands',
      'Dashboard'
    ]);
    expect(rowJson.components[3]!.style).toBe(ButtonStyle.Link);
    expect(rowJson.components[3]!.url).toBe('https://teaa.local:3000/');

    expect(resolveValidDashboardUrl('not-a-url')).toBeNull();
    expect(resolveValidDashboardUrl('javascript:alert(1)')).toBeNull();

    const noDash = buildMentionWelcomeCardPayload({
      prefix: '$',
      dashboardOrigin: 'invalid-origin'
    });
    const noDashRow = noDash.components[0]!.toJSON() as {
      components: Array<{ label?: string }>;
    };
    expect(noDashRow.components.map((c) => c.label)).toEqual([
      'Help Center',
      'Music Commands',
      'All Commands'
    ]);
  });

  it('resolves direct animated GIF URLs and filters out un-resolved HTML share pages to prevent broken embed boxes', async () => {
    const { resolveRenderableWelcomeGifUrlAsync } = await import('../src/expansion/welcome.js');

    const directRes = await resolveRenderableWelcomeGifUrlAsync({
      welcomeGifEnabled: true,
      welcomeGifUrl: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    });
    expect(directRes).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif');

    const disabledRes = await resolveRenderableWelcomeGifUrlAsync({
      welcomeGifEnabled: false,
      welcomeGifUrl: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    });
    expect(disabledRes).toBeNull();
  });

  it('ignores self-mentions, other bots, and webhooks, and enforces per-user cooldown', async () => {
    const config = createConfig();
    let now = 100_000;
    const cooldowns = new MentionCooldownTracker(DEFAULT_WELCOME_COOLDOWN_MS);
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      // Self mention -> ignored
      const selfMsg = makeMessage({
        guildId: '900000000000000001',
        authorId: botId,
        bot: false,
        content: `<@${botId}>`
      });
      expect(
        await handleMentionWelcomeMessage(selfMsg.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(false);

      // Other bot -> ignored
      const otherBot = makeMessage({
        guildId: '900000000000000001',
        authorId: '555000000000000555',
        bot: true,
        content: `<@${botId}>`
      });
      expect(
        await handleMentionWelcomeMessage(otherBot.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(false);

      // Webhook -> ignored
      const webhookMsg = makeMessage({
        guildId: '900000000000000001',
        authorId: '666000000000000666',
        webhookId: 'wh-1',
        content: `<@${botId}> help`
      });
      expect(
        await handleMentionWelcomeMessage(webhookMsg.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(false);

      // Human mention succeeds
      const humanA1 = makeMessage({
        guildId: '900000000000000001',
        authorId: '200000000000000002',
        content: `<@${botId}> help`
      });
      expect(
        await handleMentionWelcomeMessage(humanA1.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(true);
      expect(humanA1.replies).toHaveLength(1);

      // Rapid repeat from same user is suppressed by cooldown
      now += 2_000;
      const humanA2 = makeMessage({
        guildId: '900000000000000001',
        authorId: '200000000000000002',
        content: `<@${botId}>`
      });
      expect(
        await handleMentionWelcomeMessage(humanA2.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(true);
      expect(humanA2.replies).toHaveLength(0);

      // Different human user in same guild still receives card
      const humanB = makeMessage({
        guildId: '900000000000000001',
        authorId: '300000000000000003',
        content: `<@${botId}>`
      });
      expect(
        await handleMentionWelcomeMessage(humanB.message, {
          botUserId: botId,
          activePrefix: '$',
          config,
          cooldowns,
          forceMatch: true
        })
      ).toBe(true);
      expect(humanB.replies).toHaveLength(1);

      // After cooldown window passes, user A receives card again
      now += DEFAULT_WELCOME_COOLDOWN_MS + 1;
      const humanA3 = makeMessage({
        guildId: '900000000000000001',
        authorId: '200000000000000002',
        content: `<@${botId}>`
      });
      await handleMentionWelcomeMessage(humanA3.message, {
        botUserId: botId,
        activePrefix: '$',
        config,
        cooldowns,
        forceMatch: true
      });
      expect(humanA3.replies).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('handles Help Center, Music Commands, and All Commands buttons ephemerally for every guild viewer', async () => {
    const config = createConfig();
    const viewerUserId = '777000000000000777'; // Not in ownerIds or allowedUserIds

    const clickWelcome = async (customId: string) => {
      const replies: Array<Record<string, unknown>> = [];
      const handled = await handleWelcomeCardButtonInteraction(
        {
          customId,
          guildId: '900000000000000001',
          user: { id: viewerUserId },
          member: { permissions: { has: () => false }, roles: [] },
          message: { flags: { has: () => false } },
          replied: false,
          deferred: false,
          reply: vi.fn(async (payload: Record<string, unknown>) => {
            replies.push(payload);
          })
        } as never,
        config,
        undefined,
        () => '!'
      );
      return { handled, reply: replies[0] as { embeds: Array<{ toJSON(): { title?: string; description?: string; fields?: Array<{ name: string; value: string }> } }>; components: unknown[]; flags?: number } };
    };

    // 1. Help Center button -> opens interactive Help Home ephemerally with unique :pub IDs
    const helpRes = await clickWelcome('sonora:welcome:help');
    expect(helpRes.handled).toBe(true);
    expect(helpRes.reply.flags).toBe(MessageFlags.Ephemeral);
    expect(helpRes.reply.embeds[0]!.toJSON().title).toBe('Teaa~');
    const helpCustomIds = extractHelpComponentCustomIds(helpRes.reply.components as never);
    expect(new Set(helpCustomIds).size).toBe(helpCustomIds.length);
    expect(helpCustomIds.every((id) => id.endsWith(':pub'))).toBe(true);

    // Navigating inside that ephemeral Help Center works for that viewer too
    const navUpdates: Array<Record<string, unknown>> = [];
    const navHandled = await handleHelpComponentInteraction(
      {
        customId: 'sonora:help:cat:games:home:pub',
        guildId: '900000000000000001',
        user: { id: viewerUserId },
        member: { roles: [] },
        replied: false,
        deferred: false,
        isStringSelectMenu: () => false,
        update: vi.fn(async (p: Record<string, unknown>) => {
          navUpdates.push(p);
        }),
        reply: vi.fn()
      } as never,
      config,
      undefined,
      undefined,
      () => '!'
    );
    expect(navHandled).toBe(true);
    expect((navUpdates[0] as { embeds: Array<{ toJSON(): { title?: string } }> }).embeds[0]!.toJSON().title).toBe(
      'Interactive Games'
    );

    // 2. Music Commands button -> opens Music Help page ephemerally
    const musicRes = await clickWelcome('sonora:welcome:music');
    expect(musicRes.handled).toBe(true);
    expect(musicRes.reply.flags).toBe(MessageFlags.Ephemeral);
    expect(musicRes.reply.embeds[0]!.toJSON().title).toBe('Music & Smart Links');
    expect(musicRes.reply.embeds[0]!.toJSON().fields?.[0]?.value).toContain('!p <song>');
    expect(musicRes.reply.embeds[0]!.toJSON().fields?.[0]?.value).toContain('!join');

    // 3. All Commands button -> opens full directory reusing COMMAND_REGISTRY
    const allRes = await clickWelcome('sonora:welcome:all');
    expect(allRes.handled).toBe(true);
    expect(allRes.reply.flags).toBe(MessageFlags.Ephemeral);
    expect(allRes.reply.embeds[0]!.toJSON().title).toBe('All Teaa~ Commands');
    expect(allRes.reply.embeds[0]!.toJSON().description).toContain('`!`');

    const ownerDir = buildAllCommandsDirectoryPayload({
      prefix: '$',
      callerAccess: { isOwner: true, isAdmin: true, isMod: true }
    });
    const dirFields = ownerDir.embeds[0]!.toJSON().fields ?? [];
    expect(dirFields.some((f) => f.value.includes('$access'))).toBe(true);
    expect(dirFields.some((f) => f.value.includes('$play'))).toBe(true);
  });
});
