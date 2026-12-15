import type { AsyncDatabase, DbExecutor, DbRunResult } from '../db-adapter.ts';

export type { AsyncDatabase, DbExecutor, DbRunResult };

export function sqlInPlaceholders(ids: number[]): string {
  return ids.length > 0 ? ids.map(() => '?').join(',') : 'NULL';
}
