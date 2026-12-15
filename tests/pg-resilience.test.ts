import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import pg from 'pg';
import {
  buildPgPoolConfig,
  sanitizePgErrorMessage,
} from '../server/db.ts';
import {
  createPostgresAsyncDb,
  type PgClientLike,
  type PgPoolLike,
} from '../server/db-adapter.ts';

test('buildPgPoolConfig sets keepAlive, query_timeout, lifecycle limits, strips URL SSL params, and rejects prisma+postgres://', () => {
  assert.throws(
    () =>
      buildPgPoolConfig({
        DATABASE_URL: 'prisma+postgres://accelerate.prisma-data.net/?api_key=secret123',
      }),
    /prisma\+postgres:\/\//
  );

  assert.throws(
    () =>
      buildPgPoolConfig({
        DATABASE_URL: 'mysql://user:pass@localhost:3306/proprent',
      }),
    /Unsupported DATABASE_URL protocol/
  );

  const cfg = buildPgPoolConfig({
    DATABASE_URL:
      'postgresql://user:pass@db.prisma.io:5432/postgres?sslmode=require&ssl=true&application_name=proprent',
  });

  assert.equal(cfg.max, 10);
  assert.equal(cfg.idleTimeoutMillis, 10_000);
  assert.equal(cfg.connectionTimeoutMillis, 15_000);
  assert.equal(cfg.query_timeout, 25_000);
  assert.equal(cfg.keepAlive, true);
  assert.equal(cfg.keepAliveInitialDelayMillis, 10_000);
  assert.equal(cfg.maxLifetimeSeconds, 300);
  assert.equal(cfg.allowExitOnIdle, false);
  assert.equal(cfg.statement_timeout, undefined);
  assert.deepEqual(cfg.ssl, { rejectUnauthorized: true });
  assert.equal(cfg.connectionString?.includes('sslmode'), false);
  assert.equal(cfg.connectionString?.includes('ssl='), false);
  assert.equal(cfg.connectionString?.includes('application_name=proprent'), true);

  const noVerifyCfg = buildPgPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@db.prisma.io:5432/postgres?sslmode=no-verify',
    PG_STATEMENT_TIMEOUT_MS: '12000',
    PG_QUERY_TIMEOUT_MS: '15000',
    PG_CONNECTION_TIMEOUT_MS: '20000',
  });
  assert.deepEqual(noVerifyCfg.ssl, { rejectUnauthorized: false });
  assert.equal(noVerifyCfg.statement_timeout, 12_000);
  assert.equal(noVerifyCfg.query_timeout, 15_000);
  assert.equal(noVerifyCfg.connectionTimeoutMillis, 20_000);

  const redacted = sanitizePgErrorMessage(
    new Error(
      'Failed connecting to postgresql://admin:supersecret@db.prisma.io:5432/postgres with -----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----'
    )
  );
  assert.equal(redacted.includes('supersecret'), false);
  assert.equal(redacted.includes('ABC'), false);
  assert.ok(redacted.includes('postgresql://***REDACTED***'));
  assert.ok(redacted.includes('[REDACTED_PEM_BLOCK]'));
});

test('createPostgresAsyncDb discards timed-out or broken PoolClients without stalling on ROLLBACK', async () => {
  const executed: string[] = [];
  const releasedWith: Array<Error | boolean | undefined> = [];

  const mockPool: PgPoolLike = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
    async connect(): Promise<PgClientLike> {
      return {
        async query(sql: string) {
          executed.push(sql);
          if (sql.includes('SELECT 1')) {
            throw new Error('Query read timeout');
          }
          if (sql.includes('SELECT 2')) {
            throw new Error('normal domain error');
          }
          return { rows: [], rowCount: 0 };
        },
        release(err?: Error | boolean) {
          releasedWith.push(err);
        },
      };
    },
    async end() {
      return;
    },
  };

  const db = createPostgresAsyncDb(mockPool);

  // 1. Timeout inside transaction must NOT issue ROLLBACK and must release(err)
  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        await tx.get('SELECT 1');
      }),
    /Query read timeout/
  );
  assert.deepEqual(executed, ['BEGIN', 'SELECT 1']);
  assert.equal(releasedWith[0] instanceof Error, true);

  // 2. Normal application error inside transaction MUST issue ROLLBACK and release cleanly
  executed.length = 0;
  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        await tx.get('SELECT 2');
      }),
    /normal domain error/
  );
  assert.deepEqual(executed, ['BEGIN', 'SELECT 2', 'ROLLBACK']);
  assert.equal(releasedWith[1], undefined);
});

/**
 * Minimal PostgreSQL wire protocol v3 mock server over loopback TCP.
 * First N connections authenticate and then stall on queries (simulating dead/half-open sockets);
 * subsequent connections authenticate and answer `SELECT 1` cleanly.
 */
function buildReadyAuthPayload(): Buffer {
  // AuthenticationOk ('R', len=8, authType=0) + ReadyForQuery ('Z', len=5, 'I')
  return Buffer.from([
    0x52, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00,
    0x5a, 0x00, 0x00, 0x00, 0x05, 0x49,
  ]);
}

function buildSelectOneResponse(): Buffer {
  // RowDescription ('T') for 1 column "ok" (int4 oid=23)
  const colName = Buffer.from('ok\0', 'utf8');
  const rowDescLen = 4 + 2 + colName.length + 18;
  const rowDesc = Buffer.alloc(1 + rowDescLen);
  let o = 0;
  rowDesc[o++] = 0x54; // 'T'
  rowDesc.writeInt32BE(rowDescLen, o);
  o += 4;
  rowDesc.writeInt16BE(1, o);
  o += 2;
  colName.copy(rowDesc, o);
  o += colName.length;
  rowDesc.writeInt32BE(0, o);
  o += 4; // table oid
  rowDesc.writeInt16BE(0, o);
  o += 2; // col attr
  rowDesc.writeInt32BE(23, o);
  o += 4; // int4 oid
  rowDesc.writeInt16BE(4, o);
  o += 2; // type len
  rowDesc.writeInt32BE(-1, o);
  o += 4; // type mod
  rowDesc.writeInt16BE(0, o); // text format

  // DataRow ('D') with value "1"
  const val = Buffer.from('1', 'utf8');
  const dataRowLen = 4 + 2 + 4 + val.length;
  const dataRow = Buffer.alloc(1 + dataRowLen);
  o = 0;
  dataRow[o++] = 0x44; // 'D'
  dataRow.writeInt32BE(dataRowLen, o);
  o += 4;
  dataRow.writeInt16BE(1, o);
  o += 2;
  dataRow.writeInt32BE(val.length, o);
  o += 4;
  val.copy(dataRow, o);

  // CommandComplete ('C') "SELECT 1\0"
  const cmdTag = Buffer.from('SELECT 1\0', 'utf8');
  const cmdComplete = Buffer.alloc(1 + 4 + cmdTag.length);
  cmdComplete[0] = 0x43;
  cmdComplete.writeInt32BE(4 + cmdTag.length, 1);
  cmdTag.copy(cmdComplete, 5);

  // ReadyForQuery ('Z', len=5, 'I')
  const rfq = Buffer.from([0x5a, 0x00, 0x00, 0x00, 0x05, 0x49]);

  return Buffer.concat([rowDesc, dataRow, cmdComplete, rfq]);
}

test('pg.Pool with query_timeout evicts hung sockets and recovers without exhausting pool slots', async (t) => {
  let connectionSeq = 0;
  const sockets = new Set<net.Socket>();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    connectionSeq += 1;
    const shouldHangQueries = connectionSeq <= 2;
    let startupHandled = false;

    socket.on('data', (chunk) => {
      if (!startupHandled) {
        // Ignore SSLRequest if not sent; this test uses ssl=false
        startupHandled = true;
        socket.write(buildReadyAuthPayload());
        return;
      }

      // Check for Terminate ('X') message
      if (chunk[0] === 0x58) {
        socket.end();
        return;
      }

      if (shouldHangQueries) {
        // Simulate half-open dropped socket: never respond and never send FIN
        return;
      }

      socket.write(buildSelectOneResponse());
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as net.AddressInfo;

  const cfg = buildPgPoolConfig({
    DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${addr.port}/proprent?sslmode=disable`,
    PG_POOL_MAX: '2',
    PG_QUERY_TIMEOUT_MS: '120',
    PG_CONNECTION_TIMEOUT_MS: '1000',
    PG_IDLE_TIMEOUT_MS: '500',
  });
  const pool = new pg.Pool(cfg);
  pool.on('error', () => {
    // Expected when hung sockets are destroyed
  });

  t.after(async () => {
    await pool.end().catch(() => {});
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // Exhaust max=2 with hung queries concurrently
  const failed = await Promise.allSettled([pool.query('SELECT 1'), pool.query('SELECT 1')]);
  assert.equal(failed[0].status, 'rejected');
  assert.equal(failed[1].status, 'rejected');
  assert.match(String(failed[0].reason), /Query read timeout/);
  assert.match(String(failed[1].reason), /Query read timeout/);

  // Subsequent queries must acquire fresh healthy connections instead of throwing
  // "timeout exceeded when trying to connect"
  const recovered = await pool.query<{ ok: number }>('SELECT 1');
  assert.equal(Number(recovered.rows[0]?.ok), 1);
});
