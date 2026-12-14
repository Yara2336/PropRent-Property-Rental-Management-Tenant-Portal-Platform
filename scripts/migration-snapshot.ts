import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from '../server/sqlite-compat.ts';
import {
  assertSafeWalPairForReadonly,
  assertValidRowForPg,
  captureSqliteDigests,
  DEFAULT_SNAPSHOT_PATH,
  getCliArg,
  inspectFileDigest,
  LIVE_SQLITE_DB_PATH,
  TABLES_IN_ORDER,
} from './migrate-shared.ts';

async function main(): Promise<void> {
  const sqlitePath = path.resolve(
    getCliArg(process.argv.slice(2), '--sqlite-path=') || LIVE_SQLITE_DB_PATH
  );
  const snapshotPath = path.resolve(
    getCliArg(process.argv.slice(2), '--snapshot-path=') || DEFAULT_SNAPSHOT_PATH
  );
  const expectedTotalRaw = getCliArg(process.argv.slice(2), '--expected-total=');
  const expectedTotal =
    expectedTotalRaw !== undefined ? Number.parseInt(expectedTotalRaw, 10) : null;

  if (expectedTotal !== null && (!Number.isInteger(expectedTotal) || expectedTotal < 0)) {
    throw new Error(`Invalid --expected-total value: "${expectedTotalRaw}"`);
  }

  if (snapshotPath === sqlitePath) {
    throw new Error('Snapshot path must not equal the live SQLite database path.');
  }
  if (fs.existsSync(snapshotPath)) {
    throw new Error(
      `Snapshot file already exists at ${snapshotPath}. Remove it or pass a new --snapshot-path=...`
    );
  }

  const beforeDigests = captureSqliteDigests(sqlitePath);
  assertSafeWalPairForReadonly(beforeDigests);

  const liveDb = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const backupMeta = await liveDb.backup(snapshotPath);
    if (backupMeta.remainingPages !== 0) {
      throw new Error(
        `SQLite backup incomplete: remainingPages=${backupMeta.remainingPages} of ${backupMeta.totalPages}`
      );
    }
  } finally {
    liveDb.close();
  }

  const afterDigests = captureSqliteDigests(sqlitePath);
  for (const key of ['db', 'wal', 'shm'] as const) {
    const b = beforeDigests[key];
    const a = afterDigests[key];
    if (b.exists !== a.exists || b.bytes !== a.bytes || b.sha256 !== a.sha256) {
      throw new Error(
        `Live SQLite file "${key}" changed during backup! Before=${JSON.stringify(b)} After=${JSON.stringify(a)}`
      );
    }
  }

  const snapDb = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  try {
    const integrity = snapDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error(`Snapshot integrity_check failed: ${JSON.stringify(integrity)}`);
    }

    const fkViolations = snapDb.pragma('foreign_key_check') as unknown[];
    if (fkViolations.length > 0) {
      throw new Error(`Snapshot foreign_key_check failed: ${JSON.stringify(fkViolations)}`);
    }

    const tables: Record<string, { count: number; maxId: number }> = {};
    let totalRows = 0;

    for (const table of TABLES_IN_ORDER) {
      const stats = snapDb
        .prepare(`SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id FROM "${table}"`)
        .get() as { cnt: number; max_id: number };
      tables[table] = { count: stats.cnt, maxId: stats.max_id };
      totalRows += stats.cnt;

      const rows = snapDb
        .prepare(`SELECT * FROM "${table}" ORDER BY id ASC`)
        .all() as Array<Record<string, unknown>>;
      if (rows.length !== stats.cnt) {
        throw new Error(`Row read mismatch on snapshot table ${table}`);
      }
      for (const row of rows) {
        assertValidRowForPg(table, row);
      }
    }

    if (expectedTotal !== null && totalRows !== expectedTotal) {
      throw new Error(
        `Snapshot total row count mismatch: expected ${expectedTotal}, got ${totalRows}`
      );
    }

    const snapshotDigest = inspectFileDigest(snapshotPath, true);
    console.log(
      JSON.stringify(
        {
          status: 'snapshot_verified',
          liveSqlitePath: sqlitePath,
          liveDigests: afterDigests,
          snapshotDigest,
          integrityCheck: 'ok',
          foreignKeyViolations: 0,
          totalRows,
          tables,
        },
        null,
        2
      )
    );
  } finally {
    snapDb.close();
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main().catch((err) => {
    console.error('[PropRent Migration Snapshot ERROR]', err);
    process.exit(1);
  });
}
