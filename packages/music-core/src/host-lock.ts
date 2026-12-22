import type { HostLease } from '@sonora/shared';

export interface HostLeaseStore {
  getLatestLease(): HostLease | null;
  upsertLease(lease: HostLease): void;
}

export class HostLockConflictError extends Error {
  public readonly activeLease: HostLease;

  constructor(message: string, activeLease: HostLease) {
    super(message);
    this.name = 'HostLockConflictError';
    this.activeLease = activeLease;
  }
}

export interface HostLockOptions {
  hostId: string;
  hostName: string;
  pid: number;
  ttlSeconds: number;
}

/**
 * Enforces single-active-host exclusivity using a lease with heartbeat expiration.
 * Prevents two host PCs from operating the same Discord bot token simultaneously.
 */
export class HostLockManager {
  private readonly store: HostLeaseStore;
  private readonly options: HostLockOptions;
  private readonly nowFn: () => Date;

  constructor(store: HostLeaseStore, options: HostLockOptions, nowFn: () => Date = () => new Date()) {
    this.store = store;
    this.options = options;
    this.nowFn = nowFn;
  }

  acquire(): HostLease {
    const now = this.nowFn();
    const existing = this.store.getLatestLease();

    if (
      existing &&
      existing.status === 'active' &&
      existing.hostId !== this.options.hostId &&
      new Date(existing.expiresAt).getTime() > now.getTime()
    ) {
      throw new HostLockConflictError(
        `Host "${existing.hostName}" (${existing.hostId}) holds an active lease until ${existing.expiresAt}. Perform a controlled handover or wait for the lease to expire before starting another instance.`,
        existing
      );
    }

    const lease = this.buildActiveLease(now, existing?.hostId === this.options.hostId ? existing.acquiredAt : now.toISOString());
    this.store.upsertLease(lease);
    return lease;
  }

  heartbeat(): HostLease {
    const now = this.nowFn();
    const existing = this.store.getLatestLease();
    if (
      existing &&
      existing.status === 'active' &&
      existing.hostId !== this.options.hostId &&
      new Date(existing.expiresAt).getTime() > now.getTime()
    ) {
      throw new HostLockConflictError(
        `Cannot renew heartbeat: lease is currently held by "${existing.hostName}" (${existing.hostId}).`,
        existing
      );
    }

    const lease = this.buildActiveLease(now, existing?.acquiredAt ?? now.toISOString());
    this.store.upsertLease(lease);
    return lease;
  }

  release(): HostLease | null {
    const existing = this.store.getLatestLease();
    if (!existing) return null;

    if (existing.hostId !== this.options.hostId && existing.status === 'active') {
      return existing;
    }

    const now = this.nowFn();
    const released: HostLease = {
      ...existing,
      status: 'released',
      lastHeartbeatAt: now.toISOString(),
      expiresAt: now.toISOString()
    };
    this.store.upsertLease(released);
    return released;
  }

  getStatus(): { leaseActive: boolean; activeLease: HostLease | null } {
    const existing = this.store.getLatestLease();
    if (!existing) {
      return { leaseActive: false, activeLease: null };
    }

    const now = this.nowFn();
    if (existing.status === 'active' && new Date(existing.expiresAt).getTime() <= now.getTime()) {
      const expired: HostLease = { ...existing, status: 'expired' };
      return { leaseActive: false, activeLease: expired };
    }

    return {
      leaseActive: existing.status === 'active',
      activeLease: existing
    };
  }

  private buildActiveLease(now: Date, acquiredAt: string): HostLease {
    const expiresAt = new Date(now.getTime() + this.options.ttlSeconds * 1000).toISOString();
    return {
      hostId: this.options.hostId,
      hostName: this.options.hostName,
      pid: this.options.pid,
      status: 'active',
      acquiredAt,
      lastHeartbeatAt: now.toISOString(),
      expiresAt
    };
  }
}
