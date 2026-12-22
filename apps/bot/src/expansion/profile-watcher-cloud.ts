import { EmbedBuilder, type Client } from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage, type SonoraConfig } from '@sonora/shared';
import { ProfileWatcherService, type ProfileWatcherRepo } from './profile-watcher.js';

export interface CloudLeaseLockRepo extends ProfileWatcherRepo {
  acquireLeaseLock?(workerId: string, lockKey: string, ttlMs: number): Promise<boolean>;
  releaseLeaseLock?(workerId: string, lockKey: string): Promise<boolean>;
}

const TEAA_ACCENT = 0xb9a1d6;

/**
 * Enterprise Cloud Worker for Profile Watcher providing 24/7 background execution,
 * atomic database lease locking, rate limit resilience, and owner DM alerts.
 */
export class ProfileWatcherCloudWorker {
  private isExecuting = false;

  constructor(
    private readonly client: Client,
    private readonly repo: CloudLeaseLockRepo,
    private readonly config: SonoraConfig
  ) {}

  /**
   * Executes a single atomic 24h cron scan with lease lock protection and HTTP 429 backoff.
   */
  async runCloudCronScan(workerId = `worker-${process.pid}`): Promise<{
    executed: boolean;
    checkedCount: number;
    diffsDetected: number;
    reason?: string;
  }> {
    if (this.isExecuting) {
      return { executed: false, checkedCount: 0, diffsDetected: 0, reason: 'Worker already executing in-process' };
    }

    const lockKey = 'profile_watcher_global_cron';
    const ttlMs = 60 * 60 * 1000; // 1 hour lease lock

    // Acquire atomic lease lock if repo supports it
    if (this.repo.acquireLeaseLock) {
      const locked = await this.repo.acquireLeaseLock(workerId, lockKey, ttlMs).catch(() => false);
      if (!locked) {
        console.log(`[Profile Watcher Cloud] Overlapping scan prevented atomically by lease lock for worker ${workerId}.`);
        return { executed: false, checkedCount: 0, diffsDetected: 0, reason: 'Lease lock held by another worker' };
      }
    }

    this.isExecuting = true;
    try {
      console.log(`[Profile Watcher Cloud] Worker ${workerId} started 24h profile audit scan...`);
      const service = new ProfileWatcherService(this.client, this.repo, this.config);

      // Execute scan with HTTP 429 retry backoff
      let attempts = 0;
      let result = { checkedCount: 0, diffsDetected: 0 };

      while (attempts < 3) {
        attempts++;
        try {
          result = await service.runCheck();
          break;
        } catch (err: any) {
          const isRateLimit = err?.status === 429 || err?.message?.includes('429');
          if (isRateLimit && attempts < 3) {
            const backoffMs = attempts * 250;
            console.warn(`[Profile Watcher Cloud] Discord API 429 Rate-Limited. Waiting ${backoffMs}ms (attempt ${attempts}/3)...`);
            await new Promise((resolve) => setTimeout(resolve, backoffMs));
          } else {
            throw err;
          }
        }
      }

      console.log(
        `[Profile Watcher Cloud] Worker ${workerId} finished scan: checked=${result.checkedCount}, diffs=${result.diffsDetected}.`
      );
      return { executed: true, checkedCount: result.checkedCount, diffsDetected: result.diffsDetected };
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      console.error(`[Profile Watcher Cloud] Worker ${workerId} scan error: ${msg}`);
      return { executed: false, checkedCount: 0, diffsDetected: 0, reason: msg };
    } finally {
      this.isExecuting = false;
      if (this.repo.releaseLeaseLock) {
        await this.repo.releaseLeaseLock(workerId, lockKey).catch(() => undefined);
      }
    }
  }
}
