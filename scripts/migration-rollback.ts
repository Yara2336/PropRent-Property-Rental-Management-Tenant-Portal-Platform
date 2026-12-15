import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  buildPgClientConfig,
  closePgClientSafely,
  quoteIdent,
  resolveCliPgEnv,
  sanitizeCliError,
  TABLES_IN_ORDER,
} from './migrate-shared.ts';

const { Client } = pg;

async function main(): Promise<void> {
  const confirmed = process.argv.slice(2).includes('--confirm-truncate-postgres');
  if (!confirmed) {
    throw new Error(
      'Refusing to truncate PostgreSQL tables without explicit --confirm-truncate-postgres flag.'
    );
  }

  const client = new Client(buildPgClientConfig(resolveCliPgEnv()));
  await client.connect();

  let primaryError = false;
  try {
    const existingRes = await client.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename = ANY($1::text[])`,
      [[...TABLES_IN_ORDER]]
    );
    const existingSet = new Set(existingRes.rows.map((r) => r.tablename));
    const existingInReverse = [...TABLES_IN_ORDER].reverse().filter((t) => existingSet.has(t));

    if (existingInReverse.length === 0) {
      console.log(
        JSON.stringify(
          { status: 'nothing_to_truncate', existingTables: 0 },
          null,
          2
        )
      );
      return;
    }

    await client.query('BEGIN');
    await client.query('SET LOCAL search_path TO public');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '60s'");

    const targetSql = existingInReverse.map((t) => `"public".${quoteIdent(t)}`).join(', ');
    await client.query(`TRUNCATE TABLE ${targetSql} RESTART IDENTITY`);

    await client.query('COMMIT');
    console.log(
      JSON.stringify(
        {
          status: 'postgres_tables_truncated',
          truncatedTables: existingInReverse.length,
          tables: existingInReverse,
          sqliteUntouched: true,
        },
        null,
        2
      )
    );
  } catch (err) {
    primaryError = true;
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection dropped
    }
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
    console.error('[PropRent Migration Rollback ERROR]', sanitizeCliError(err));
    process.exit(1);
  });
}
