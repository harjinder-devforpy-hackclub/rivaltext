import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { Store } from '../src/db';

test('cold starts and migrates a fresh database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rivaltext-'));
  try {
    const dbPath = join(dir, 'nested', 'rivaltext.sqlite');
    const store = new Store(dbPath);
    store.close();
    const db = new Database(dbPath);
    const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
    expect(tables).toContain('users');
    expect(tables).toContain('turns');
    expect(tables).toContain('snapshots');
    expect(tables).toContain('monitors');
    expect(tables).toContain('deliveries');
    expect(tables).toContain('history');
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(snapshots)').all().map(row => row.name);
    expect(columns).toContain('facts');
    db.close();

    const migratePath = join(dir, 'migrate.sqlite');
    const oldDb = new Database(migratePath);
    oldDb.exec('CREATE TABLE snapshots(id INTEGER PRIMARY KEY, chat TEXT NOT NULL, domain TEXT NOT NULL, card TEXT NOT NULL, cost_micro_usd INTEGER, receipts TEXT NOT NULL);');
    oldDb.close();
    const migrated = new Store(migratePath);
    migrated.close();
    const migratedDb = new Database(migratePath);
    const migratedColumns = migratedDb.query<{ name: string }, []>('PRAGMA table_info(snapshots)').all().map(row => row.name);
    expect(migratedColumns).toContain('facts');
    migratedDb.close();

    const corruptPath = join(dir, 'corrupt.sqlite');
    writeFileSync(corruptPath, 'this is not a database');
    expect(() => new Store(corruptPath)).toThrow('Cannot open local database. Check DB_PATH in .env and folder permissions.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
