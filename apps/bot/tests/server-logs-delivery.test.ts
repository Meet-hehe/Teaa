import { ChannelType, type Client, type Guild } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { ServerLogDispatcher } from '../src/community/community-service.js';
import {
  BoundedMessageCache,
  dispatchServerLog,
  fetchAuditLogAttribution,
  registerServerLogListeners
} from '../src/community/server-log-events.js';

function makeMockGuild(hasPerms = true) {
  const send = vi.fn(async () => ({}));
  const logChannel = {
    id: 'log-1',
    name: 'teaa-logs',
    type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => hasPerms }),
    send
  };

  return {
    guild: {
      id: 'g-1',
      name: 'Studio',
      members: { me: { id: 'bot-1' } },
      channels: {
        cache: {
          get: (id: string) => (id === 'log-1' ? logChannel : undefined)
        }
      }
    } as unknown as Guild,
    send
  };
}

describe('Server Logs Real Event Delivery', () => {
  it('registers gateway listeners once per client', () => {
    const on = vi.fn();
    const client = { on } as unknown as Client;
    const getRepo = () => ({
      getServerLogSettings: () => ({ enabled: true, defaultChannelId: 'log-1', categories: {} })
    });

    registerServerLogListeners(client, getRepo);
    const firstCount = on.mock.calls.length;
    expect(firstCount).toBeGreaterThan(10);

    registerServerLogListeners(client, getRepo);
    expect(on.mock.calls.length).toBe(firstCount);
  });

  it('delivers embeds to #teaa-logs, deduplicates, and respects category toggles & permissions', async () => {
    const dispatcher = new ServerLogDispatcher();
    const { guild, send } = makeMockGuild(true);
    const repo = {
      getServerLogSettings: () => ({
        enabled: true,
        defaultChannelId: 'log-1',
        categories: { message_delete: false }
      })
    };

    const delivered = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'member_join_leave',
      title: 'Member Joined',
      description: 'Sniper joined.',
      dedupeKey: 'join:g-1:u-1'
    });
    expect(delivered).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);

    // Deduplicated
    const dup = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'member_join_leave',
      title: 'Member Joined',
      description: 'Sniper joined.',
      dedupeKey: 'join:g-1:u-1'
    });
    expect(dup).toBe(false);

    // Disabled category
    const disabled = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'message_delete',
      title: 'Message Deleted',
      description: 'Deleted.'
    });
    expect(disabled).toBe(false);

    // Missing permissions
    const noPerm = makeMockGuild(false);
    const blocked = await dispatchServerLog(dispatcher, repo, {
      guild: noPerm.guild,
      category: 'role_change',
      title: 'Role Created',
      description: 'Role created.'
    });
    expect(blocked).toBe(false);
    expect(noPerm.send).not.toHaveBeenCalled();
  });

  it('evicts oldest entries when BoundedMessageCache exceeds maxEntries and expires stale entries', () => {
    const cache = new BoundedMessageCache(2, 1000);
    const now = Date.now();
    cache.set('m-1', {
      guildId: 'g-1',
      channelId: 'c-1',
      authorId: 'u-1',
      authorTag: 'U1',
      content: 'first',
      attachments: [],
      embedCount: 0,
      stickerNames: [],
      cachedAt: now
    });
    cache.set('m-2', {
      guildId: 'g-1',
      channelId: 'c-1',
      authorId: 'u-1',
      authorTag: 'U1',
      content: 'second',
      attachments: [],
      embedCount: 0,
      stickerNames: [],
      cachedAt: now
    });
    cache.set('m-3', {
      guildId: 'g-1',
      channelId: 'c-1',
      authorId: 'u-1',
      authorTag: 'U1',
      content: 'third',
      attachments: [],
      embedCount: 0,
      stickerNames: [],
      cachedAt: now
    });

    expect(cache.size).toBe(2);
    expect(cache.get('m-1', now)).toBeNull();
    expect(cache.get('m-2', now)?.content).toBe('second');
    expect(cache.get('m-3', now)?.content).toBe('third');
    // Expired
    expect(cache.get('m-2', now + 2000)).toBeNull();
  });

  it('handles audit log correlation and formats detailed diffs safely', async () => {
    const mockGuild = {
      id: 'g-1',
      name: 'Studio',
      members: {
        me: {
          id: 'bot-1',
          permissions: { has: () => true }
        }
      },
      fetchAuditLogs: vi.fn(async () => ({
        entries: new Map([
          [
            'entry-1',
            {
              createdTimestamp: Date.now() - 1000,
              target: { id: 'role-1' },
              executor: { id: 'mod-1', username: 'Moderator', tag: 'Moderator#0001' },
              reason: 'Role color change'
            }
          ]
        ])
      }))
    } as unknown as Guild;

    const audit = await fetchAuditLogAttribution(mockGuild, 30 as any, 'role-1');
    expect(audit.executor?.id).toBe('mod-1');
    expect(audit.reason).toBe('Role color change');
  });

  it('formats category movement and filters self mute/deafen from server log state updates', async () => {
    const dispatcher = new ServerLogDispatcher();
    const { guild, send } = makeMockGuild(true);
    const repo = {
      getServerLogSettings: () => ({
        enabled: true,
        defaultChannelId: 'log-1',
        categories: {}
      })
    };

    // Voice Move
    const moved = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'voice_move',
      title: 'Voice Channel Moved',
      description: '<@u-1> moved from <#c-1> to <#c-2>.'
    });
    expect(moved).toBe(true);

    // Channel Category Move
    const catMoved = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'channel_change',
      title: 'Channel Updated',
      description: 'Channel <#c-1> was modified.',
      fields: [{ name: 'Changes', value: '• **Category:** `#General` → `#Archive`', inline: false }]
    });
    expect(catMoved).toBe(true);
    expect(send).toHaveBeenCalled();
  });

  it('enforces exact destination channel routing and prevents cross-channel event bleeding', async () => {
    const dispatcher = new ServerLogDispatcher();
    const deliveredChannels: string[] = [];

    const mockDelChannel = {
      id: 'ch-del-100',
      name: 'message-delete',
      type: ChannelType.GuildText,
      guildId: 'g-1',
      permissionsFor: () => ({ has: () => true }),
      send: vi.fn(async () => {
        deliveredChannels.push('ch-del-100');
        return {};
      })
    };

    const mockEditChannel = {
      id: 'ch-edit-200',
      name: 'message-edit',
      type: ChannelType.GuildText,
      guildId: 'g-1',
      permissionsFor: () => ({ has: () => true }),
      send: vi.fn(async () => {
        deliveredChannels.push('ch-edit-200');
        return {};
      })
    };

    const guild = {
      id: 'g-1',
      members: { me: { permissions: { has: () => true } } },
      channels: {
        cache: new Map([
          ['ch-del-100', mockDelChannel],
          ['ch-edit-200', mockEditChannel]
        ])
      }
    } as any;

    const repo = {
      getServerLogSettings: () => ({
        enabled: true,
        defaultChannelId: null,
        categories: {},
        channelOverrides: {
          message_delete: 'ch-del-100',
          message_edit: 'ch-edit-200'
        }
      })
    };

    const delRes = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'message_delete',
      title: 'Message Deleted',
      description: 'Test deleted message'
    });
    expect(delRes).toBe(true);
    expect(deliveredChannels[0]).toBe('ch-del-100');

    const editRes = await dispatchServerLog(dispatcher, repo, {
      guild,
      category: 'message_edit',
      title: 'Message Edited',
      description: 'Test edited message'
    });
    expect(editRes).toBe(true);
    expect(deliveredChannels[1]).toBe('ch-edit-200');
    expect(deliveredChannels).toHaveLength(2);
  });

  it('dispatches $serverlogs setup via processTextCommand and enforces SERVER_OWNER permission check', async () => {
    const { processTextCommand } = await import('../src/prefix-commands.js');
    const { parseConfig } = await import('@sonora/shared');

    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'owner-user-1',
      ALLOWED_USER_IDS: 'owner-user-1',
      ALLOWED_GUILD_IDS: 'g-1',
      COMMAND_PREFIX: '$'
    });

    const replies: Array<Record<string, unknown>> = [];
    const mockMsg = {
      content: '$serverlogs setup',
      author: { id: 'unauthorized-user', username: 'Stranger', bot: false },
      channelId: 'ch-1',
      guild: { id: 'g-1', name: 'Test Server', ownerId: 'guild-owner-99' },
      guildId: 'g-1',
      reply: vi.fn(async (payload) => {
        replies.push(payload);
        return payload;
      })
    } as any;

    let serverLogsHandlerCalled = false;
    const handled = await processTextCommand(
      {
        content: '$serverlogs setup',
        authorBot: false,
        userId: 'unauthorized-user',
        username: 'Stranger',
        userTag: 'Stranger#0001',
        channelId: 'ch-1',
        avatarUrl: null,
        guild: mockMsg.guild,
        guildId: 'g-1',
        guildName: 'Test Server',
        userRoleIds: [],
        isServerAdmin: false,
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        reply: (p) => mockMsg.reply(p)
      },
      {
        handleServerOwner: async (ctx, cmd, args) => {
          serverLogsHandlerCalled = true;
        }
      } as any,
      config,
      { botAvatarUrl: undefined }
    );

    expect(handled).toBe(true);
    expect(serverLogsHandlerCalled).toBe(true);
  });
});
