import type { AuthUser } from './auth.ts';
import { asyncDb } from './db.ts';
import type { DbExecutor } from './db-adapter.ts';
import { canUserAccessThread } from './repositories/communicationRepository.ts';

export async function getAccessiblePropertyIds(
  user: AuthUser,
  executor: DbExecutor = asyncDb
): Promise<number[]> {
  switch (user.role_name) {
    case 'Admin':
      return (await executor.all<{ id: number }>('SELECT id FROM "Property"')).map((r) => r.id);
    case 'Property Owner':
      return (
        await executor.all<{ id: number }>('SELECT id FROM "Property" WHERE owner_id = ?', user.id)
      ).map((r) => r.id);
    case 'Property Manager':
      return (
        await executor.all<{ id: number }>('SELECT id FROM "Property" WHERE manager_id = ?', user.id)
      ).map((r) => r.id);
    case 'Tenant':
      return (
        await executor.all<{ id: number }>(
          `SELECT DISTINCT u.property_id as id
           FROM "Lease" l
           JOIN "Unit" u ON l.unit_id = u.id
           WHERE l.tenant_id = ?`,
          user.id
        )
      ).map((r) => r.id);
    case 'Contractor':
      return (
        await executor.all<{ id: number }>(
          `SELECT DISTINCT u.property_id as id
           FROM "WorkOrder" w
           JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
           JOIN "Unit" u ON mt.unit_id = u.id
           WHERE w.contractor_id = ?`,
          user.id
        )
      ).map((r) => r.id);
  }
}

export async function canAccessProperty(
  user: AuthUser,
  propertyId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  const ids = await getAccessiblePropertyIds(user, executor);
  return ids.includes(propertyId);
}

export async function canManageProperty(
  user: AuthUser,
  propertyId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const prop = await executor.get<{ owner_id: number; manager_id: number | null }>(
    'SELECT owner_id, manager_id FROM "Property" WHERE id = ?',
    propertyId
  );
  if (!prop) return false;
  if (user.role_name === 'Property Owner') return prop.owner_id === user.id;
  if (user.role_name === 'Property Manager') return prop.manager_id === user.id;
  return false;
}

export async function canAccessUnit(
  user: AuthUser,
  unitId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const unit = await executor.get<{ property_id: number }>(
    'SELECT property_id FROM "Unit" WHERE id = ?',
    unitId
  );
  if (!unit) return false;
  if (user.role_name === 'Property Owner' || user.role_name === 'Property Manager') {
    return canManageProperty(user, unit.property_id, executor);
  }
  if (user.role_name === 'Tenant') {
    const lease = await executor.get<{ id: number }>(
      'SELECT id FROM "Lease" WHERE unit_id = ? AND tenant_id = ? LIMIT 1',
      unitId,
      user.id
    );
    return Boolean(lease);
  }
  if (user.role_name === 'Contractor') {
    const wo = await executor.get<{ id: number }>(
      `SELECT w.id
       FROM "WorkOrder" w
       JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
       WHERE mt.unit_id = ? AND w.contractor_id = ?
       LIMIT 1`,
      unitId,
      user.id
    );
    return Boolean(wo);
  }
  return false;
}

export async function canAccessLease(
  user: AuthUser,
  leaseId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const lease = await executor.get<{
    tenant_id: number;
    owner_id: number;
    manager_id: number | null;
  }>(
    `SELECT l.tenant_id, p.owner_id, p.manager_id
     FROM "Lease" l
     JOIN "Unit" u ON l.unit_id = u.id
     JOIN "Property" p ON u.property_id = p.id
     WHERE l.id = ?`,
    leaseId
  );
  if (!lease) return false;
  if (user.role_name === 'Tenant') return lease.tenant_id === user.id;
  if (user.role_name === 'Property Owner') return lease.owner_id === user.id;
  if (user.role_name === 'Property Manager') return lease.manager_id === user.id;
  return false;
}

export async function canAccessInvoice(
  user: AuthUser,
  invoiceId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const row = await executor.get<{
    tenant_id: number;
    owner_id: number;
    manager_id: number | null;
  }>(
    `SELECT l.tenant_id, p.owner_id, p.manager_id
     FROM "Invoice" i
     JOIN "Lease" l ON i.lease_id = l.id
     JOIN "Unit" u ON l.unit_id = u.id
     JOIN "Property" p ON u.property_id = p.id
     WHERE i.id = ?`,
    invoiceId
  );
  if (!row) return false;
  if (user.role_name === 'Tenant') return row.tenant_id === user.id;
  if (user.role_name === 'Property Owner') return row.owner_id === user.id;
  if (user.role_name === 'Property Manager') return row.manager_id === user.id;
  return false;
}

export async function canAccessTicket(
  user: AuthUser,
  ticketId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const row = await executor.get<{
    tenant_id: number;
    owner_id: number;
    manager_id: number | null;
  }>(
    `SELECT mt.tenant_id, p.owner_id, p.manager_id
     FROM "MaintenanceTicket" mt
     JOIN "Unit" u ON mt.unit_id = u.id
     JOIN "Property" p ON u.property_id = p.id
     WHERE mt.id = ?`,
    ticketId
  );
  if (!row) return false;
  if (user.role_name === 'Tenant') return row.tenant_id === user.id;
  if (user.role_name === 'Property Owner') return row.owner_id === user.id;
  if (user.role_name === 'Property Manager') return row.manager_id === user.id;
  if (user.role_name === 'Contractor') {
    const wo = await executor.get<{ id: number }>(
      'SELECT id FROM "WorkOrder" WHERE ticket_id = ? AND contractor_id = ? LIMIT 1',
      ticketId,
      user.id
    );
    return Boolean(wo);
  }
  return false;
}

export async function canAccessWorkOrder(
  user: AuthUser,
  workOrderId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;
  const row = await executor.get<{
    contractor_id: number;
    tenant_id: number;
    owner_id: number;
    manager_id: number | null;
  }>(
    `SELECT w.contractor_id, mt.tenant_id, p.owner_id, p.manager_id
     FROM "WorkOrder" w
     JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
     JOIN "Unit" u ON mt.unit_id = u.id
     JOIN "Property" p ON u.property_id = p.id
     WHERE w.id = ?`,
    workOrderId
  );
  if (!row) return false;
  if (user.role_name === 'Contractor') return row.contractor_id === user.id;
  if (user.role_name === 'Property Owner') return row.owner_id === user.id;
  if (user.role_name === 'Property Manager') return row.manager_id === user.id;
  if (user.role_name === 'Tenant') return row.tenant_id === user.id;
  return false;
}

export async function canAccessThread(
  user: AuthUser,
  threadId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  return canUserAccessThread(user, threadId, executor);
}
