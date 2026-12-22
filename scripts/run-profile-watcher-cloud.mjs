import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, GatewayIntentBits } from 'discord.js';
import { parseConfig } from '@sonora/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvIfPresent() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../.env')
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      process.loadEnvFile(envPath);
      return envPath;
    }
  }
  return null;
}

loadEnvIfPresent();
const config = parseConfig(process.env);
const token = process.env.DISCORD_TOKEN;

if (!token) {
  console.error('[Profile Watcher Cloud] Error: DISCORD_TOKEN environment variable is missing.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});

async function main() {
  console.log('[Profile Watcher Cloud] Starting standalone 24h cloud watcher runner...');

  client.once('ready', async (readyClient) => {
    console.log(`[Profile Watcher Cloud] Logged in as ${readyClient.user.tag} for daily profile audit.`);

    // Import compiled ProfileWatcherCloudWorker from bot dist
    const { ProfileWatcherCloudWorker } = await import('../apps/bot/dist/expansion/profile-watcher-cloud.js');

    // In-memory / DB repo adapter
    const dummyRepo = {
      listTargets: () => [],
      getLatestSnapshot: () => null,
      recordSnapshot: (input) => ({ id: 1, ...input, capturedAt: new Date().toISOString() })
    };

    const worker = new ProfileWatcherCloudWorker(readyClient, dummyRepo, config);
    const result = await worker.runCloudCronScan(`cloud-job-${Date.now()}`);
    console.log('[Profile Watcher Cloud] Result:', result);

    client.destroy();
    process.exit(0);
  });

  await client.login(token);
}

main().catch((err) => {
  console.error('[Profile Watcher Cloud] Fatal runner error:', err);
  process.exit(1);
});
