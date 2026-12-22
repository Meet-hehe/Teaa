import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { Client, GatewayIntentBits } from 'discord.js';
import { parseConfig, sanitizeErrorMessage } from '@sonora/shared';
import { DatabaseSync } from 'node:sqlite';
import { ProfileWatcherRepository } from '../apps/api/src/db/repositories.js';
import { ProfileWatcherService } from '../apps/bot/src/expansion/profile-watcher.js';

function loadEnv(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.resolve(currentDir, '../.env');
  if (fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

async function runWorker(): Promise<void> {
  try {
    loadEnv();
    const config = parseConfig(process.env);
    const dbPath = path.resolve(process.cwd(), 'data/sonora.db');

    if (!fs.existsSync(dbPath)) {
      console.warn(`[Profile Watcher Worker] SQLite database not found at ${dbPath}`);
      process.exit(0);
    }

    const db = new DatabaseSync(dbPath);
    const repo = new ProfileWatcherRepository(db);

    const client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
    });

    await client.login(config.discord.token);
    console.log(`[Profile Watcher Worker] Logged in as ${client.user?.tag}`);

    const watcher = new ProfileWatcherService(client, repo, config);
    const result = await watcher.runCheck();

    console.log(`[Profile Watcher Worker] Completed check: ${result.checkedCount} target(s) checked, ${result.diffsDetected} diff(s) detected.`);
    client.destroy();
    process.exit(0);
  } catch (error) {
    console.error(`[Profile Watcher Worker] Execution failed: ${sanitizeErrorMessage(error)}`);
    process.exit(1);
  }
}

void runWorker();
