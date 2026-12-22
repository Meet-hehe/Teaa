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

const envFilePath = loadEnvIfPresent();
const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID || process.env.DISCORD_OWNER_IDS?.split(',')[0];
const forceReupload = process.argv.includes('--force') || true; // Force re-upload vector PNGs

if (!token) {
  console.error('[Teaa~ Emoji Uploader] Error: DISCORD_TOKEN is not set in .env');
  process.exit(1);
}

const emojiNames = [
  { key: 'LOCK', name: 'j2c_lock' },
  { key: 'UNLOCK', name: 'j2c_unlock' },
  { key: 'HIDE', name: 'j2c_hide' },
  { key: 'UNHIDE', name: 'j2c_unhide' },
  { key: 'CLAIM', name: 'j2c_claim' },
  { key: 'RENAME', name: 'j2c_rename' },
  { key: 'LIMIT', name: 'j2c_limit' },
  { key: 'KICK', name: 'j2c_kick' },
  { key: 'INFO', name: 'j2c_info' }
];

async function main() {
  console.log('[Teaa~ Emoji Uploader] Fetching current bot application information...');

  // 1. Get Application ID if not provided
  let appId = clientId;
  if (!appId || !/^\d{17,20}$/.test(appId)) {
    const meRes = await fetch('https://discord.com/api/v10/oauth2/applications/@me', {
      headers: { Authorization: `Bot ${token}` }
    });
    if (meRes.ok) {
      const appData = await meRes.json();
      appId = appData.id;
      console.log(`[Teaa~ Emoji Uploader] Discovered Application ID: ${appId}`);
    } else {
      console.error(`[Teaa~ Emoji Uploader] Failed to fetch application info: ${meRes.status}`);
      process.exit(1);
    }
  }

  // 2. Fetch existing Application Emojis
  console.log(`[Teaa~ Emoji Uploader] Checking existing application emojis for App ID ${appId}...`);
  const listRes = await fetch(`https://discord.com/api/v10/applications/${appId}/emojis`, {
    headers: { Authorization: `Bot ${token}` }
  });

  let existingEmojis = [];
  if (listRes.ok) {
    const listData = await listRes.json();
    existingEmojis = Array.isArray(listData) ? listData : listData.items ?? [];
    console.log(`[Teaa~ Emoji Uploader] Found ${existingEmojis.length} existing application emojis.`);
  }

  const existingMap = new Map();
  for (const item of existingEmojis) {
    existingMap.set(item.name, item.id);
  }

  const resolvedIds = {};

  // 3. Delete old emojis if force reuploading, then upload fresh vector PNGs
  for (const spec of emojiNames) {
    const existingId = existingMap.get(spec.name);
    if (existingId && forceReupload) {
      console.log(` -> Deleting old application emoji: ${spec.name} (ID: ${existingId})...`);
      await fetch(`https://discord.com/api/v10/applications/${appId}/emojis/${existingId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bot ${token}` }
      }).catch(() => null);
    }

    const pngPath = path.resolve(__dirname, 'j2c-emojis', `${spec.name}.png`);
    if (!fs.existsSync(pngPath)) {
      console.warn(` -> Asset file missing: ${pngPath}. Skipping upload.`);
      continue;
    }

    const base64Data = fs.readFileSync(pngPath).toString('base64');
    const dataUri = `data:image/png;base64,${base64Data}`;

    console.log(` -> Uploading fresh vector application emoji: ${spec.name}...`);
    const uploadRes = await fetch(`https://discord.com/api/v10/applications/${appId}/emojis`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: spec.name,
        image: dataUri
      })
    });

    if (uploadRes.ok) {
      const created = await uploadRes.json();
      resolvedIds[spec.key] = created.id;
      console.log(` -> Successfully uploaded vector ${spec.name} (ID: ${created.id})`);
    } else {
      const errText = await uploadRes.text();
      console.warn(` -> Failed to upload ${spec.name} (${uploadRes.status}): ${errText}`);
    }
  }

  console.log('\n[Teaa~ Emoji Uploader] Final Application Emoji ID Map:');
  for (const [key, id] of Object.entries(resolvedIds)) {
    console.log(`DISCORD_EMOJI_J2C_${key}=${id}`);
  }

  // 4. Update .env if present
  if (envFilePath && fs.existsSync(envFilePath) && Object.keys(resolvedIds).length > 0) {
    let envContent = fs.readFileSync(envFilePath, 'utf8');
    let updated = false;

    for (const [key, id] of Object.entries(resolvedIds)) {
      const envKey = `DISCORD_EMOJI_J2C_${key}`;
      const lineRegex = new RegExp(`^${envKey}=.*$`, 'm');
      if (lineRegex.test(envContent)) {
        envContent = envContent.replace(lineRegex, `${envKey}=${id}`);
      } else {
        envContent += `\n${envKey}=${id}`;
      }
      updated = true;
    }

    if (updated) {
      fs.writeFileSync(envFilePath, envContent, 'utf8');
      console.log(`\n[Teaa~ Emoji Uploader] Updated ${envFilePath} with new application emoji IDs.`);
    }
  }
}

main().catch((err) => {
  console.error(`[Teaa~ Emoji Uploader] Unhandled error:`, err);
  process.exit(1);
});
