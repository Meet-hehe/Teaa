import { z } from 'zod';

/**
 * Parses a comma-separated list of Discord snowflake or user IDs into a deduplicated array.
 */
export function parseIdList(raw: string | undefined): string[] {
  if (!raw) return [];
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return [...new Set(items)];
}

const BooleanStringSchema = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  });

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  API_HOST: z.string().min(1).default('127.0.0.1'),

  HOST_ID: z.string().min(1).max(64).default('primary-windows-pc'),
  HOST_NAME: z.string().min(1).max(120).default('Primary Windows Host'),
  HOST_LEASE_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(45),

  DISCORD_TOKEN: z.string().default(''),
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_CLIENT_SECRET: z.string().default(''),
  DISCORD_GUILD_ID: z.string().default(''),
  DISCORD_OWNER_IDS: z.string().default(''),
  ALLOWED_USER_IDS: z.string().default(''),
  ALLOWED_GUILD_IDS: z.string().default(''),
  COMMAND_PREFIX: z.string().trim().min(1).max(5).default('$'),
  SONORA_BANNER_URL: z
    .string()
    .trim()
    .default('')
    .refine((val) => !val || /^https?:\/\/.+/i.test(val), {
      message: 'SONORA_BANNER_URL must be empty or a valid http(s) URL'
    }),
  ANU_BANNER_URL: z
    .string()
    .trim()
    .default('')
    .refine((val) => !val || /^https?:\/\/.+/i.test(val), {
      message: 'ANU_BANNER_URL must be empty or a valid http(s) URL'
    }),

  DASHBOARD_SESSION_SECRET: z
    .string()
    .min(16, 'DASHBOARD_SESSION_SECRET must be at least 16 characters')
    .default('sonora-dev-session-secret-change-in-production-32chars'),
  TEAA_WORKER_SECRET: z
    .string()
    .min(16, 'TEAA_WORKER_SECRET must be at least 16 characters')
    .default('teaa-worker-secret-change-in-production-32chars'),
  DASHBOARD_PASSCODE: z.string().default('sonora-local-dev'),
  DASHBOARD_ORIGIN: z.string().url().default('http://localhost:3002'),

  LAVALINK_HOST: z.string().min(1).default('127.0.0.1'),
  LAVALINK_PORT: z.coerce.number().int().min(1).max(65535).default(2333),
  LAVALINK_PASSWORD: z.string().default('CHANGE_ME'),
  LAVALINK_SECURE: BooleanStringSchema.default(false),

  DATABASE_PATH: z.string().min(1).default('./data/sonora.db'),
  BACKUP_DIR: z.string().min(1).default('./backups'),
  LOCAL_AUDIO_DIR: z.string().default(''),

  SPOTIFY_CLIENT_ID: z.string().default(''),
  SPOTIFY_CLIENT_SECRET: z.string().default(''),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info')
});

export type RawEnvConfig = z.infer<typeof EnvSchema>;

export interface SonoraConfig {
  nodeEnv: 'development' | 'production' | 'test';
  appPort: number;
  apiPort: number;
  apiHost: string;
  hostId: string;
  hostName: string;
  hostLeaseTtlSeconds: number;
  discord: {
    token: string;
    clientId: string;
    clientSecret: string;
    defaultGuildId: string;
    ownerIds: string[];
    allowedUserIds: string[];
    allowedGuildIds: string[];
    commandPrefix: string;
    bannerUrl: string;
    configured: boolean;
  };
  dashboard: {
    sessionSecret: string;
    workerSecret: string;
    passcode: string;
    origin: string;
  };
  lavalink: {
    host: string;
    port: number;
    password: string;
    secure: boolean;
    configured: boolean;
  };
  databasePath: string;
  backupDir: string;
  localAudioDir: string;
  spotify: {
    clientId: string;
    clientSecret: string;
    configured: boolean;
  };
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
}

export interface RedactedConfigSummary {
  nodeEnv: string;
  appPort: number;
  apiPort: number;
  apiHost: string;
  hostId: string;
  hostName: string;
  hostLeaseTtlSeconds: number;
  dashboardOrigin: string;
  discordConfigured: boolean;
  discordClientConfigured: boolean;
  lavalinkHost: string;
  lavalinkPort: number;
  lavalinkConfigured: boolean;
  localAudioConfigured: boolean;
  spotifyMetadataConfigured: boolean;
  ownerCount: number;
  allowedUserCount: number;
  allowedGuildCount: number;
}

/**
 * Validates environment variables and builds a strongly typed SonoraConfig object.
 * Fails fast with descriptive field-level messages on invalid input.
 */
export function parseConfig(env: Record<string, string | undefined>): SonoraConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid ANU configuration: ${issues}`);
  }

  const data = parsed.data;
  if (data.NODE_ENV === 'production') {
    if (data.DASHBOARD_SESSION_SECRET.includes('dev-session-secret')) {
      throw new Error(
        'Invalid ANU configuration: DASHBOARD_SESSION_SECRET must be changed from the development default in production'
      );
    }
    if (!data.DASHBOARD_PASSCODE || data.DASHBOARD_PASSCODE === 'sonora-local-dev') {
      throw new Error(
        'Invalid ANU configuration: DASHBOARD_PASSCODE must be explicitly set to a private value in production'
      );
    }
  }

  const ownerIds = parseIdList(data.DISCORD_OWNER_IDS);
  const allowedUserIds = parseIdList(data.ALLOWED_USER_IDS);
  const allowedGuildIds = parseIdList(data.ALLOWED_GUILD_IDS);
  if (data.DISCORD_GUILD_ID && !allowedGuildIds.includes(data.DISCORD_GUILD_ID)) {
    allowedGuildIds.unshift(data.DISCORD_GUILD_ID);
  }

  return {
    nodeEnv: data.NODE_ENV,
    appPort: data.APP_PORT,
    apiPort: data.API_PORT,
    apiHost: data.API_HOST,
    hostId: data.HOST_ID,
    hostName: data.HOST_NAME,
    hostLeaseTtlSeconds: data.HOST_LEASE_TTL_SECONDS,
    discord: {
      token: data.DISCORD_TOKEN,
      clientId: data.DISCORD_CLIENT_ID,
      clientSecret: data.DISCORD_CLIENT_SECRET,
      defaultGuildId: data.DISCORD_GUILD_ID || allowedGuildIds[0] || 'local-preview',
      ownerIds,
      allowedUserIds,
      allowedGuildIds,
      commandPrefix: data.COMMAND_PREFIX,
      bannerUrl: data.ANU_BANNER_URL || data.SONORA_BANNER_URL,
      configured: data.DISCORD_TOKEN.trim().length > 0 && data.DISCORD_CLIENT_ID.trim().length > 0
    },
    dashboard: {
      sessionSecret: data.DASHBOARD_SESSION_SECRET,
      workerSecret: data.TEAA_WORKER_SECRET,
      passcode: data.DASHBOARD_PASSCODE,
      origin: data.DASHBOARD_ORIGIN
    },
    lavalink: {
      host: data.LAVALINK_HOST,
      port: data.LAVALINK_PORT,
      password: data.LAVALINK_PASSWORD,
      secure: data.LAVALINK_SECURE,
      configured: data.LAVALINK_PASSWORD.trim().length > 0 && data.LAVALINK_PASSWORD !== 'CHANGE_ME'
    },
    databasePath: data.DATABASE_PATH,
    backupDir: data.BACKUP_DIR,
    localAudioDir: data.LOCAL_AUDIO_DIR.trim(),
    spotify: {
      clientId: data.SPOTIFY_CLIENT_ID,
      clientSecret: data.SPOTIFY_CLIENT_SECRET,
      configured: data.SPOTIFY_CLIENT_ID.trim().length > 0 && data.SPOTIFY_CLIENT_SECRET.trim().length > 0
    },
    logLevel: data.LOG_LEVEL
  };
}

/**
 * Produces a secret-free configuration summary safe for API responses and diagnostics.
 */
export function redactConfigForDisplay(config: SonoraConfig): RedactedConfigSummary {
  return {
    nodeEnv: config.nodeEnv,
    appPort: config.appPort,
    apiPort: config.apiPort,
    apiHost: config.apiHost,
    hostId: config.hostId,
    hostName: config.hostName,
    hostLeaseTtlSeconds: config.hostLeaseTtlSeconds,
    dashboardOrigin: config.dashboard.origin,
    discordConfigured: config.discord.configured,
    discordClientConfigured: config.discord.clientId.trim().length > 0,
    lavalinkHost: config.lavalink.host,
    lavalinkPort: config.lavalink.port,
    lavalinkConfigured: config.lavalink.configured,
    localAudioConfigured: config.localAudioDir.length > 0,
    spotifyMetadataConfigured: config.spotify.configured,
    ownerCount: config.discord.ownerIds.length,
    allowedUserCount: config.discord.allowedUserIds.length,
    allowedGuildCount: config.discord.allowedGuildIds.length
  };
}
