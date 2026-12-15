import type { AuthUser } from '../auth.ts';
import { asyncDb } from '../db.ts';
import { forUpdateClause } from '../db-adapter.ts';
import type { DbExecutor } from './base.ts';

export async function findAuthUserById(
  userId: number,
  executor: DbExecutor = asyncDb
): Promise<AuthUser | null> {
  const row = await executor.get<AuthUser>(
    `SELECT u.id, u.role_id, r.name as role_name, u.email, u.full_name, u.phone, u.status, u.company_name, u.specialty
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE u.id = ?`,
    userId
  );
  return row ?? null;
}

export async function getUserAuthStatus(
  userId: number,
  executor: DbExecutor = asyncDb
): Promise<{ status: string; is_activated: number } | undefined> {
  return executor.get<{ status: string; is_activated: number }>(
    `SELECT status, CASE WHEN password_hash IS NOT NULL THEN 1 ELSE 0 END as is_activated
     FROM "User"
     WHERE id = ?`,
    userId
  );
}

export async function countActivatedAdmins(executor: DbExecutor = asyncDb): Promise<number> {
  const row = await executor.get<{ c: number }>(
    `SELECT COUNT(*) as c
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE r.name = 'Admin' AND u.password_hash IS NOT NULL`
  );
  return row?.c ?? 0;
}

export async function findFirstUnactivatedAdmin(
  executor: DbExecutor = asyncDb,
  options?: { forUpdate?: boolean }
): Promise<
  | {
      id: number;
      email: string;
      reset_token_hash: string | null;
      reset_token_expires_at: string | null;
    }
  | undefined
> {
  const lockSql = options?.forUpdate ? forUpdateClause(executor, 'u') : '';
  return executor.get(
    `SELECT u.id, u.email, u.reset_token_hash, u.reset_token_expires_at
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE r.name = 'Admin'
       AND u.status IN ('Active', 'Invited')
       AND u.password_hash IS NULL
     ORDER BY u.id ASC
     LIMIT 1${lockSql}`
  );
}

export async function setAdminBootstrapToken(
  adminId: number,
  tokenHash: string,
  expiresAt: string,
  executor: DbExecutor = asyncDb
): Promise<void> {
  await executor.run(
    `UPDATE "User"
     SET reset_token_hash = ?, reset_token_expires_at = ?
     WHERE id = ? AND password_hash IS NULL`,
    tokenHash,
    expiresAt,
    adminId
  );
}

export async function listActiveAdminIds(executor: DbExecutor = asyncDb): Promise<number[]> {
  const rows = await executor.all<{ id: number }>(
    `SELECT u.id
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE r.name = 'Admin' AND u.status = 'Active'
     ORDER BY u.id ASC`
  );
  return rows.map((r) => r.id);
}

export async function listActivatedAdminIds(executor: DbExecutor = asyncDb): Promise<number[]> {
  const rows = await executor.all<{ id: number }>(
    `SELECT u.id
     FROM "User" u
     JOIN "Role" r ON u.role_id = r.id
     WHERE r.name = 'Admin' AND u.status = 'Active' AND u.password_hash IS NOT NULL
     ORDER BY u.id ASC`
  );
  return rows.map((r) => r.id);
}

export async function resolvePropertyManagerOrAdminRecipients(
  propertyId: number,
  executor: DbExecutor = asyncDb
): Promise<{ recipientIds: number[]; usedAdminFallback: boolean }> {
  const manager = await executor.get<{ id: number }>(
    `SELECT u.id
     FROM "Property" p
     JOIN "User" u ON p.manager_id = u.id
     JOIN "Role" r ON u.role_id = r.id
     WHERE p.id = ?
       AND u.status = 'Active'
       AND r.name = 'Property Manager'
     LIMIT 1`,
    propertyId
  );

  if (manager) {
    return { recipientIds: [manager.id], usedAdminFallback: false };
  }

  const adminIds = await listActiveAdminIds(executor);
  return {
    recipientIds: adminIds,
    usedAdminFallback: true,
  };
}

export async function resolveEscalationStaffRecipients(
  propertyId: number,
  executor: DbExecutor = asyncDb
): Promise<number[]> {
  const ids = new Set<number>();

  const propStaff = await executor.get<{ owner_id: number; manager_id: number | null }>(
    `SELECT p.owner_id, p.manager_id
     FROM "Property" p
     WHERE p.id = ?`,
    propertyId
  );

  if (propStaff) {
    for (const candidateId of [propStaff.manager_id, propStaff.owner_id]) {
      if (!candidateId) continue;
      const activeUser = await executor.get<{ id: number }>(
        `SELECT id FROM "User" WHERE id = ? AND status = 'Active'`,
        candidateId
      );
      if (activeUser) ids.add(activeUser.id);
    }
  }

  const adminIds = await listActiveAdminIds(executor);
  for (const adminId of adminIds) {
    ids.add(adminId);
  }

  return Array.from(ids);
}
