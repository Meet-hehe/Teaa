import { describe, expect, it } from 'vitest';
import { evaluateModerationTarget } from '../src/expansion/moderation.js';

describe('Teaa~ Owner Protection Manager', () => {
  it('blocks moderation against configured owners by default', () => {
    const check = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 20,
      targetId: 'owner-1',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 30,
      guildOwnerId: 'guild-owner-1',
      anuOwnerIds: ['owner-1'],
      ownerProtectionEnabled: true,
      allowModerationOverrides: {}
    });

    expect(check.allowed).toBe(false);
    expect(check.reason).toContain('configured Teaa~ owners cannot be moderated');
  });

  it('allows moderation against an owner when allowModeration override is explicitly enabled', () => {
    const check = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 20,
      targetId: 'owner-1',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 30,
      guildOwnerId: 'guild-owner-1',
      anuOwnerIds: ['owner-1'],
      ownerProtectionEnabled: true,
      allowModerationOverrides: { 'owner-1': true }
    });

    expect(check.allowed).toBe(true);
  });

  it('blocks moderation if global owner protection is re-enabled even if overrides were previously set', () => {
    const checkDisabled = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 20,
      targetId: 'owner-1',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 30,
      guildOwnerId: 'guild-owner-1',
      anuOwnerIds: ['owner-1'],
      ownerProtectionEnabled: false,
      allowModerationOverrides: {}
    });
    expect(checkDisabled.allowed).toBe(true);

    const checkEnabled = evaluateModerationTarget({
      actorId: 'mod-1',
      actorHighestRolePos: 20,
      targetId: 'owner-1',
      targetHighestRolePos: 10,
      botId: 'bot-1',
      botHighestRolePos: 30,
      guildOwnerId: 'guild-owner-1',
      anuOwnerIds: ['owner-1'],
      ownerProtectionEnabled: true,
      allowModerationOverrides: { 'owner-1': false }
    });
    expect(checkEnabled.allowed).toBe(false);
  });
});
