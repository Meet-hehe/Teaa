import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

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

const isDryRun = process.argv.includes('--dry-run') || !process.argv.includes('--execute');
const sqlitePath = path.resolve(process.cwd(), 'data/sonora.db');

console.log('================================================================');
console.log(' TEAA~ PROFILE WATCHER TO SUPABASE MIGRATION TOOL');
console.log(` Mode: ${isDryRun ? 'DRY-RUN (Safe Read-Only Validation)' : 'PRODUCTION EXECUTE'}`);
console.log('================================================================\n');

if (!fs.existsSync(sqlitePath)) {
  console.log(`[Migration] Local SQLite database not found at ${sqlitePath}. Zero records to migrate.`);
  process.exit(0);
}

const db = new DatabaseSync(sqlitePath, { readOnly: true });

// 1. Audit SQLite Targets
const targets = db.prepare(`
  SELECT user_id, username, enabled, added_by, last_check_at, created_at, updated_at
  FROM profile_watcher_targets
`).all();

// 2. Audit SQLite Snapshots
const snapshots = db.prepare(`
  SELECT id, user_id, global_username, display_name, avatar_url, server_nickname, server_avatar_url, captured_at
  FROM profile_watcher_snapshots
  ORDER BY id ASC
`).all();

console.log(`[SQLite Audit] Targets Found: ${targets.length}`);
for (const t of targets) {
  console.log(`  - User ID: ${t.user_id} (${t.username ?? 'No Username'}) | Added By: ${t.added_by} | Enabled: ${t.enabled}`);
}

console.log(`\n[SQLite Audit] Snapshots Found: ${snapshots.length}`);
for (const s of snapshots) {
  console.log(`  - Snapshot #${s.id} for User ID ${s.user_id} captured at ${s.captured_at}`);
}

if (isDryRun) {
  console.log('\n================================================================');
  console.log(' DRY-RUN VALIDATION SUCCESSFUL');
  console.log(' • 0 database modifications were made.');
  console.log(' • Local SQLite database data sonora.db remains 100% intact.');
  console.log(' • To execute actual migration when ready, run with --execute.');
  console.log('================================================================');
  process.exit(0);
}

const postgresUrl = process.env.DATABASE_URL_WATCHER;
if (!postgresUrl) {
  console.error('[Migration Error] DATABASE_URL_WATCHER environment variable is missing.');
  process.exit(1);
}

console.log('[Migration] Production execute flag detected. Connecting to PostgreSQL...');
// Migration execution code...
