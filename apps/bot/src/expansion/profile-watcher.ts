import { EmbedBuilder, type Client, type User } from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage, type SonoraConfig } from '@sonora/shared';
import type { DmNotificationService } from '../dm/notification-service.js';

export interface ProfileWatcherTargetRecord {
  userId: string;
  username: string | null;
  enabled: boolean;
  addedBy: string;
  lastCheckAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileWatcherSnapshotRecord {
  id: number;
  userId: string;
  globalUsername: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  serverNickname: string | null;
  serverAvatarUrl: string | null;
  capturedAt: string;
}

export interface ProfileWatcherRepo {
  listTargets(): ProfileWatcherTargetRecord[];
  getLatestSnapshot(userId: string): ProfileWatcherSnapshotRecord | null;
  recordSnapshot(input: {
    userId: string;
    globalUsername?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    serverNickname?: string | null;
    serverAvatarUrl?: string | null;
  }): ProfileWatcherSnapshotRecord;
}

const TEAA_ACCENT = 0xb9a1d6;

export class ProfileWatcherService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isChecking = false;

  constructor(
    private readonly client: Client,
    private readonly repo: ProfileWatcherRepo,
    private readonly config: SonoraConfig,
    private readonly dmService?: DmNotificationService
  ) {}

  start(checkIntervalMs = 24 * 60 * 60 * 1000): void {
    if (this.timer) return;
    console.log('[Teaa~ Profile Watcher] Starting daily profile monitoring service...');

    // Run initial check after 30 seconds warmup
    const warmupTimer = setTimeout(() => {
      void this.runCheck().catch((err) => {
        console.warn(`[Teaa~ Profile Watcher] Initial check failed: ${sanitizeErrorMessage(err)}`);
      });
    }, 30_000);
    warmupTimer.unref?.();

    this.timer = setInterval(() => {
      void this.runCheck().catch((err) => {
        console.warn(`[Teaa~ Profile Watcher] Scheduled check failed: ${sanitizeErrorMessage(err)}`);
      });
    }, checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runCheck(): Promise<{ checkedCount: number; diffsDetected: number }> {
    if (this.isChecking) return { checkedCount: 0, diffsDetected: 0 };
    this.isChecking = true;
    let checkedCount = 0;
    let diffsDetected = 0;

    try {
      const rawTargets = typeof (this.repo as any).listTargetsAsync === 'function'
        ? await (this.repo as any).listTargetsAsync()
        : await Promise.resolve(this.repo.listTargets());
      const targets = (rawTargets || []).filter((t: ProfileWatcherTargetRecord) => t.enabled);
      const ownerId = this.config.discord.ownerIds[0];

      for (const target of targets) {
        checkedCount++;
        const user = await this.client.users.fetch(target.userId, { force: true }).catch(() => null);
        if (!user) continue;

        // Fetch server member in first accessible guild if available
        let serverNickname: string | null = null;
        let serverAvatarUrl: string | null = null;
        for (const guild of this.client.guilds.cache.values()) {
          const member = await guild.members.fetch(user.id).catch(() => null);
          if (member) {
            serverNickname = member.nickname ?? null;
            serverAvatarUrl = member.avatar ? member.avatarURL({ size: 1024 }) : null;
            break;
          }
        }

        const latest = typeof (this.repo as any).getLatestSnapshotAsync === 'function'
          ? await (this.repo as any).getLatestSnapshotAsync(target.userId)
          : await Promise.resolve(this.repo.getLatestSnapshot(target.userId));

        const currentGlobalUsername = user.username;
        const currentDisplayName = user.globalName ?? user.username;
        const currentAvatarUrl = user.displayAvatarURL({ size: 1024 });

        if (!latest) {
          // Initial baseline snapshot
          if (typeof (this.repo as any).recordSnapshotAsync === 'function') {
            await (this.repo as any).recordSnapshotAsync({
              userId: user.id,
              globalUsername: currentGlobalUsername,
              displayName: currentDisplayName,
              avatarUrl: currentAvatarUrl,
              serverNickname,
              serverAvatarUrl
            });
          } else {
            this.repo.recordSnapshot({
              userId: user.id,
              globalUsername: currentGlobalUsername,
              displayName: currentDisplayName,
              avatarUrl: currentAvatarUrl,
              serverNickname,
              serverAvatarUrl
            });
          }
          continue;
        }

        // Compare diffs against previous snapshot
        const diffs: Array<{ field: string; prev: string; current: string }> = [];

        if (latest.globalUsername !== currentGlobalUsername) {
          diffs.push({ field: 'Global Username', prev: latest.globalUsername ?? 'None', current: currentGlobalUsername });
        }
        if (latest.displayName !== currentDisplayName) {
          diffs.push({ field: 'Global Display Name', prev: latest.displayName ?? 'None', current: currentDisplayName });
        }
        if (latest.avatarUrl !== currentAvatarUrl) {
          diffs.push({ field: 'Global Avatar', prev: latest.avatarUrl ?? 'None', current: currentAvatarUrl });
        }
        if (latest.serverNickname !== serverNickname) {
          diffs.push({ field: 'Server Nickname', prev: latest.serverNickname ?? 'None', current: serverNickname ?? 'None' });
        }
        if (latest.serverAvatarUrl !== serverAvatarUrl) {
          diffs.push({ field: 'Server Avatar', prev: latest.serverAvatarUrl ?? 'None', current: serverAvatarUrl ?? 'None' });
        }

        if (diffs.length > 0) {
          diffsDetected++;
          if (typeof (this.repo as any).recordSnapshotAsync === 'function') {
            await (this.repo as any).recordSnapshotAsync({
              userId: user.id,
              globalUsername: currentGlobalUsername,
              displayName: currentDisplayName,
              avatarUrl: currentAvatarUrl,
              serverNickname,
              serverAvatarUrl
            });
          } else {
            this.repo.recordSnapshot({
              userId: user.id,
              globalUsername: currentGlobalUsername,
              displayName: currentDisplayName,
              avatarUrl: currentAvatarUrl,
              serverNickname,
              serverAvatarUrl
            });
          }

          // Send owner notification
          if (ownerId) {
            const ownerUser = await this.client.users.fetch(ownerId).catch(() => null);
            if (ownerUser) {
              const diffFields = diffs.map((d) => ({
                name: `Changed: ${d.field}`,
                value: `• **Before:** ${d.prev}\n• **After:** ${d.current}`,
                inline: false
              }));

              const embed = new EmbedBuilder()
                .setColor(TEAA_ACCENT)
                .setTitle(`${BRAND_NAME} · Profile Watcher Alert`)
                .setDescription(`A watched Discord profile has changed for <@${user.id}> (**${user.username}**).`)
                .addFields(
                  { name: 'User ID', value: `\`${user.id}\``, inline: true },
                  { name: 'Detected', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true },
                  ...diffFields
                )
                .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` })
                .setTimestamp();

              await ownerUser.send({ embeds: [embed] }).catch((err) => {
                console.warn(`[Teaa~ Profile Watcher] Owner DM notification failed: ${sanitizeErrorMessage(err)}`);
              });
            }
          }
        }
      }
    } finally {
      this.isChecking = false;
    }

    return { checkedCount, diffsDetected };
  }
}
