import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { CommandAccessRepository, ApprovedUserRepository, SecurityRepository } from '../../api/src/db/repositories.js';

describe('Teaa~ Command Access Manager (Dashboard Authorization & Bootstrap Recovery)', () => {
  it('creates database tables and manages dynamic command access authorizations', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE IF NOT EXISTS command_user_authorizations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        username TEXT,
        scope TEXT NOT NULL DEFAULT 'all',
        categories_json TEXT NOT NULL DEFAULT '[]',
        granted_by TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id)
      );
      CREATE TABLE IF NOT EXISTS approved_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        username TEXT,
        added_by TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(guild_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS security_audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        details TEXT,
        ip_address TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const commandAccessRepo = new CommandAccessRepository(db);
    const approvedUserRepo = new ApprovedUserRepository(db);
    const securityRepo = new SecurityRepository(db);

    // Initially unapproved user has no command access
    expect(commandAccessRepo.isUserAuthorized('new-user-100')).toBe(false);

    // Grant access via Command Access Manager (Bootstrap Recovery flow)
    const auth = commandAccessRepo.addAuthorization({
      userId: 'new-user-100',
      username: 'NewOwnerAccount',
      scope: 'all',
      categories: [],
      grantedBy: 'dashboard-session-actor',
      note: 'Recovery grant for new main account'
    });

    approvedUserRepo.addUser({
      guildId: '*',
      userId: 'new-user-100',
      username: 'NewOwnerAccount',
      addedBy: 'dashboard-session-actor',
      note: 'Granted via Command Access Manager'
    });

    securityRepo.recordSecurityEvent({
      guildId: 'g-1',
      actorId: 'dashboard-session-actor',
      action: 'command_access_granted',
      target: 'new-user-100',
      details: 'Granted all command access to new-user-100'
    });

    expect(auth.userId).toBe('new-user-100');
    expect(auth.scope).toBe('all');
    expect(commandAccessRepo.isUserAuthorized('new-user-100')).toBe(true);
    expect(approvedUserRepo.hasAccess('g-1', 'new-user-100')).toBe(true);

    // Verify security audit logging
    const events = securityRepo.listSecurityAuditEvents();
    expect(events.length).toBe(1);
    expect(events[0]!.action).toBe('command_access_granted');
    expect(events[0]!.target).toBe('new-user-100');

    // Revoke access
    const revoked = commandAccessRepo.removeAuthorization('new-user-100');
    approvedUserRepo.removeUser('*', 'new-user-100');
    expect(revoked).toBe(true);
    expect(commandAccessRepo.isUserAuthorized('new-user-100')).toBe(false);
    expect(approvedUserRepo.hasAccess('g-1', 'new-user-100')).toBe(false);
  });

  it('supports category-restricted command access authorizations', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE IF NOT EXISTS command_user_authorizations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        username TEXT,
        scope TEXT NOT NULL DEFAULT 'all',
        categories_json TEXT NOT NULL DEFAULT '[]',
        granted_by TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id)
      );
    `);

    const commandAccessRepo = new CommandAccessRepository(db);

    commandAccessRepo.addAuthorization({
      userId: 'category-user-200',
      username: 'CatUser',
      scope: 'categories',
      categories: ['music', 'games'],
      grantedBy: 'admin-1'
    });

    expect(commandAccessRepo.isUserAuthorized('category-user-200', 'music')).toBe(true);
    expect(commandAccessRepo.isUserAuthorized('category-user-200', 'games')).toBe(true);
    expect(commandAccessRepo.isUserAuthorized('category-user-200', 'owner_admin')).toBe(false);
  });
});
