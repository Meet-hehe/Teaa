import { ChatInputCommandInteraction, PermissionsBitField, type Guild, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { handleModerationPrefixCommand, handleModerationSlashCommand } from '../src/expansion/moderation.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: '100000000000000004',
  ALLOWED_USER_IDS: '100000000000000004',
  ALLOWED_GUILD_IDS: '100000000000000000',
  COMMAND_PREFIX: '$'
});

function makeMockGuild(params?: {
  callerPerms?: bigint[];
  botPerms?: bigint[];
  callerRolePos?: number;
  targetRolePos?: number;
  botRolePos?: number;
  targetNickname?: string | null;
  targetId?: string;
  callerId?: string;
}) {
  const setNickname = vi.fn(async (_nick: string | null) => ({}));

  const targetId = params?.targetId ?? '100000000000000001';
  const callerId = params?.callerId ?? '100000000000000002';
  const botId = '100000000000000003';

  const targetUser = {
    id: targetId,
    username: 'TargetUser',
    tag: 'TargetUser#0001'
  };

  const targetMember = {
    id: targetId,
    user: targetUser,
    displayName: 'TargetUser',
    nickname: params?.targetNickname !== undefined ? params.targetNickname : 'OldNickname',
    roles: {
      highest: { position: params?.targetRolePos ?? 10 }
    },
    setNickname
  };

  const callerMember = {
    id: callerId,
    user: { id: callerId, username: 'Moderator', tag: 'Moderator#0001' },
    displayName: 'Moderator',
    permissions: new PermissionsBitField(
      params?.callerPerms ?? [PermissionsBitField.Flags.ManageNicknames]
    ),
    roles: {
      highest: { position: params?.callerRolePos ?? 50 }
    }
  };

  const botMember = {
    id: botId,
    user: { id: botId, username: 'Teaa~', tag: 'Teaa~#0001' },
    displayName: 'Teaa~',
    permissions: new PermissionsBitField(
      params?.botPerms ?? [PermissionsBitField.Flags.ManageNicknames]
    ),
    roles: {
      highest: { position: params?.botRolePos ?? 100 }
    }
  };

  const guild = {
    id: '100000000000000000',
    name: 'Studio',
    ownerId: '100000000000000005',
    members: {
      me: botMember,
      cache: new Map([
        [targetMember.id, targetMember as any],
        [callerMember.id, callerMember as any],
        [botMember.id, botMember as any]
      ]),
      fetchMe: async () => botMember,
      fetch: async (arg: any) => {
        if (typeof arg === 'string') {
          return (guild.members.cache as Map<string, any>).get(arg) ?? null;
        }
        return guild.members.cache;
      }
    }
  } as unknown as Guild;

  const bridge = {
    isConnected: () => true,
    expansionOp: vi.fn(async () => ({
      modCase: { caseNumber: 42, action: 'nick', moderatorId: callerId, reason: 'test' }
    }))
  } as any;

  return { guild, callerMember, botMember, targetMember, setNickname, bridge };
}

describe('Nickname Management Commands ($nick & $nickreset)', () => {
  it('changes nickname successfully when moderator has ManageNicknames permission', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      targetNickname: 'Original'
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0, send: async (p: any) => replies.push(p) },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> CoolNewName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).toHaveBeenCalledWith('CoolNewName', expect.stringContaining('Moderator'));
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Changed');
  });

  it('allows moderators with ManageGuild or Administrator permission', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      callerPerms: [PermissionsBitField.Flags.ManageGuild]
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> NewNickAdmin',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).toHaveBeenCalledWith('NewNickAdmin', expect.stringContaining('Moderator'));
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Changed');
  });

  it('resets server nickname back to default username via $nickreset', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      targetNickname: 'CustomNick'
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nickreset',
      '<@100000000000000001>',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).toHaveBeenCalledWith(null, expect.stringContaining('Moderator'));
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Reset');
  });

  it('notifies when target member already has no custom server nickname', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      targetNickname: null
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nickreset',
      '<@100000000000000001>',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Already Reset');
  });

  it('rejects $nick when moderator lacks ManageNicknames permission', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      callerPerms: []
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> NewName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Missing Permission');
  });

  it('rejects when bot lacks ManageNicknames permission', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      botPerms: []
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> NewName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Bot Permission Missing');
  });

  it('blocks nickname changes when moderator role hierarchy condition is violated', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      callerRolePos: 10,
      targetRolePos: 20
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> NewName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
  });

  it('blocks nickname changes when target role position is above or equal to bot role position', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      callerRolePos: 100,
      botRolePos: 50,
      targetRolePos: 50
    });

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> NewName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
    expect(replies[0]!.embeds[0]!.data.description).toContain('Teaa~ cannot act on this member');
  });

  it('protects Teaa~ owners, server owner, bot itself, and self-target', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild();

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    // Target is Teaa~ owner (100000000000000004)
    const teaaOwnerMember = {
      id: '100000000000000004',
      user: { id: '100000000000000004', username: 'TeaaOwner', tag: 'TeaaOwner#0001' },
      displayName: 'TeaaOwner',
      roles: { highest: { position: 10 } },
      setNickname
    };
    (guild.members.cache as Map<string, any>).set('100000000000000004', teaaOwnerMember);
    await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000004> NewName',
      { config: TEST_CONFIG, bridge }
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
    expect(replies[0]!.embeds[0]!.data.description).toContain('configured Teaa~ owners cannot be moderated');

    // Target is server owner (100000000000000005)
    replies.length = 0;
    const ownerMember = {
      id: '100000000000000005',
      user: { id: '100000000000000005', username: 'Owner', tag: 'Owner#0001' },
      displayName: 'Owner',
      roles: { highest: { position: 999 } },
      setNickname
    };
    (guild as any).ownerId = '100000000000000005';
    (guild.members.cache as Map<string, any>).set('100000000000000005', ownerMember);
    await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000005> NewName',
      { config: TEST_CONFIG, bridge }
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
    expect(replies[0]!.embeds[0]!.data.description).toContain('server owner');

    // Target is bot itself (100000000000000003)
    replies.length = 0;
    await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000003> NewName',
      { config: TEST_CONFIG, bridge }
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
    expect(replies[0]!.embeds[0]!.data.description).toContain('Teaa~');

    // Target is self (100000000000000002)
    replies.length = 0;
    await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000002> NewName',
      { config: TEST_CONFIG, bridge }
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Moderation Blocked');
    expect(replies[0]!.embeds[0]!.data.description).toContain('on yourself');
  });

  it('handles missing target argument or missing nickname argument', async () => {
    const { guild, callerMember, bridge } = makeMockGuild();

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    // Missing target argument for $nick
    await handleModerationPrefixCommand(message, 'nick', '', { config: TEST_CONFIG, bridge });
    expect(replies[0]!.embeds[0]!.data.title).toBe('Target Required');

    // Missing nickname argument for $nick
    replies.length = 0;
    await handleModerationPrefixCommand(message, 'nick', '<@100000000000000001>', { config: TEST_CONFIG, bridge });
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Required');

    // Missing target argument for $nickreset
    replies.length = 0;
    await handleModerationPrefixCommand(message, 'nickreset', '', { config: TEST_CONFIG, bridge });
    expect(replies[0]!.embeds[0]!.data.title).toBe('Target Required');
  });

  it('validates nickname length and rejects nicknames > 32 characters', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild();

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const longNick = 'A'.repeat(35);
    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      `<@100000000000000001> ${longNick}`,
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(setNickname).not.toHaveBeenCalled();
    expect(replies[0]!.embeds[0]!.data.title).toBe('Invalid Nickname Length');
  });

  it('handles Discord API errors gracefully when setNickname fails', async () => {
    const { guild, callerMember, targetMember, bridge } = makeMockGuild();
    targetMember.setNickname = vi.fn().mockRejectedValue(new Error('50013: Missing Permissions'));

    const replies: Array<{ embeds: any[] }> = [];
    const message = {
      guild,
      member: callerMember,
      author: callerMember.user,
      channel: { type: 0 },
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as Message;

    const handled = await handleModerationPrefixCommand(
      message,
      'nick',
      '<@100000000000000001> FailedName',
      { config: TEST_CONFIG, bridge }
    );

    expect(handled).toBe(true);
    expect(replies[0]!.embeds[0]!.data.title).toBe('Nickname Update Failed');
    expect(replies[0]!.embeds[0]!.data.description).toContain('Missing Permissions');
  });

  it('handles top-level slash commands for /nick and /nickreset', async () => {
    const { guild, callerMember, setNickname, bridge } = makeMockGuild({
      targetNickname: 'OldSlashNick'
    });

    const replies: Array<any> = [];
    const interaction = {
      guild,
      member: callerMember,
      user: callerMember.user,
      commandName: 'nick',
      options: {
        getUser: (name: string) => (name === 'user' ? { id: '100000000000000001', username: 'TargetUser' } : null),
        getString: (name: string) => (name === 'nickname' ? 'SlashNewName' : null)
      },
      channel: { type: 0 },
      replied: false,
      deferred: false,
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as ChatInputCommandInteraction;

    await handleModerationSlashCommand(interaction, { config: TEST_CONFIG, bridge });

    expect(setNickname).toHaveBeenCalledWith('SlashNewName', expect.stringContaining('Moderator'));
    expect(replies[0].embeds[0].data.title).toBe('Nickname Changed');

    // Reset via slash command
    replies.length = 0;
    const resetInteraction = {
      guild,
      member: callerMember,
      user: callerMember.user,
      commandName: 'nickreset',
      options: {
        getUser: (name: string) => (name === 'user' ? { id: '100000000000000001', username: 'TargetUser' } : null)
      },
      channel: { type: 0 },
      replied: false,
      deferred: false,
      reply: async (p: any) => {
        replies.push(p);
        return {};
      }
    } as unknown as ChatInputCommandInteraction;

    await handleModerationSlashCommand(resetInteraction, { config: TEST_CONFIG, bridge });

    expect(setNickname).toHaveBeenCalledWith(null, expect.stringContaining('Moderator'));
    expect(replies[0].embeds[0].data.title).toBe('Nickname Reset');
  });
});
