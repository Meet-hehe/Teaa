import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostLockConflictError } from '@sonora/music-core';
import { parseConfig, sanitizeErrorMessage } from '@sonora/shared';
import { buildApp } from './app.js';

function loadEnvIfPresent(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(currentDir, '../../../.env')
  ];

  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      process.loadEnvFile(envPath);
      return;
    }
  }
}

async function main(): Promise<void> {
  loadEnvIfPresent();
  const config = parseConfig(process.env);

  let context;
  try {
    context = await buildApp({
      config,
      acquireHostLeaseOnBoot: true
    });
  } catch (error) {
    if (error instanceof HostLockConflictError) {
      console.error(`\n[SONORA HOST LOCK] ${error.message}\n`);
      process.exit(2);
    }
    console.error(`[SONORA STARTUP ERROR] ${sanitizeErrorMessage(error)}`);
    process.exit(1);
  }

  const heartbeatMs = Math.max(5000, Math.floor((config.hostLeaseTtlSeconds * 1000) / 3));
  const heartbeatTimer = setInterval(() => {
    try {
      context.hostLock.heartbeat();
    } catch (error) {
      context.app.log.error({ err: sanitizeErrorMessage(error) }, 'Host lease heartbeat failed');
    }
  }, heartbeatMs);

  const shutdown = async (signal: string) => {
    context.app.log.info({ signal }, 'Shutting down SONORA API cleanly...');
    clearInterval(heartbeatTimer);
    try {
      await context.close();
      process.exit(0);
    } catch (error) {
      context.app.log.error({ err: sanitizeErrorMessage(error) }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await context.app.listen({
    port: config.apiPort,
    host: config.apiHost
  });

  context.app.log.info(
    `SONORA API listening at http://${config.apiHost}:${config.apiPort} (host=${config.hostId})`
  );
}

void main();
