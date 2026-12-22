import { describe, expect, it, vi } from 'vitest';
import { parseConfig, type SonoraConfig } from '@sonora/shared';
import { executeAdminManagementAction } from '../src/access-and-prefix.js';
import { processTextCommand, type PrefixCommandBackend } from '../src/prefix-commands.js';
import { buildHelpCenterPayload } from '../src/help-center.js';

const TEST_CONFIG = parseConfig({
  NODE_ENV: 'test',
  DISCORD_OWNER_IDS: 'owner-1',
  ALLOWED_USER_IDS: 'owner-1',
  ALLOWED_GUILD_IDS: 'g-1',
  COMMAND_PREFIX: '$'
});

describe('Teaa~ Admin Management Registration & Execution', () => {
  it('allows owner to add, list, and remove bot administrators via executeAdminManagementAction', async () => {
    const adminStore = new Map<string, { userId: string; username: string; addedBy: string }>();

    const mockStore = {
      addAdmin: vi.fn(async (uId: string, name?: string, addedBy?: string) => {
        adminStore.set(uId, { userId: uId, username: name ?? uId, addedBy: addedBy ?? 'owner-1' });
        return { userId: uId, username: name ?? uId };
      }),
      removeAdmin: vi.fn(async (uId: string, removedBy?: string) => {
        return adminStore.delete(uId);
      }),
      listAdmins: vi.fn(async () => Array.from(adminStore.values()))
    };

    const replies: Array<{ embeds: any[] }> = [];
    const responder = { send: async (p: any) => replies.push(p) };

    const mockGuild = { id: 'g-1', name: 'Studio' } as any;

    // 1. $adminlist when empty -> returns clear response showing 0 admins
    await executeAdminManagementAction(
      { guild: mockGuild, userId: 'owner-1', subcommand: 'list' },
      { config: TEST_CONFIG, store: mockStore },
      responder
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Registered Bot Administrators');
    expect(JSON.stringify(replies[0]!.embeds[0]!.data.fields)).toContain('No additional bot admins registered');

    // 2. $addadmin @user -> adds user
    replies.length = 0;
    await executeAdminManagementAction(
      {
        guild: mockGuild,
        userId: 'owner-1',
        subcommand: 'add',
        targetUser: { id: 'admin-user-1', username: 'NewAdmin' } as any
      },
      { config: TEST_CONFIG, store: mockStore },
      responder
    );
    expect(mockStore.addAdmin).toHaveBeenCalledWith('admin-user-1', 'NewAdmin', 'owner-1', undefined);
    expect(replies[0]!.embeds[0]!.data.title).toBe('Bot Admin Registered');

    // 3. $adminlist after add -> shows registered admin
    replies.length = 0;
    await executeAdminManagementAction(
      { guild: mockGuild, userId: 'owner-1', subcommand: 'list' },
      { config: TEST_CONFIG, store: mockStore },
      responder
    );
    expect(JSON.stringify(replies[0]!.embeds[0]!.data.fields)).toContain('admin-user-1');

    // 4. Non-owner cannot add admins -> rejected
    replies.length = 0;
    await executeAdminManagementAction(
      {
        guild: mockGuild,
        userId: 'random-user-99',
        subcommand: 'add',
        targetUser: { id: 'admin-user-2', username: 'OtherAdmin' } as any
      },
      { config: TEST_CONFIG, store: mockStore },
      responder
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Owner Only');

    // 5. Cannot remove top-level owner
    replies.length = 0;
    await executeAdminManagementAction(
      {
        guild: mockGuild,
        userId: 'owner-1',
        subcommand: 'remove',
        targetUser: { id: 'owner-1', username: 'Owner' } as any
      },
      { config: TEST_CONFIG, store: mockStore },
      responder
    );
    expect(replies[0]!.embeds[0]!.data.title).toBe('Cannot Remove Owner');
  });

  it('handles bridge store errors gracefully when addAdmin fails', async () => {
    const mockFailingStore = {
      addAdmin: vi.fn(async () => {
        throw new Error('HTTP 401 Authentication required to access Teaa~.');
      })
    };

    const replies: Array<{ embeds: any[] }> = [];
    const responder = { send: async (p: any) => replies.push(p) };
    const mockGuild = { id: 'g-1', name: 'Studio' } as any;

    await executeAdminManagementAction(
      {
        guild: mockGuild,
        userId: 'owner-1',
        subcommand: 'add',
        targetUser: { id: '100000000000000088', username: 'FailingUser' } as any
      },
      { config: TEST_CONFIG, store: mockFailingStore },
      responder
    );

    expect(replies[0]!.embeds[0]!.data.title).toBe('Admin Registration Failed');
    expect(replies[0]!.embeds[0]!.data.description).toContain('Authentication required to access Teaa~');
  });

  it('dispatches $adminlist, $admins, $addadmin, and $removeadmin through processTextCommand', async () => {
    const handleAdminSpy = vi.fn(async () => undefined);
    const backend = {
      isBotReady: () => true,
      getGuildPrefix: () => '$',
      handleAdmin: handleAdminSpy
    } as unknown as PrefixCommandBackend;

    for (const cmd of ['$adminlist', '$admins', '$addadmin @friend', '$removeadmin @friend']) {
      handleAdminSpy.mockClear();
      const reply = vi.fn(async () => ({}));
      const handled = await processTextCommand(
        {
          guildId: 'g-1',
          guildName: 'Studio',
          channelId: 'c-1',
          userId: 'owner-1',
          username: 'Sniper',
          userRoleIds: [],
          isServerAdmin: true,
          userVoiceChannelId: null,
          botVoiceChannelId: null,
          content: cmd,
          reply
        },
        backend,
        TEST_CONFIG
      );

      expect(handled, `Expected processTextCommand to handle "${cmd}"`).toBe(true);
      expect(handleAdminSpy).toHaveBeenCalledTimes(1);
    }
  });

  it('includes $addadmin, $removeadmin, $adminlist, and $admins in help catalog and access help page', () => {
    const accessPage = buildHelpCenterPayload({
      page: 'access',
      prefix: '$',
      callerAccess: { isOwner: true }
    });
    const serialized = JSON.stringify(accessPage.embeds[0]?.toJSON());
    expect(serialized).toContain('addadmin');
    expect(serialized).toContain('adminlist');
    expect(serialized).toContain('removeadmin');
  });
});
