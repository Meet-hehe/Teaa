import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig, sanitizeErrorMessage } from '@sonora/shared';
import { SonoraBotRuntime } from './runtime.js';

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
  const runtime = new SonoraBotRuntime(config);

  process.on('SIGINT', () => void runtime.shutdown(0));
  process.on('SIGTERM', () => void runtime.shutdown(0));

  try {
    await runtime.start();
  } catch (error) {
    console.error(`[SONORA BOT] Startup failed: ${sanitizeErrorMessage(error)}`);
    process.exit(1);
  }
}

void main();
