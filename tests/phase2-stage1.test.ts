import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import express from 'express';
import {
  acquirePgAdvisoryXactLock,
  assertIsInsertSql,
  createPostgresAsyncDb,
  createSqliteAsyncDb,
  forUpdateClause,
  isUniqueConstraintError,
  preparePgInsertReturningId,
  translateSqlitePlaceholdersToPg,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from '../server/db-adapter.ts';

// ---------------------------------------------------------------------------
// 1. SQL Lexical Scanner (? -> $1, $2, ...)
// ---------------------------------------------------------------------------

test('translateSqlitePlaceholdersToPg translates bare ? and ignores literals, identifiers, comments, dollar-quotes', () => {
  const sql = `
    SELECT id, "col?name", "weird""?id"
    FROM "User" -- comment with ? and another ?
    WHERE email = ?
      AND note != 'hello? ''world?'' ok'
      AND escaped = E'can\\'t fail? \\'?\\' test'
      /* nested /* comment ? */ still ? comment */
      AND bio != $$dollar ? quote ?$$
      AND extra != $tag_1$custom ? dollar$tag_1$
      AND status = ?
  `;
  const res = translateSqlitePlaceholdersToPg(sql, 2);
  assert.equal(res.paramCount, 2);
  assert.match(res.text, /WHERE email = \$1/);
  assert.match(res.text, /AND status = \$2/);
  assert.match(res.text, /"col\?name"/);
  assert.match(res.text, /"weird""\?id"/);
  assert.match(res.text, /-- comment with \? and another \?/);
  assert.match(res.text, /'hello\? ''world\?'' ok'/);
  assert.match(res.text, /E'can\\'t fail\? \\'\?\\' test'/);
  assert.match(res.text, /\/\* nested \/\* comment \? \*\/ still \? comment \*\//);
  assert.match(res.text, /\$\$dollar \? quote \?\$\$/);
  assert.match(res.text, /\$tag_1\$custom \? dollar\$tag_1\$/);
});

test('translateSqlitePlaceholdersToPg throws on placeholder count mismatch', () => {
  assert.throws(
    () => translateSqlitePlaceholdersToPg('SELECT * FROM "User" WHERE id = ? AND status = ?', 1),
    /Parameter count mismatch/
  );
  assert.throws(
    () => translateSqlitePlaceholdersToPg(`SELECT '?' FROM "User" WHERE id = ?`, 2),
    /Parameter count mismatch/
  );
});

// ---------------------------------------------------------------------------
// 2. preparePgInsertReturningId & insert() vs run()
// ---------------------------------------------------------------------------

test('preparePgInsertReturningId appends RETURNING id cleanly and validates statement type', () => {
  assert.equal(
    preparePgInsertReturningId('INSERT INTO "User" (email) VALUES (?); -- trailing comment'),
    'INSERT INTO "User" (email) VALUES (?) RETURNING id'
  );

  assert.equal(
    preparePgInsertReturningId(
      'INSERT INTO "User" (email) VALUES (?) ON CONFLICT DO NOTHING /* end */ ; '
    ),
    'INSERT INTO "User" (email) VALUES (?) ON CONFLICT DO NOTHING /* end */ RETURNING id'
  );

  const alreadyReturning = 'INSERT INTO "User" (email) VALUES (?) RETURNING id, email';
  assert.equal(preparePgInsertReturningId(alreadyReturning), alreadyReturning);

  const withCte = 'WITH src AS (SELECT ? AS e) INSERT INTO "User" (email) SELECT e FROM src;';
  assert.equal(
    preparePgInsertReturningId(withCte),
    'WITH src AS (SELECT ? AS e) INSERT INTO "User" (email) SELECT e FROM src RETURNING id'
  );

  assert.throws(() => assertIsInsertSql('SELECT * FROM "User"'), /requires an INSERT/);
  assert.throws(() => assertIsInsertSql('UPDATE "User" SET status = ?'), /requires an INSERT/);
  assert.throws(() => assertIsInsertSql('DELETE FROM "User" WHERE id = ?'), /requires an INSERT/);
});

test('SQLite insert() vs run(): ON CONFLICT DO NOTHING returns lastInsertRowid 0 and multi-row returns last row id', async () => {
  const raw = new Database(':memory:');
  raw.exec(`
    CREATE TABLE "Tag" (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
  `);
  const sdb = createSqliteAsyncDb(raw);

  try {
    await assert.rejects(() => sdb.insert('UPDATE "Tag" SET name = ?', 'x'), /requires an INSERT/);

    const first = await sdb.insert('INSERT INTO "Tag" (name) VALUES (?)', 'alpha');
    assert.equal(first.changes, 1);
    assert.equal(first.lastInsertRowid, 1);

    const conflict = await sdb.insert(
      'INSERT INTO "Tag" (name) VALUES (?) ON CONFLICT(name) DO NOTHING',
      'alpha'
    );
    assert.equal(conflict.changes, 0);
    assert.equal(conflict.lastInsertRowid, 0);

    const multi = await sdb.insert('INSERT INTO "Tag" (name) VALUES (?), (?)', 'beta', 'gamma');
    assert.equal(multi.changes, 2);
    const gammaRow = await sdb.get<{ id: number }>('SELECT id FROM "Tag" WHERE name = ?', 'gamma');
    assert.ok(gammaRow);
    assert.equal(multi.lastInsertRowid, gammaRow.id);

    const runRes = await sdb.run('INSERT INTO "Tag" (name) VALUES (?)', 'delta');
    assert.equal(runRes.changes, 1);
    const deltaRow = await sdb.get<{ id: number }>('SELECT id FROM "Tag" WHERE name = ?', 'delta');
    assert.equal(runRes.lastInsertRowid, deltaRow?.id);
  } finally {
    await sdb.close();
  }
});

// ---------------------------------------------------------------------------
// 3. Mock PgPoolLike tests: insert(), run(), ALS, PoolClient, SAVEPOINTs
// ---------------------------------------------------------------------------

function createMockPgPool() {
  const executed: Array<{ target: string; sql: string; params: unknown[] }> = [];
  const rowsByName = new Map<string, number>();
  let seq = 0;
  let releasedCount = 0;
  let checkedOutCount = 0;

  async function execQuery<R = Record<string, unknown>>(
    target: string,
    sql: string,
    params: unknown[] = []
  ): Promise<PgQueryResult<R>> {
    executed.push({ target, sql, params });

    const upper = sql.trim().toUpperCase();
    if (
      upper === 'BEGIN' ||
      upper === 'COMMIT' ||
      upper === 'ROLLBACK' ||
      upper.startsWith('SAVEPOINT ') ||
      upper.startsWith('RELEASE SAVEPOINT ') ||
      upper.startsWith('ROLLBACK TO SAVEPOINT ')
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (upper.startsWith('INSERT INTO "MOCKTAG"')) {
      const hasOnConflictDoNothing = upper.includes('ON CONFLICT DO NOTHING');
      const hasReturningId = upper.includes('RETURNING ID');
      const insertedRows: Array<{ id: number }> = [];
      let count = 0;

      for (const name of params as string[]) {
        if (rowsByName.has(name)) {
          if (!hasOnConflictDoNothing) {
            const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
              code: '23505',
            });
            throw err;
          }
          continue;
        }
        seq += 1;
        rowsByName.set(name, seq);
        count += 1;
        if (hasReturningId) {
          insertedRows.push({ id: seq });
        }
      }

      return { rows: insertedRows as R[], rowCount: count };
    }

    if (upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK')) {
      return { rows: [{ pg_advisory_xact_lock: '' } as R], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  }

  const pool: PgPoolLike = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      return execQuery<R>('pool', sql, params);
    },
    async connect(): Promise<PgClientLike> {
      checkedOutCount += 1;
      const clientId = `client#${checkedOutCount}`;
      return {
        async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          return execQuery<R>(clientId, sql, params);
        },
        release() {
          releasedCount += 1;
        },
      };
    },
    async end() {
      return;
    },
  };

  return {
    pool,
    executed,
    getStats: () => ({ checkedOutCount, releasedCount, rowsByName }),
  };
}

test('Postgres adapter insert() handles RETURNING id, ON CONFLICT DO NOTHING, multi-row, and run() does not append RETURNING', async () => {
  const mock = createMockPgPool();
  const pgDb = createPostgresAsyncDb(mock.pool);

  try {
    const ins1 = await pgDb.insert('INSERT INTO "MockTag" (name) VALUES (?)', 'one');
    assert.equal(ins1.changes, 1);
    assert.equal(ins1.lastInsertRowid, 1);

    const conflict = await pgDb.insert(
      'INSERT INTO "MockTag" (name) VALUES (?) ON CONFLICT DO NOTHING',
      'one'
    );
    assert.equal(conflict.changes, 0);
    assert.equal(conflict.lastInsertRowid, 0);

    const multi = await pgDb.insert('INSERT INTO "MockTag" (name) VALUES (?), (?)', 'two', 'three');
    assert.equal(multi.changes, 2);
    assert.equal(multi.lastInsertRowid, 3);

    const runRes = await pgDb.run('INSERT INTO "MockTag" (name) VALUES (?)', 'four');
    assert.equal(runRes.changes, 1);
    assert.equal(runRes.lastInsertRowid, 0);

    const runQuery = mock.executed.find((e) => e.params[0] === 'four')!;
    assert.equal(runQuery.sql.toUpperCase().includes('RETURNING'), false);
  } finally {
    await pgDb.close();
  }
});

test('Postgres adapter transactions propagate via AsyncLocalStorage, support nested SAVEPOINT rollback, and release PoolClient', async () => {
  const mock = createMockPgPool();
  const pgDb = createPostgresAsyncDb(mock.pool);

  try {
    assert.equal(pgDb.isInTransaction(), false);

    await pgDb.transaction(async (tx) => {
      assert.equal(pgDb.isInTransaction(), true);
      assert.equal(forUpdateClause(tx), ' FOR UPDATE');
      assert.equal(forUpdateClause(tx, 'u'), ' FOR UPDATE OF u');
      await acquirePgAdvisoryXactLock(tx, 'proprent:test');

      await pgDb.insert('INSERT INTO "MockTag" (name) VALUES (?)', 'outer_tag');

      // Nested failing transaction must roll back to SAVEPOINT without aborting outer tx
      await assert.rejects(
        () =>
          pgDb.transaction(async (innerTx) => {
            await innerTx.insert('INSERT INTO "MockTag" (name) VALUES (?)', 'inner_tag');
            throw new Error('inner boom');
          }),
        /inner boom/
      );
    });

    assert.equal(pgDb.isInTransaction(), false);

    // Outer rollback release guarantee
    await assert.rejects(
      () =>
        pgDb.transaction(async () => {
          throw new Error('outer boom');
        }),
      /outer boom/
    );

    const stats = mock.getStats();
    assert.equal(stats.checkedOutCount, 2);
    assert.equal(stats.releasedCount, 2);

    const client1Sql = mock.executed.filter((e) => e.target === 'client#1').map((e) => e.sql);
    assert.equal(client1Sql[0], 'BEGIN');
    assert.ok(client1Sql.includes('SELECT pg_advisory_xact_lock(hashtext($1))'));
    assert.ok(client1Sql.some((s) => s.startsWith('SAVEPOINT ')));
    assert.ok(client1Sql.some((s) => s.startsWith('ROLLBACK TO SAVEPOINT ')));
    assert.ok(client1Sql.some((s) => s.startsWith('RELEASE SAVEPOINT ')));
    assert.equal(client1Sql[client1Sql.length - 1], 'COMMIT');

    const client2Sql = mock.executed.filter((e) => e.target === 'client#2').map((e) => e.sql);
    assert.deepEqual(client2Sql, ['BEGIN', 'ROLLBACK']);

    assert.equal(
      isUniqueConstraintError(Object.assign(new Error('dup'), { code: '23505' })),
      true
    );
    assert.equal(
      isUniqueConstraintError(new Error('SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: Unit.property_id')),
      true
    );
  } finally {
    await pgDb.close();
  }
});

// ---------------------------------------------------------------------------
// 4. Isolated End-to-End PropRent SQLite Tests (Config, Schema, RBAC, Concurrency)
// ---------------------------------------------------------------------------

test('Isolated PropRent Stage 1 SQLite & Postgres Schema / Config / Concurrency / RBAC suite', async (t) => {
  const originalCwd = process.cwd();
  const originalDbClient = process.env.DB_CLIENT;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalAppUrl = process.env.APP_URL;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-stage1-test-'));
  process.chdir(tempDir);
  delete process.env.DB_CLIENT;
  process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.APP_URL = 'http://127.0.0.1:3000';

  const dbMod = await import('../server/db.ts');
  const seedMod = await import('../server/seed.ts');
  const bootMod = await import('../server/bootstrap.ts');
  const resMod = await import('../server/reservations.ts');
  const autoMod = await import('../server/automation.ts');
  const routesMod = await import('../server/routes.ts');

  t.after(async () => {
    autoMod.automationEngine.stopScheduler();
    await dbMod.closeDb();
    process.chdir(originalCwd);
    if (originalDbClient === undefined) delete process.env.DB_CLIENT;
    else process.env.DB_CLIENT = originalDbClient;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // Verify DB_CLIENT defaults to sqlite & active runtime uses tempDir
  assert.equal(dbMod.resolveDbClient({}), 'sqlite');
  assert.equal(dbMod.resolveDbClient({ DB_CLIENT: 'postgres' }), 'postgres');
  assert.throws(() => dbMod.resolveDbClient({ DB_CLIENT: 'mysql' }), /Unsupported DB_CLIENT/);
  assert.equal(dbMod.activeDbClient, 'sqlite');
  assert.equal(dbMod.asyncDb.dialect, 'sqlite');

  // Verify buildPgPoolConfig SSL, CA loading, sslmode stripping, validation
  assert.throws(() => dbMod.buildPgPoolConfig({}), /DATABASE_URL must be configured/);
  assert.throws(
    () => dbMod.buildPgPoolConfig({ DATABASE_URL: 'not-a-url' }),
    /not a valid PostgreSQL connection URL/
  );

  const caPem = '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----';
  const caFile = path.join(tempDir, 'supabase-ca.crt');
  fs.writeFileSync(caFile, caPem, 'utf8');

  const pgCfgWithCa = dbMod.buildPgPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require',
    PG_CA_CERT: caFile,
    PG_POOL_MAX: '7',
  });
  assert.equal(pgCfgWithCa.max, 7);
  assert.equal(pgCfgWithCa.connectionString?.includes('sslmode'), false);
  assert.deepEqual(pgCfgWithCa.ssl, { ca: caPem, rejectUnauthorized: true });

  const pgCfgNoVerify = dbMod.buildPgPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/proprent?sslmode=require',
    PG_SSL_REJECT_UNAUTHORIZED: 'false',
  });
  assert.deepEqual(pgCfgNoVerify.ssl, { rejectUnauthorized: false });

  // Verify POSTGRES_SCHEMA_SQL defines all 20 quoted tables & key constraints
  const expectedTables = [
    'Role',
    'User',
    'Property',
    'Unit',
    'ListingMedia',
    'ApplicantEnquiry',
    'Lease',
    'LeaseSigner',
    'Document',
    'Invoice',
    'PaymentTransaction',
    'LedgerEntry',
    'MaintenanceTicket',
    'TicketAttachment',
    'WorkOrder',
    'TicketStatusHistory',
    'Notification',
    'MessageThread',
    'Message',
    'AuditEvent',
  ];
  for (const tbl of expectedTables) {
    assert.ok(
      dbMod.POSTGRES_SCHEMA_SQL.includes(`CREATE TABLE IF NOT EXISTS "${tbl}"`),
      `POSTGRES_SCHEMA_SQL missing table "${tbl}"`
    );
  }
  assert.ok(dbMod.POSTGRES_SCHEMA_SQL.includes('uq_user_email_lower'));
  assert.ok(dbMod.POSTGRES_SCHEMA_SQL.includes('uq_lease_unit_blocking'));
  assert.equal(dbMod.POSTGRES_SCHEMA_SQL.includes('AUTOINCREMENT'), false);
  assert.equal(dbMod.POSTGRES_SCHEMA_SQL.includes('COLLATE NOCASE'), false);

  // Initialize isolated SQLite DB, seed, and bootstrap admin
  await dbMod.initializeSchema();
  await seedMod.seedInitialData();

  const adminRow = await dbMod.asyncDb.get<{ id: number; email: string }>(
    `SELECT u.id, u.email FROM "User" u JOIN "Role" r ON u.role_id = r.id WHERE r.name = 'Admin' LIMIT 1`
  );
  assert.ok(adminRow);
  const bootRes = await bootMod.ensureFirstAdminBootstrap({ port: 3000 });
  assert.equal(bootRes.status, 'issued');
  const inviteMatch = bootRes.url.match(/invite=([^&]+)/);
  assert.ok(inviteMatch?.[1]);
  const adminInviteToken = decodeURIComponent(inviteMatch[1]);

  // Start ephemeral Express server on temp SQLite DB
  const app = express();
  app.use(express.json());
  app.use('/api', routesMod.apiRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function api(
    method: string,
    endpoint: string,
    body?: unknown,
    bearerToken?: string
  ): Promise<{ status: number; json: any }> {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  }

  // Activate seeded Admin account
  const actAdmin = await api('POST', '/auth/activate', {
    email: adminRow.email,
    inviteToken: adminInviteToken,
    password: 'StrongAdminPassword123!',
  });
  assert.equal(actAdmin.status, 200);
  assert.ok(actAdmin.json.token);
  const adminToken = actAdmin.json.token as string;

  // Verify GET /api/properties GROUP BY compatibility & seeded counts
  const propsRes = await api('GET', '/properties', undefined, adminToken);
  assert.equal(propsRes.status, 200);
  assert.ok(Array.isArray(propsRes.json.properties) && propsRes.json.properties.length >= 2);

  // Verify tenant-to-manager thread isolation (Phase 1 regression check)
  const tenantRows = await dbMod.asyncDb.all<{ id: number; email: string }>(
    `SELECT DISTINCT u.id, u.email
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     JOIN "Lease" l ON l.tenant_id = u.id
     WHERE r.name = 'Tenant' AND l.status = 'Active'
     ORDER BY u.id ASC
     LIMIT 2`
  );
  assert.equal(tenantRows.length, 2);

  // Activate both test tenants with known passwords in isolated temp DB & sign them in
  const { hashPassword } = await import('../server/auth.ts');
  const tPass = hashPassword('TenantPass123!');
  await dbMod.asyncDb.run(
    `UPDATE "User" SET status = 'Active', password_hash = ? WHERE id IN (?, ?)`,
    tPass,
    tenantRows[0].id,
    tenantRows[1].id
  );
  const loginT1 = await api('POST', '/auth/login', { email: tenantRows[0].email, password: 'TenantPass123!' });
  const loginT2 = await api('POST', '/auth/login', { email: tenantRows[1].email, password: 'TenantPass123!' });
  assert.equal(loginT1.status, 200);
  assert.equal(loginT2.status, 200);
  const t1Token = loginT1.json.token as string;
  const t2Token = loginT2.json.token as string;

  const propForT1 = await dbMod.asyncDb.get<{ property_id: number }>(
    `SELECT u.property_id FROM "Lease" l JOIN "Unit" u ON l.unit_id = u.id WHERE l.tenant_id = ? LIMIT 1`,
    tenantRows[0].id
  );
  assert.ok(propForT1);

  const threadCreate = await api(
    'POST',
    '/threads',
    { property_id: propForT1.property_id, subject: 'Private Lease Question', body: 'Hello manager' },
    t1Token
  );
  assert.equal(threadCreate.status, 201);
  const threadId = threadCreate.json.id;

  const t2View = await api('GET', `/threads/${threadId}`, undefined, t2Token);
  assert.equal(t2View.status, 403);
  const t2List = await api('GET', '/threads', undefined, t2Token);
  assert.equal(t2List.json.threads.some((th: any) => th.id === threadId), false);

  // Concurrency test 1: 5 parallel provisional reservations for the same Vacant unit
  const vacantUnit = await dbMod.asyncDb.get<{ id: number; property_id: number }>(
    `SELECT id, property_id FROM "Unit" WHERE status = 'Vacant' LIMIT 1`
  );
  assert.ok(vacantUnit);

  const reservationAttempts = await Promise.allSettled(
    Array.from({ length: 5 }, (_, idx) =>
      resMod.createPublicProvisionalReservation(dbMod.asyncDb, {
        unitId: vacantUnit.id,
        propertyId: vacantUnit.property_id,
        applicantName: `Applicant ${idx}`,
        applicantEmail: `applicant${idx}@example.com`,
        applicantPhone: '555-0100',
        desiredMoveIn: '2027-01-15',
        monthlyIncome: 7500,
        notes: 'Concurrent reservation test',
      })
    )
  );
  const succeededRes = reservationAttempts.filter((r) => r.status === 'fulfilled');
  const failedRes = reservationAttempts.filter((r) => r.status === 'rejected');
  assert.equal(succeededRes.length, 1);
  assert.equal(failedRes.length, 4);
  for (const rej of failedRes) {
    assert.ok(rej.reason instanceof resMod.ReservationError);
    assert.equal(rej.reason.statusCode, 409);
  }
  const winningEnquiryId = succeededRes[0].value.enquiry_id;

  // Convert winning reservation to Lease without tenant_id (auto-creates Invited tenant user)
  const convertRes = await api(
    'POST',
    '/leases',
    {
      unit_id: vacantUnit.id,
      enquiry_id: winningEnquiryId,
      start_date: '2027-01-15',
      end_date: '2028-01-14',
      monthly_rent: 2400,
      security_deposit: 2400,
      payment_due_day: 1,
    },
    adminToken
  );
  assert.equal(convertRes.status, 201);
  assert.equal(convertRes.json.tenant_created, true);
  assert.ok(convertRes.json.invite?.inviteToken);
  const leaseId = convertRes.json.id;

  // Second lease creation attempt on same unit must fail with 409
  const dupLeaseRes = await api(
    'POST',
    '/leases',
    {
      unit_id: vacantUnit.id,
      tenant_id: tenantRows[0].id,
      start_date: '2027-02-01',
      end_date: '2028-02-01',
      monthly_rent: 2400,
    },
    adminToken
  );
  assert.equal(dupLeaseRes.status, 409);

  // Activate newly created tenant account & verify concurrent lease signing
  const actNewTenant = await api('POST', '/auth/activate', {
    email: convertRes.json.invite.email,
    inviteToken: convertRes.json.invite.inviteToken,
    password: 'NewTenantPassword123!',
  });
  assert.equal(actNewTenant.status, 200);
  const newTenantToken = actNewTenant.json.token as string;

  const signers = await dbMod.asyncDb.all<{ id: number; user_id: number; signer_role: string }>(
    `SELECT id, user_id, signer_role FROM "LeaseSigner" WHERE lease_id = ? ORDER BY id ASC`,
    leaseId
  );
  assert.equal(signers.length, 2);
  const tenantSigner = signers.find((s) => s.signer_role === 'Tenant')!;
  const managerSigner = signers.find((s) => s.signer_role !== 'Tenant')!;

  // Cross-signer forgery must be rejected 403
  const forgedSign = await api(
    'PATCH',
    `/lease-signers/${managerSigner.id}`,
    { signed_status: 'Signed' },
    newTenantToken
  );
  assert.equal(forgedSign.status, 403);

  // Concurrent independent signatures by Tenant and Admin/Manager
  const [tSignRes, mSignRes] = await Promise.all([
    api('PATCH', `/lease-signers/${tenantSigner.id}`, { signed_status: 'Signed' }, newTenantToken),
    api('PATCH', `/lease-signers/${managerSigner.id}`, { signed_status: 'Signed' }, adminToken),
  ]);
  assert.equal(tSignRes.status, 200);
  assert.equal(mSignRes.status, 200);

  const leaseAfter = await dbMod.asyncDb.get<{ status: string }>('SELECT status FROM "Lease" WHERE id = ?', leaseId);
  const unitAfter = await dbMod.asyncDb.get<{ status: string }>('SELECT status FROM "Unit" WHERE id = ?', vacantUnit.id);
  const activationAudits = await dbMod.asyncDb.all<{ id: number }>(
    `SELECT id FROM "AuditEvent" WHERE action = 'LEASE_ACTIVATED' AND entity_id = ?`,
    leaseId
  );
  assert.equal(leaseAfter?.status, 'Active');
  assert.equal(unitAfter?.status, 'Occupied');
  assert.equal(activationAudits.length, 1);

  // Invoice + concurrent-locked Payment test
  const invRes = await api(
    'POST',
    '/invoices',
    {
      lease_id: leaseId,
      due_date: '2027-02-01',
      amount: 2400,
      description: 'First Month Rent',
    },
    adminToken
  );
  assert.equal(invRes.status, 201);

  const [pay1, pay2] = await Promise.all([
    api(
      'POST',
      '/payments',
      {
        invoice_id: invRes.json.id,
        amount: 2400,
        payment_method: 'ACH',
        transaction_ref: 'ACH-CONC-1',
      },
      adminToken
    ),
    api(
      'POST',
      '/payments',
      {
        invoice_id: invRes.json.id,
        amount: 2400,
        payment_method: 'ACH',
        transaction_ref: 'ACH-CONC-2',
      },
      adminToken
    ),
  ]);
  const payStatuses = [pay1.status, pay2.status].sort();
  assert.deepEqual(payStatuses, [201, 400]);

  // Verify Postgres FOR UPDATE query translation for the 3 fixed concurrency-critical routes
  const unitLockPg = translateSqlitePlaceholdersToPg(
    `SELECT property_id FROM "Unit" WHERE id = ?${forUpdateClause({ dialect: 'postgres' } as any)}`,
    1
  );
  assert.equal(unitLockPg.text, 'SELECT property_id FROM "Unit" WHERE id = $1 FOR UPDATE');

  const ticketLockPg = translateSqlitePlaceholdersToPg(
    `SELECT * FROM "MaintenanceTicket" WHERE id = ?${forUpdateClause({ dialect: 'postgres' } as any)}`,
    1
  );
  assert.equal(ticketLockPg.text, 'SELECT * FROM "MaintenanceTicket" WHERE id = $1 FOR UPDATE');

  const woLockPg = translateSqlitePlaceholdersToPg(
    `SELECT * FROM "WorkOrder" WHERE id = ?${forUpdateClause({ dialect: 'postgres' } as any)}`,
    1
  );
  assert.equal(woLockPg.text, 'SELECT * FROM "WorkOrder" WHERE id = $1 FOR UPDATE');

  // Fix 3 test: POST /api/units/:id/media transaction + Unit lock prevents duplicate primary & sort_order
  const mediaUnauthorized = await api(
    'POST',
    `/units/${vacantUnit.id}/media`,
    { title: 'Hack Photo', url: '/img/a.jpg', is_primary: true },
    newTenantToken
  );
  assert.equal(mediaUnauthorized.status, 403);

  const mediaMissingUnit = await api(
    'POST',
    '/units/999999/media',
    { title: 'Missing Unit', url: '/img/a.jpg', is_primary: true },
    adminToken
  );
  assert.equal(mediaMissingUnit.status, 403);

  const mediaUnsafeUrl = await api(
    'POST',
    `/units/${vacantUnit.id}/media`,
    { title: 'Unsafe', url: 'javascript:alert(1)', is_primary: false },
    adminToken
  );
  assert.equal(mediaUnsafeUrl.status, 400);

  const mediaBatch = await Promise.all(
    Array.from({ length: 4 }, (_, idx) =>
      api(
        'POST',
        `/units/${vacantUnit.id}/media`,
        {
          title: `Concurrent Gallery ${idx + 1}`,
          media_type: 'image',
          url: `/src/assets/images/gallery_${idx + 1}.jpg`,
          is_primary: true,
        },
        adminToken
      )
    )
  );
  for (const mRes of mediaBatch) {
    assert.equal(mRes.status, 201);
  }
  const unitMediaRows = await dbMod.asyncDb.all<{
    id: number;
    is_primary: number;
    sort_order: number;
  }>(
    `SELECT id, is_primary, sort_order FROM "ListingMedia" WHERE unit_id = ? ORDER BY sort_order ASC, id ASC`,
    vacantUnit.id
  );
  assert.ok(unitMediaRows.length >= 4);
  assert.equal(
    unitMediaRows.filter((r) => Number(r.is_primary) === 1).length,
    1,
    'Exactly one primary media item should remain after concurrent is_primary=true uploads'
  );
  const sortOrders = unitMediaRows.map((r) => Number(r.sort_order));
  assert.equal(
    new Set(sortOrders).size,
    sortOrders.length,
    'Concurrent media inserts must produce strictly unique sort_order values'
  );

  // Fix 1 test: PATCH /api/tickets/:id serializes concurrent updates without duplicate status history
  const createTicketRes = await api(
    'POST',
    '/tickets',
    {
      unit_id: vacantUnit.id,
      title: 'Concurrency Ticket Test',
      description: 'Testing atomic status history updates',
      category: 'Plumbing',
      priority: 'Medium',
    },
    newTenantToken
  );
  assert.equal(createTicketRes.status, 201);
  const testTicketId = createTicketRes.json.id as number;

  const tenantPatchForbidden = await api(
    'PATCH',
    `/tickets/${testTicketId}`,
    { status: 'Completed' },
    newTenantToken
  );
  assert.equal(tenantPatchForbidden.status, 403);

  const missingTicketPatch = await api(
    'PATCH',
    '/tickets/999999',
    { status: 'In Review' },
    adminToken
  );
  assert.equal(missingTicketPatch.status, 404);

  const [tPatchA, tPatchB] = await Promise.all([
    api(
      'PATCH',
      `/tickets/${testTicketId}`,
      { status: 'In Review', priority: 'High', note: 'Concurrent triage A' },
      adminToken
    ),
    api(
      'PATCH',
      `/tickets/${testTicketId}`,
      { status: 'In Review', priority: 'Urgent', note: 'Concurrent triage B' },
      adminToken
    ),
  ]);
  assert.equal(tPatchA.status, 200);
  assert.equal(tPatchB.status, 200);

  const ticketHistoryRows = await dbMod.asyncDb.all<{
    from_status: string | null;
    to_status: string;
  }>(
    `SELECT from_status, to_status FROM "TicketStatusHistory" WHERE ticket_id = ? ORDER BY id ASC`,
    testTicketId
  );
  assert.equal(
    ticketHistoryRows.filter((h) => h.from_status === 'Open' && h.to_status === 'In Review').length,
    1,
    'Concurrent PATCH /tickets/:id to same status must record only one transition in TicketStatusHistory'
  );

  // Fix 2 test: PATCH /api/work-orders/:id locks MaintenanceTicket -> WorkOrder cleanly
  const contractorRows = await dbMod.asyncDb.all<{ id: number; email: string }>(
    `SELECT u.id, u.email
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE r.name = 'Contractor'
     ORDER BY u.id ASC
     LIMIT 2`
  );
  assert.equal(contractorRows.length, 2);
  const cPass = hashPassword('ContractorPass123!');
  await dbMod.asyncDb.run(
    `UPDATE "User" SET status = 'Active', password_hash = ? WHERE id IN (?, ?)`,
    cPass,
    contractorRows[0].id,
    contractorRows[1].id
  );
  const loginC1 = await api('POST', '/auth/login', {
    email: contractorRows[0].email,
    password: 'ContractorPass123!',
  });
  const loginC2 = await api('POST', '/auth/login', {
    email: contractorRows[1].email,
    password: 'ContractorPass123!',
  });
  assert.equal(loginC1.status, 200);
  assert.equal(loginC2.status, 200);
  const c1Token = loginC1.json.token as string;
  const c2Token = loginC2.json.token as string;

  const createWoRes = await api(
    'POST',
    '/work-orders',
    {
      ticket_id: testTicketId,
      contractor_id: contractorRows[0].id,
      scope_of_work: 'Inspect valve under kitchen sink',
      scheduled_date: '2027-02-10',
      estimated_cost: 250,
    },
    adminToken
  );
  assert.equal(createWoRes.status, 201);
  const testWoId = createWoRes.json.id as number;

  const wrongContractorPatch = await api(
    'PATCH',
    `/work-orders/${testWoId}`,
    { status: 'In Progress' },
    c2Token
  );
  assert.equal(wrongContractorPatch.status, 403);

  const missingWoPatch = await api(
    'PATCH',
    '/work-orders/999999',
    { status: 'Completed' },
    adminToken
  );
  assert.equal(missingWoPatch.status, 404);

  // Concurrent double-completion on WorkOrder + parallel ticket priority update
  const [woDone1, woDone2, ticketPriorityUpdate] = await Promise.all([
    api(
      'PATCH',
      `/work-orders/${testWoId}`,
      { status: 'Completed', actual_cost: 240, completion_notes: 'Completed repair' },
      c1Token
    ),
    api(
      'PATCH',
      `/work-orders/${testWoId}`,
      { status: 'Completed', actual_cost: 240, completion_notes: 'Completed repair' },
      c1Token
    ),
    api(
      'PATCH',
      `/tickets/${testTicketId}`,
      { priority: 'Low' },
      adminToken
    ),
  ]);
  assert.equal(woDone1.status, 200);
  assert.equal(woDone2.status, 200);
  assert.equal(ticketPriorityUpdate.status, 200);

  const woAfter = await dbMod.asyncDb.get<{
    status: string;
    actual_cost: number;
    completed_at: string | null;
  }>('SELECT status, actual_cost, completed_at FROM "WorkOrder" WHERE id = ?', testWoId);
  assert.equal(woAfter?.status, 'Completed');
  assert.equal(Number(woAfter?.actual_cost), 240);
  assert.ok(woAfter?.completed_at);

  const ticketAfterWo = await dbMod.asyncDb.get<{ status: string; priority: string }>(
    'SELECT status, priority FROM "MaintenanceTicket" WHERE id = ?',
    testTicketId
  );
  assert.equal(ticketAfterWo?.status, 'Completed');
  assert.equal(ticketAfterWo?.priority, 'Low');

  const woCompletedHistory = await dbMod.asyncDb.all<{ id: number }>(
    `SELECT id FROM "TicketStatusHistory" WHERE ticket_id = ? AND to_status = 'Completed'`,
    testTicketId
  );
  assert.equal(
    woCompletedHistory.length,
    1,
    'Concurrent PATCH /work-orders/:id to Completed must record only one Completed transition'
  );

  // Run automation scheduler tick once cleanly
  const tickSummary = await autoMod.automationEngine.runAutomationCycle('manual');
  assert.ok(tickSummary && typeof tickSummary === 'object');
});

