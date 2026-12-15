import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from '../server/sqlite-compat.ts';
import pg from 'pg';
import {
  assertValidRowForPg,
  buildPgClientConfig,
  closePgClientSafely,
  type CompletedSetvalRecord,
  DEFAULT_SNAPSHOT_PATH,
  EXPECTED_SCHEMA,
  type ExpectedIndexSpec,
  extractExpectedSchemaChecksAndIndexes,
  extractPostgresSchemaSql,
  getCliArg,
  type PgQueryable,
  type PreExistingSeqState,
  preflightImportTarget,
  quoteIdent,
  reconcileSequencesAfterRollback,
  resolveCliPgEnv,
  sanitizeCliError,
  SERVER_DB_TS_PATH,
  TABLES_IN_ORDER,
  type TableName,
} from './migrate-shared.ts';

const { Client } = pg;

export interface ExecutePgImportOptions {
  client: PgQueryable;
  snapshotPath: string;
  snapshotData: Map<TableName, Array<Record<string, unknown>>>;
  snapshotTotal: number;
  schemaSql: string;
  checksByTable: Map<TableName, string[]>;
  indexesByName: Map<string, ExpectedIndexSpec>;
  allowTruncateExisting: boolean;
  log?: (msg: string) => void;
  errorLog?: (msg: string) => void;
}

export async function executePgImport(opts: ExecutePgImportOptions): Promise<void> {
  const {
    client,
    snapshotPath,
    snapshotData,
    snapshotTotal,
    schemaSql,
    checksByTable,
    indexesByName,
    allowTruncateExisting,
    log = console.log,
    errorLog = console.error,
  } = opts;

  let inTransaction = false;
  let preExistingTables: TableName[] = [];
  let preExistingEmpty = true;
  let preExistingSeqStates = new Map<TableName, PreExistingSeqState>();
  let setvalStarted = false;
  let failedSetvalTable: TableName | null = null;
  const completedSetvals: CompletedSetvalRecord[] = [];
  let commitAttempted = false;
  let commitSucceeded = false;

  try {
    const preflight = await preflightImportTarget(client, {
      allowTruncateExisting,
      checksByTable,
      indexesByName,
    });
    preExistingTables = preflight.preExistingTables;
    preExistingEmpty = preflight.preExistingEmpty;
    preExistingSeqStates = preflight.preExistingSeqStates;

    await client.query('BEGIN');
    inTransaction = true;
    await client.query('SET LOCAL search_path TO public');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '60s'");

    await client.query(schemaSql);

    if (preExistingTables.length > 0) {
      const truncateTargets = [...TABLES_IN_ORDER]
        .reverse()
        .map((t) => `"public".${quoteIdent(t)}`)
        .join(', ');
      await client.query(`TRUNCATE TABLE ${truncateTargets} RESTART IDENTITY`);
    }

    let insertedTotal = 0;
    for (const table of TABLES_IN_ORDER) {
      const rows = snapshotData.get(table) ?? [];
      if (rows.length === 0) continue;

      const columns = EXPECTED_SCHEMA[table].columns.map((c) => c.name);
      const colSql = columns.map((c) => quoteIdent(c)).join(', ');
      const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
      const insertSql = `INSERT INTO "public".${quoteIdent(table)} (${colSql}) VALUES (${placeholders})`;

      for (const row of rows) {
        const values = columns.map((c) => row[c] ?? null);
        await client.query(insertSql, values);
        insertedTotal += 1;
      }
    }

    if (insertedTotal !== snapshotTotal) {
      throw new Error(
        `Inserted row mismatch inside transaction: inserted=${insertedTotal}, snapshot=${snapshotTotal}`
      );
    }

    for (const table of TABLES_IN_ORDER) {
      const expectedCount = snapshotData.get(table)?.length ?? 0;
      const cntRes = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM "public".${quoteIdent(table)}`
      );
      const actualCount = Number(cntRes.rows[0]?.cnt ?? '-1');
      if (actualCount !== expectedCount) {
        throw new Error(
          `Pre-setval count mismatch on public."${table}": expected=${expectedCount}, actual=${actualCount}`
        );
      }
    }

    // Resolve and validate all 20 identity sequences + MAX(id) values BEFORE any setval() executes.
    const sequencePlan: Array<{
      table: TableName;
      qualifiedSeq: string;
      maxId: number;
    }> = [];

    for (const table of TABLES_IN_ORDER) {
      const seqMeta = await client.query<{ nspname: string; relname: string }>(
        `SELECT n.nspname, c.relname
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.oid = pg_get_serial_sequence($1, 'id')::regclass
           AND c.relkind = 'S'`,
        [`public.${quoteIdent(table)}`]
      );
      if (seqMeta.rows.length !== 1 || seqMeta.rows[0].nspname !== 'public') {
        throw new Error(`Invalid or missing identity sequence metadata for public."${table}".id`);
      }
      const qualifiedSeq = `${quoteIdent(seqMeta.rows[0].nspname)}.${quoteIdent(seqMeta.rows[0].relname)}`;

      const maxRes = await client.query<{ max_id: string }>(
        `SELECT COALESCE(MAX(id), 0)::text AS max_id FROM "public".${quoteIdent(table)}`
      );
      const maxId = Number(maxRes.rows[0]?.max_id ?? '0');
      sequencePlan.push({ table, qualifiedSeq, maxId });
    }

    // setval() is non-transactional in PostgreSQL; execute only after all inserts & validations succeed.
    setvalStarted = true;
    for (const plan of sequencePlan) {
      failedSetvalTable = plan.table;
      if (plan.maxId > 0) {
        await client.query(`SELECT setval($1::regclass, $2::bigint, true)`, [
          plan.qualifiedSeq,
          plan.maxId,
        ]);
        completedSetvals.push({
          table: plan.table,
          qualifiedSeq: plan.qualifiedSeq,
          targetVal: plan.maxId,
          isCalled: true,
        });
      } else {
        await client.query(`SELECT setval($1::regclass, 1, false)`, [plan.qualifiedSeq]);
        completedSetvals.push({
          table: plan.table,
          qualifiedSeq: plan.qualifiedSeq,
          targetVal: 1,
          isCalled: false,
        });
      }
      failedSetvalTable = null;
    }

    commitAttempted = true;
    await client.query('COMMIT');
    commitSucceeded = true;
    inTransaction = false;

    log(
      JSON.stringify(
        {
          status: 'migration_committed',
          snapshotPath,
          tablesMigrated: TABLES_IN_ORDER.length,
          totalRowsImported: insertedTotal,
          sequencesSynchronized: completedSetvals.length,
        },
        null,
        2
      )
    );
  } catch (err) {
    let rollbackSucceeded = false;
    if (inTransaction && !commitSucceeded) {
      try {
        await client.query('ROLLBACK');
        rollbackSucceeded = true;
        inTransaction = false;
      } catch {
        rollbackSucceeded = false;
      }
    }

    if (commitAttempted && !commitSucceeded) {
      if (rollbackSucceeded && setvalStarted) {
        const reconciliation = await reconcileSequencesAfterRollback(client, {
          rollbackSucceeded,
          preExistingTables,
          preExistingEmpty,
          preExistingSeqStates,
          completedSetvals,
        });

        errorLog(
          JSON.stringify(
            {
              status: 'MIGRATION_FAILED_DURING_COMMIT_ROLLED_BACK',
              commitAttempted: true,
              rollbackSucceeded: true,
              preExistingTablesCount: preExistingTables.length,
              preExistingEmpty,
              sequenceReconciliationSucceeded: reconciliation.sequenceReconciliationSucceeded,
              sequencesReconciled: reconciliation.sequencesReconciled,
              sequencesRemainingOutOfSync: reconciliation.sequencesRemainingOutOfSync,
              sequencesTouchedBeforeCommit: completedSetvals.length,
              recoveryProcedure: [
                '1. Keep DB_CLIENT="sqlite"; do NOT start the PropRent server against PostgreSQL.',
                preExistingTables.length === 0
                  ? '2. COMMIT failed and ROLLBACK succeeded; newly created tables were rolled back and dropped automatically. Fix the underlying error and re-run `npx tsx scripts/migration-import.ts`.'
                  : reconciliation.sequenceReconciliationSucceeded
                    ? '2. COMMIT failed, ROLLBACK restored pre-existing tables, and all touched sequences were safely reconciled; fix the underlying error and retry `npx tsx scripts/migration-import.ts --truncate-existing`.'
                    : '2. COMMIT failed and ROLLBACK succeeded, but one or more pre-existing sequences could not be reconciled; run `npx tsx scripts/migration-rollback.ts --confirm-truncate-postgres` (only if wiping target tables is intended) or re-synchronize sequences to MAX(id) on preserved target rows before starting any client.',
                '3. After a successful retry, run `npx tsx scripts/migration-verify.ts` before switching DB_CLIENT="postgres".',
              ],
            },
            null,
            2
          )
        );
      } else {
        errorLog(
          JSON.stringify(
            {
              status: 'MIGRATION_COMMIT_STATUS_UNCERTAIN',
              rollbackSucceeded,
              sequencesTouchedBeforeCommit: completedSetvals.length,
              sequencesTouched: completedSetvals.map((s) => ({
                table: s.table,
                sequence: s.qualifiedSeq,
                setvalTarget: s.targetVal,
                isCalled: s.isCalled,
              })),
              actionRequired: [
                'Keep DB_CLIENT="sqlite" and do NOT start PropRent against PostgreSQL.',
                'Run `npx tsx scripts/migration-verify.ts` to inspect whether the transaction committed or rolled back.',
                'If verification fails and replacing target tables is safe, run `npx tsx scripts/migration-rollback.ts --confirm-truncate-postgres` then retry `npx tsx scripts/migration-import.ts --truncate-existing`.',
              ],
            },
            null,
            2
          )
        );
      }
    } else if (setvalStarted) {
      const reconciliation = await reconcileSequencesAfterRollback(client, {
        rollbackSucceeded,
        preExistingTables,
        preExistingEmpty,
        preExistingSeqStates,
        completedSetvals,
      });

      errorLog(
        JSON.stringify(
          {
            status: 'MIGRATION_FAILED_DURING_SETVAL',
            rollbackSucceeded,
            preExistingTablesCount: preExistingTables.length,
            preExistingEmpty,
            sequenceReconciliationSucceeded: reconciliation.sequenceReconciliationSucceeded,
            sequencesReconciled: reconciliation.sequencesReconciled,
            sequencesRemainingOutOfSync: reconciliation.sequencesRemainingOutOfSync,
            failedAtTable: failedSetvalTable,
            sequencesUpdatedBeforeFailure: completedSetvals.map((s) => ({
              table: s.table,
              sequence: s.qualifiedSeq,
              setvalTarget: s.targetVal,
              isCalled: s.isCalled,
            })),
            recoveryProcedure: [
              '1. Keep DB_CLIENT="sqlite"; do NOT start the PropRent server against PostgreSQL.',
              preExistingTables.length === 0
                ? '2. Tables were created inside the rolled-back transaction and dropped automatically; fix the underlying error and re-run `npx tsx scripts/migration-import.ts`.'
                : reconciliation.sequenceReconciliationSucceeded
                  ? '2. Pre-existing tables were rolled back and all touched sequences were safely restored to their pre-migration state; fix the underlying error and retry `npx tsx scripts/migration-import.ts --truncate-existing`.'
                  : '2. Because setval() is non-transactional and one or more pre-existing sequences could not be reconciled, run `npx tsx scripts/migration-rollback.ts --confirm-truncate-postgres` (only if wiping target tables is intended) or re-synchronize sequences to MAX(id) on preserved target rows before starting any client.',
              '3. After a successful retry, run `npx tsx scripts/migration-verify.ts` before switching DB_CLIENT="postgres".',
            ],
          },
          null,
          2
        )
      );
    }
    throw err;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const snapshotPath = path.resolve(
    getCliArg(args, '--snapshot-path=') || DEFAULT_SNAPSHOT_PATH
  );
  const allowTruncateExisting = args.includes('--truncate-existing');
  const expectedTotalRaw = getCliArg(args, '--expected-total=');
  const expectedTotal =
    expectedTotalRaw !== undefined ? Number.parseInt(expectedTotalRaw, 10) : null;

  if (expectedTotal !== null && (!Number.isInteger(expectedTotal) || expectedTotal < 0)) {
    throw new Error(`Invalid --expected-total value: "${expectedTotalRaw}"`);
  }

  const schemaSql = extractPostgresSchemaSql(SERVER_DB_TS_PATH);
  const { checksByTable, indexesByName } =
    extractExpectedSchemaChecksAndIndexes(SERVER_DB_TS_PATH);

  const snapDb = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  const snapshotData = new Map<TableName, Array<Record<string, unknown>>>();
  let snapshotTotal = 0;

  try {
    const integrity = snapDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error(`Snapshot integrity_check failed: ${JSON.stringify(integrity)}`);
    }
    const fkViolations = snapDb.pragma('foreign_key_check') as unknown[];
    if (fkViolations.length > 0) {
      throw new Error(`Snapshot foreign_key_check failed: ${JSON.stringify(fkViolations)}`);
    }

    for (const table of TABLES_IN_ORDER) {
      const rawRows = snapDb
        .prepare(`SELECT * FROM "${table}" ORDER BY id ASC`)
        .all() as Array<Record<string, unknown>>;
      const validatedRows = rawRows.map((r) => assertValidRowForPg(table, r));
      snapshotData.set(table, validatedRows);
      snapshotTotal += validatedRows.length;
    }
  } finally {
    snapDb.close();
  }

  if (expectedTotal !== null && snapshotTotal !== expectedTotal) {
    throw new Error(
      `Snapshot total rows (${snapshotTotal}) does not match --expected-total=${expectedTotal}`
    );
  }

  const client = new Client(buildPgClientConfig(resolveCliPgEnv()));
  await client.connect();

  let primaryError = false;
  try {
    await executePgImport({
      client,
      snapshotPath,
      snapshotData,
      snapshotTotal,
      schemaSql,
      checksByTable,
      indexesByName,
      allowTruncateExisting,
    });
  } catch (err) {
    primaryError = true;
    throw err;
  } finally {
    await closePgClientSafely(client, primaryError);
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main().catch((err) => {
    console.error('[PropRent Migration Import ERROR]', sanitizeCliError(err));
    process.exit(1);
  });
}
