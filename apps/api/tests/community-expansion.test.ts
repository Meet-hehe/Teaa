import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CommunityRepository } from '../src/db/community-repository.js';
import { SonoraDatabase } from '../src/db/database.js';

describe('Teaa~ Community Expansion', () => {
  let tempDir: string;
  let db: SonoraDatabase;
  let repo: CommunityRepository;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'teaa-community-'));
    db = new SonoraDatabase(join(tempDir, 'test.sqlite'));
    repo = new CommunityRepository(db.db);
  });

  afterEach(() => {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('manages pending confessions, moderation approval/rejection, and replies', () => {
    const c1 = repo.createPendingConfession({
      guildId: 'g-1',
      authorId: 'user-secret',
      content: 'I love listening to Teaa~ music'
    });
    expect(c1.status).toBe('pending');
    expect(c1.authorId).toBe('user-secret');

    // Public list should not show pending confessions
    expect(repo.listConfessionsPublic('g-1')).toHaveLength(0);

    // Staff approves confession
    const approved = repo.updateConfessionStatus({
      guildId: 'g-1',
      id: c1.id,
      status: 'approved',
      reviewedBy: 'staff-1',
      channelId: 'ch-confess',
      messageId: 'msg-confess-1'
    });
    expect(approved?.status).toBe('approved');

    // Now public list shows approved confession (without authorId)
    const publicList = repo.listConfessionsPublic('g-1');
    expect(publicList).toHaveLength(1);
    expect((publicList[0] as unknown as Record<string, unknown>).authorId).toBeUndefined();

    // Anonymous reply to published confession
    const replied = repo.addConfessionReply({
      confessionId: c1.id,
      content: 'Me too!'
    });
    expect(replied?.replies).toHaveLength(1);
    expect(replied?.replies[0].content).toBe('Me too!');
  });

  it('enforces owner-only confession identity visibility', () => {
    repo.createPendingConfession({
      guildId: 'g-1',
      authorId: 'secret-user-99',
      content: 'My secret'
    });
    repo.updateConfessionStatus({
      guildId: 'g-1',
      id: 1,
      status: 'approved',
      reviewedBy: 'owner-1'
    });

    const publicList = repo.listConfessionsPublic('g-1');
    expect(publicList).toHaveLength(1);
    expect((publicList[0] as unknown as Record<string, unknown>).authorId).toBeUndefined();
    const ownerList = repo.listConfessionsOwner('g-1');
    expect(ownerList[0].authorId).toBe('secret-user-99');
  });

  it('handles suggestion voting and status transitions', () => {
    const s = repo.createSuggestion({ guildId: 'g-1', authorId: 'u-1', content: 'Add dark theme' });
    const v1 = repo.castSuggestionVote(s.id, 'u-2', 'up');
    expect(v1?.upvotes).toBe(1);
    const v2 = repo.castSuggestionVote(s.id, 'u-2', 'down');
    expect(v2?.upvotes).toBe(0);
    expect(v2?.downvotes).toBe(1);

    const updated = repo.updateSuggestionStatus({
      guildId: 'g-1',
      id: s.id,
      status: 'implemented',
      reviewedBy: 'admin-1',
      staffReason: 'Shipped!'
    });
    expect(updated?.status).toBe('implemented');
  });

  it('persists server log settings and voice prank opt-in', () => {
    const settings = repo.upsertServerLogSettings('g-1', {
      defaultChannelId: 'log-ch-1',
      enabled: true,
      categories: { message_delete: false }
    });
    expect(settings.defaultChannelId).toBe('log-ch-1');
    expect(repo.getVoicePrankOptIn('g-1', 'u-1')).toBe(false);
    repo.setVoicePrankOptIn('g-1', 'u-1', true);
    expect(repo.getVoicePrankOptIn('g-1', 'u-1')).toBe(true);
  });
});
