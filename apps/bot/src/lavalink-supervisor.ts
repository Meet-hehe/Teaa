import type { SonoraConfig } from '@sonora/shared';

export type LavalinkProbeResult =
  | {
      status: 'ready';
      version: string;
      sourceManagers: string[];
    }
  | {
      status: 'auth_error';
      httpStatus: number;
      message: string;
    }
  | {
      status: 'unreachable';
      message: string;
    }
  | {
      status: 'http_error';
      httpStatus: number;
      message: string;
    };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Probes the configured Lavalink v4 REST /v4/info endpoint without exposing credentials.
 */
export async function probeLavalinkServer(
  config: Pick<SonoraConfig, 'lavalink'>,
  fetchFn: FetchLike = fetch
): Promise<LavalinkProbeResult> {
  const protocol = config.lavalink.secure ? 'https' : 'http';
  const url = `${protocol}://${config.lavalink.host}:${config.lavalink.port}/v4/info`;

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: config.lavalink.password
      },
      signal: AbortSignal.timeout(3000)
    });

    if (response.status === 401 || response.status === 403) {
      return {
        status: 'auth_error',
        httpStatus: response.status,
        message: `Lavalink rejected authentication at ${config.lavalink.host}:${config.lavalink.port} (HTTP ${response.status}). Ensure LAVALINK_PASSWORD in .env matches infrastructure/lavalink/application.yml.`
      };
    }

    if (!response.ok) {
      return {
        status: 'http_error',
        httpStatus: response.status,
        message: `Lavalink responded with unexpected HTTP ${response.status} from /v4/info.`
      };
    }

    const body = (await response.json()) as {
      version?: { semver?: string };
      sourceManagers?: string[];
    };

    return {
      status: 'ready',
      version: body.version?.semver || '4.x',
      sourceManagers: Array.isArray(body.sourceManagers) ? body.sourceManagers : []
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    return {
      status: 'unreachable',
      message: `Lavalink is not reachable at ${config.lavalink.host}:${config.lavalink.port} (${rawMsg}). Start Lavalink with .\\scripts\\lavalink.ps1.`
    };
  }
}

export interface SupervisedNodeController {
  isConnected(): boolean;
  ensureNodeAndConnect(): Promise<void>;
}

/**
 * Supervises Lavalink connectivity across startup delays, password errors, and temporary outages
 * so the bot never permanently stops reconnecting after hitting lavalink-client's retry limit.
 */
export class LavalinkConnectionSupervisor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  private checking = false;
  private lastOutcome: LavalinkProbeResult['status'] | null = null;

  constructor(
    private readonly config: Pick<SonoraConfig, 'lavalink'>,
    private readonly controller: SupervisedNodeController,
    private readonly logInfo: (msg: string) => void,
    private readonly logWarn: (msg: string) => void,
    private readonly fetchFn: FetchLike = fetch,
    private readonly intervalMs = 5000
  ) {}

  start(): void {
    if (this.stopped || this.timer) return;
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(): Promise<LavalinkProbeResult | null> {
    if (this.stopped || this.checking || this.controller.isConnected()) {
      return null;
    }

    this.checking = true;
    try {
      const probe = await probeLavalinkServer(this.config, this.fetchFn);
      if (this.stopped) return probe;

      if (probe.status === 'ready') {
        if (this.lastOutcome !== 'ready') {
          this.logInfo(
            `Lavalink v${probe.version} detected at ${this.config.lavalink.host}:${this.config.lavalink.port} (sources: ${probe.sourceManagers.join(', ') || 'none'}). Connecting WebSocket...`
          );
        }
        this.lastOutcome = 'ready';
        await this.controller.ensureNodeAndConnect();
      } else if (probe.status !== this.lastOutcome) {
        this.lastOutcome = probe.status;
        this.logWarn(probe.message);
      }

      return probe;
    } finally {
      this.checking = false;
    }
  }

  notifyDisconnected(): void {
    if (this.stopped) return;
    this.lastOutcome = null;
  }
}
