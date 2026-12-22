import {
  ChannelType,
  PermissionsBitField,
  type EmbedBuilder,
  type Guild,
  type GuildMember
} from 'discord.js';
import {
  DEFAULT_AUTOMOD_CONFIG,
  parseConfig,
  type ServerExpansionSettings,
  type ServerExpansionSettingsUpdate
} from '@sonora/shared';
import { describe, expect, it, vi } from 'vitest';
import { deriveWelcomeGifPreviewState } from '../../dashboard/src/lib/welcome-gif-preview.js';
import type { ExpansionBridgeCaller } from '../src/expansion/moderation.js';
import {
  buildWelcomeOrGoodbyeEmbed,
  dispatchMemberGreeting,
  handleWelcomePrefixCommand
} from '../src/expansion/welcome.js';
import {
  MentionCooldownTracker,
  buildMentionWelcomeCardPayload,
  handleMentionWelcomeMessage
} from '../src/welcome-card.js';

function makeSettings(
  overrides: Partial<ServerExpansionSettings> = {}
): ServerExpansionSettings {
  return {
    guildId: 'g-welcome',
    modLogChannelId: null,
    confessionChannelId: null,
    welcomeEnabled: true,
    welcomeChannelId: 'ch-welcome',
    welcomeMessage: 'Welcome to {server}, {user}! Member #{memberCount}',
    welcomeGifUrl: null,
    welcomeGifEnabled: true,
    goodbyeEnabled: false,
    goodbyeChannelId: null,
    goodbyeMessage: '{username} left {server}.',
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
    banAppealUrl: null,
    warnPolicyNote: null,
    automod: DEFAULT_AUTOMOD_CONFIG,
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...overrides
  };
}

function makeTestBridge(initial: ServerExpansionSettings) {
  let state = { ...initial };
  const updateCalls: ServerExpansionSettingsUpdate[] = [];
  const bridge: ExpansionBridgeCaller = {
    isConnected: () => true,
    getGuildExpansionSettings: () => state,
    expansionOp: vi.fn(async (payload) => {
      if (payload.action === 'settings_get') {
        return { ok: true, settings: state };
      }
      if (payload.action === 'settings_update') {
        updateCalls.push(payload.patch);
        state = {
          ...state,
          ...payload.patch,
          welcomeGifUrl:
            payload.patch.welcomeGifUrl !== undefined
              ? payload.patch.welcomeGifUrl
              : state.welcomeGifUrl,
          welcomeGifEnabled:
            payload.patch.welcomeGifEnabled ?? state.welcomeGifEnabled
        } as ServerExpansionSettings;
        return { ok: true, settings: state };
      }
      return { ok: true };
    })
  };
  return { bridge, updateCalls, getState: () => state };
}

describe('Welcome System GIF Support', () => {
  it('renders custom animated GIF inside welcome embed while preserving member info and fallback behavior', () => {
    const tenorGif = 'https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif';
    const withGif = buildWelcomeOrGoodbyeEmbed({
      kind: 'welcome',
      member: {
        id: 'u1',
        username: 'Aria',
        tag: 'Aria#0001',
        avatarUrl: 'https://cdn.discordapp.com/avatars/u1/abc.png'
      },
      guildName: 'Midnight Lounge',
      memberCount: 42,
      template: 'Welcome to {server}, {user}! (#{memberCount})',
      gifUrl: tenorGif
    }).toJSON();

    expect(withGif.title).toBe('Welcome to Midnight Lounge');
    expect(withGif.description).toBe('Welcome to Midnight Lounge, <@u1>! (#42)');
    expect(withGif.fields?.[0]).toEqual({ name: 'Members', value: '42', inline: true });
    expect(withGif.thumbnail?.url).toBe('https://cdn.discordapp.com/avatars/u1/abc.png');
    expect(withGif.image?.url).toBe(tenorGif);

    const withoutGif = buildWelcomeOrGoodbyeEmbed({
      kind: 'welcome',
      member: {
        id: 'u1',
        username: 'Aria',
        tag: 'Aria#0001',
        avatarUrl: null
      },
      guildName: 'Midnight Lounge',
      memberCount: 42,
      template: 'Welcome {user}',
      gifUrl: null
    }).toJSON();
    expect(withoutGif.image).toBeUndefined();

    const unsafeGifFallback = buildWelcomeOrGoodbyeEmbed({
      kind: 'welcome',
      member: {
        id: 'u1',
        username: 'Aria',
        tag: 'Aria#0001',
        avatarUrl: null
      },
      guildName: 'Midnight Lounge',
      memberCount: 42,
      template: 'Welcome {user}',
      gifUrl: 'http://localhost/evil.gif'
    }).toJSON();
    expect(unsafeGifFallback.image).toBeUndefined();
  });

  it('dispatches member greetings with GIF only when enabled and falls back cleanly when disabled', async () => {
    const channelSend = vi.fn(async () => ({ id: 'msg-1' }));
    const mockGuild = {
      id: 'g-welcome',
      name: 'Studio',
      memberCount: 15,
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          send: channelSend
        }))
      }
    } as unknown as Guild;
    const member = {
      id: 'u-join',
      guild: mockGuild,
      user: {
        username: 'Nova',
        tag: 'Nova',
        displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/u-join/avatar.png'
      }
    } as unknown as GuildMember;

    // 1. Enabled GIF
    const enabledCtx = makeTestBridge(
      makeSettings({
        welcomeGifUrl: 'https://cdn.discordapp.com/attachments/1/2/wave.gif',
        welcomeGifEnabled: true
      })
    );
    await dispatchMemberGreeting({ kind: 'welcome', member, bridge: enabledCtx.bridge });
    const firstEmbed = ((channelSend.mock.calls[0]?.[0] as { embeds: EmbedBuilder[] }).embeds[0])!.toJSON();
    expect(firstEmbed.image?.url).toBe('https://cdn.discordapp.com/attachments/1/2/wave.gif');

    // 2. Disabled GIF keeps saved URL but omits GIF image from welcome embed
    const disabledCtx = makeTestBridge(
      makeSettings({
        welcomeGifUrl: 'https://cdn.discordapp.com/attachments/1/2/wave.gif',
        welcomeGifEnabled: false
      })
    );
    await dispatchMemberGreeting({ kind: 'welcome', member, bridge: disabledCtx.bridge });
    const secondEmbed = ((channelSend.mock.calls[1]?.[0] as { embeds: EmbedBuilder[] }).embeds[0])!.toJSON();
    expect(secondEmbed.image).toBeUndefined();
    expect(secondEmbed.description).toContain('<@u-join>');
  });

  it('keeps existing Mention Welcome Card buttons intact while supporting optional server welcome GIF', async () => {
    const withGif = buildMentionWelcomeCardPayload({
      prefix: '$',
      dashboardOrigin: 'http://localhost:3000',
      welcomeGifUrl: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
      welcomeGifEnabled: true
    });
    expect(withGif.embeds[0]!.toJSON().image?.url).toBe(
      'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    );
    expect(withGif.components).toHaveLength(1);
    const buttons = withGif.components[0]!.toJSON() as { components: Array<{ label?: string }> };
    expect(buttons.components.map((b) => b.label)).toEqual([
      'Help Center',
      'Music Commands',
      'All Commands',
      'Dashboard'
    ]);

    const replies: Array<{ embeds: EmbedBuilder[] }> = [];
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: '100',
      ALLOWED_USER_IDS: '100',
      ALLOWED_GUILD_IDS: 'g-welcome',
      COMMAND_PREFIX: '$',
      DASHBOARD_ORIGIN: 'http://localhost:3000'
    });
    const message = {
      guildId: 'g-welcome',
      guild: { id: 'g-welcome', name: 'Studio' },
      author: { id: 'u-viewer', bot: false },
      webhookId: null,
      content: '<@999> help',
      reply: vi.fn(async (payload: { embeds: EmbedBuilder[] }) => {
        replies.push(payload);
        return payload;
      })
    } as never;

    await handleMentionWelcomeMessage(message, {
      botUserId: '999',
      activePrefix: '$',
      config,
      cooldowns: new MentionCooldownTracker(),
      welcomeGifUrl: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
      welcomeGifEnabled: false
    });
    expect(replies[0]!.embeds[0]!.toJSON().image).toBeUndefined();
  });

  it('enforces ManageGuild permission and handles $welcome gif set, invalid URLs, toggle, and clear', async () => {
    const { bridge, updateCalls, getState } = makeTestBridge(makeSettings());
    const replies: Array<{ embeds: EmbedBuilder[] }> = [];

    const makeMsg = (canManage: boolean) =>
      ({
        guild: { id: 'g-welcome', name: 'Studio', memberCount: 10 },
        member: {
          id: 'admin-1',
          permissions: {
            has: (flag: bigint) => (flag === PermissionsBitField.Flags.ManageGuild ? canManage : false)
          },
          user: { username: 'Admin', tag: 'Admin', displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/a.png' }
        },
        channel: { type: ChannelType.GuildText, id: 'ch-welcome' },
        reply: vi.fn(async (payload: { embeds: EmbedBuilder[] }) => {
          replies.push(payload);
          return payload;
        })
      }) as never;

    // Non-admin blocked
    await handleWelcomePrefixCommand(
      makeMsg(false),
      'welcome',
      'gif https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
      bridge
    );
    expect(updateCalls).toHaveLength(0);
    expect(replies[0]!.embeds[0]!.toJSON().title).toBe('Missing Permission');

    // Invalid URL rejected cleanly
    await handleWelcomePrefixCommand(makeMsg(true), 'welcome', 'gif https://example.com/not-a-gif.png', bridge);
    expect(updateCalls).toHaveLength(0);
    expect(replies[1]!.embeds[0]!.toJSON().title).toBe('Invalid Welcome GIF URL');

    // Valid GIF saved and shown in confirmation embed
    await handleWelcomePrefixCommand(
      makeMsg(true),
      'welcome',
      'gif https://giphy.com/gifs/welcome-hello-l0MYt5jPR6QX5pnqM',
      bridge
    );
    expect(getState().welcomeGifUrl).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif');
    expect(getState().welcomeGifEnabled).toBe(true);
    expect(replies[2]!.embeds[0]!.toJSON().image?.url).toBe(
      'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    );

    // Disable keeps saved URL
    await handleWelcomePrefixCommand(makeMsg(true), 'welcome', 'gif disable', bridge);
    expect(getState().welcomeGifEnabled).toBe(false);
    expect(getState().welcomeGifUrl).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif');

    // Clear removes URL
    await handleWelcomePrefixCommand(makeMsg(true), 'welcome', 'gif clear', bridge);
    expect(getState().welcomeGifUrl).toBeNull();
  });

  it('computes dashboard preview, invalid warning, paused state, and removal flags safely', () => {
    const emptyState = deriveWelcomeGifPreviewState({
      inputUrl: '   ',
      savedUrl: null,
      gifEnabled: true
    });
    expect(emptyState.status).toBe('empty');
    expect(emptyState.previewUrl).toBeNull();
    expect(emptyState.canSave).toBe(false);
    expect(emptyState.canRemove).toBe(false);

    const invalidState = deriveWelcomeGifPreviewState({
      inputUrl: '<script>alert(1)</script>',
      savedUrl: null,
      gifEnabled: true
    });
    expect(invalidState.status).toBe('invalid');
    expect(invalidState.previewUrl).toBeNull();
    expect(invalidState.canSave).toBe(false);

    const readyPausedState = deriveWelcomeGifPreviewState({
      inputUrl: 'https://giphy.com/gifs/hello-l0MYt5jPR6QX5pnqM',
      savedUrl: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
      gifEnabled: false
    });
    expect(readyPausedState.status).toBe('ready');
    expect(readyPausedState.previewUrl).toBe(
      'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    );
    expect(readyPausedState.providerLabel).toBe('Giphy GIF');
    expect(readyPausedState.isPaused).toBe(true);
    expect(readyPausedState.isDirty).toBe(false);
    expect(readyPausedState.canSave).toBe(true);
    expect(readyPausedState.canRemove).toBe(true);
  });
});
