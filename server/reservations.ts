import { asyncDb } from './db.ts';
import { forUpdateClause, type AsyncDatabase, type DbExecutor } from './db-adapter.ts';
import {
  createNotification,
  hasAuditActionForEntity,
  hasTerminalReservationEvent as repoHasTerminalReservationEvent,
  isReservationLinkedEnquiry as repoIsReservationLinkedEnquiry,
  logAudit,
} from './repositories/coreRepository.ts';
import {
  resolveEscalationStaffRecipients as repoResolveEscalationStaffRecipients,
  resolvePropertyManagerOrAdminRecipients as repoResolvePropertyManagerOrAdminRecipients,
} from './repositories/userRepository.ts';
import { nowUtcIso, nowUtcSql, parseUtcTimestampMs } from './time.ts';

export const RESERVATION_HOLD_HOURS = 48;
export const RESERVATION_WARNING_HOURS = 24;

export const TERMINAL_RESERVATION_ACTIONS = [
  'PROVISIONAL_RESERVATION_EXPIRED',
  'PROVISIONAL_RESERVATION_RELEASED',
  'PROVISIONAL_RESERVATION_CONVERTED',
  'PROVISIONAL_RESERVATION_CANCELLED',
] as const;

export const BLOCKING_LEASE_STATUSES = ['Active', 'Expiring Soon', 'Pending Signature'] as const;

export class ReservationError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'ReservationError';
    this.statusCode = statusCode;
  }
}

export function safeParseJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function isReservationLinkedEnquiry(
  executor: DbExecutor,
  enquiryId: number
): Promise<boolean> {
  return repoIsReservationLinkedEnquiry(enquiryId, executor);
}

export async function hasTerminalReservationEvent(
  executor: DbExecutor,
  enquiryId: number
): Promise<boolean> {
  return repoHasTerminalReservationEvent(enquiryId, executor);
}

export async function getActiveReservationsForUnit(
  executor: DbExecutor,
  unitId: number,
  options?: { excludeEnquiryId?: number }
): Promise<Array<{ id: number; status: string; applicant_name: string; applicant_email: string }>> {
  const rows = await executor.all<{
    id: number;
    status: string;
    applicant_name: string;
    applicant_email: string;
  }>(
    `SELECT ae.id, ae.status, ae.applicant_name, ae.applicant_email
     FROM "ApplicantEnquiry" ae
     WHERE ae.unit_id = ?
       AND ae.status NOT IN ('Rejected', 'Converted')
       AND EXISTS (
         SELECT 1 FROM "AuditEvent" c
         WHERE c.action = 'PROVISIONAL_RESERVATION_CREATED'
           AND c.entity_type = 'ApplicantEnquiry'
           AND c.entity_id = ae.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM "AuditEvent" t
         WHERE t.entity_type = 'ApplicantEnquiry'
           AND t.entity_id = ae.id
           AND t.action IN (
             'PROVISIONAL_RESERVATION_EXPIRED',
             'PROVISIONAL_RESERVATION_RELEASED',
             'PROVISIONAL_RESERVATION_CONVERTED',
             'PROVISIONAL_RESERVATION_CANCELLED'
           )
       )
     ORDER BY ae.id ASC`,
    unitId
  );

  if (options?.excludeEnquiryId !== undefined) {
    return rows.filter((r) => r.id !== options.excludeEnquiryId);
  }
  return rows;
}

export interface UnitVacancySafetyResult {
  canBecomeVacant: boolean;
  blockingLeases: Array<{ id: number; lease_number: string; status: string }>;
  activeReservations: Array<{
    id: number;
    status: string;
    applicant_name: string;
    applicant_email: string;
  }>;
  hasActiveOccupancyLease: boolean;
  hasPendingSignatureLease: boolean;
  targetFallbackStatus: 'Occupied' | 'Reserved' | 'Vacant';
}

export async function canUnitSafelyBecomeVacant(
  executor: DbExecutor,
  unitId: number,
  options?: { excludeLeaseId?: number; excludeEnquiryId?: number }
): Promise<UnitVacancySafetyResult> {
  const leaseRows = await executor.all<{ id: number; lease_number: string; status: string }>(
    `SELECT id, lease_number, status
     FROM "Lease"
     WHERE unit_id = ?
       AND status IN ('Active', 'Expiring Soon', 'Pending Signature')
     ORDER BY id ASC`,
    unitId
  );

  const blockingLeases =
    options?.excludeLeaseId !== undefined
      ? leaseRows.filter((l) => l.id !== options.excludeLeaseId)
      : leaseRows;

  const activeReservations = await getActiveReservationsForUnit(executor, unitId, {
    excludeEnquiryId: options?.excludeEnquiryId,
  });

  const hasActiveOccupancyLease = blockingLeases.some(
    (l) => l.status === 'Active' || l.status === 'Expiring Soon'
  );
  const hasPendingSignatureLease = blockingLeases.some(
    (l) => l.status === 'Pending Signature'
  );

  let targetFallbackStatus: 'Occupied' | 'Reserved' | 'Vacant' = 'Vacant';
  if (hasActiveOccupancyLease) {
    targetFallbackStatus = 'Occupied';
  } else if (hasPendingSignatureLease || activeReservations.length > 0) {
    targetFallbackStatus = 'Reserved';
  }

  return {
    canBecomeVacant: blockingLeases.length === 0 && activeReservations.length === 0,
    blockingLeases,
    activeReservations,
    hasActiveOccupancyLease,
    hasPendingSignatureLease,
    targetFallbackStatus,
  };
}

export async function resolvePropertyManagerOrAdminRecipients(
  executor: DbExecutor,
  propertyId: number
): Promise<{ recipientIds: number[]; usedAdminFallback: boolean }> {
  return repoResolvePropertyManagerOrAdminRecipients(propertyId, executor);
}

export async function resolveEscalationStaffRecipients(
  executor: DbExecutor,
  propertyId: number
): Promise<number[]> {
  return repoResolveEscalationStaffRecipients(propertyId, executor);
}

export interface CreatePublicReservationInput {
  unitId: number;
  propertyId: number | null;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  desiredMoveIn: string;
  monthlyIncome?: number;
  notes?: string;
  ipAddress?: string;
  now?: Date;
}

export interface CreatePublicReservationResult {
  enquiry_id: number;
  unit_id: number;
  property_id: number;
  property_name: string;
  unit_number: string;
  unit_status: 'Reserved';
  status: 'New';
  hold_hours: number;
  hold_expires_at: string;
}

export async function createPublicProvisionalReservation(
  database: AsyncDatabase = asyncDb,
  params: CreatePublicReservationInput
): Promise<CreatePublicReservationResult> {
  const now = params.now ?? new Date();
  const createdAtIso = nowUtcIso(now);
  const expiresDate = new Date(now.getTime() + RESERVATION_HOLD_HOURS * 3_600_000);
  const expiresAtIso = nowUtcIso(expiresDate);
  const expiresAtSql = nowUtcSql(expiresDate);

  return database.transaction(
    async (tx): Promise<CreatePublicReservationResult> => {
      const row = await tx.get<{
        unit_id: number;
        property_id: number;
        unit_number: string;
        unit_status: string;
        property_name: string;
        property_status: string;
      }>(
        `SELECT u.id AS unit_id,
                u.property_id,
                u.unit_number,
                u.status AS unit_status,
                p.name AS property_name,
                p.status AS property_status
         FROM "Unit" u
         JOIN "Property" p ON u.property_id = p.id
         WHERE u.id = ?${forUpdateClause(tx, 'u')}`,
        params.unitId
      );

      if (!row) {
        throw new ReservationError(404, 'Selected unit was not found.');
      }
      if (params.propertyId !== null && row.property_id !== params.propertyId) {
        throw new ReservationError(400, 'Selected unit does not belong to the selected property.');
      }
      if (row.property_status !== 'Active') {
        throw new ReservationError(
          409,
          'This property is not active and cannot accept immediate reservations.'
        );
      }
      if (row.unit_status !== 'Vacant') {
        throw new ReservationError(
          409,
          `Unit ${row.unit_number} is currently ${row.unit_status} and cannot be reserved.`
        );
      }

      const safety = await canUnitSafelyBecomeVacant(tx, row.unit_id);
      if (safety.blockingLeases.length > 0) {
        throw new ReservationError(
          409,
          `Unit ${row.unit_number} has an active or pending lease and cannot be reserved.`
        );
      }
      if (safety.activeReservations.length > 0) {
        throw new ReservationError(
          409,
          `Unit ${row.unit_number} already has an active provisional reservation.`
        );
      }

      const updateUnit = await tx.run(
        `UPDATE "Unit" SET status = 'Reserved' WHERE id = ? AND status = 'Vacant'`,
        row.unit_id
      );
      if (updateUnit.changes !== 1) {
        throw new ReservationError(409, 'This unit was just reserved by another applicant.');
      }

      const ins = await tx.insert(
        `INSERT INTO "ApplicantEnquiry" (
           unit_id, property_id, applicant_name, applicant_email, applicant_phone,
           desired_move_in, monthly_income, notes, status, reviewed_by
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New', NULL)`,
        row.unit_id,
        row.property_id,
        params.applicantName,
        params.applicantEmail,
        params.applicantPhone,
        params.desiredMoveIn,
        params.monthlyIncome ?? 0,
        params.notes ?? ''
      );

      const enquiryId = ins.lastInsertRowid;

      await logAudit(
        {
          actorId: null,
          action: 'PROVISIONAL_RESERVATION_CREATED',
          entityType: 'ApplicantEnquiry',
          entityId: enquiryId,
          summary: `Public visitor ${params.applicantName} placed a 48-hour provisional reservation on ${row.property_name} Unit ${row.unit_number}.`,
          metadata: {
            enquiry_id: enquiryId,
            unit_id: row.unit_id,
            property_id: row.property_id,
            property_name: row.property_name,
            unit_number: row.unit_number,
            applicant_name: params.applicantName,
            applicant_email: params.applicantEmail,
            hold_hours: RESERVATION_HOLD_HOURS,
            created_at: createdAtIso,
            expires_at: expiresAtIso,
            expires_at_sql: expiresAtSql,
          },
          ipAddress: params.ipAddress ?? 'public',
        },
        tx
      );

      const recipients = await resolvePropertyManagerOrAdminRecipients(tx, row.property_id);
      for (const recipientId of recipients.recipientIds) {
        await createNotification(
          {
            recipientId,
            title: `New 48-Hour Unit Reservation (${row.property_name} · Unit ${row.unit_number})`,
            body: `${params.applicantName} reserved ${row.property_name} Unit ${row.unit_number}. Hold expires in 48 hours (${expiresAtIso}).`,
            category: 'Lease',
            relatedEntityType: 'ApplicantEnquiry',
            relatedEntityId: enquiryId,
          },
          tx
        );
      }

      return {
        enquiry_id: enquiryId,
        unit_id: row.unit_id,
        property_id: row.property_id,
        property_name: row.property_name,
        unit_number: row.unit_number,
        unit_status: 'Reserved',
        status: 'New',
        hold_hours: RESERVATION_HOLD_HOURS,
        hold_expires_at: expiresAtIso,
      };
    },
    { immediate: true }
  );
}

export interface ReservationLifecycleStats {
  processed: number;
  warned: number;
  expiredReleased: number;
  expiredBlocked: number;
  skipped: number;
  failed: number;
}

export async function processReservationLifecycle(
  database: AsyncDatabase = asyncDb,
  now: Date = new Date()
): Promise<ReservationLifecycleStats> {
  const candidates = await database.all<{
    enquiry_id: number;
    unit_id: number;
    property_id: number;
    applicant_name: string;
    applicant_email: string;
    status: string;
    reviewed_by: number | null;
    enquiry_created_at: string;
    unit_number: string;
    unit_status: string;
    property_name: string;
    created_meta_json: string | null;
    audit_created_at: string;
  }>(
    `SELECT ae.id AS enquiry_id,
            ae.unit_id,
            ae.property_id,
            ae.applicant_name,
            ae.applicant_email,
            ae.status,
            ae.reviewed_by,
            ae.created_at AS enquiry_created_at,
            u.unit_number,
            u.status AS unit_status,
            p.name AS property_name,
            c.metadata_json AS created_meta_json,
            c.created_at AS audit_created_at
     FROM "AuditEvent" c
     JOIN "ApplicantEnquiry" ae ON c.entity_id = ae.id
     JOIN "Unit" u ON ae.unit_id = u.id
     JOIN "Property" p ON ae.property_id = p.id
     WHERE c.action = 'PROVISIONAL_RESERVATION_CREATED'
       AND c.entity_type = 'ApplicantEnquiry'
       AND NOT EXISTS (
         SELECT 1 FROM "AuditEvent" t
         WHERE t.entity_type = 'ApplicantEnquiry'
           AND t.entity_id = ae.id
           AND t.action IN (
             'PROVISIONAL_RESERVATION_EXPIRED',
             'PROVISIONAL_RESERVATION_RELEASED',
             'PROVISIONAL_RESERVATION_CONVERTED',
             'PROVISIONAL_RESERVATION_CANCELLED'
           )
       )
     ORDER BY ae.id ASC`
  );

  const stats: ReservationLifecycleStats = {
    processed: 0,
    warned: 0,
    expiredReleased: 0,
    expiredBlocked: 0,
    skipped: 0,
    failed: 0,
  };

  for (const row of candidates) {
    stats.processed += 1;

    const meta = safeParseJson(row.created_meta_json);
    const metaUnitId = Number(meta.unit_id);
    const rawExpiresAt = typeof meta.expires_at === 'string' ? meta.expires_at : '';
    const expiresAtMs = parseUtcTimestampMs(rawExpiresAt);
    const rawCreatedAt =
      typeof meta.created_at === 'string'
        ? meta.created_at
        : row.audit_created_at || row.enquiry_created_at;
    const createdAtMs = parseUtcTimestampMs(rawCreatedAt);

    // Fail closed on malformed reservation metadata: never auto-release unit.
    if (
      !Number.isInteger(metaUnitId) ||
      metaUnitId !== row.unit_id ||
      expiresAtMs === null ||
      createdAtMs === null
    ) {
      try {
        await database.transaction(
          async (tx) => {
            if (
              !(await hasAuditActionForEntity(
                'PROVISIONAL_RESERVATION_METADATA_INVALID',
                'ApplicantEnquiry',
                row.enquiry_id,
                tx
              ))
            ) {
              await logAudit(
                {
                  actorId: null,
                  action: 'PROVISIONAL_RESERVATION_METADATA_INVALID',
                  entityType: 'ApplicantEnquiry',
                  entityId: row.enquiry_id,
                  summary: `Skipped auto-release for reservation #${row.enquiry_id} due to malformed reservation metadata.`,
                  metadata: {
                    job: 'reservation_lifecycle',
                    enquiry_id: row.enquiry_id,
                    unit_id: row.unit_id,
                    idempotency_key: `res_invalid_meta:${row.enquiry_id}`,
                  },
                  ipAddress: 'automation',
                },
                tx
              );
            }
          },
          { immediate: true }
        );
      } catch {
        // Ignore audit write failure during fail-closed guard
      }
      stats.failed += 1;
      continue;
    }

    if (row.status === 'Converted' || row.status === 'Rejected') {
      stats.skipped += 1;
      continue;
    }

    // 48-hour expiry path (terminal PROVISIONAL_RESERVATION_EXPIRED recorded BEFORE vacancy safety check)
    if (now.getTime() >= expiresAtMs) {
      const outcome = await database.transaction(
        async (tx): Promise<'released' | 'blocked' | 'skipped'> => {
          // Canonical lock order: Unit -> ApplicantEnquiry
          await tx.get(`SELECT id FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`, row.unit_id);
          const latestEnquiry = await tx.get<{ status: string }>(
            `SELECT status FROM "ApplicantEnquiry" WHERE id = ?${forUpdateClause(tx)}`,
            row.enquiry_id
          );
          if (await hasTerminalReservationEvent(tx, row.enquiry_id)) {
            return 'skipped';
          }
          if (
            !latestEnquiry ||
            latestEnquiry.status === 'Converted' ||
            latestEnquiry.status === 'Rejected'
          ) {
            return 'skipped';
          }

          // Step 1: Record terminal PROVISIONAL_RESERVATION_EXPIRED event BEFORE checking canUnitSafelyBecomeVacant().
          await logAudit(
            {
              actorId: null,
              action: 'PROVISIONAL_RESERVATION_EXPIRED',
              entityType: 'ApplicantEnquiry',
              entityId: row.enquiry_id,
              summary: `Provisional 48-hour reservation #${row.enquiry_id} for ${row.property_name} Unit ${row.unit_number} expired.`,
              metadata: {
                job: 'reservation_lifecycle',
                idempotency_key: `res_expired:${row.enquiry_id}`,
                enquiry_id: row.enquiry_id,
                unit_id: row.unit_id,
                property_id: row.property_id,
                expired_at: nowUtcIso(now),
              },
              ipAddress: 'automation',
            },
            tx
          );

          // Step 2: Safely evaluate unit release excluding the just-expired reservation (non-circular).
          const safety = await canUnitSafelyBecomeVacant(tx, row.unit_id, {
            excludeEnquiryId: row.enquiry_id,
          });

          if (safety.canBecomeVacant) {
            await tx.run(
              `UPDATE "Unit" SET status = 'Vacant' WHERE id = ? AND status = 'Reserved'`,
              row.unit_id
            );

            await logAudit(
              {
                actorId: null,
                action: 'PROVISIONAL_RESERVATION_RELEASED',
                entityType: 'ApplicantEnquiry',
                entityId: row.enquiry_id,
                summary: `Released ${row.property_name} Unit ${row.unit_number} back to Vacant after 48-hour hold #${row.enquiry_id} expired.`,
                metadata: {
                  job: 'reservation_lifecycle',
                  idempotency_key: `res_released:${row.enquiry_id}`,
                  enquiry_id: row.enquiry_id,
                  unit_id: row.unit_id,
                  property_id: row.property_id,
                  new_unit_status: 'Vacant',
                },
                ipAddress: 'automation',
              },
              tx
            );

            const recipients = await resolvePropertyManagerOrAdminRecipients(tx, row.property_id);
            for (const recipientId of recipients.recipientIds) {
              await createNotification(
                {
                  recipientId,
                  title: `Reservation Expired & Unit Released (${row.property_name} · Unit ${row.unit_number})`,
                  body: `The 48-hour provisional hold for ${row.applicant_name} expired without lease conversion. Unit ${row.unit_number} is now Vacant.`,
                  category: 'Lease',
                  relatedEntityType: 'ApplicantEnquiry',
                  relatedEntityId: row.enquiry_id,
                },
                tx
              );
            }
            return 'released';
          }

          // Release blocked (for example, a Pending Signature or Active lease still exists on this unit)
          if (safety.hasActiveOccupancyLease) {
            await tx.run(
              `UPDATE "Unit" SET status = 'Occupied' WHERE id = ? AND status = 'Reserved'`,
              row.unit_id
            );
          }

          await logAudit(
            {
              actorId: null,
              action: 'PROVISIONAL_RESERVATION_RELEASE_BLOCKED',
              entityType: 'ApplicantEnquiry',
              entityId: row.enquiry_id,
              summary: `Reservation #${row.enquiry_id} expired, but ${row.property_name} Unit ${row.unit_number} was kept ${safety.targetFallbackStatus} due to blocking lease(s) or hold(s).`,
              metadata: {
                job: 'reservation_lifecycle',
                idempotency_key: `res_blocked:${row.enquiry_id}`,
                enquiry_id: row.enquiry_id,
                unit_id: row.unit_id,
                property_id: row.property_id,
                preserved_unit_status: safety.targetFallbackStatus,
                blocking_lease_ids: safety.blockingLeases.map((l) => l.id),
                blocking_reservation_ids: safety.activeReservations.map((r) => r.id),
              },
              ipAddress: 'automation',
            },
            tx
          );

          const staffIds = await resolveEscalationStaffRecipients(tx, row.property_id);
          const leaseLabels = safety.blockingLeases
            .map((l) => `${l.lease_number} (${l.status})`)
            .join(', ');
          for (const recipientId of staffIds) {
            await createNotification(
              {
                recipientId,
                title: `Reservation Hold Expired — Unit Kept ${safety.targetFallbackStatus} (${row.property_name} · Unit ${row.unit_number})`,
                body: `Provisional hold #${row.enquiry_id} expired, but automatic release to Vacant was blocked${leaseLabels ? ` by lease(s): ${leaseLabels}` : ''}. Follow up with signers or terminate the pending lease to release the unit.`,
                category: 'Lease',
                relatedEntityType: 'ApplicantEnquiry',
                relatedEntityId: row.enquiry_id,
              },
              tx
            );
          }
          return 'blocked';
        },
        { immediate: true }
      );

      if (outcome === 'released') {
        stats.expiredReleased += 1;
      } else if (outcome === 'blocked') {
        stats.expiredBlocked += 1;
      } else {
        stats.skipped += 1;
      }
      continue;
    }

    // 24-hour unreviewed reservation warning path
    const elapsedHours = (now.getTime() - createdAtMs) / 3_600_000;
    if (
      elapsedHours >= RESERVATION_WARNING_HOURS &&
      row.status === 'New' &&
      row.reviewed_by === null
    ) {
      const warnOutcome = await database.transaction(
        async (tx): Promise<'warned' | 'skipped'> => {
          const latest = await tx.get<{ status: string; reviewed_by: number | null }>(
            `SELECT status, reviewed_by FROM "ApplicantEnquiry" WHERE id = ?${forUpdateClause(tx)}`,
            row.enquiry_id
          );
          if (await hasTerminalReservationEvent(tx, row.enquiry_id)) {
            return 'skipped';
          }
          if (
            await hasAuditActionForEntity(
              'PROVISIONAL_RESERVATION_WARNING_24H',
              'ApplicantEnquiry',
              row.enquiry_id,
              tx
            )
          ) {
            return 'skipped';
          }
          if (!latest || latest.status !== 'New' || latest.reviewed_by !== null) {
            return 'skipped';
          }

          await logAudit(
            {
              actorId: null,
              action: 'PROVISIONAL_RESERVATION_WARNING_24H',
              entityType: 'ApplicantEnquiry',
              entityId: row.enquiry_id,
              summary: `24-hour unreviewed warning sent for provisional reservation #${row.enquiry_id} (${row.applicant_name}, ${row.property_name} Unit ${row.unit_number}).`,
              metadata: {
                job: 'reservation_lifecycle',
                idempotency_key: `res_warn_24h:${row.enquiry_id}`,
                enquiry_id: row.enquiry_id,
                unit_id: row.unit_id,
                property_id: row.property_id,
                expires_at: rawExpiresAt,
              },
              ipAddress: 'automation',
            },
            tx
          );

          const recipients = await resolvePropertyManagerOrAdminRecipients(tx, row.property_id);
          for (const recipientId of recipients.recipientIds) {
            await createNotification(
              {
                recipientId,
                title: `24-Hour Unreviewed Reservation Warning (${row.property_name} · Unit ${row.unit_number})`,
                body: `Provisional reservation #${row.enquiry_id} by ${row.applicant_name} has been unreviewed for over 24 hours and will expire at ${rawExpiresAt}.`,
                category: 'Lease',
                relatedEntityType: 'ApplicantEnquiry',
                relatedEntityId: row.enquiry_id,
              },
              tx
            );
          }
          return 'warned';
        },
        { immediate: true }
      );

      if (warnOutcome === 'warned') {
        stats.warned += 1;
      } else {
        stats.skipped += 1;
      }
    } else {
      stats.skipped += 1;
    }
  }

  return stats;
}
