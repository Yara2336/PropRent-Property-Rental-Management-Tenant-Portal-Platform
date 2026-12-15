import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from './sqlite-compat.ts';
import pg from 'pg';

export type DbDialect = 'sqlite' | 'postgres';

export interface DbRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbExecutor {
  readonly dialect: DbDialect;
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<DbRunResult>;
  insert(sql: string, ...params: unknown[]): Promise<DbRunResult>;
  exec(sql: string): Promise<void>;
}

export interface AsyncDatabase extends DbExecutor {
  transaction<T>(
    fn: (tx: DbExecutor) => Promise<T>,
    options?: { immediate?: boolean }
  ): Promise<T>;
  isInTransaction(): boolean;
  close(): Promise<void>;
}

export interface PgQueryResult<R = Record<string, unknown>> {
  rows: R[];
  rowCount: number | null;
}

export interface PgClientLike {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<PgQueryResult<R>>;
  release(err?: Error | boolean): void;
}

export interface PgPoolLike {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<PgQueryResult<R>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

let pgParsersConfigured = false;
export function configurePgTypeParsers(): void {
  if (pgParsersConfigured) return;
  pgParsersConfigured = true;
  if (pg?.types && typeof pg.types.setTypeParser === 'function') {
    // Parse PostgreSQL int8 (OID 20, e.g. COUNT(*)) as JS number for parity with SQLite.
    pg.types.setTypeParser(20, (val: string) => Number(val));
  }
}

const PG_SQL_CACHE_LIMIT = 2000;
const pgSqlTranslationCache = new Map<string, { text: string; paramCount: number }>();

function readDollarTag(sql: string, pos: number): string | null {
  if (sql[pos] !== '$') return null;
  if (sql[pos + 1] === '$') return '$$';
  const match = sql.slice(pos).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$/);
  return match ? match[0] : null;
}

function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
}

/**
 * Lexical state-machine translator converting bare SQLite `?` placeholders to
 * PostgreSQL `$1, $2, ...` while preserving string literals (`'...'`, `E'...'`),
 * double-quoted identifiers (`"..."`), single-line comments (`--`), nested block
 * comments (`/* ... * /`), and dollar-quoted blocks (`$$...$$`, `$tag$...$tag$`).
 */
export function translateSqlitePlaceholdersToPg(
  sql: string,
  expectedParamCount?: number
): { text: string; paramCount: number } {
  let cached = pgSqlTranslationCache.get(sql);
  if (!cached) {
    let out = '';
    let paramCount = 0;
    let i = 0;
    const len = sql.length;

    while (i < len) {
      const ch = sql[i];
      const next = sql[i + 1];

      // 1. Line comment: -- ...\n
      if (ch === '-' && next === '-') {
        const end = sql.indexOf('\n', i + 2);
        if (end === -1) {
          out += sql.slice(i);
          i = len;
        } else {
          out += sql.slice(i, end + 1);
          i = end + 1;
        }
        continue;
      }

      // 2. Nested block comment: /* ... /* ... */ ... */
      if (ch === '/' && next === '*') {
        let depth = 1;
        const start = i;
        i += 2;
        while (i < len && depth > 0) {
          if (sql[i] === '/' && sql[i + 1] === '*') {
            depth += 1;
            i += 2;
          } else if (sql[i] === '*' && sql[i + 1] === '/') {
            depth -= 1;
            i += 2;
          } else {
            i += 1;
          }
        }
        out += sql.slice(start, i);
        continue;
      }

      // 3. E'...' / e'...' PostgreSQL escaped string literal
      if ((ch === 'e' || ch === 'E') && next === "'" && !isIdentifierChar(sql[i - 1])) {
        const start = i;
        i += 2;
        while (i < len) {
          if (sql[i] === '\\') {
            i += 2;
            continue;
          }
          if (sql[i] === "'") {
            if (sql[i + 1] === "'") {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        out += sql.slice(start, i);
        continue;
      }

      // 4. Standard single-quoted string literal '...'
      if (ch === "'") {
        const start = i;
        i += 1;
        while (i < len) {
          if (sql[i] === "'") {
            if (sql[i + 1] === "'") {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        out += sql.slice(start, i);
        continue;
      }

      // 5. Double-quoted identifier "..."
      if (ch === '"') {
        const start = i;
        i += 1;
        while (i < len) {
          if (sql[i] === '"') {
            if (sql[i + 1] === '"') {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        out += sql.slice(start, i);
        continue;
      }

      // 6. Dollar-quoted string literal $$...$$ or $tag$...$tag$
      if (ch === '$') {
        const tag = readDollarTag(sql, i);
        if (tag) {
          const closeIdx = sql.indexOf(tag, i + tag.length);
          if (closeIdx === -1) {
            out += sql.slice(i);
            i = len;
          } else {
            const end = closeIdx + tag.length;
            out += sql.slice(i, end);
            i = end;
          }
          continue;
        }
      }

      // 7. Bare positional placeholder ?
      if (ch === '?') {
        paramCount += 1;
        out += `$${paramCount}`;
        i += 1;
        continue;
      }

      out += ch;
      i += 1;
    }

    cached = { text: out, paramCount };
    if (pgSqlTranslationCache.size >= PG_SQL_CACHE_LIMIT) {
      pgSqlTranslationCache.clear();
    }
    pgSqlTranslationCache.set(sql, cached);
  }

  if (expectedParamCount !== undefined && cached.paramCount !== expectedParamCount) {
    throw new Error(
      `[PropRent PG SQL] Parameter count mismatch: query has ${cached.paramCount} placeholder(s) but received ${expectedParamCount} argument(s).`
    );
  }

  return cached;
}

interface SqlToken {
  type: 'word' | 'symbol';
  value: string;
  start: number;
  end: number;
  parenDepth: number;
}

/**
 * Scans bare SQL tokens outside comments, strings, quoted identifiers, and dollar-quoted blocks.
 */
function scanTopLevelTokens(sql: string): { tokens: SqlToken[]; cleanedEnd: number } {
  const tokens: SqlToken[] = [];
  let i = 0;
  const len = sql.length;
  let parenDepth = 0;
  let lastMeaningfulEnd = 0;

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Block comment (nested)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      continue;
    }

    // E'...' string
    if ((ch === 'e' || ch === 'E') && next === "'" && !isIdentifierChar(sql[i - 1])) {
      i += 2;
      while (i < len) {
        if (sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      lastMeaningfulEnd = i;
      continue;
    }

    // '...' string
    if (ch === "'") {
      i += 1;
      while (i < len) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      lastMeaningfulEnd = i;
      continue;
    }

    // "..." quoted identifier
    if (ch === '"') {
      i += 1;
      while (i < len) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      lastMeaningfulEnd = i;
      continue;
    }

    // $tag$...$tag$
    if (ch === '$') {
      const tag = readDollarTag(sql, i);
      if (tag) {
        const closeIdx = sql.indexOf(tag, i + tag.length);
        i = closeIdx === -1 ? len : closeIdx + tag.length;
        lastMeaningfulEnd = i;
        continue;
      }
    }

    if (ch === '(') {
      parenDepth += 1;
      tokens.push({ type: 'symbol', value: '(', start: i, end: i + 1, parenDepth });
      i += 1;
      lastMeaningfulEnd = i;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'symbol', value: ')', start: i, end: i + 1, parenDepth });
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      lastMeaningfulEnd = i;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(sql[i])) {
        i += 1;
      }
      tokens.push({
        type: 'word',
        value: sql.slice(start, i).toUpperCase(),
        start,
        end: i,
        parenDepth,
      });
      lastMeaningfulEnd = i;
      continue;
    }

    tokens.push({ type: 'symbol', value: ch, start: i, end: i + 1, parenDepth });
    i += 1;
    lastMeaningfulEnd = i;
  }

  return { tokens, cleanedEnd: lastMeaningfulEnd };
}

export function assertIsInsertSql(sql: string): void {
  const { tokens } = scanTopLevelTokens(sql);
  const topLevelWords = tokens.filter((t) => t.type === 'word' && t.parenDepth === 0);
  const first = topLevelWords[0]?.value;
  if (first === 'INSERT') return;
  if (first === 'WITH' && topLevelWords.some((t) => t.value === 'INSERT')) return;
  throw new Error('[PropRent DB] insert() requires an INSERT statement.');
}

/**
 * Prepares an INSERT statement for PostgreSQL `insert()` by stripping trailing
 * comments/semicolons and appending `RETURNING id` only if no top-level
 * `RETURNING` clause already exists. Never invoked for `run()`.
 */
export function preparePgInsertReturningId(sql: string): string {
  assertIsInsertSql(sql);
  const { tokens, cleanedEnd } = scanTopLevelTokens(sql);

  let endPos = cleanedEnd;
  let lastTokenIdx = tokens.length - 1;
  while (lastTokenIdx >= 0 && tokens[lastTokenIdx].value === ';') {
    endPos = tokens[lastTokenIdx].start;
    lastTokenIdx -= 1;
  }

  const trimmedSql = sql.slice(0, endPos).trimEnd();
  const hasTopLevelReturning = tokens.some(
    (t, idx) =>
      idx <= lastTokenIdx &&
      t.type === 'word' &&
      t.parenDepth === 0 &&
      t.value === 'RETURNING'
  );

  return hasTopLevelReturning ? trimmedSql : `${trimmedSql} RETURNING id`;
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === '23505' || e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return true;
  }
  const msg = typeof e.message === 'string' ? e.message : '';
  return (
    msg.includes('UNIQUE constraint failed') ||
    msg.toLowerCase().includes('duplicate key value violates unique constraint')
  );
}

export function forUpdateClause(executor: DbExecutor, tableAlias?: string): string {
  if (executor.dialect !== 'postgres') return '';
  return tableAlias ? ` FOR UPDATE OF ${tableAlias}` : ' FOR UPDATE';
}

export async function acquirePgAdvisoryXactLock(
  executor: DbExecutor,
  lockKey: string
): Promise<void> {
  if (executor.dialect !== 'postgres') return;
  await executor.get('SELECT pg_advisory_xact_lock(hashtext(?))', lockKey);
}

/**
 * Wraps a synchronous SQLite `Database` instance in a Promise-based
 * `AsyncDatabase` interface with serialized transaction locking and
 * `AsyncLocalStorage` propagation.
 */
export function createSqliteAsyncDb(database: Database): AsyncDatabase {
  const txStorage = new AsyncLocalStorage<DbExecutor>();
  let queueTail: Promise<void> = Promise.resolve();
  let savepointCounter = 0;
  let closed = false;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queueTail.then(task, task);
    queueTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  const rawExecutor: DbExecutor = {
    dialect: 'sqlite',
    async get<T = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      return database.prepare(sql).get(...params) as T | undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      return database.prepare(sql).all(...params) as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const info = database.prepare(sql).run(...params);
      return {
        changes: info.changes,
        lastInsertRowid: info.changes > 0 ? Number(info.lastInsertRowid) : 0,
      };
    },
    async insert(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      assertIsInsertSql(sql);
      const info = database.prepare(sql).run(...params);
      return {
        changes: info.changes,
        lastInsertRowid: info.changes > 0 ? Number(info.lastInsertRowid) : 0,
      };
    },
    async exec(sql: string): Promise<void> {
      database.exec(sql);
    },
  };

  function getActiveExecutor(): DbExecutor | undefined {
    return txStorage.getStore();
  }

  return {
    dialect: 'sqlite',

    isInTransaction(): boolean {
      return getActiveExecutor() !== undefined;
    },

    async get<T = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        return activeTx.get<T>(sql, ...params);
      }
      return enqueue(() => rawExecutor.get<T>(sql, ...params));
    },

    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        return activeTx.all<T>(sql, ...params);
      }
      return enqueue(() => rawExecutor.all<T>(sql, ...params));
    },

    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        return activeTx.run(sql, ...params);
      }
      return enqueue(() => rawExecutor.run(sql, ...params));
    },

    async insert(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        return activeTx.insert(sql, ...params);
      }
      return enqueue(() => rawExecutor.insert(sql, ...params));
    },

    async exec(sql: string): Promise<void> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        return activeTx.exec(sql);
      }
      return enqueue(() => rawExecutor.exec(sql));
    },

    async transaction<T>(
      fn: (tx: DbExecutor) => Promise<T>,
      options?: { immediate?: boolean }
    ): Promise<T> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        const spName = `proprent_sp_${++savepointCounter}`;
        await activeTx.exec(`SAVEPOINT ${spName}`);
        try {
          const result = await fn(activeTx);
          await activeTx.exec(`RELEASE SAVEPOINT ${spName}`);
          return result;
        } catch (err) {
          try {
            await activeTx.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await activeTx.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Ignore rollback errors if outer transaction already aborted
          }
          throw err;
        }
      }

      return enqueue(async () => {
        const beginSql = options?.immediate ? 'BEGIN IMMEDIATE' : 'BEGIN';
        database.exec(beginSql);
        try {
          const result = await txStorage.run(rawExecutor, () => fn(rawExecutor));
          if (database.inTransaction) {
            database.exec('COMMIT');
          }
          return result;
        } catch (err) {
          if (database.inTransaction) {
            try {
              database.exec('ROLLBACK');
            } catch {
              // Ignore rollback failure if SQLite already rolled back
            }
          }
          throw err;
        }
      });
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await enqueue(async () => {
        if (database.open) {
          database.close();
        }
      });
    },
  };
}

function createPgExecutor(
  runner: Pick<PgPoolLike, 'query'> | Pick<PgClientLike, 'query'>
): DbExecutor {
  return {
    dialect: 'postgres',

    async get<T = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      const { text } = translateSqlitePlaceholdersToPg(sql, params.length);
      const res = await runner.query<T>(text, params);
      return res.rows[0];
    },

    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const { text } = translateSqlitePlaceholdersToPg(sql, params.length);
      const res = await runner.query<T>(text, params);
      return res.rows;
    },

    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const { text } = translateSqlitePlaceholdersToPg(sql, params.length);
      const res = await runner.query(text, params);
      return {
        changes: res.rowCount ?? 0,
        lastInsertRowid: 0,
      };
    },

    async insert(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const insertSql = preparePgInsertReturningId(sql);
      const { text } = translateSqlitePlaceholdersToPg(insertSql, params.length);
      const res = await runner.query<{ id?: unknown }>(text, params);
      const changes = res.rowCount ?? 0;
      const lastRow = res.rows && res.rows.length > 0 ? res.rows[res.rows.length - 1] : undefined;
      const rawId =
        changes > 0 && lastRow && typeof lastRow === 'object' ? lastRow.id : undefined;
      return {
        changes,
        lastInsertRowid: rawId !== undefined && rawId !== null ? Number(rawId) : 0,
      };
    },

    async exec(sql: string): Promise<void> {
      await runner.query(sql);
    },
  };
}

function isPgConnectionOrTimeoutError(err: unknown, client?: PgClientLike): boolean {
  if (client) {
    const internals = client as PgClientLike & { _queryable?: boolean; _ending?: boolean };
    if (internals._queryable === false || internals._ending === true) {
      return true;
    }
  }
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'ECONNREFUSED' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code.startsWith('08')
  ) {
    return true;
  }
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    msg.includes('query read timeout') ||
    msg.includes('connection terminated') ||
    msg.includes('timeout expired') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('socket hang up')
  );
}

/**
 * Wraps a `pg.Pool` (or compatible `PgPoolLike`) in `AsyncDatabase` with per-transaction
 * `PoolClient` checkout, `AsyncLocalStorage` propagation, nested `SAVEPOINT`s, and
 * safe `?` -> `$1..$N` lexical translation.
 */
export function createPostgresAsyncDb(pool: PgPoolLike): AsyncDatabase {
  configurePgTypeParsers();
  const txStorage = new AsyncLocalStorage<DbExecutor>();
  const poolExecutor = createPgExecutor(pool);
  let savepointCounter = 0;
  let closed = false;

  function getActiveExecutor(): DbExecutor | undefined {
    return txStorage.getStore();
  }

  return {
    dialect: 'postgres',

    isInTransaction(): boolean {
      return getActiveExecutor() !== undefined;
    },

    async get<T = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      const activeTx = getActiveExecutor();
      return (activeTx ?? poolExecutor).get<T>(sql, ...params);
    },

    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const activeTx = getActiveExecutor();
      return (activeTx ?? poolExecutor).all<T>(sql, ...params);
    },

    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const activeTx = getActiveExecutor();
      return (activeTx ?? poolExecutor).run(sql, ...params);
    },

    async insert(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const activeTx = getActiveExecutor();
      return (activeTx ?? poolExecutor).insert(sql, ...params);
    },

    async exec(sql: string): Promise<void> {
      const activeTx = getActiveExecutor();
      return (activeTx ?? poolExecutor).exec(sql);
    },

    async transaction<T>(
      fn: (tx: DbExecutor) => Promise<T>,
      _options?: { immediate?: boolean }
    ): Promise<T> {
      const activeTx = getActiveExecutor();
      if (activeTx) {
        const spName = `proprent_sp_${++savepointCounter}`;
        await activeTx.exec(`SAVEPOINT ${spName}`);
        try {
          const result = await fn(activeTx);
          await activeTx.exec(`RELEASE SAVEPOINT ${spName}`);
          return result;
        } catch (err) {
          if (!isPgConnectionOrTimeoutError(err)) {
            try {
              await activeTx.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
              await activeTx.exec(`RELEASE SAVEPOINT ${spName}`);
            } catch {
              // Ignore rollback errors if outer transaction already aborted
            }
          }
          throw err;
        }
      }

      const client = await pool.connect();
      const clientExecutor = createPgExecutor(client);
      let releaseErr: Error | boolean | undefined;
      try {
        await client.query('BEGIN');
        const result = await txStorage.run(clientExecutor, () => fn(clientExecutor));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        if (isPgConnectionOrTimeoutError(err, client)) {
          // Do not issue ROLLBACK on a timed-out or broken socket; discard the client immediately.
          releaseErr = err instanceof Error ? err : true;
        } else {
          try {
            await client.query('ROLLBACK');
          } catch (rbErr) {
            releaseErr = rbErr instanceof Error ? rbErr : true;
          }
        }
        throw err;
      } finally {
        client.release(releaseErr);
      }
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await pool.end();
    },
  };
}
