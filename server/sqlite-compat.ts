/**
 * Local drop-in replacement for the `better-sqlite3` API this repository uses,
 * built on Node's built-in `node:sqlite` module (Node >= 22.5, Bun >= 1.1.44).
 *
 * `better-sqlite3` is a native addon whose install script compiles C code with
 * node-gyp, which is not available on Prisma Compute. `node:sqlite` ships with
 * the runtime, so nothing has to be compiled or downloaded.
 *
 * Only the surface actually used by this repository is implemented:
 * - new Database(path, { readonly, fileMustExist })
 * - prepare().get/.all/.run, exec
 * - pragma(source) returning its rows
 * - backup(destinationPath) (implemented with SQLite's `VACUUM INTO`)
 * - open / inTransaction getters and close()
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface SqliteRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface SqliteStatementLike {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): SqliteRunResult;
}

export interface SqliteDatabaseOptions {
  readonly?: boolean;
  fileMustExist?: boolean;
}

export interface SqliteBackupMetadata {
  totalPages: number;
  remainingPages: number;
  pageIndex: number;
  pageCount: number;
}

export class Database {
  private readonly sync: DatabaseSync;

  constructor(path: string, options: SqliteDatabaseOptions = {}) {
    const readonly = options.readonly === true && path !== ':memory:';
    if (options.fileMustExist && !fs.existsSync(path)) {
      throw new Error(`database "${path}" does not exist`);
    }
    this.sync = new DatabaseSync(path, {
      readOnly: readonly,
      // better-sqlite3 leaves foreign keys off unless enabled by pragma.
      enableForeignKeyConstraints: false,
    });
    // better-sqlite3 defaults to a 5s busy timeout.
    this.sync.exec('PRAGMA busy_timeout = 5000');
  }

  get open(): boolean {
    return this.sync.isOpen;
  }

  get inTransaction(): boolean {
    return this.sync.isTransaction;
  }

  exec(sql: string): void {
    this.sync.exec(sql);
  }

  prepare(sql: string): SqliteStatementLike {
    const stmt = this.sync.prepare(sql);
    const paramsOf = (params: unknown[]) => params as Parameters<typeof stmt.get>;
    return {
      get: (...params: unknown[]) => stmt.get(...paramsOf(params)),
      all: (...params: unknown[]) => stmt.all(...paramsOf(params)),
      run: (...params: unknown[]) => {
        const info = stmt.run(...paramsOf(params));
        return {
          changes: Number(info.changes),
          lastInsertRowid: Number(info.lastInsertRowid),
        };
      },
    };
  }

  pragma(source: string): unknown[] {
    return this.sync.prepare(`PRAGMA ${source}`).all();
  }

  /**
   * Mirrors better-sqlite3's `backup()` by writing a consistent snapshot with
   * SQLite's `VACUUM INTO`, which only reads the source database and is safe
   * on read-only connections. The destination file is overwritten, like
   * better-sqlite3 does.
   */
  async backup(destinationPath: string): Promise<SqliteBackupMetadata> {
    if (fs.existsSync(destinationPath)) {
      fs.rmSync(destinationPath, { force: true });
    }
    const target = destinationPath.replace(/'/g, "''");
    this.sync.exec(`VACUUM INTO '${target}'`);
    const pageRow = this.sync.prepare('PRAGMA page_count').get() as
      | { page_count?: number }
      | undefined;
    const pageCount = Number(pageRow?.page_count ?? 0);
    return { totalPages: pageCount, remainingPages: 0, pageIndex: pageCount, pageCount };
  }

  close(): void {
    if (this.sync.isOpen) {
      this.sync.close();
    }
  }
}

export default Database;
