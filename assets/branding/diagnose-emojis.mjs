import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvIfPresent() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../.env')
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
const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID || process.env.DISCORD_OWNER_IDS?.split(',')[0];

if (!token) {
  console.error('[DIAGNOSTIC] DISCORD_TOKEN is not set.');
  process.exit(1);
}

async function main() {
  let appId = clientId;
  if (!appId || !/^\d{17,20}$/.test(appId)) {
    const meRes = await fetch('https://discord.com/api/v10/oauth2/applications/@me', {
      headers: { Authorization: `Bot ${token}` }
    });
    if (meRes.ok) {
      const appData = await meRes.json();
      appId = appData.id;
    }
  }

  console.log(`[DIAGNOSTIC] Querying Discord Application Emojis for App ID ${appId}...`);
  const listRes = await fetch(`https://discord.com/api/v10/applications/${appId}/emojis`, {
    headers: { Authorization: `Bot ${token}` }
  });

  if (!listRes.ok) {
    console.error(`[DIAGNOSTIC] Failed to list application emojis: ${listRes.status} ${listRes.statusText}`);
    process.exit(1);
  }

  const listData = await listRes.json();
  const emojis = Array.isArray(listData) ? listData : listData.items ?? [];
  console.log(`[DIAGNOSTIC] Discord API returned ${emojis.length} application emojis:`);

  const diagDir = path.resolve(__dirname, 'cdn-diagnostics');
  if (!fs.existsSync(diagDir)) {
    fs.mkdirSync(diagDir, { recursive: true });
  }

  for (const emoji of emojis) {
    const cdnUrl = `https://cdn.discordapp.com/emojis/${emoji.id}.png`;
    console.log(`\n--- Emoji Name: "${emoji.name}" (ID: ${emoji.id}) ---`);
    console.log(` CDN URL: ${cdnUrl}`);

    const cdnRes = await fetch(cdnUrl);
    if (cdnRes.ok) {
      const arrayBuffer = await cdnRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const filePath = path.resolve(diagDir, `${emoji.name}_${emoji.id}.png`);
      fs.writeFileSync(filePath, buffer);
      console.log(` Downloaded CDN PNG: ${filePath} (${(buffer.length / 1024).toFixed(2)} KB)`);

      // Inspect PNG header
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      const bitDepth = buffer.readUInt8(24);
      const colorType = buffer.readUInt8(25);
      console.log(` Image Properties: ${width}x${height}, bitDepth=${bitDepth}, colorType=${colorType}`);
    } else {
      console.error(` CDN Fetch Failed: HTTP ${cdnRes.status}`);
    }
  }
}

main().catch(console.error);
