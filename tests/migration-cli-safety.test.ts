import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import {
  closePgClientSafely,
  closeVerificationResources,
  EXPECTED_SCHEMA,
  extractExpectedSchemaChecksAndIndexes,
  extractPostgresSchemaSql,
  type PgQueryable,
  preflightImportTarget,
  quoteIdent,
  reconcileSequencesAfterRollback,
  resolveCliPgEnv,
  sanitizeCliError,
  SERVER_DB_TS_PATH,
  TABLES_IN_ORDER,
  type TableName,
} from '../scripts/migrate-shared.ts';
import { executePgImport } from '../scripts/migration-import.ts';

function setupMockProcFixture(opts: {
  pid: string;
  cwdTarget: string;
  cmdline: string;
  environEntries: string[];
  createProcEntry?: boolean;
}): { root: string; pidFile: string; procRoot: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-cli-safety-'));
  const pidFile = path.join(root, '.dev.pid');
  const procRoot = path.join(root, 'proc');
  fs.mkdirSync(procRoot, { recursive: true });
  fs.writeFileSync(pidFile, opts.pid, 'utf8');

  if (opts.createProcEntry !== false) {
    const procPidDir = path.join(procRoot, opts.pid);
    fs.mkdirSync(procPidDir, { recursive: true });
    fs.symlinkSync(opts.cwdTarget, path.join(procPidDir, 'cwd'));
    fs.writeFileSync(path.join(procPidDir, 'cmdline'), opts.cmdline, 'utf8');
    fs.writeFileSync(
      path.join(procPidDir, 'environ'),
      opts.environEntries.join('\0') + '\0',
      'utf8'
    );
  }

  return { root, pidFile, procRoot };
}

test('resolveCliPgEnv prioritizes process.env/baseEnv over dev server PID environ', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '4242',
    cwdTarget: projectDir,
    cmdline: 'npm\x00run\x00dev\x00--port\x003000\x00',
    environEntries: [
      'APPLET_ID=app-123',
      'DATABASE_URL=postgresql://dev:devpass@devhost:5432/devdb',
      'PG_CA_CERT=-----BEGIN CERTIFICATE-----\nDEV\n-----END CERTIFICATE-----',
    ],
  });

  try {
    const env = resolveCliPgEnv(
      {
        APPLET_ID: 'app-123',
        DATABASE_URL: 'postgresql://cli:clipass@clihost:5432/clidb',
        PG_CA_CERT: '-----BEGIN CERTIFICATE-----\nCLI\n-----END CERTIFICATE-----',
      },
      { devPidPath: pidFile, procRoot, projectRoot: projectDir }
    );
    assert.equal(env.DATABASE_URL, 'postgresql://cli:clipass@clihost:5432/clidb');
    assert.match(env.PG_CA_CERT ?? '', /CLI/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv rejects invalid PID without reading environ', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-badpid-'));
  const pidFile = path.join(root, '.dev.pid');
  const procRoot = path.join(root, 'proc');
  fs.mkdirSync(procRoot, { recursive: true });
  fs.writeFileSync(pidFile, '../etc/passwd', 'utf8');

  try {
    assert.throws(
      () =>
        resolveCliPgEnv(
          {},
          { devPidPath: pidFile, procRoot, projectRoot: projectDir }
        ),
      /invalid PID/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv rejects stale PID when process directory does not exist', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '99999',
    cwdTarget: projectDir,
    cmdline: 'npm\0run\0dev\0',
    environEntries: [],
    createProcEntry: false,
  });

  try {
    assert.throws(
      () =>
        resolveCliPgEnv(
          {},
          { devPidPath: pidFile, procRoot, projectRoot: projectDir }
        ),
      /not running \(stale PID\)/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv rejects PID with mismatched working directory without leaking secrets', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-other-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '4243',
    cwdTarget: otherDir,
    cmdline: 'npm\0run\0dev\0',
    environEntries: ['DATABASE_URL=postgresql://secret:pass@host:5432/db'],
  });

  try {
    assert.throws(
      () =>
        resolveCliPgEnv(
          {},
          { devPidPath: pidFile, procRoot, projectRoot: projectDir }
        ),
      /working directory does not match project root/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(otherDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv rejects PID belonging to a different process command', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '4244',
    cwdTarget: projectDir,
    cmdline: 'python3\0-m\0http.server\0',
    environEntries: ['DATABASE_URL=postgresql://secret:pass@host:5432/db'],
  });

  try {
    assert.throws(
      () =>
        resolveCliPgEnv(
          {},
          { devPidPath: pidFile, procRoot, projectRoot: projectDir }
        ),
      /does not match the PropRent dev server command/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv rejects PID when APPLET_ID mismatches and refuses secrets', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '4245',
    cwdTarget: projectDir,
    cmdline: 'tsx\0server.ts\0',
    environEntries: [
      'APPLET_ID=other-applet',
      'DATABASE_URL=postgresql://secret:pass@host:5432/db',
    ],
  });

  try {
    assert.throws(
      () =>
        resolveCliPgEnv(
          { APPLET_ID: 'expected-applet' },
          { devPidPath: pidFile, procRoot, projectRoot: projectDir }
        ),
      /APPLET_ID mismatch/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('resolveCliPgEnv loads whitelisted PG vars only when PID, cwd, cmdline, and APPLET_ID match', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-proj-'));
  const { root, pidFile, procRoot } = setupMockProcFixture({
    pid: '4246',
    cwdTarget: projectDir,
    cmdline: 'npm\x00run\x00dev\x00--port\x003000\x00',
    environEntries: [
      'APPLET_ID=expected-applet',
      'GEMINI_API_KEY=should-not-copy',
      'DATABASE_URL=postgresql://u:p@h:5432/postgres',
      'PG_CA_CERT=-----BEGIN CERTIFICATE-----\nMIIBIjAN\n-----END CERTIFICATE-----',
    ],
  });

  try {
    const resolved = resolveCliPgEnv(
      { APPLET_ID: 'expected-applet' },
      { devPidPath: pidFile, procRoot, projectRoot: projectDir }
    );
    assert.equal(resolved.DATABASE_URL, 'postgresql://u:p@h:5432/postgres');
    assert.match(resolved.PG_CA_CERT ?? '', /MIIBIjAN/);
    assert.equal(resolved.GEMINI_API_KEY, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('closeVerificationResources always attempts closing pg client even when snapDb.close throws, and preserves primaryError', async () => {
  let pgEndCalls = 0;
  const failingSnapDb = {
    close: () => {
      throw new Error('snapDb close failure');
    },
  };
  const okPgClient = {
    end: async () => {
      pgEndCalls += 1;
    },
  } as unknown as pg.Client;

  // Scenario A: primaryError=false, snapDb.close throws -> pg client MUST still be closed, then snapDb error thrown
  await assert.rejects(
    () => closeVerificationResources(failingSnapDb, okPgClient, false),
    /snapDb close failure/
  );
  assert.equal(pgEndCalls, 1);

  // Scenario B: primaryError=true, BOTH snapDb.close and client.end throw -> both attempted, neither masks primaryError
  let failingPgEndCalls = 0;
  const failingPgClient = {
    end: async () => {
      failingPgEndCalls += 1;
      throw new Error('pg end failure');
    },
  } as unknown as pg.Client;

  await closeVerificationResources(failingSnapDb, failingPgClient, true);
  assert.equal(failingPgEndCalls, 1);

  // Scenario C: primaryError=false, snapDb ok, client.end throws -> client.end error thrown
  const okSnapDb = { close: () => {} };
  await assert.rejects(
    () => closeVerificationResources(okSnapDb, failingPgClient, false),
    /pg end failure/
  );

  // Scenario D: client=null (connect never happened) -> snapDb still closes safely
  let snapClosed = false;
  await closeVerificationResources({ close: () => { snapClosed = true; } }, null, true);
  assert.equal(snapClosed, true);

  // Also check closePgClientSafely directly
  await closePgClientSafely(failingPgClient, true);
});

test('sanitizeCliError redacts database URLs and complete or truncated PEM certs', () => {
  const err = new Error(
    'Error at postgresql://user:secret@host:5432/db and -----BEGIN CERTIFICATE-----\nMIISECRET'
  );
  const out = sanitizeCliError(err);
  assert.equal(out.includes('secret'), false);
  assert.equal(out.includes('MIISECRET'), false);
  assert.ok(out.includes('[REDACTED_DATABASE_URL]'));
  assert.ok(out.includes('[REDACTED_PEM_CERT]'));
});

function createMockPreflightClient(opts: {
  publicExists?: boolean;
  hasUsage?: boolean;
  hasCreate?: boolean;
  existingTables?: TableName[];
  tablePrivs?: Partial<
    Record<TableName, { can_select?: boolean; can_insert?: boolean; can_truncate?: boolean }>
  >;
  seqSelectPrivs?: Partial<Record<TableName, boolean>>;
  seqUpdatePrivs?: Partial<Record<TableName, boolean>>;
  rowCounts?: Partial<Record<TableName, number>>;
  seqStates?: Partial<Record<TableName, { lastValue: number; isCalled: boolean; maxId: number }>>;
  driftedColumnTable?: TableName;
  driftedIndexName?: string;
  extraUniqueIndexes?: Array<{ table_name: string; index_name: string }>;
  notValidCheckTable?: TableName;
  notValidFkTable?: TableName;
  wrongFkOnUpdateTable?: TableName;
  compositeFkTable?: TableName;
}) {
  const { checksByTable, indexesByName } = extractExpectedSchemaChecksAndIndexes(SERVER_DB_TS_PATH);
  const executedSql: string[] = [];
  const existingTables = opts.existingTables ?? [];

  const client: PgQueryable = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<{ rows: R[] }> {
      executedSql.push(sql);

      if (sql.includes('has_schema_privilege')) {
        return {
          rows: [
            {
              public_exists: opts.publicExists ?? true,
              has_usage: opts.hasUsage ?? true,
              has_create: opts.hasCreate ?? true,
            } as R,
          ],
        };
      }

      if (sql.includes('FROM pg_tables')) {
        return {
          rows: existingTables.map((tablename) => ({ tablename }) as R),
        };
      }

      if (sql.includes('has_table_privilege')) {
        const target = String(params[0] ?? '').replace(/^public\."([^"]+)"$/, '$1') as TableName;
        const override = opts.tablePrivs?.[target];
        return {
          rows: [
            {
              can_select: override?.can_select ?? true,
              can_insert: override?.can_insert ?? true,
              can_truncate: override?.can_truncate ?? true,
            } as R,
          ],
        };
      }

      if (sql.includes('FROM pg_attribute a')) {
        const table = params[0] as TableName;
        const spec = EXPECTED_SCHEMA[table];
        const cols = spec.columns.map((c) => ({
          name: c.name,
          type: opts.driftedColumnTable === table && c.name === 'id' ? 'text' : c.type,
          not_null: c.notNull,
          identity: c.identity ?? '',
          default_expr: c.defaultNorm ?? null,
        }));
        return { rows: cols as R[] };
      }

      if (sql.includes('FROM pg_constraint con')) {
        const table = params[0] as TableName;
        const spec = EXPECTED_SCHEMA[table];
        const rows: Array<Record<string, unknown>> = [
          {
            contype: 'p',
            confupdtype: ' ',
            confdeltype: ' ',
            convalidated: true,
            condef: 'PRIMARY KEY (id)',
            cols: ['id'],
            ref_table: null,
            ref_cols: null,
          },
          ...spec.uniques.map((cols) => ({
            contype: 'u',
            confupdtype: ' ',
            confdeltype: ' ',
            convalidated: true,
            condef: `UNIQUE (${cols.join(', ')})`,
            cols,
            ref_table: null,
            ref_cols: null,
          })),
          ...(checksByTable.get(table) ?? []).map((chk, idx) => ({
            contype: 'c',
            confupdtype: ' ',
            confdeltype: ' ',
            convalidated: opts.notValidCheckTable === table && idx === 0 ? false : true,
            condef: `CHECK (${chk})`,
            cols: [],
            ref_table: null,
            ref_cols: null,
          })),
          ...spec.fks.map((fk, idx) => ({
            contype: 'f',
            confupdtype: opts.wrongFkOnUpdateTable === table && idx === 0 ? 'c' : 'a',
            confdeltype: fk.onDelete,
            convalidated: opts.notValidFkTable === table && idx === 0 ? false : true,
            condef: `FOREIGN KEY (${fk.col}) REFERENCES "${fk.refTable}"(${fk.refCol})`,
            cols: opts.compositeFkTable === table && idx === 0 ? [fk.col, 'extra_col'] : [fk.col],
            ref_table: fk.refTable,
            ref_cols:
              opts.compositeFkTable === table && idx === 0 ? [fk.refCol, 'extra_col'] : [fk.refCol],
          })),
        ];
        return { rows: rows as R[] };
      }

      if (sql.includes('pg_get_serial_sequence')) {
        const table = String(params[0] ?? '').replace(/^public\."([^"]+)"$/, '$1') as TableName;
        return {
          rows: [{ nspname: 'public', relname: `${table}_id_seq` } as R],
        };
      }

      if (sql.includes('has_sequence_privilege')) {
        const qualified = String(params[0] ?? '');
        const table = qualified.replace(/^"public"\."(.+)_id_seq"$/, '$1') as TableName;
        return {
          rows: [
            {
              can_select: opts.seqSelectPrivs?.[table] ?? true,
              can_update: opts.seqUpdatePrivs?.[table] ?? true,
            } as R,
          ],
        };
      }

      if (sql.includes('LEFT JOIN pg_constraint con ON con.conindid = i.indexrelid')) {
        const checkedTables = new Set((params[0] as string[]) ?? []);
        const matches = (opts.extraUniqueIndexes ?? []).filter((e) => checkedTables.has(e.table_name));
        return { rows: matches as R[] };
      }

      if (sql.includes('FROM pg_index i')) {
        const rows = [...indexesByName.values()]
          .filter((idx) => existingTables.includes(idx.table))
          .map((idx) => ({
            index_name: idx.name,
            table_name: idx.table,
            is_unique: opts.driftedIndexName === idx.name ? !idx.unique : idx.unique,
            is_valid: true,
            is_ready: true,
            am_name: 'btree',
            total_attrs: idx.keys.length,
            key_attrs: idx.keys.length,
            keys: idx.keys,
            where_expr: idx.whereNorm,
          }));
        return { rows: rows as R[] };
      }

      if (sql.includes('SELECT COUNT(*)::text AS cnt')) {
        const match = sql.match(/FROM "public"\."([^"]+)"/);
        const table = match?.[1] as TableName;
        return {
          rows: [{ cnt: String(opts.rowCounts?.[table] ?? 0) } as R],
        };
      }

      if (sql.includes('SELECT last_value::bigint::text AS last_value')) {
        const match = sql.match(/FROM "public"\."(.+)_id_seq"/);
        const table = match?.[1] as TableName;
        const st = opts.seqStates?.[table];
        return {
          rows: [
            {
              last_value: String(st?.lastValue ?? 1),
              is_called: st?.isCalled ?? false,
            } as R,
          ],
        };
      }

      if (sql.includes('SELECT COALESCE(MAX(id), 0)::text AS max_id')) {
        const match = sql.match(/FROM "public"\."([^"]+)"/);
        const table = match?.[1] as TableName;
        return {
          rows: [{ max_id: String(opts.seqStates?.[table]?.maxId ?? 0) } as R],
        };
      }

      throw new Error(`Unexpected SQL in mock client: ${sql}`);
    },
  };

  return { client, checksByTable, indexesByName, executedSql };
}

test('preflightImportTarget rejects missing schema USAGE/CREATE privileges before any BEGIN or write', async () => {
  const { client, checksByTable, indexesByName, executedSql } = createMockPreflightClient({
    hasUsage: true,
    hasCreate: false,
  });

  await assert.rejects(
    () =>
      preflightImportTarget(client, {
        allowTruncateExisting: false,
        checksByTable,
        indexesByName,
      }),
    /Insufficient PostgreSQL privileges on schema "public".*CREATE=false/
  );
  assert.equal(
    executedSql.some((s) => /^\s*(BEGIN|TRUNCATE|INSERT|CREATE\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX)\b/i.test(s)),
    false
  );
});

test('preflightImportTarget rejects missing table or sequence privileges before any BEGIN or write', async () => {
  const missingTruncate = createMockPreflightClient({
    existingTables: ['Role'],
    tablePrivs: { Role: { can_select: true, can_insert: true, can_truncate: false } },
  });

  await assert.rejects(
    () =>
      preflightImportTarget(missingTruncate.client, {
        allowTruncateExisting: true,
        checksByTable: missingTruncate.checksByTable,
        indexesByName: missingTruncate.indexesByName,
      }),
    /Insufficient PostgreSQL table privileges on public\."Role".*TRUNCATE=false/
  );
  assert.equal(
    missingTruncate.executedSql.some((s) => /^\s*(BEGIN|TRUNCATE|INSERT)\b/i.test(s)),
    false
  );

  const missingSeqUpdate = createMockPreflightClient({
    existingTables: ['Role'],
    seqUpdatePrivs: { Role: false },
  });

  await assert.rejects(
    () =>
      preflightImportTarget(missingSeqUpdate.client, {
        allowTruncateExisting: true,
        checksByTable: missingSeqUpdate.checksByTable,
        indexesByName: missingSeqUpdate.indexesByName,
      }),
    /Insufficient PostgreSQL sequence privileges on "public"\."Role_id_seq"/
  );
});

test('preflightImportTarget detects and rejects pre-existing schema or index drift before BEGIN or TRUNCATE', async () => {
  const colDrift = createMockPreflightClient({
    existingTables: ['User'],
    driftedColumnTable: 'User',
  });

  await assert.rejects(
    () =>
      preflightImportTarget(colDrift.client, {
        allowTruncateExisting: true,
        checksByTable: colDrift.checksByTable,
        indexesByName: colDrift.indexesByName,
      }),
    /Column definition mismatch on User\.id/
  );
  assert.equal(
    colDrift.executedSql.some((s) => /^\s*(BEGIN|TRUNCATE|INSERT)\b/i.test(s)),
    false
  );

  const idxDrift = createMockPreflightClient({
    existingTables: ['User'],
    driftedIndexName: 'uq_user_email_lower',
  });

  await assert.rejects(
    () =>
      preflightImportTarget(idxDrift.client, {
        allowTruncateExisting: true,
        checksByTable: idxDrift.checksByTable,
        indexesByName: idxDrift.indexesByName,
      }),
    /Index "uq_user_email_lower" uniqueness mismatch/
  );
});

test('preflightImportTarget captures pre-existing sequence states when valid and --truncate-existing is enabled', async () => {
  const valid = createMockPreflightClient({
    existingTables: ['Role', 'User'],
    rowCounts: { Role: 3, User: 0 },
    seqStates: {
      Role: { lastValue: 25, isCalled: true, maxId: 12 },
      User: { lastValue: 1, isCalled: false, maxId: 0 },
    },
  });

  const res = await preflightImportTarget(valid.client, {
    allowTruncateExisting: true,
    checksByTable: valid.checksByTable,
    indexesByName: valid.indexesByName,
  });

  assert.deepEqual(res.preExistingTables, ['Role', 'User']);
  assert.equal(res.preExistingEmpty, false);
  assert.deepEqual(res.preExistingSeqStates.get('Role'), {
    qualifiedSeq: '"public"."Role_id_seq"',
    lastValue: 25,
    isCalled: true,
    maxId: 12,
  });
  assert.deepEqual(res.preExistingSeqStates.get('User'), {
    qualifiedSeq: '"public"."User_id_seq"',
    lastValue: 1,
    isCalled: false,
    maxId: 0,
  });
});

test('reconcileSequencesAfterRollback restores non-empty and empty pre-existing sequences safely and tracks partial failure', async () => {
  const setvalCalls: Array<{ seq: string; val: number; called: boolean }> = [];
  const mockOkClient: PgQueryable = {
    async query<R = Record<string, unknown>>(_sql: string, params: unknown[] = []): Promise<{ rows: R[] }> {
      if (params.length === 1) {
        setvalCalls.push({ seq: String(params[0]), val: 1, called: false });
      } else {
        setvalCalls.push({
          seq: String(params[0]),
          val: Number(params[1]),
          called: Boolean(params[2]),
        });
      }
      return { rows: [] };
    },
  };

  // Case 1: No pre-existing tables (new tables rolled back & dropped automatically)
  const freshRes = await reconcileSequencesAfterRollback(mockOkClient, {
    rollbackSucceeded: true,
    preExistingTables: [],
    preExistingEmpty: true,
    preExistingSeqStates: new Map(),
    completedSetvals: [
      {
        table: 'Role',
        qualifiedSeq: '"public"."Role_id_seq"',
        targetVal: 5,
        isCalled: true,
      },
    ],
  });
  assert.equal(freshRes.sequenceReconciliationSucceeded, true);
  assert.equal(setvalCalls.length, 0);

  // Case 2: Non-empty pre-existing tables where failed import setval lowered Role to 4 (old maxId=12, lastValue=25)
  const restored = await reconcileSequencesAfterRollback(mockOkClient, {
    rollbackSucceeded: true,
    preExistingTables: ['Role', 'User'],
    preExistingEmpty: false,
    preExistingSeqStates: new Map([
      [
        'Role',
        { qualifiedSeq: '"public"."Role_id_seq"', lastValue: 25, isCalled: true, maxId: 12 },
      ],
      [
        'User',
        { qualifiedSeq: '"public"."User_id_seq"', lastValue: 1, isCalled: false, maxId: 0 },
      ],
    ]),
    completedSetvals: [
      {
        table: 'Role',
        qualifiedSeq: '"public"."Role_id_seq"',
        targetVal: 4,
        isCalled: true,
      },
      {
        table: 'User',
        qualifiedSeq: '"public"."User_id_seq"',
        targetVal: 3,
        isCalled: true,
      },
    ],
  });
  assert.equal(restored.sequenceReconciliationSucceeded, true);
  assert.deepEqual(restored.sequencesRemainingOutOfSync, []);
  assert.deepEqual(setvalCalls, [
    { seq: '"public"."Role_id_seq"', val: 25, called: true },
    { seq: '"public"."User_id_seq"', val: 1, called: false },
  ]);

  // Case 3: Partial failure during reconciliation reports exact reconciled vs remaining out-of-sync sequences
  let callNum = 0;
  const partialFailClient: PgQueryable = {
    async query<R = Record<string, unknown>>(): Promise<{ rows: R[] }> {
      callNum += 1;
      if (callNum === 2) {
        throw new Error('connection dropped mid-reconciliation');
      }
      return { rows: [] };
    },
  };
  const partial = await reconcileSequencesAfterRollback(partialFailClient, {
    rollbackSucceeded: true,
    preExistingTables: ['Role', 'User'],
    preExistingEmpty: true,
    preExistingSeqStates: new Map(),
    completedSetvals: [
      {
        table: 'Role',
        qualifiedSeq: '"public"."Role_id_seq"',
        targetVal: 2,
        isCalled: true,
      },
      {
        table: 'User',
        qualifiedSeq: '"public"."User_id_seq"',
        targetVal: 3,
        isCalled: true,
      },
    ],
  });
  assert.equal(partial.sequenceReconciliationSucceeded, false);
  assert.equal(partial.sequencesReconciled.length, 1);
  assert.equal(partial.sequencesReconciled[0].table, 'Role');
  assert.equal(partial.sequencesRemainingOutOfSync.length, 1);
  assert.equal(partial.sequencesRemainingOutOfSync[0].table, 'User');
});

test('preflightImportTarget rejects missing USAGE privilege, partial/non-empty tables without --truncate-existing, and missing sequence SELECT privilege', async () => {
  const noUsage = createMockPreflightClient({ hasUsage: false, hasCreate: true });
  await assert.rejects(
    () =>
      preflightImportTarget(noUsage.client, {
        allowTruncateExisting: false,
        checksByTable: noUsage.checksByTable,
        indexesByName: noUsage.indexesByName,
      }),
    /Insufficient PostgreSQL privileges on schema "public".*USAGE=false/
  );

  const partialWithoutFlag = createMockPreflightClient({
    existingTables: ['Role'],
  });
  await assert.rejects(
    () =>
      preflightImportTarget(partialWithoutFlag.client, {
        allowTruncateExisting: false,
        checksByTable: partialWithoutFlag.checksByTable,
        indexesByName: partialWithoutFlag.indexesByName,
      }),
    /Partial pre-existing PropRent tables detected/
  );

  const nonEmptyWithoutFlag = createMockPreflightClient({
    existingTables: [...TABLES_IN_ORDER],
    rowCounts: { Role: 2 },
  });
  await assert.rejects(
    () =>
      preflightImportTarget(nonEmptyWithoutFlag.client, {
        allowTruncateExisting: false,
        checksByTable: nonEmptyWithoutFlag.checksByTable,
        indexesByName: nonEmptyWithoutFlag.indexesByName,
      }),
    /already contains 2 row\(s\)/
  );

  const missingSeqSelect = createMockPreflightClient({
    existingTables: ['Role'],
    seqSelectPrivs: { Role: false },
  });
  await assert.rejects(
    () =>
      preflightImportTarget(missingSeqSelect.client, {
        allowTruncateExisting: true,
        checksByTable: missingSeqSelect.checksByTable,
        indexesByName: missingSeqSelect.indexesByName,
      }),
    /Insufficient PostgreSQL sequence privileges on "public"\."Role_id_seq".*SELECT=false/
  );
  assert.equal(
    missingSeqSelect.executedSql.some((s) => s.includes('SELECT last_value')),
    false
  );
});

test('preflightImportTarget rejects standalone UNIQUE indexes, NOT VALID constraints, wrong FK ON UPDATE, and composite FKs', async () => {
  const extraUqIdx = createMockPreflightClient({
    existingTables: ['Role'],
    extraUniqueIndexes: [{ table_name: 'Role', index_name: 'uq_unexpected_role_desc' }],
  });
  await assert.rejects(
    () =>
      preflightImportTarget(extraUqIdx.client, {
        allowTruncateExisting: true,
        checksByTable: extraUqIdx.checksByTable,
        indexesByName: extraUqIdx.indexesByName,
      }),
    /Unexpected standalone UNIQUE index\(es\).*Role\.uq_unexpected_role_desc/
  );

  const notValidCheck = createMockPreflightClient({
    existingTables: ['User'],
    notValidCheckTable: 'User',
  });
  await assert.rejects(
    () =>
      preflightImportTarget(notValidCheck.client, {
        allowTruncateExisting: true,
        checksByTable: notValidCheck.checksByTable,
        indexesByName: notValidCheck.indexesByName,
      }),
    /Unvalidated \(NOT VALID\) CHECK constraint on User/
  );

  const notValidFk = createMockPreflightClient({
    existingTables: ['User'],
    notValidFkTable: 'User',
  });
  await assert.rejects(
    () =>
      preflightImportTarget(notValidFk.client, {
        allowTruncateExisting: true,
        checksByTable: notValidFk.checksByTable,
        indexesByName: notValidFk.indexesByName,
      }),
    /Unvalidated \(NOT VALID\) FOREIGN KEY constraint on User/
  );

  const wrongFkUpdate = createMockPreflightClient({
    existingTables: ['User'],
    wrongFkOnUpdateTable: 'User',
  });
  await assert.rejects(
    () =>
      preflightImportTarget(wrongFkUpdate.client, {
        allowTruncateExisting: true,
        checksByTable: wrongFkUpdate.checksByTable,
        indexesByName: wrongFkUpdate.indexesByName,
      }),
    /Missing or mismatched FK on User/
  );

  const compositeFk = createMockPreflightClient({
    existingTables: ['User'],
    compositeFkTable: 'User',
  });
  await assert.rejects(
    () =>
      preflightImportTarget(compositeFk.client, {
        allowTruncateExisting: true,
        checksByTable: compositeFk.checksByTable,
        indexesByName: compositeFk.indexesByName,
      }),
    /Missing or mismatched FK on User/
  );
});

test('reconcileSequencesAfterRollback handles failed rollback and maxId > lastValue or uncalled non-empty sequence', async () => {
  const setvalCalls: Array<{ seq: string; val: number; called: boolean }> = [];
  const mockClient: PgQueryable = {
    async query<R = Record<string, unknown>>(_sql: string, params: unknown[] = []): Promise<{ rows: R[] }> {
      setvalCalls.push({
        seq: String(params[0]),
        val: Number(params[1]),
        called: Boolean(params[2]),
      });
      return { rows: [] };
    },
  };

  const failedRollback = await reconcileSequencesAfterRollback(mockClient, {
    rollbackSucceeded: false,
    preExistingTables: ['Role'],
    preExistingEmpty: false,
    preExistingSeqStates: new Map([
      ['Role', { qualifiedSeq: '"public"."Role_id_seq"', lastValue: 10, isCalled: true, maxId: 10 }],
    ]),
    completedSetvals: [
      { table: 'Role', qualifiedSeq: '"public"."Role_id_seq"', targetVal: 3, isCalled: true },
    ],
  });
  assert.equal(failedRollback.sequenceReconciliationSucceeded, false);
  assert.equal(failedRollback.sequencesReconciled.length, 0);
  assert.equal(failedRollback.sequencesRemainingOutOfSync.length, 1);
  assert.equal(failedRollback.sequencesRemainingOutOfSync[0].table, 'Role');
  assert.equal(setvalCalls.length, 0);

  const maxWins = await reconcileSequencesAfterRollback(mockClient, {
    rollbackSucceeded: true,
    preExistingTables: ['Role', 'User'],
    preExistingEmpty: false,
    preExistingSeqStates: new Map([
      // maxId (15) > lastValue (5) -> must restore to 15, true
      ['Role', { qualifiedSeq: '"public"."Role_id_seq"', lastValue: 5, isCalled: true, maxId: 15 }],
      // maxId=1, lastValue=1, isCalled=false -> must set isCalled=true so nextval is 2
      ['User', { qualifiedSeq: '"public"."User_id_seq"', lastValue: 1, isCalled: false, maxId: 1 }],
    ]),
    completedSetvals: [
      { table: 'Role', qualifiedSeq: '"public"."Role_id_seq"', targetVal: 2, isCalled: true },
      { table: 'User', qualifiedSeq: '"public"."User_id_seq"', targetVal: 2, isCalled: true },
    ],
  });
  assert.equal(maxWins.sequenceReconciliationSucceeded, true);
  assert.deepEqual(setvalCalls, [
    { seq: '"public"."Role_id_seq"', val: 15, called: true },
    { seq: '"public"."User_id_seq"', val: 1, called: true },
  ]);
});

function buildMinimalSnapshotData(): {
  snapshotData: Map<TableName, Array<Record<string, unknown>>>;
  snapshotTotal: number;
} {
  const snapshotData = new Map<TableName, Array<Record<string, unknown>>>();
  for (const table of TABLES_IN_ORDER) {
    snapshotData.set(table, []);
  }
  snapshotData.set('Role', [
    {
      id: 1,
      name: 'Admin',
      description: 'Administrator',
      permissions_json: '{}',
      created_at: '2026-01-01 00:00:00',
    },
  ]);
  return { snapshotData, snapshotTotal: 1 };
}

function createImportLifecycleMockClient(opts: {
  preflightBase: ReturnType<typeof createMockPreflightClient>;
  snapshotCounts: Map<TableName, number>;
  preExistingMaxIds?: Partial<Record<TableName, number>>;
  failOnCommit?: boolean;
  failOnRollback?: boolean;
  failSetvalAtTable?: TableName;
}) {
  const txTrace: string[] = [];
  const restoredSetvals: Array<{ seq: string; val: number; called: boolean }> = [];
  let inTransaction = false;

  const client: PgQueryable = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<{ rows: R[] }> {
      if (sql === 'BEGIN') {
        txTrace.push('BEGIN');
        inTransaction = true;
        return { rows: [] };
      }
      if (sql.startsWith('SET LOCAL ')) {
        return { rows: [] };
      }
      if (sql.includes('CREATE TABLE IF NOT EXISTS')) {
        txTrace.push('SCHEMA_DDL');
        return { rows: [] };
      }
      if (sql.startsWith('TRUNCATE TABLE ')) {
        txTrace.push('TRUNCATE');
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO ')) {
        txTrace.push('INSERT');
        return { rows: [] };
      }
      if (sql === 'COMMIT') {
        txTrace.push('COMMIT');
        if (opts.failOnCommit) {
          throw new Error('simulated COMMIT failure on live socket');
        }
        inTransaction = false;
        return { rows: [] };
      }
      if (sql === 'ROLLBACK') {
        txTrace.push('ROLLBACK');
        if (opts.failOnRollback) {
          throw new Error('simulated ROLLBACK failure');
        }
        inTransaction = false;
        return { rows: [] };
      }
      if (sql.includes('SELECT COUNT(*)::text AS cnt') && inTransaction) {
        const match = sql.match(/FROM "public"\."([^"]+)"/);
        const table = match?.[1] as TableName;
        return { rows: [{ cnt: String(opts.snapshotCounts.get(table) ?? 0) } as R] };
      }
      if (sql.includes('SELECT COALESCE(MAX(id), 0)::text AS max_id') && inTransaction) {
        const match = sql.match(/FROM "public"\."([^"]+)"/);
        const table = match?.[1] as TableName;
        const maxId = (opts.snapshotCounts.get(table) ?? 0) > 0 ? 1 : 0;
        return { rows: [{ max_id: String(maxId) } as R] };
      }
      if (sql.includes('SELECT setval(')) {
        const seq = String(params[0]);
        const targetTable = seq.replace(/^"public"\."(.+)_id_seq"$/, '$1') as TableName;
        if (inTransaction) {
          txTrace.push(`SETVAL_IMPORT:${targetTable}`);
          if (opts.failSetvalAtTable === targetTable) {
            throw new Error(`simulated setval failure on ${targetTable}`);
          }
        } else {
          const val = params.length === 1 ? 1 : Number(params[1]);
          const called = params.length === 1 ? false : Boolean(params[2]);
          restoredSetvals.push({ seq, val, called });
          txTrace.push(`SETVAL_RECONCILE:${targetTable}`);
        }
        return { rows: [] };
      }

      return opts.preflightBase.client.query<R>(sql, params);
    },
  };

  return { client, txTrace, restoredSetvals };
}

test('executePgImport never issues BEGIN/TRUNCATE/INSERT when preflight rejects and reconciles sequences when COMMIT fails + ROLLBACK succeeds', async () => {
  const schemaSql = extractPostgresSchemaSql(SERVER_DB_TS_PATH);
  const { checksByTable, indexesByName } = extractExpectedSchemaChecksAndIndexes(SERVER_DB_TS_PATH);
  const { snapshotData, snapshotTotal } = buildMinimalSnapshotData();
  const snapshotCounts = new Map<TableName, number>(
    TABLES_IN_ORDER.map((t) => [t, snapshotData.get(t)?.length ?? 0])
  );

  // Part A: preflight failure blocks BEGIN/TRUNCATE/INSERT in executePgImport
  const preflightFailBase = createMockPreflightClient({ hasCreate: false });
  const preflightFailMock = createImportLifecycleMockClient({
    preflightBase: preflightFailBase,
    snapshotCounts,
  });
  await assert.rejects(
    () =>
      executePgImport({
        client: preflightFailMock.client,
        snapshotPath: '/tmp/unused.db',
        snapshotData,
        snapshotTotal,
        schemaSql,
        checksByTable,
        indexesByName,
        allowTruncateExisting: false,
        log: () => {},
        errorLog: () => {},
      }),
    /CREATE=false/
  );
  assert.deepEqual(preflightFailMock.txTrace, []);

  // Part B: COMMIT fails on live socket, ROLLBACK succeeds -> sequences on pre-existing non-empty tables are reconciled!
  const commitFailBase = createMockPreflightClient({
    existingTables: [...TABLES_IN_ORDER],
    rowCounts: { Role: 5 },
    seqStates: {
      Role: { lastValue: 40, isCalled: true, maxId: 40 },
    },
  });
  const commitFailMock = createImportLifecycleMockClient({
    preflightBase: commitFailBase,
    snapshotCounts,
    failOnCommit: true,
  });
  const errorLogsCommitFail: string[] = [];
  await assert.rejects(
    () =>
      executePgImport({
        client: commitFailMock.client,
        snapshotPath: '/tmp/unused.db',
        snapshotData,
        snapshotTotal,
        schemaSql,
        checksByTable,
        indexesByName,
        allowTruncateExisting: true,
        log: () => {},
        errorLog: (m) => errorLogsCommitFail.push(m),
      }),
    /simulated COMMIT failure/
  );
  assert.ok(commitFailMock.txTrace.includes('ROLLBACK'));
  assert.ok(commitFailMock.txTrace.includes('SETVAL_RECONCILE:Role'));
  const roleRestore = commitFailMock.restoredSetvals.find(
    (r) => r.seq === `"public".${quoteIdent('Role_id_seq')}`
  );
  assert.deepEqual(roleRestore, { seq: '"public"."Role_id_seq"', val: 40, called: true });
  const parsedCommitErr = JSON.parse(errorLogsCommitFail[0]);
  assert.equal(parsedCommitErr.status, 'MIGRATION_FAILED_DURING_COMMIT_ROLLED_BACK');
  assert.equal(parsedCommitErr.rollbackSucceeded, true);
  assert.equal(parsedCommitErr.sequenceReconciliationSucceeded, true);

  // Part C: setval fails midway AND ROLLBACK fails -> reports exact unresolved pre-existing sequences
  const rollbackFailBase = createMockPreflightClient({
    existingTables: [...TABLES_IN_ORDER],
    rowCounts: { Role: 5 },
    seqStates: {
      Role: { lastValue: 40, isCalled: true, maxId: 40 },
    },
  });
  const rollbackFailMock = createImportLifecycleMockClient({
    preflightBase: rollbackFailBase,
    snapshotCounts,
    failSetvalAtTable: 'Property',
    failOnRollback: true,
  });
  const errorLogsRollbackFail: string[] = [];
  await assert.rejects(
    () =>
      executePgImport({
        client: rollbackFailMock.client,
        snapshotPath: '/tmp/unused.db',
        snapshotData,
        snapshotTotal,
        schemaSql,
        checksByTable,
        indexesByName,
        allowTruncateExisting: true,
        log: () => {},
        errorLog: (m) => errorLogsRollbackFail.push(m),
      }),
    /simulated setval failure on Property/
  );
  assert.equal(rollbackFailMock.restoredSetvals.length, 0);
  const parsedSetvalErr = JSON.parse(errorLogsRollbackFail[0]);
  assert.equal(parsedSetvalErr.status, 'MIGRATION_FAILED_DURING_SETVAL');
  assert.equal(parsedSetvalErr.rollbackSucceeded, false);
  assert.equal(parsedSetvalErr.sequenceReconciliationSucceeded, false);
  assert.equal(parsedSetvalErr.failedAtTable, 'Property');
  assert.deepEqual(
    parsedSetvalErr.sequencesRemainingOutOfSync.map((s: { table: string }) => s.table),
    ['Role', 'User']
  );

  // Part D: COMMIT fails AND ROLLBACK fails -> MIGRATION_COMMIT_STATUS_UNCERTAIN with touched sequences
  const commitAndRollbackFailBase = createMockPreflightClient({
    existingTables: [...TABLES_IN_ORDER],
    rowCounts: { Role: 5 },
  });
  const commitAndRollbackFailMock = createImportLifecycleMockClient({
    preflightBase: commitAndRollbackFailBase,
    snapshotCounts,
    failOnCommit: true,
    failOnRollback: true,
  });
  const errorLogsUncertain: string[] = [];
  await assert.rejects(
    () =>
      executePgImport({
        client: commitAndRollbackFailMock.client,
        snapshotPath: '/tmp/unused.db',
        snapshotData,
        snapshotTotal,
        schemaSql,
        checksByTable,
        indexesByName,
        allowTruncateExisting: true,
        log: () => {},
        errorLog: (m) => errorLogsUncertain.push(m),
      }),
    /simulated COMMIT failure/
  );
  const parsedUncertain = JSON.parse(errorLogsUncertain[0]);
  assert.equal(parsedUncertain.status, 'MIGRATION_COMMIT_STATUS_UNCERTAIN');
  assert.equal(parsedUncertain.rollbackSucceeded, false);
  assert.equal(parsedUncertain.sequencesTouchedBeforeCommit, TABLES_IN_ORDER.length);
  assert.equal(parsedUncertain.sequencesTouched.length, TABLES_IN_ORDER.length);
});

test('importing migration-snapshot, migration-verify, and migration-rollback does not execute main(), connect to DBs, or call process.exit()', async () => {
  const originalExit = process.exit;
  const originalPgConnect = pg.Client.prototype.connect;
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;

  const exitCalls: Array<number | string | null | undefined> = [];
  let pgConnectCalls = 0;
  const logCalls: unknown[][] = [];
  const errorCalls: unknown[][] = [];

  process.exit = ((code?: number | string | null) => {
    exitCalls.push(code);
    throw new Error(`Unexpected process.exit(${String(code)}) during module import`);
  }) as typeof process.exit;

  pg.Client.prototype.connect = (async function () {
    pgConnectCalls += 1;
    throw new Error('Unexpected pg.Client.connect() during module import');
  }) as typeof pg.Client.prototype.connect;

  console.log = (...args: unknown[]) => {
    logCalls.push(args);
  };
  console.error = (...args: unknown[]) => {
    errorCalls.push(args);
  };

  try {
    await import('../scripts/migration-snapshot.ts');
    await import('../scripts/migration-verify.ts');
    await import('../scripts/migration-rollback.ts');
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.exit = originalExit;
    pg.Client.prototype.connect = originalPgConnect;
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
  }

  assert.deepEqual(exitCalls, []);
  assert.equal(pgConnectCalls, 0);
  assert.deepEqual(logCalls, []);
  assert.deepEqual(errorCalls, []);
});

test('all migration CLI scripts define isMainModule guards matching scripts/migration-import.ts', () => {
  const scriptsDir = path.resolve(path.dirname(SERVER_DB_TS_PATH), '..', 'scripts');
  const cliFiles = [
    'migration-import.ts',
    'migration-snapshot.ts',
    'migration-verify.ts',
    'migration-rollback.ts',
  ];

  for (const file of cliFiles) {
    const fullPath = path.join(scriptsDir, file);
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.match(
      source,
      /const isMainModule =\s*Boolean\(process\.argv\[1\]\)\s*&&\s*path\.resolve\(process\.argv\[1\]\)\s*===\s*fileURLToPath\(import\.meta\.url\);/,
      `${file} must define isMainModule guard`
    );
    assert.match(
      source,
      /if\s*\(isMainModule\)\s*\{\s*main\(\)\.catch\(/,
      `${file} must guard main().catch(...) with if (isMainModule)`
    );

    const moduleUrl = pathToFileURL(fullPath).href;
    const importedByTest =
      Boolean(process.argv[1]) &&
      path.resolve(process.argv[1]) === path.resolve(fullPath);
    assert.equal(importedByTest, false);
    const directRun =
      Boolean(fullPath) &&
      path.resolve(fullPath) === path.resolve(new URL(moduleUrl).pathname);
    assert.equal(directRun, true);
  }
});
