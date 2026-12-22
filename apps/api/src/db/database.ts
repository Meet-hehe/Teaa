import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { MIGRATIONS } from './migrations.js';

export class SonoraDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private migrationVersion = 0;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(dbPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = new DatabaseSync(resolved);
    } else {
      this.db = new DatabaseSync(':memory:');
    }

    this.configurePragmas();
    this.runMigrations();
  }

  private configurePragmas(): void {
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    const appliedSet = new Set(appliedRows.map((row) => row.version));

    for (const migration of MIGRATIONS) {
      if (appliedSet.has(migration.version)) {
        this.migrationVersion = Math.max(this.migrationVersion, migration.version);
        continue;
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString());
        this.db.exec('COMMIT;');
        this.migrationVersion = Math.max(this.migrationVersion, migration.version);
      } catch (error) {
        this.db.exec('ROLLBACK;');
        throw error;
      }
    }
  }

  getMigrationVersion(): number {
    return this.migrationVersion;
  }

  async createBackup(backupDir: string): Promise<{ path: string; sizeBytes: number; createdAt: string }> {
    const resolvedDir = path.resolve(backupDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const targetPath = path.join(resolvedDir, `sonora-backup-${stamp}.db`);
    await backup(this.db, targetPath);
    const stat = fs.statSync(targetPath);
    return {
      path: targetPath,
      sizeBytes: stat.size,
      createdAt: new Date().toISOString()
    };
  }

  close(): void {
    this.db.close();
  }
}
