import { describe, expect, it } from 'vitest';
import { parseConfig } from '@sonora/shared';
import { canManageNoPrefixAccess, canManageServerPrefix } from '../src/access-and-prefix.js';

describe('Prefix & No-Prefix Access Authorization Rules', () => {
  const config = parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: 'owner-1',
    ALLOWED_USER_IDS: 'owner-1,admin-friend,regular-friend',
    ALLOWED_GUILD_IDS: 'guild-1'
  });

  it('allows Manage Server admins and bot owner to manage prefix, while blocking regular members and unapproved guilds', () => {
    expect(
      canManageServerPrefix({
        config,
        userId: 'owner-1',
        guildId: 'guild-1',
        userRoleIds: [],
        hasManageGuild: false
      }).allowed
    ).toBe(true);

    expect(
      canManageServerPrefix({
        config,
        userId: 'admin-friend',
        guildId: 'guild-1',
        userRoleIds: [],
        hasManageGuild: true
      }).allowed
    ).toBe(true);

    const ordinaryMember = canManageServerPrefix({
      config,
      userId: 'regular-friend',
      guildId: 'guild-1',
      userRoleIds: [],
      hasManageGuild: false
    });
    expect(ordinaryMember.allowed).toBe(false);
    expect(ordinaryMember.reason).toBe('This action requires server administrator permissions.');

    expect(
      canManageServerPrefix({
        config,
        userId: 'outsider',
        guildId: 'guild-unapproved',
        userRoleIds: [],
        hasManageGuild: true
      }).allowed
    ).toBe(false);
  });

  it('restricts no-prefix grant and revoke strictly to SONORA owners even if another member is a server admin', () => {
    expect(
      canManageNoPrefixAccess({
        config,
        userId: 'owner-1',
        guildId: 'guild-1',
        userRoleIds: []
      }).allowed
    ).toBe(true);

    const serverAdmin = canManageNoPrefixAccess({
      config,
      userId: 'admin-friend',
      guildId: 'guild-1',
      userRoleIds: []
    });
    expect(serverAdmin.allowed).toBe(false);
    expect(serverAdmin.reason).toContain('Teaa~ owner');
  });
});
