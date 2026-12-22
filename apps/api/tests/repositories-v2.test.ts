import { describe, expect, it } from 'vitest';
import { SonoraDatabase } from '../src/db/database.js';
import { ReminderRepository, VoiceBanRepository } from '../src/db/repositories.js';

describe('VoiceBanRepository & ReminderRepository (Migration v2)', () => {
  it('persists channel-scoped voice bans without affecting other channels', () => {
    const database = new SonoraDatabase(':memory:');
    try {
      expect(database.getMigrationVersion()).toBeGreaterThanOrEqual(12);
      const repo = new VoiceBanRepository(database.db);

      const ban1 = repo.banUser({
        guildId: '100',
        channelId: '200',
        userId: '300',
        username: 'listener1',
        moderatorId: '999',
        reason: 'Mic spam'
      });
      expect(ban1.channelId).toBe('200');
      expect(ban1.userId).toBe('300');
      expect(ban1.reason).toBe('Mic spam');

      // Other channel has no bans
      expect(repo.listChannelBans('100', '201')).toEqual([]);
      expect(repo.listChannelBans('100', '200')).toHaveLength(1);
      expect(repo.listGuildBans('100')).toHaveLength(1);

      // Upsert updates reason/moderator rather than failing UNIQUE constraint
      const updated = repo.banUser({
        guildId: '100',
        channelId: '200',
        userId: '300',
        username: null,
        moderatorId: '998',
        reason: 'Repeated disruption'
      });
      expect(updated.username).toBe('listener1');
      expect(updated.reason).toBe('Repeated disruption');
      expect(repo.listChannelBans('100', '200')).toHaveLength(1);

      // Unban removes from that channel only
      expect(repo.unbanUser('100', '201', '300')).toBe(false);
      expect(repo.unbanUser('100', '200', '300')).toBe(true);
      expect(repo.listChannelBans('100', '200')).toEqual([]);
    } finally {
      database.close();
    }
  });

  it('persists reminders and returns only due undelivered entries', () => {
    const database = new SonoraDatabase(':memory:');
    try {
      const repo = new ReminderRepository(database.db);

      const past = new Date('2026-01-01T10:00:00.000Z').toISOString();
      const future = new Date('2099-01-01T10:00:00.000Z').toISOString();

      const dueReminder = repo.createReminder({
        guildId: '100',
        channelId: '500',
        userId: '42',
        message: 'Check stream volume',
        dueAt: past
      });
      const futureReminder = repo.createReminder({
        guildId: '100',
        channelId: '500',
        userId: '42',
        message: 'End listening party',
        dueAt: future
      });

      expect(repo.listUserReminders('42')).toHaveLength(2);
      const due = repo.listDueReminders(new Date('2026-06-01T00:00:00.000Z').toISOString());
      expect(due.map((r) => r.id)).toEqual([dueReminder.id]);

      const marked = repo.markDelivered([dueReminder.id]);
      expect(marked).toBe(1);
      expect(repo.listDueReminders(new Date('2026-06-01T00:00:00.000Z').toISOString())).toEqual([]);
      expect(repo.listUserReminders('42').map((r) => r.id)).toEqual([futureReminder.id]);
    } finally {
      database.close();
    }
  });
});
