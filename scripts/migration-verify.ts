import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from '../server/sqlite-compat.ts';
import pg from 'pg';
import {
  buildPgClientConfig,
  captureSqliteDigests,
  closeVerificationResources,
  DEFAULT_SNAPSHOT_PATH,
  EXPECTED_INDEXES,
  EXPECTED_SCHEMA,
  extractExpectedSchemaChecksAndIndexes,
  getCliArg,
  LIVE_SQLITE_DB_PATH,
  quoteIdent,
  resolveCliPgEnv,
  sanitizeCliError,
  SERVER_DB_TS_PATH,
  TABLES_IN_ORDER,
  verifyPgIndexes,
  verifyPgTableSchema,
} from './migrate-shared.ts';

const { Client } = pg;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const snapshotPath = path.resolve(
    getCliArg(args, '--snapshot-path=') || DEFAULT_SNAPSHOT_PATH
  );
  const sqlitePath = path.resolve(
    getCliArg(args, '--sqlite-path=') || LIVE_SQLITE_DB_PATH
  );
  const checkLiveSqlite = args.includes('--check-live-sqlite');
  const expectedTotalRaw = getCliArg(args, '--expected-total=');
  const expectedTotal =
    expectedTotalRaw !== undefined ? Number.parseInt(expectedTotalRaw, 10) : null;

  if (expectedTotal !== null && (!Number.isInteger(expectedTotal) || expectedTotal < 0)) {
    throw new Error(`Invalid --expected-total value: "${expectedTotalRaw}"`);
  }

  const { checksByTable: expectedChecksByTable, indexesByName: expectedIndexesByName } =
    extractExpectedSchemaChecksAndIndexes(SERVER_DB_TS_PATH);

  let snapDb: Database | null = null;
  let client: pg.Client | null = null;
  let primaryError = false;
  try {
    snapDb = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    client = new Client(buildPgClientConfig(resolveCliPgEnv()));
    await client.connect();
    await verifyPgIndexes(client, expectedIndexesByName, { requireAll: true });

    const perTableSummary: Record<
      string,
      { rows: number; maxId: number; sequence: string; lastValue: number; isCalled: boolean }
    > = {};
    let totalVerifiedRows = 0;

    for (const table of TABLES_IN_ORDER) {
      const spec = EXPECTED_SCHEMA[table];

      const seqMeta = await verifyPgTableSchema(
        client,
        table,
        expectedChecksByTable.get(table) ?? []
      );
      const qualifiedSeq = seqMeta.qualifiedSeq;
      const seqState = await client.query<{ last_value: string; is_called: boolean }>(
        `SELECT last_value::bigint::text AS last_value, is_called FROM ${qualifiedSeq}`
      );
      const lastValue = Number(seqState.rows[0]?.last_value ?? '0');
      const isCalled = Boolean(seqState.rows[0]?.is_called);

      const sqliteRows = snapDb
        .prepare(`SELECT * FROM "${table}" ORDER BY id ASC`)
        .all() as Array<Record<string, unknown>>;
      const pgRes = await client.query<Record<string, unknown>>(
        `SELECT * FROM "public".${quoteIdent(table)} ORDER BY id ASC`
      );

      if (pgRes.rows.length !== sqliteRows.length) {
        throw new Error(
          `Row count mismatch on ${table}: PostgreSQL=${pgRes.rows.length}, SQLite=${sqliteRows.length}`
        );
      }
      totalVerifiedRows += pgRes.rows.length;

      const maxId = sqliteRows.length > 0 ? Number(sqliteRows[sqliteRows.length - 1].id) : 0;
      if (maxId > 0 && (lastValue < maxId || !isCalled)) {
        throw new Error(
          `Sequence out of sync on ${table}: last_value=${lastValue}, is_called=${isCalled}, maxId=${maxId}`
        );
      }
      if (maxId === 0 && (lastValue !== 1 || isCalled !== false)) {
        throw new Error(
          `Sequence out of sync on empty table ${table}: last_value=${lastValue}, is_called=${isCalled}, expected last_value=1, is_called=false`
        );
      }

      for (let i = 0; i < sqliteRows.length; i++) {
        const sRow = sqliteRows[i];
        const pRow = pgRes.rows[i];
        for (const col of spec.columns) {
          const sVal = sRow[col.name] ?? null;
          const pVal = pRow[col.name] ?? null;
          if (sVal !== pVal) {
            throw new Error(
              `Cell mismatch on ${table} id=${String(sRow.id)} column=${col.name}: SQLite=${JSON.stringify(sVal)} vs PG=${JSON.stringify(pVal)}`
            );
          }
        }
      }

      perTableSummary[table] = {
        rows: pgRes.rows.length,
        maxId,
        sequence: `${seqMeta.nspname}.${seqMeta.relname}`,
        lastValue,
        isCalled,
      };
    }

    if (expectedTotal !== null && totalVerifiedRows !== expectedTotal) {
      throw new Error(
        `Total verified rows (${totalVerifiedRows}) does not match --expected-total=${expectedTotal}`
      );
    }

    const liveDigests = checkLiveSqlite ? captureSqliteDigests(sqlitePath) : undefined;

    console.log(
      JSON.stringify(
        {
          status: 'verification_passed',
          totalVerifiedRows,
          indexesVerified: EXPECTED_INDEXES.length,
          tables: perTableSummary,
          ...(liveDigests ? { liveSqliteDigests: liveDigests } : {}),
        },
        null,
        2
      )
    );
  } catch (err) {
    primaryError = true;
    throw err;
  } finally {
    await closeVerificationResources(snapDb, client, primaryError);
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main().catch((err) => {
    console.error('[PropRent Migration Verify ERROR]', sanitizeCliError(err));
    process.exit(1);
  });
}
