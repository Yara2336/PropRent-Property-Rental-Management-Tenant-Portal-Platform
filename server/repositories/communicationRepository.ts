import type { AuthUser } from '../auth.ts';
import { asyncDb } from '../db.ts';
import { canManageProperty } from '../rbac.ts';
import { nowUtcSql } from '../time.ts';
import type { DbExecutor } from './base.ts';

export async function canUserAccessThread(
  user: AuthUser,
  threadId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  if (user.role_name === 'Admin') return true;

  const thread = await executor.get<{
    id: number;
    property_id: number | null;
    created_by: number;
    related_entity_type: string;
    related_entity_id: number | null;
  }>(
    `SELECT id, property_id, created_by, related_entity_type, related_entity_id
     FROM "MessageThread"
     WHERE id = ?`,
    threadId
  );

  if (!thread) return false;
  if (thread.created_by === user.id) return true;

  const isParticipant = await executor.get<{ found: number }>(
    `SELECT 1 AS found FROM "Message" WHERE thread_id = ? AND sender_id = ? LIMIT 1`,
    threadId,
    user.id
  );
  if (isParticipant) return true;

  if (user.role_name === 'Property Owner' || user.role_name === 'Property Manager') {
    if (thread.property_id && (await canManageProperty(user, thread.property_id, executor))) {
      return true;
    }
    return false;
  }

  // Strict tenant-to-manager isolation:
  // Tenants may ONLY access threads they created, participated in, or that directly reference
  // one of their own leases, maintenance tickets, or invoices—never other tenants' threads
  // on the same property.
  if (user.role_name === 'Tenant') {
    if (thread.related_entity_type === 'Lease' && thread.related_entity_id) {
      const match = await executor.get<{ found: number }>(
        `SELECT 1 AS found FROM "Lease" WHERE id = ? AND tenant_id = ? LIMIT 1`,
        thread.related_entity_id,
        user.id
      );
      return Boolean(match);
    }
    if (thread.related_entity_type === 'MaintenanceTicket' && thread.related_entity_id) {
      const match = await executor.get<{ found: number }>(
        `SELECT 1 AS found FROM "MaintenanceTicket" WHERE id = ? AND tenant_id = ? LIMIT 1`,
        thread.related_entity_id,
        user.id
      );
      return Boolean(match);
    }
    if (thread.related_entity_type === 'Invoice' && thread.related_entity_id) {
      const match = await executor.get<{ found: number }>(
        `SELECT 1 AS found
         FROM "Invoice" i
         JOIN "Lease" l ON i.lease_id = l.id
         WHERE i.id = ? AND l.tenant_id = ?
         LIMIT 1`,
        thread.related_entity_id,
        user.id
      );
      return Boolean(match);
    }
    return false;
  }

  // Strict contractor isolation:
  // Contractors only see threads they created, participated in, or linked to their work orders/tickets.
  if (user.role_name === 'Contractor') {
    if (thread.related_entity_type === 'WorkOrder' && thread.related_entity_id) {
      const match = await executor.get<{ found: number }>(
        `SELECT 1 AS found FROM "WorkOrder" WHERE id = ? AND contractor_id = ? LIMIT 1`,
        thread.related_entity_id,
        user.id
      );
      return Boolean(match);
    }
    if (thread.related_entity_type === 'MaintenanceTicket' && thread.related_entity_id) {
      const match = await executor.get<{ found: number }>(
        `SELECT 1 AS found FROM "WorkOrder" WHERE ticket_id = ? AND contractor_id = ? LIMIT 1`,
        thread.related_entity_id,
        user.id
      );
      return Boolean(match);
    }
    return false;
  }

  return false;
}

export async function listThreadsForUser(
  user: AuthUser,
  executor: DbExecutor = asyncDb
): Promise<Record<string, unknown>[]> {
  if (user.role_name === 'Admin') {
    return executor.all(
      `SELECT mt.*, p.name as property_name, cr.full_name as creator_name,
              (SELECT COUNT(*) FROM "Message" m WHERE m.thread_id = mt.id) as message_count,
              (SELECT m.body FROM "Message" m WHERE m.thread_id = mt.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) as last_message
       FROM "MessageThread" mt
       LEFT JOIN "Property" p ON mt.property_id = p.id
       JOIN "User" cr ON mt.created_by = cr.id
       ORDER BY mt.updated_at DESC`
    );
  }

  if (user.role_name === 'Property Owner') {
    return executor.all(
      `SELECT mt.*, p.name as property_name, cr.full_name as creator_name,
              (SELECT COUNT(*) FROM "Message" m WHERE m.thread_id = mt.id) as message_count,
              (SELECT m.body FROM "Message" m WHERE m.thread_id = mt.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) as last_message
       FROM "MessageThread" mt
       LEFT JOIN "Property" p ON mt.property_id = p.id
       JOIN "User" cr ON mt.created_by = cr.id
       WHERE mt.created_by = ?
          OR p.owner_id = ?
          OR EXISTS (SELECT 1 FROM "Message" m WHERE m.thread_id = mt.id AND m.sender_id = ?)
       ORDER BY mt.updated_at DESC`,
      user.id,
      user.id,
      user.id
    );
  }

  if (user.role_name === 'Property Manager') {
    return executor.all(
      `SELECT mt.*, p.name as property_name, cr.full_name as creator_name,
              (SELECT COUNT(*) FROM "Message" m WHERE m.thread_id = mt.id) as message_count,
              (SELECT m.body FROM "Message" m WHERE m.thread_id = mt.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) as last_message
       FROM "MessageThread" mt
       LEFT JOIN "Property" p ON mt.property_id = p.id
       JOIN "User" cr ON mt.created_by = cr.id
       WHERE mt.created_by = ?
          OR p.manager_id = ?
          OR EXISTS (SELECT 1 FROM "Message" m WHERE m.thread_id = mt.id AND m.sender_id = ?)
       ORDER BY mt.updated_at DESC`,
      user.id,
      user.id,
      user.id
    );
  }

  if (user.role_name === 'Tenant') {
    return executor.all(
      `SELECT mt.*, p.name as property_name, cr.full_name as creator_name,
              (SELECT COUNT(*) FROM "Message" m WHERE m.thread_id = mt.id) as message_count,
              (SELECT m.body FROM "Message" m WHERE m.thread_id = mt.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) as last_message
       FROM "MessageThread" mt
       LEFT JOIN "Property" p ON mt.property_id = p.id
       JOIN "User" cr ON mt.created_by = cr.id
       WHERE mt.created_by = ?
          OR EXISTS (SELECT 1 FROM "Message" m WHERE m.thread_id = mt.id AND m.sender_id = ?)
          OR (mt.related_entity_type = 'Lease' AND EXISTS (
                SELECT 1 FROM "Lease" l WHERE l.id = mt.related_entity_id AND l.tenant_id = ?
             ))
          OR (mt.related_entity_type = 'MaintenanceTicket' AND EXISTS (
                SELECT 1 FROM "MaintenanceTicket" t WHERE t.id = mt.related_entity_id AND t.tenant_id = ?
             ))
          OR (mt.related_entity_type = 'Invoice' AND EXISTS (
                SELECT 1 FROM "Invoice" i JOIN "Lease" l ON i.lease_id = l.id
                WHERE i.id = mt.related_entity_id AND l.tenant_id = ?
             ))
       ORDER BY mt.updated_at DESC`,
      user.id,
      user.id,
      user.id,
      user.id,
      user.id
    );
  }

  // Contractor
  return executor.all(
    `SELECT mt.*, p.name as property_name, cr.full_name as creator_name,
            (SELECT COUNT(*) FROM "Message" m WHERE m.thread_id = mt.id) as message_count,
            (SELECT m.body FROM "Message" m WHERE m.thread_id = mt.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) as last_message
     FROM "MessageThread" mt
     LEFT JOIN "Property" p ON mt.property_id = p.id
     JOIN "User" cr ON mt.created_by = cr.id
     WHERE mt.created_by = ?
        OR EXISTS (SELECT 1 FROM "Message" m WHERE m.thread_id = mt.id AND m.sender_id = ?)
        OR (mt.related_entity_type = 'WorkOrder' AND EXISTS (
              SELECT 1 FROM "WorkOrder" w WHERE w.id = mt.related_entity_id AND w.contractor_id = ?
           ))
        OR (mt.related_entity_type = 'MaintenanceTicket' AND EXISTS (
              SELECT 1 FROM "WorkOrder" w WHERE w.ticket_id = mt.related_entity_id AND w.contractor_id = ?
           ))
     ORDER BY mt.updated_at DESC`,
    user.id,
    user.id,
    user.id,
    user.id
  );
}

export async function getThreadDetail(
  threadId: number,
  executor: DbExecutor = asyncDb
): Promise<{
  thread: Record<string, unknown> | undefined;
  messages: Record<string, unknown>[];
}> {
  const thread = await executor.get<Record<string, unknown>>(
    `SELECT mt.*, p.name as property_name, cr.full_name as creator_name
     FROM "MessageThread" mt
     LEFT JOIN "Property" p ON mt.property_id = p.id
     JOIN "User" cr ON mt.created_by = cr.id
     WHERE mt.id = ?`,
    threadId
  );

  if (!thread) {
    return { thread: undefined, messages: [] };
  }

  const messages = await executor.all<Record<string, unknown>>(
    `SELECT m.*, u.full_name as sender_name, r.name as sender_role
     FROM "Message" m
     JOIN "User" u ON m.sender_id = u.id
     JOIN "Role" r ON u.role_id = r.id
     WHERE m.thread_id = ?
     ORDER BY m.created_at ASC, m.id ASC`,
    threadId
  );

  return { thread, messages };
}

export async function updateThreadStatus(
  threadId: number,
  status: 'Open' | 'Resolved',
  executor: DbExecutor = asyncDb
): Promise<void> {
  await executor.run(
    `UPDATE "MessageThread" SET status = ?, updated_at = ? WHERE id = ?`,
    status,
    nowUtcSql(),
    threadId
  );
}
