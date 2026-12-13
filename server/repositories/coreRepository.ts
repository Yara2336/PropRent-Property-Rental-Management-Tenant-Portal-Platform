import { asyncDb, createNotification, logAudit } from '../db.ts';
import type { DbExecutor } from './base.ts';

export { createNotification, logAudit };

export async function hasAuditActionForEntity(
  action: string,
  entityType: string,
  entityId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  const row = await executor.get<{ found: number }>(
    `SELECT 1 AS found
     FROM "AuditEvent"
     WHERE action = ? AND entity_type = ? AND entity_id = ?
     LIMIT 1`,
    action,
    entityType,
    entityId
  );
  return Boolean(row);
}

export async function isReservationLinkedEnquiry(
  enquiryId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  return hasAuditActionForEntity(
    'PROVISIONAL_RESERVATION_CREATED',
    'ApplicantEnquiry',
    enquiryId,
    executor
  );
}

export async function hasTerminalReservationEvent(
  enquiryId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  const row = await executor.get<{ found: number }>(
    `SELECT 1 AS found
     FROM "AuditEvent"
     WHERE entity_type = 'ApplicantEnquiry'
       AND entity_id = ?
       AND action IN (
         'PROVISIONAL_RESERVATION_EXPIRED',
         'PROVISIONAL_RESERVATION_RELEASED',
         'PROVISIONAL_RESERVATION_CONVERTED',
         'PROVISIONAL_RESERVATION_CANCELLED'
       )
     LIMIT 1`,
    enquiryId
  );
  return Boolean(row);
}

export async function listNotificationsForUser(
  recipientId: number,
  executor: DbExecutor = asyncDb
): Promise<Record<string, unknown>[]> {
  return executor.all(
    `SELECT * FROM "Notification" WHERE recipient_id = ? ORDER BY created_at DESC, id DESC LIMIT 60`,
    recipientId
  );
}

export async function countUnreadNotificationsForUser(
  recipientId: number,
  executor: DbExecutor = asyncDb
): Promise<number> {
  const row = await executor.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM "Notification" WHERE recipient_id = ? AND is_read = 0`,
    recipientId
  );
  return row?.c ?? 0;
}

export async function markNotificationReadForUser(
  notificationId: number,
  recipientId: number,
  executor: DbExecutor = asyncDb
): Promise<boolean> {
  const notif = await executor.get<{ recipient_id: number }>(
    `SELECT recipient_id FROM "Notification" WHERE id = ?`,
    notificationId
  );
  if (!notif || notif.recipient_id !== recipientId) {
    return false;
  }
  await executor.run(`UPDATE "Notification" SET is_read = 1 WHERE id = ?`, notificationId);
  return true;
}

export async function markAllNotificationsReadForUser(
  recipientId: number,
  executor: DbExecutor = asyncDb
): Promise<void> {
  await executor.run(`UPDATE "Notification" SET is_read = 1 WHERE recipient_id = ?`, recipientId);
}

export async function listRecentAuditEvents(
  limit: number = 150,
  executor: DbExecutor = asyncDb
): Promise<Record<string, unknown>[]> {
  return executor.all(
    `SELECT ae.*, u.full_name as actor_name, u.email as actor_email
     FROM "AuditEvent" ae
     LEFT JOIN "User" u ON ae.actor_id = u.id
     ORDER BY ae.created_at DESC, ae.id DESC
     LIMIT ?`,
    limit
  );
}
