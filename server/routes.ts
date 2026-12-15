import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  clearSessionCookie,
  getOptionalAuthUser,
  hashPassword,
  hashScopedToken,
  loadAuthUserById,
  requireAuth,
  requireRole,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
  verifyScopedToken,
} from './auth.ts';
import { automationEngine } from './automation.ts';
import { resolvePublicOrigin } from './bootstrap.ts';
import { asyncDb, createNotification, logAudit, sanitizePgErrorMessage } from './db.ts';
import { forUpdateClause, isUniqueConstraintError } from './db-adapter.ts';
import {
  canAccessInvoice,
  canAccessLease,
  canAccessProperty,
  canAccessThread,
  canAccessTicket,
  canAccessUnit,
  canAccessWorkOrder,
  canManageProperty,
  getAccessiblePropertyIds,
} from './rbac.ts';
import { sqlInPlaceholders } from './repositories/base.ts';
import {
  getThreadDetail,
  listThreadsForUser,
  updateThreadStatus,
} from './repositories/communicationRepository.ts';
import {
  countUnreadNotificationsForUser,
  listRecentAuditEvents,
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
} from './repositories/coreRepository.ts';
import {
  ReservationError,
  canUnitSafelyBecomeVacant,
  createPublicProvisionalReservation,
  getActiveReservationsForUnit,
  hasTerminalReservationEvent,
  isReservationLinkedEnquiry,
  resolveEscalationStaffRecipients,
} from './reservations.ts';
import { nowUtcSql, parseUtcTimestampMs, parseYMD } from './time.ts';

export const apiRouter = express.Router();

apiRouter.use((_req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parsePositiveIntId(raw: unknown): number | null {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function parseOptionalPositiveIntId(
  raw: unknown
): { ok: true; value: number | null } | { ok: false } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return { ok: false };
  }
  return { ok: true, value: num };
}

const PROPERTY_TYPES = new Set([
  'Multifamily',
  'Townhomes',
  'Mixed-Use',
  'Single Family',
  'Commercial',
]);
const PROPERTY_STATUSES = new Set(['Active', 'Under Renovation', 'Inactive']);
const UNIT_STATUSES = new Set(['Occupied', 'Vacant', 'Maintenance', 'Reserved']);
const MEDIA_TYPES = new Set(['image', 'floorplan', 'video']);
const DOCUMENT_CATEGORIES = new Set([
  'Lease Agreement',
  'ID Verification',
  'Insurance',
  'Inspection Report',
  'Addendum',
  'Receipt',
]);
const INVOICE_STATUSES = new Set([
  'Draft',
  'Pending',
  'Partially Paid',
  'Paid',
  'Overdue',
  'Void',
]);
const PAYMENT_METHODS = new Set([
  'Bank Transfer',
  'ACH',
  'Check',
  'Wire',
  'Manual Adjustment',
]);
const LEDGER_ENTRY_TYPES = new Set(['Debit', 'Credit']);
const LEDGER_CATEGORIES = new Set([
  'Rent Charge',
  'Rent Payment',
  'Security Deposit',
  'Maintenance Expense',
  'Late Fee',
  'Owner Distribution',
]);
const TICKET_CATEGORIES = new Set([
  'Plumbing',
  'Electrical',
  'HVAC',
  'Appliance',
  'Structural',
  'General',
]);
const TICKET_PRIORITIES = new Set(['Low', 'Medium', 'High', 'Urgent']);
const TICKET_STATUSES = new Set([
  'Open',
  'In Review',
  'Assigned',
  'In Progress',
  'Completed',
  'Closed',
]);
const WORK_ORDER_STATUSES = new Set([
  'Assigned',
  'Accepted',
  'In Progress',
  'Completed',
  'Cancelled',
]);

// Health check
apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, database: 'PropRent DB' });
});

// ============================================================================
// PUBLIC WEBSITE: PUBLISHED PROPERTIES, AVAILABLE UNITS & PUBLIC ENQUIRIES
// ============================================================================
apiRouter.get(
  '/public/properties',
  asyncHandler(async (_req: Request, res: Response) => {
    const properties = await asyncDb.all<{
      id: number;
      name: string;
      address_line1: string;
      city: string;
      state: string;
      postal_code: string;
      property_type: string;
      description: string;
      year_built: number | null;
      cover_image_url: string;
    }>(
      `SELECT p.id, p.name, p.address_line1, p.city, p.state, p.postal_code,
              p.property_type, p.description, p.year_built, p.cover_image_url
       FROM "Property" p
       WHERE p.status = 'Active'
         AND EXISTS (
           SELECT 1 FROM "Unit" u
           WHERE u.property_id = p.id AND u.status IN ('Vacant', 'Reserved')
         )
       ORDER BY p.id ASC`
    );

    const propIds = properties.map((p) => p.id);
    const units =
      propIds.length > 0
        ? await asyncDb.all<any>(
            `SELECT u.id, u.property_id, u.unit_number, u.floor, u.bedrooms, u.bathrooms,
                    u.sqft, u.monthly_rent, u.deposit_amount, u.status, u.description,
                    (SELECT url FROM "ListingMedia" lm WHERE lm.unit_id = u.id ORDER BY is_primary DESC, sort_order ASC, id ASC LIMIT 1) as primary_image
             FROM "Unit" u
             WHERE u.property_id IN (${sqlInPlaceholders(propIds)})
               AND u.status IN ('Vacant', 'Reserved')
             ORDER BY u.monthly_rent ASC, u.unit_number ASC`,
            ...propIds
          )
        : [];

    const unitsByProp = new Map<number, any[]>();
    for (const u of units) {
      const arr = unitsByProp.get(u.property_id) || [];
      arr.push(u);
      unitsByProp.set(u.property_id, arr);
    }

    const enriched = properties.map((p) => {
      const avail = unitsByProp.get(p.id) || [];
      const rents = avail.map((u) => Number(u.monthly_rent)).filter((n) => Number.isFinite(n));
      return {
        ...p,
        available_units_count: avail.length,
        vacant_units_count: avail.filter((u) => u.status === 'Vacant').length,
        reserved_units_count: avail.filter((u) => u.status === 'Reserved').length,
        min_rent: rents.length > 0 ? Math.min(...rents) : null,
        max_rent: rents.length > 0 ? Math.max(...rents) : null,
        units: avail,
      };
    });

    res.json({ properties: enriched });
  })
);

apiRouter.get(
  '/public/properties/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const propId = Number(req.params.id);
    if (!Number.isInteger(propId) || propId <= 0) {
      res.status(400).json({ error: 'Invalid property ID.' });
      return;
    }

    const property = await asyncDb.get<any>(
      `SELECT p.id, p.name, p.address_line1, p.city, p.state, p.postal_code,
              p.property_type, p.description, p.year_built, p.cover_image_url
       FROM "Property" p
       WHERE p.id = ? AND p.status = 'Active'`,
      propId
    );

    if (!property) {
      res.status(404).json({ error: 'Published property not found.' });
      return;
    }

    const units = await asyncDb.all<{ id: number }>(
      `SELECT u.id, u.property_id, u.unit_number, u.floor, u.bedrooms, u.bathrooms,
              u.sqft, u.monthly_rent, u.deposit_amount, u.status, u.description
       FROM "Unit" u
       WHERE u.property_id = ? AND u.status IN ('Vacant', 'Reserved')
       ORDER BY u.monthly_rent ASC, u.unit_number ASC`,
      propId
    );

    if (units.length === 0) {
      res.status(404).json({ error: 'No available units for this property.' });
      return;
    }

    const unitIds = units.map((u) => u.id);
    const media = await asyncDb.all(
      `SELECT id, unit_id, title, media_type, url, is_primary, sort_order
       FROM "ListingMedia"
       WHERE unit_id IN (${sqlInPlaceholders(unitIds)})
       ORDER BY is_primary DESC, sort_order ASC, id ASC`,
      ...unitIds
    );

    res.json({ property, units, media });
  })
);

apiRouter.post(
  '/public/enquiries',
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body ?? {};
    const applicantName = typeof b.applicant_name === 'string' ? b.applicant_name.trim() : '';
    const applicantEmail = typeof b.applicant_email === 'string' ? b.applicant_email.trim() : '';
    const applicantPhone = typeof b.applicant_phone === 'string' ? b.applicant_phone.trim() : '';
    const message =
      typeof b.message === 'string'
        ? b.message.trim()
        : typeof b.notes === 'string'
          ? b.notes.trim()
          : '';
    const rawMoveIn = typeof b.desired_move_in === 'string' ? b.desired_move_in.trim() : '';

    if (applicantName.length < 2 || applicantName.length > 120) {
      res.status(400).json({ error: 'Please enter your full name (2 to 120 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail) || applicantEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (applicantPhone.length < 6 || applicantPhone.length > 40) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }
    if (message.length > 2000) {
      res.status(400).json({ error: 'Message must be 2,000 characters or less.' });
      return;
    }

    const desiredMoveIn = /^\d{4}-\d{2}-\d{2}$/.test(rawMoveIn)
      ? rawMoveIn
      : new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

    const reqUnitId = b.unit_id ? Number(b.unit_id) : null;
    const reqPropId = b.property_id ? Number(b.property_id) : null;

    let targetUnit:
      | {
          id: number;
          property_id: number;
          unit_number: string;
          property_name: string;
          manager_id: number | null;
        }
      | undefined;

    if (reqUnitId && Number.isInteger(reqUnitId) && reqUnitId > 0) {
      targetUnit = await asyncDb.get<any>(
        `SELECT u.id, u.property_id, u.unit_number, p.name as property_name, p.manager_id
         FROM "Unit" u
         JOIN "Property" p ON u.property_id = p.id
         WHERE u.id = ? AND p.status = 'Active' AND u.status IN ('Vacant', 'Reserved')`,
        reqUnitId
      );

      if (targetUnit && reqPropId && targetUnit.property_id !== reqPropId) {
        res.status(400).json({ error: 'Selected unit does not belong to the selected property.' });
        return;
      }
    } else if (reqPropId && Number.isInteger(reqPropId) && reqPropId > 0) {
      targetUnit = await asyncDb.get<any>(
        `SELECT u.id, u.property_id, u.unit_number, p.name as property_name, p.manager_id
         FROM "Unit" u
         JOIN "Property" p ON u.property_id = p.id
         WHERE p.id = ? AND p.status = 'Active' AND u.status IN ('Vacant', 'Reserved')
         ORDER BY CASE WHEN u.status = 'Vacant' THEN 0 ELSE 1 END, u.monthly_rent ASC
         LIMIT 1`,
        reqPropId
      );
    }

    if (!targetUnit) {
      res.status(404).json({ error: 'Selected property or available unit was not found.' });
      return;
    }

    const ins = await asyncDb.insert(
      `INSERT INTO "ApplicantEnquiry" (unit_id, property_id, applicant_name, applicant_email, applicant_phone, desired_move_in, monthly_income, notes, status, reviewed_by)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'New', NULL)`,
      targetUnit.id,
      targetUnit.property_id,
      applicantName,
      applicantEmail,
      applicantPhone,
      desiredMoveIn,
      message
    );
    const newId = Number(ins.lastInsertRowid);

    await logAudit({
      actorId: null,
      action: 'PUBLIC_ENQUIRY_SUBMITTED',
      entityType: 'ApplicantEnquiry',
      entityId: newId,
      summary: `Public visitor ${applicantName} submitted rental enquiry for ${targetUnit.property_name} Unit ${targetUnit.unit_number}.`,
      ipAddress: req.ip || 'public',
    });

    await automationEngine.notifyNewEnquiry({ enquiryId: newId, isPublic: true });

    res.status(201).json({
      ok: true,
      id: newId,
      status: 'New',
      property_name: targetUnit.property_name,
      unit_number: targetUnit.unit_number,
    });
  })
);

apiRouter.post(
  '/public/reservations',
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body ?? {};
    const unitId = Number(b.unit_id);
    const propertyId =
      b.property_id !== undefined && b.property_id !== null && b.property_id !== ''
        ? Number(b.property_id)
        : null;
    const applicantName = typeof b.applicant_name === 'string' ? b.applicant_name.trim() : '';
    const applicantEmail = typeof b.applicant_email === 'string' ? b.applicant_email.trim() : '';
    const applicantPhone = typeof b.applicant_phone === 'string' ? b.applicant_phone.trim() : '';
    const notes =
      typeof b.message === 'string'
        ? b.message.trim()
        : typeof b.notes === 'string'
          ? b.notes.trim()
          : '';
    const rawMoveIn = typeof b.desired_move_in === 'string' ? b.desired_move_in.trim() : '';
    const monthlyIncome = b.monthly_income !== undefined ? Number(b.monthly_income) : 0;

    if (!Number.isInteger(unitId) || unitId <= 0) {
      res.status(400).json({ error: 'A valid unit_id is required to place a provisional reservation.' });
      return;
    }
    if (propertyId !== null && (!Number.isInteger(propertyId) || propertyId <= 0)) {
      res.status(400).json({ error: 'Invalid property_id.' });
      return;
    }
    if (applicantName.length < 2 || applicantName.length > 120) {
      res.status(400).json({ error: 'Please enter your full name (2 to 120 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail) || applicantEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (applicantPhone.length < 6 || applicantPhone.length > 40) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }
    if (notes.length > 2000) {
      res.status(400).json({ error: 'Notes must be 2,000 characters or less.' });
      return;
    }
    if (!Number.isFinite(monthlyIncome) || monthlyIncome < 0) {
      res.status(400).json({ error: 'Monthly income must be a non-negative number.' });
      return;
    }
    if (rawMoveIn && !parseYMD(rawMoveIn)) {
      res.status(400).json({ error: 'Desired move-in date must be a valid YYYY-MM-DD date.' });
      return;
    }

    const desiredMoveIn = rawMoveIn || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

    try {
      const result = await createPublicProvisionalReservation(asyncDb, {
        unitId,
        propertyId,
        applicantName,
        applicantEmail,
        applicantPhone,
        desiredMoveIn,
        monthlyIncome,
        notes,
        ipAddress: req.ip || 'public',
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

// ============================================================================
// A. AUTHENTICATION
// ============================================================================
apiRouter.get('/auth/status', (_req: Request, res: Response) => {
  res.json({ requiresInviteToken: true });
});

function normalizeSubmittedInviteToken(rawInput: unknown): string {
  if (typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  const match = trimmed.match(/(?:^|[?#&/\s])invite=([A-Za-z0-9_-]+)/);
  if (match && match[1]) {
    return match[1].trim();
  }
  return trimmed;
}

apiRouter.post(
  '/auth/activate',
  asyncHandler(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const inviteToken = normalizeSubmittedInviteToken(req.body?.inviteToken);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !inviteToken || !password) {
      res.status(400).json({ error: 'Email, invitation token, and password are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const user = await asyncDb.get<{
      id: number;
      email: string;
      password_hash: string | null;
      reset_token_hash: string | null;
      reset_token_expires_at: string | null;
      status: string;
    }>(
      `SELECT id, email, password_hash, reset_token_hash, reset_token_expires_at, status
       FROM "User"
       WHERE LOWER(email) = ?`,
      email
    );

    if (!user || user.status === 'Suspended' || (user.status !== 'Active' && user.status !== 'Invited')) {
      res.status(401).json({ error: 'Invalid or expired invitation token.' });
      return;
    }
    if (user.password_hash !== null) {
      res.status(409).json({ error: 'This account has already been activated. Please sign in with your password.' });
      return;
    }
    if (!user.reset_token_hash || !user.reset_token_expires_at) {
      res.status(401).json({ error: 'An administrator-issued invitation token is required to activate this account.' });
      return;
    }

    const expiresMs = parseUtcTimestampMs(user.reset_token_expires_at);
    if (expiresMs === null || Date.now() > expiresMs) {
      res.status(401).json({ error: 'Invitation token has expired. Request a new invitation link from an administrator.' });
      return;
    }

    if (!verifyScopedToken(user.reset_token_hash, 'invite', inviteToken)) {
      res.status(401).json({ error: 'Invalid or expired invitation token.' });
      return;
    }

    const newHash = hashPassword(password);
    const changes = await asyncDb.transaction(
      async (tx) => {
        await tx.get(`SELECT id FROM "User" WHERE id = ?${forUpdateClause(tx)}`, user.id);
        const result = await tx.run(
          `UPDATE "User"
           SET password_hash = ?, status = 'Active', reset_token_hash = NULL, reset_token_expires_at = NULL
           WHERE id = ? AND password_hash IS NULL`,
          newHash,
          user.id
        );
        return result.changes;
      },
      { immediate: true }
    );

    if (changes === 0) {
      res.status(409).json({ error: 'Account was already activated.' });
      return;
    }

    const authUser = (await loadAuthUserById(user.id))!;
    const token = signSessionToken(authUser.id, authUser.email);
    await logAudit({
      actorId: authUser.id,
      action: 'ACCOUNT_ACTIVATED',
      entityType: 'User',
      entityId: authUser.id,
      summary: `Activated account credentials for ${authUser.email} (${authUser.role_name}).`,
    });

    setSessionCookie(req, res, token);
    res.json({ token, user: authUser });
  })
);

apiRouter.post(
  '/auth/login',
  asyncHandler(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = await asyncDb.get<{
      id: number;
      email: string;
      password_hash: string | null;
      status: string;
    }>('SELECT id, email, password_hash, status FROM "User" WHERE LOWER(email) = ?', email);

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (user.status === 'Suspended') {
      res.status(401).json({ error: 'Account is suspended or inactive.' });
      return;
    }
    if (user.status === 'Invited' || !user.password_hash) {
      res.status(428).json({
        error: 'Account activation via invitation link is required before signing in.',
        needsActivation: true,
      });
      return;
    }
    if (user.status !== 'Active') {
      res.status(401).json({ error: 'Account is suspended or inactive.' });
      return;
    }
    if (!verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const authUser = (await loadAuthUserById(user.id))!;
    const token = signSessionToken(authUser.id, authUser.email);
    await logAudit({
      actorId: authUser.id,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: authUser.id,
      summary: `${authUser.full_name} (${authUser.role_name}) signed in.`,
    });

    setSessionCookie(req, res, token);
    res.json({ token, user: authUser });
  })
);

apiRouter.post(
  '/auth/forgot-password',
  asyncHandler(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }

    const user = await asyncDb.get<{
      id: number;
      full_name: string;
      email: string;
      status: string;
      password_hash: string | null;
    }>('SELECT id, full_name, email, status, password_hash FROM "User" WHERE LOWER(email) = ?', email);

    if (user && user.status === 'Active' && user.password_hash !== null) {
      const admins = await asyncDb.all<{ id: number }>(
        `SELECT u.id FROM "User" u JOIN "Role" r ON u.role_id = r.id WHERE r.name = 'Admin' AND u.status = 'Active' AND u.password_hash IS NOT NULL`
      );
      for (const admin of admins) {
        await createNotification({
          recipientId: admin.id,
          title: 'Password Reset Requested',
          body: `${user.full_name} (${user.email}) submitted a password reset request. Issue a one-time reset code from User Management.`,
          category: 'System',
          relatedEntityType: 'User',
          relatedEntityId: user.id,
        });
      }
      await logAudit({
        actorId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.id,
        summary: `Password reset requested for ${user.email}.`,
      });
    }

    res.json({
      ok: true,
      message:
        'If an activated account matches that email, administrators have been notified to issue a one-time password reset token.',
    });
  })
);

apiRouter.post(
  '/auth/reset-password',
  asyncHandler(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const resetToken = typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!email || !resetToken || newPassword.length < 8) {
      res.status(400).json({ error: 'Email, valid reset code, and a new password (8+ chars) are required.' });
      return;
    }

    const user = await asyncDb.get<{
      id: number;
      reset_token_hash: string | null;
      reset_token_expires_at: string | null;
    }>(
      `SELECT id, reset_token_hash, reset_token_expires_at
       FROM "User"
       WHERE LOWER(email) = ? AND status = 'Active' AND password_hash IS NOT NULL`,
      email
    );

    if (!user || !user.reset_token_hash || !user.reset_token_expires_at) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const expiresMs = parseUtcTimestampMs(user.reset_token_expires_at);
    if (expiresMs === null || Date.now() > expiresMs) {
      res.status(400).json({ error: 'Reset code has expired. Request a new code from an administrator.' });
      return;
    }

    if (
      !verifyScopedToken(user.reset_token_hash, 'reset', resetToken, {
        allowLegacyUnprefixedReset: true,
      })
    ) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    await asyncDb.run(
      `UPDATE "User" SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL WHERE id = ? AND password_hash IS NOT NULL`,
      hashPassword(newPassword),
      user.id
    );

    await logAudit({
      actorId: user.id,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: user.id,
      summary: `Password reset completed via one-time token for ${email}.`,
    });

    res.json({ ok: true, message: 'Password updated. You can now sign in.' });
  })
);

apiRouter.get(
  '/auth/me',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const unreadNotifications = await countUnreadNotificationsForUser(req.authUser!.id);
    res.json({ user: req.authUser, unreadNotifications });
  })
);

apiRouter.post(
  '/auth/logout',
  asyncHandler(async (req: Request, res: Response) => {
    const authUser = await getOptionalAuthUser(req);
    if (authUser) {
      await logAudit({
        actorId: authUser.id,
        action: 'USER_LOGOUT',
        entityType: 'User',
        entityId: authUser.id,
        summary: `${authUser.full_name} signed out.`,
      });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);


// ============================================================================
// B. DASHBOARD & PORTFOLIO REPORTING
// ============================================================================
apiRouter.get(
  '/dashboard/summary',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);

    if (user.role_name === 'Tenant') {
      const leases = await asyncDb.all<any>(
        `SELECT l.*, u.unit_number, p.name as property_name, p.address_line1, p.city, p.state
         FROM "Lease" l
         JOIN "Unit" u ON l.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         WHERE l.tenant_id = ?
         ORDER BY l.start_date DESC`,
        user.id
      );
      const invSummary = (await asyncDb.get<{
        pending_invoices: number;
        balance_due: number;
        total_paid: number;
      }>(
        `SELECT
           COUNT(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN 1 END) as pending_invoices,
           COALESCE(SUM(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN (i.amount - i.paid_amount) ELSE 0 END), 0) as balance_due,
           COALESCE(SUM(i.paid_amount), 0) as total_paid
         FROM "Invoice" i
         JOIN "Lease" l ON i.lease_id = l.id
         WHERE l.tenant_id = ?`,
        user.id
      ))!;
      const openTicketsRow = await asyncDb.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM "MaintenanceTicket" WHERE tenant_id = ? AND status NOT IN ('Completed', 'Closed')`,
        user.id
      );
      const openTickets = openTicketsRow?.c ?? 0;
      const recentTickets = await asyncDb.all(
        `SELECT mt.*, u.unit_number, p.name as property_name
         FROM "MaintenanceTicket" mt
         JOIN "Unit" u ON mt.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         WHERE mt.tenant_id = ?
         ORDER BY mt.updated_at DESC
         LIMIT 5`,
        user.id
      );
      const recentInvoices = await asyncDb.all(
        `SELECT i.*, l.lease_number
         FROM "Invoice" i
         JOIN "Lease" l ON i.lease_id = l.id
         WHERE l.tenant_id = ?
         ORDER BY i.due_date DESC
         LIMIT 5`,
        user.id
      );

      res.json({
        role: user.role_name,
        kpis: {
          activeLeases: leases.filter((l: any) => l.status === 'Active' || l.status === 'Expiring Soon').length,
          pendingInvoices: invSummary.pending_invoices,
          balanceDue: invSummary.balance_due,
          paymentsReceived: invSummary.total_paid,
          openTickets,
        },
        leases,
        recentTickets,
        recentInvoices,
        propertyPerformance: [],
        monthlyCashflow: [],
        recentActivity: [],
      });
      return;
    }

    if (user.role_name === 'Contractor') {
      const workOrders = await asyncDb.all<any>(
        `SELECT w.*, mt.ticket_number, mt.title as ticket_title, mt.priority, mt.category,
                u.unit_number, p.name as property_name, p.address_line1, p.city
         FROM "WorkOrder" w
         JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
         JOIN "Unit" u ON mt.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         WHERE w.contractor_id = ?
         ORDER BY w.created_at DESC`,
        user.id
      );

      res.json({
        role: user.role_name,
        kpis: {
          assignedWorkOrders: workOrders.filter((w) => w.status === 'Assigned').length,
          inProgressWorkOrders: workOrders.filter((w) => w.status === 'Accepted' || w.status === 'In Progress').length,
          completedWorkOrders: workOrders.filter((w) => w.status === 'Completed').length,
          totalEstimatedValue: workOrders.reduce((acc, w) => acc + Number(w.estimated_cost || 0), 0),
          totalCompletedCost: workOrders
            .filter((w) => w.status === 'Completed')
            .reduce((acc, w) => acc + Number(w.actual_cost || 0), 0),
        },
        workOrders,
        propertyPerformance: [],
        monthlyCashflow: [],
        recentActivity: [],
      });
      return;
    }

    // Admin, Property Owner, Property Manager
    const unitStats = await asyncDb.get<{
      total_units: number;
      occupied_units: number;
      vacant_units: number;
      other_units: number;
      monthly_rent_roll: number;
    }>(
      `SELECT
         COUNT(*) as total_units,
         COALESCE(SUM(CASE WHEN status = 'Occupied' THEN 1 ELSE 0 END), 0) as occupied_units,
         COALESCE(SUM(CASE WHEN status = 'Vacant' THEN 1 ELSE 0 END), 0) as vacant_units,
         COALESCE(SUM(CASE WHEN status IN ('Maintenance', 'Reserved') THEN 1 ELSE 0 END), 0) as other_units,
         COALESCE(SUM(CASE WHEN status = 'Occupied' THEN monthly_rent ELSE 0 END), 0) as monthly_rent_roll
       FROM "Unit"
       WHERE property_id IN (${propIn})`,
      ...propIds
    );

    const totalTenantsRow = await asyncDb.get<{ c: number }>(
      `SELECT COUNT(DISTINCT l.tenant_id) as c
       FROM "Lease" l
       JOIN "Unit" u ON l.unit_id = u.id
       WHERE u.property_id IN (${propIn}) AND l.status IN ('Active', 'Expiring Soon')`,
      ...propIds
    );
    const totalTenants = totalTenantsRow?.c ?? 0;

    const activeLeasesRow = await asyncDb.get<{ c: number }>(
      `SELECT COUNT(*) as c
       FROM "Lease" l
       JOIN "Unit" u ON l.unit_id = u.id
       WHERE u.property_id IN (${propIn}) AND l.status IN ('Active', 'Expiring Soon')`,
      ...propIds
    );
    const activeLeases = activeLeasesRow?.c ?? 0;

    const invoiceStats = await asyncDb.get<{
      pending_invoices: number;
      outstanding_amount: number;
      payments_received: number;
    }>(
      `SELECT
         COUNT(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN 1 END) as pending_invoices,
         COALESCE(SUM(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN (i.amount - i.paid_amount) ELSE 0 END), 0) as outstanding_amount,
         COALESCE(SUM(i.paid_amount), 0) as payments_received
       FROM "Invoice" i
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" u ON l.unit_id = u.id
       WHERE u.property_id IN (${propIn})`,
      ...propIds
    );

    const openTicketsRow = await asyncDb.get<{ c: number }>(
      `SELECT COUNT(*) as c
       FROM "MaintenanceTicket" mt
       JOIN "Unit" u ON mt.unit_id = u.id
       WHERE u.property_id IN (${propIn}) AND mt.status NOT IN ('Completed', 'Closed')`,
      ...propIds
    );
    const openTickets = openTicketsRow?.c ?? 0;

    const monthlyCashflow = await asyncDb.all(
      `SELECT
         substr(entry_date, 1, 7) as month,
         COALESCE(SUM(CASE WHEN entry_type = 'Credit' THEN amount ELSE 0 END), 0) as income,
         COALESCE(SUM(CASE WHEN entry_type = 'Debit' THEN amount ELSE 0 END), 0) as expenses
       FROM "LedgerEntry"
       WHERE property_id IN (${propIn})
       GROUP BY substr(entry_date, 1, 7)
       ORDER BY month ASC`,
      ...propIds
    );

    const propertyPerformance = await asyncDb.all(
      `SELECT
         p.id,
         p.name,
         p.city,
         p.state,
         p.property_type,
         COUNT(DISTINCT u.id) as unit_count,
         COALESCE(SUM(CASE WHEN u.status = 'Occupied' THEN 1 ELSE 0 END), 0) as occupied_count,
         COALESCE((SELECT SUM(le.amount) FROM "LedgerEntry" le WHERE le.property_id = p.id AND le.entry_type = 'Credit'), 0) as total_credits,
         COALESCE((SELECT SUM(le.amount) FROM "LedgerEntry" le WHERE le.property_id = p.id AND le.entry_type = 'Debit'), 0) as total_debits,
         COALESCE((SELECT COUNT(*) FROM "MaintenanceTicket" mt2 JOIN "Unit" u2 ON mt2.unit_id = u2.id WHERE u2.property_id = p.id AND mt2.status NOT IN ('Completed', 'Closed')), 0) as open_tickets
       FROM "Property" p
       LEFT JOIN "Unit" u ON u.property_id = p.id
       WHERE p.id IN (${propIn})
       GROUP BY p.id
       ORDER BY p.name ASC`,
      ...propIds
    );

    const recentActivity =
      user.role_name === 'Admin'
        ? await asyncDb.all(
            `SELECT ae.*, u.full_name as actor_name
             FROM "AuditEvent" ae
             LEFT JOIN "User" u ON ae.actor_id = u.id
             ORDER BY ae.created_at DESC, ae.id DESC
             LIMIT 8`
          )
        : await asyncDb.all(
            `SELECT mt.id, mt.ticket_number as ref, mt.title as summary, mt.status, mt.updated_at as created_at, u.unit_number, p.name as property_name
             FROM "MaintenanceTicket" mt
             JOIN "Unit" u ON mt.unit_id = u.id
             JOIN "Property" p ON u.property_id = p.id
             WHERE u.property_id IN (${propIn})
             ORDER BY mt.updated_at DESC
             LIMIT 6`,
            ...propIds
          );

    const recentInvoices = await asyncDb.all(
      `SELECT i.*, l.lease_number, u.unit_number, p.name as property_name, t.full_name as tenant_name
       FROM "Invoice" i
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       WHERE u.property_id IN (${propIn})
       ORDER BY i.due_date DESC
       LIMIT 6`,
      ...propIds
    );

    res.json({
      role: user.role_name,
      kpis: {
        totalProperties: propIds.length,
        totalUnits: unitStats?.total_units || 0,
        occupiedUnits: unitStats?.occupied_units || 0,
        vacantUnits: unitStats?.vacant_units || 0,
        otherUnits: unitStats?.other_units || 0,
        monthlyRentRoll: unitStats?.monthly_rent_roll || 0,
        totalTenants,
        activeLeases,
        pendingInvoices: invoiceStats?.pending_invoices || 0,
        outstandingAmount: invoiceStats?.outstanding_amount || 0,
        paymentsReceived: invoiceStats?.payments_received || 0,
        openTickets,
      },
      monthlyCashflow,
      propertyPerformance,
      recentActivity,
      recentInvoices,
    });
  })
);

// ============================================================================
// C. PROPERTIES, UNITS & LISTING MEDIA
// ============================================================================
apiRouter.get(
  '/properties',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);

    const rows = await asyncDb.all(
      `SELECT p.*,
              ow.full_name as owner_name, ow.email as owner_email,
              mg.full_name as manager_name, mg.email as manager_email,
              COUNT(DISTINCT u.id) as actual_unit_count,
              COALESCE(SUM(CASE WHEN u.status = 'Occupied' THEN 1 ELSE 0 END), 0) as occupied_units,
              COALESCE(SUM(CASE WHEN u.status = 'Vacant' THEN 1 ELSE 0 END), 0) as vacant_units
       FROM "Property" p
       JOIN "User" ow ON p.owner_id = ow.id
       LEFT JOIN "User" mg ON p.manager_id = mg.id
       LEFT JOIN "Unit" u ON u.property_id = p.id
       WHERE p.id IN (${propIn})
       GROUP BY p.id, ow.id, ow.full_name, ow.email, mg.id, mg.full_name, mg.email
       ORDER BY p.name ASC`,
      ...propIds
    );

    res.json({ properties: rows });
  })
);

apiRouter.get(
  '/properties/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const propertyId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(propertyId) || !(await canAccessProperty(user, propertyId))) {
      res.status(403).json({ error: 'Access denied to this property.' });
      return;
    }

    const property = await asyncDb.get(
      `SELECT p.*,
              ow.full_name as owner_name, ow.email as owner_email,
              mg.full_name as manager_name, mg.email as manager_email
       FROM "Property" p
       JOIN "User" ow ON p.owner_id = ow.id
       LEFT JOIN "User" mg ON p.manager_id = mg.id
       WHERE p.id = ?`,
      propertyId
    );

    if (!property) {
      res.status(404).json({ error: 'Property not found.' });
      return;
    }

    let units: unknown[] = [];
    if (user.role_name === 'Tenant') {
      units = await asyncDb.all(
        `SELECT DISTINCT u.*
         FROM "Unit" u
         JOIN "Lease" l ON l.unit_id = u.id
         WHERE u.property_id = ? AND l.tenant_id = ?`,
        propertyId,
        user.id
      );
    } else if (user.role_name === 'Contractor') {
      units = await asyncDb.all(
        `SELECT DISTINCT u.*
         FROM "Unit" u
         JOIN "MaintenanceTicket" mt ON mt.unit_id = u.id
         JOIN "WorkOrder" w ON w.ticket_id = mt.id
         WHERE u.property_id = ? AND w.contractor_id = ?`,
        propertyId,
        user.id
      );
    } else {
      units = await asyncDb.all(
        `SELECT u.*,
                (SELECT url FROM "ListingMedia" lm WHERE lm.unit_id = u.id ORDER BY is_primary DESC, sort_order ASC LIMIT 1) as primary_image
         FROM "Unit" u
         WHERE u.property_id = ?
         ORDER BY u.unit_number ASC`,
        propertyId
      );
    }

    const ledgerSummary =
      user.role_name === 'Admin' || user.role_name === 'Property Owner' || user.role_name === 'Property Manager'
        ? await asyncDb.get(
            `SELECT
               COALESCE(SUM(CASE WHEN entry_type = 'Credit' THEN amount ELSE 0 END), 0) as total_credits,
               COALESCE(SUM(CASE WHEN entry_type = 'Debit' THEN amount ELSE 0 END), 0) as total_debits
             FROM "LedgerEntry" WHERE property_id = ?`,
            propertyId
          )
        : null;

    res.json({ property, units, ledgerSummary });
  })
);

apiRouter.post(
  '/properties',
  requireAuth,
  requireRole('Admin', 'Property Owner'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const {
      name,
      address_line1,
      city,
      state,
      postal_code,
      property_type,
      owner_id,
      manager_id,
      status,
      description,
      year_built,
      cover_image_url,
    } = req.body ?? {};

    if (!name || !address_line1 || !city || !state || !postal_code || !property_type) {
      res.status(400).json({ error: 'Name, address, city, state, postal code, and property type are required.' });
      return;
    }

    const resolvedStatus = status !== undefined && status !== null && String(status).trim() !== ''
      ? String(status).trim()
      : 'Active';
    const resolvedType = String(property_type).trim();

    if (!PROPERTY_TYPES.has(resolvedType)) {
      res.status(400).json({ error: 'Invalid property type.' });
      return;
    }
    if (!PROPERTY_STATUSES.has(resolvedStatus)) {
      res.status(400).json({ error: 'Invalid property status.' });
      return;
    }

    const parsedOwner = parseOptionalPositiveIntId(owner_id);
    if (!parsedOwner.ok) {
      res.status(400).json({ error: 'Invalid owner_id.' });
      return;
    }
    const parsedManager = parseOptionalPositiveIntId(manager_id);
    if (!parsedManager.ok) {
      res.status(400).json({ error: 'Invalid manager_id.' });
      return;
    }

    let resolvedYearBuilt: number | null = null;
    if (year_built !== undefined && year_built !== null && String(year_built).trim() !== '') {
      const y = Number(year_built);
      if (!Number.isInteger(y) || y < 1700 || y > 2100) {
        res.status(400).json({ error: 'Year built must be a valid integer year.' });
        return;
      }
      resolvedYearBuilt = y;
    }

    const resolvedOwnerId = user.role_name === 'Admin' && parsedOwner.value ? parsedOwner.value : user.id;
    const resolvedManagerId = parsedManager.value;

    const ownerUser = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', resolvedOwnerId);
    if (!ownerUser) {
      res.status(400).json({ error: 'Selected property owner was not found.' });
      return;
    }
    if (resolvedManagerId !== null) {
      const managerUser = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', resolvedManagerId);
      if (!managerUser) {
        res.status(400).json({ error: 'Selected property manager was not found.' });
        return;
      }
    }

    const resolvedCover =
      cover_image_url && isSafeUrl(String(cover_image_url))
        ? String(cover_image_url).trim()
        : '/src/assets/images/prop_harborview_exterior_1795561464800.jpg';

    const result = await asyncDb.insert(
      `INSERT INTO "Property" (name, address_line1, city, state, postal_code, property_type, total_units_count, owner_id, manager_id, status, description, year_built, cover_image_url)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      String(name).trim(),
      String(address_line1).trim(),
      String(city).trim(),
      String(state).trim(),
      String(postal_code).trim(),
      resolvedType,
      resolvedOwnerId,
      resolvedManagerId,
      resolvedStatus,
      description ? String(description).trim() : '',
      resolvedYearBuilt,
      resolvedCover
    );

    const newId = Number(result.lastInsertRowid);
    await logAudit({
      actorId: user.id,
      action: 'PROPERTY_CREATED',
      entityType: 'Property',
      entityId: newId,
      summary: `Created property ${String(name).trim()} in ${String(city).trim()}, ${String(state).trim()}.`,
    });

    res.status(201).json({ id: newId });
  })
);

apiRouter.put(
  '/properties/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const propertyId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!propertyId) {
      res.status(400).json({ error: 'Invalid property ID.' });
      return;
    }
    if (!(await canManageProperty(user, propertyId))) {
      res.status(403).json({ error: 'You do not have permission to edit this property.' });
      return;
    }

    const existing = await asyncDb.get<any>('SELECT * FROM "Property" WHERE id = ?', propertyId);
    if (!existing) {
      res.status(404).json({ error: 'Property not found.' });
      return;
    }

    const b = req.body ?? {};
    const nextType = b.property_type !== undefined ? String(b.property_type).trim() : existing.property_type;
    const nextStatus = b.status !== undefined ? String(b.status).trim() : existing.status;
    if (!PROPERTY_TYPES.has(nextType)) {
      res.status(400).json({ error: 'Invalid property type.' });
      return;
    }
    if (!PROPERTY_STATUSES.has(nextStatus)) {
      res.status(400).json({ error: 'Invalid property status.' });
      return;
    }

    const parsedOwner = parseOptionalPositiveIntId(b.owner_id);
    if (!parsedOwner.ok) {
      res.status(400).json({ error: 'Invalid owner_id.' });
      return;
    }
    const parsedManager = parseOptionalPositiveIntId(b.manager_id);
    if (!parsedManager.ok) {
      res.status(400).json({ error: 'Invalid manager_id.' });
      return;
    }

    const ownerId = user.role_name === 'Admin' && parsedOwner.value ? parsedOwner.value : existing.owner_id;
    const managerId =
      (user.role_name === 'Admin' || user.role_name === 'Property Owner') && b.manager_id !== undefined
        ? parsedManager.value
        : existing.manager_id;

    if (ownerId !== existing.owner_id) {
      const ownerUser = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', ownerId);
      if (!ownerUser) {
        res.status(400).json({ error: 'Selected property owner was not found.' });
        return;
      }
    }
    if (managerId !== null && managerId !== existing.manager_id) {
      const managerUser = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', managerId);
      if (!managerUser) {
        res.status(400).json({ error: 'Selected property manager was not found.' });
        return;
      }
    }

    let nextYearBuilt = existing.year_built;
    if (b.year_built !== undefined) {
      if (b.year_built === null || String(b.year_built).trim() === '') {
        nextYearBuilt = null;
      } else {
        const y = Number(b.year_built);
        if (!Number.isInteger(y) || y < 1700 || y > 2100) {
          res.status(400).json({ error: 'Year built must be a valid integer year.' });
          return;
        }
        nextYearBuilt = y;
      }
    }

    await asyncDb.run(
      `UPDATE "Property"
       SET name = ?, address_line1 = ?, city = ?, state = ?, postal_code = ?,
           property_type = ?, owner_id = ?, manager_id = ?, status = ?, description = ?, year_built = ?
       WHERE id = ?`,
      b.name !== undefined ? String(b.name).trim() : existing.name,
      b.address_line1 !== undefined ? String(b.address_line1).trim() : existing.address_line1,
      b.city !== undefined ? String(b.city).trim() : existing.city,
      b.state !== undefined ? String(b.state).trim() : existing.state,
      b.postal_code !== undefined ? String(b.postal_code).trim() : existing.postal_code,
      nextType,
      ownerId,
      managerId,
      nextStatus,
      b.description !== undefined ? String(b.description).trim() : existing.description,
      nextYearBuilt,
      propertyId
    );

    await logAudit({
      actorId: user.id,
      action: 'PROPERTY_UPDATED',
      entityType: 'Property',
      entityId: propertyId,
      summary: `Updated property details for ${b.name ?? existing.name}.`,
    });

    res.json({ ok: true });
  })
);

apiRouter.get(
  '/units',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const parsedPropFilter = parseOptionalPositiveIntId(req.query.property_id);
    if (!parsedPropFilter.ok) {
      res.status(400).json({ error: 'Invalid property_id filter.' });
      return;
    }
    const propertyIdFilter = parsedPropFilter.value;

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT DISTINCT u.*, p.name as property_name, p.city, p.state,
                (SELECT url FROM "ListingMedia" lm WHERE lm.unit_id = u.id ORDER BY is_primary DESC, sort_order ASC LIMIT 1) as primary_image
         FROM "Unit" u
         JOIN "Property" p ON u.property_id = p.id
         JOIN "Lease" l ON l.unit_id = u.id
         WHERE l.tenant_id = ?
         ORDER BY p.name, u.unit_number`,
        user.id
      );
      res.json({ units: rows });
      return;
    }

    if (user.role_name === 'Contractor') {
      const rows = await asyncDb.all(
        `SELECT DISTINCT u.*, p.name as property_name, p.city, p.state
         FROM "Unit" u
         JOIN "Property" p ON u.property_id = p.id
         JOIN "MaintenanceTicket" mt ON mt.unit_id = u.id
         JOIN "WorkOrder" w ON w.ticket_id = mt.id
         WHERE w.contractor_id = ?
         ORDER BY p.name, u.unit_number`,
        user.id
      );
      res.json({ units: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const filteredIds = propertyIdFilter ? propIds.filter((id) => id === propertyIdFilter) : propIds;
    const propIn = sqlInPlaceholders(filteredIds);

    const rows = await asyncDb.all(
      `SELECT u.*, p.name as property_name, p.city, p.state,
              (SELECT url FROM "ListingMedia" lm WHERE lm.unit_id = u.id ORDER BY is_primary DESC, sort_order ASC LIMIT 1) as primary_image,
              (SELECT t.full_name FROM "Lease" l JOIN "User" t ON l.tenant_id = t.id WHERE l.unit_id = u.id AND l.status IN ('Active', 'Expiring Soon') LIMIT 1) as current_tenant_name
       FROM "Unit" u
       JOIN "Property" p ON u.property_id = p.id
       WHERE u.property_id IN (${propIn})
       ORDER BY p.name ASC, u.unit_number ASC`,
      ...filteredIds
    );

    res.json({ units: rows });
  })
);

apiRouter.get(
  '/units/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const unitId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(unitId) || !(await canAccessUnit(user, unitId))) {
      res.status(403).json({ error: 'Access denied to this unit.' });
      return;
    }

    const unit = await asyncDb.get(
      `SELECT u.*, p.name as property_name, p.address_line1, p.city, p.state, p.postal_code
       FROM "Unit" u
       JOIN "Property" p ON u.property_id = p.id
       WHERE u.id = ?`,
      unitId
    );

    if (!unit) {
      res.status(404).json({ error: 'Unit not found.' });
      return;
    }

    const media = await asyncDb.all(
      'SELECT * FROM "ListingMedia" WHERE unit_id = ? ORDER BY is_primary DESC, sort_order ASC, id ASC',
      unitId
    );

    const leases =
      user.role_name === 'Tenant'
        ? await asyncDb.all(
            `SELECT l.*, t.full_name as tenant_name
             FROM "Lease" l JOIN "User" t ON l.tenant_id = t.id
             WHERE l.unit_id = ? AND l.tenant_id = ?
             ORDER BY l.start_date DESC`,
            unitId,
            user.id
          )
        : user.role_name === 'Contractor'
          ? []
          : await asyncDb.all(
              `SELECT l.*, t.full_name as tenant_name, t.email as tenant_email
               FROM "Lease" l JOIN "User" t ON l.tenant_id = t.id
               WHERE l.unit_id = ?
               ORDER BY l.start_date DESC`,
              unitId
            );

    const enquiries =
      user.role_name === 'Admin' || user.role_name === 'Property Owner' || user.role_name === 'Property Manager'
        ? await asyncDb.all('SELECT * FROM "ApplicantEnquiry" WHERE unit_id = ? ORDER BY created_at DESC', unitId)
        : [];

    res.json({ unit, media, leases, enquiries });
  })
);

apiRouter.post(
  '/units',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const {
      property_id,
      unit_number,
      floor,
      bedrooms,
      bathrooms,
      sqft,
      monthly_rent,
      deposit_amount,
      status,
      description,
    } = req.body ?? {};

    const propId = parsePositiveIntId(property_id);
    if (!propId) {
      res.status(400).json({ error: 'Valid property_id is required.' });
      return;
    }
    if (!(await canManageProperty(user, propId))) {
      res.status(403).json({ error: 'Cannot add unit to this property.' });
      return;
    }

    const floorNum = Number(floor ?? 1);
    const bedroomsNum = Number(bedrooms ?? 1);
    const bathroomsNum = Number(bathrooms ?? 1);
    const sqftNum = Number(sqft ?? 700);
    const rentNum = Number(monthly_rent);
    const depositNum = Number(deposit_amount ?? monthly_rent);
    const unitStatus = status !== undefined && String(status).trim() !== '' ? String(status).trim() : 'Vacant';

    if (!unit_number || !Number.isFinite(rentNum) || rentNum <= 0) {
      res.status(400).json({ error: 'Unit number and a positive monthly rent are required.' });
      return;
    }
    if (
      !Number.isInteger(floorNum) ||
      !Number.isFinite(bedroomsNum) ||
      bedroomsNum < 0 ||
      !Number.isFinite(bathroomsNum) ||
      bathroomsNum < 0 ||
      !Number.isInteger(sqftNum) ||
      sqftNum <= 0 ||
      !Number.isFinite(depositNum) ||
      depositNum < 0
    ) {
      res.status(400).json({ error: 'Floor, bedrooms, bathrooms, square footage, and deposit must be valid numbers.' });
      return;
    }
    if (!UNIT_STATUSES.has(unitStatus)) {
      res.status(400).json({ error: 'Invalid unit status.' });
      return;
    }

    try {
      const result = await asyncDb.transaction(async (tx) => {
        const ins = await tx.insert(
          `INSERT INTO "Unit" (property_id, unit_number, floor, bedrooms, bathrooms, sqft, monthly_rent, deposit_amount, status, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          propId,
          String(unit_number).trim(),
          floorNum,
          bedroomsNum,
          bathroomsNum,
          sqftNum,
          rentNum,
          depositNum,
          unitStatus,
          description ? String(description).trim() : ''
        );
        await tx.run(
          `UPDATE "Property" SET total_units_count = (SELECT COUNT(*) FROM "Unit" WHERE property_id = ?) WHERE id = ?`,
          propId,
          propId
        );
        return Number(ins.lastInsertRowid);
      });

      await logAudit({
        actorId: user.id,
        action: 'UNIT_CREATED',
        entityType: 'Unit',
        entityId: result,
        summary: `Added Unit ${String(unit_number).trim()} to property #${propId}.`,
      });
      res.status(201).json({ id: result });
    } catch (err: any) {
      res.status(400).json({
        error: isUniqueConstraintError(err)
          ? 'Unit number already exists in this property.'
          : 'Failed to create unit.',
      });
    }
  })
);

apiRouter.put(
  '/units/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const unitId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(unitId) || unitId <= 0) {
      res.status(400).json({ error: 'Invalid unit ID.' });
      return;
    }

    const b = req.body ?? {};
    const requestedStatus = b.status !== undefined ? String(b.status) : undefined;
    if (
      requestedStatus !== undefined &&
      !['Occupied', 'Vacant', 'Maintenance', 'Reserved'].includes(requestedStatus)
    ) {
      res.status(400).json({ error: 'Invalid unit status.' });
      return;
    }

    const floorNum = b.floor !== undefined ? Number(b.floor) : undefined;
    const bedroomsNum = b.bedrooms !== undefined ? Number(b.bedrooms) : undefined;
    const bathroomsNum = b.bathrooms !== undefined ? Number(b.bathrooms) : undefined;
    const sqftNum = b.sqft !== undefined ? Number(b.sqft) : undefined;
    const rentNum = b.monthly_rent !== undefined ? Number(b.monthly_rent) : undefined;
    const depositNum = b.deposit_amount !== undefined ? Number(b.deposit_amount) : undefined;

    if (
      (floorNum !== undefined && !Number.isInteger(floorNum)) ||
      (bedroomsNum !== undefined && (!Number.isFinite(bedroomsNum) || bedroomsNum < 0)) ||
      (bathroomsNum !== undefined && (!Number.isFinite(bathroomsNum) || bathroomsNum < 0)) ||
      (sqftNum !== undefined && (!Number.isInteger(sqftNum) || sqftNum <= 0)) ||
      (rentNum !== undefined && (!Number.isFinite(rentNum) || rentNum <= 0)) ||
      (depositNum !== undefined && (!Number.isFinite(depositNum) || depositNum < 0))
    ) {
      res.status(400).json({ error: 'Unit numeric specifications and rent values must be valid.' });
      return;
    }

    try {
      const updated = await asyncDb.transaction(
        async (tx) => {
          const existing = await tx.get<any>(
            `SELECT * FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`,
            unitId
          );
          if (!existing) {
            throw new ReservationError(404, 'Unit not found.');
          }
          if (!(await canManageProperty(user, existing.property_id, tx))) {
            throw new ReservationError(403, 'Access denied.');
          }

          const nextStatus = requestedStatus ?? existing.status;
          if (nextStatus !== existing.status) {
            const safety = await canUnitSafelyBecomeVacant(tx, unitId);
            if (nextStatus === 'Vacant' && !safety.canBecomeVacant) {
              throw new ReservationError(
                409,
                `Unit ${existing.unit_number} cannot be marked Vacant while an active/pending lease or active provisional reservation exists.`
              );
            }
            if (nextStatus === 'Occupied' && !safety.hasActiveOccupancyLease) {
              throw new ReservationError(
                409,
                `Unit ${existing.unit_number} cannot be marked Occupied without an Active or Expiring Soon lease.`
              );
            }
            if (nextStatus === 'Reserved' && safety.hasActiveOccupancyLease) {
              throw new ReservationError(
                409,
                `Unit ${existing.unit_number} is currently covered by an active lease and cannot be marked Reserved.`
              );
            }
          }

          await tx.run(
            `UPDATE "Unit"
             SET unit_number = ?, floor = ?, bedrooms = ?, bathrooms = ?, sqft = ?,
                 monthly_rent = ?, deposit_amount = ?, status = ?, description = ?
             WHERE id = ?`,
            b.unit_number !== undefined ? String(b.unit_number).trim() : existing.unit_number,
            floorNum ?? existing.floor,
            bedroomsNum ?? existing.bedrooms,
            bathroomsNum ?? existing.bathrooms,
            sqftNum ?? existing.sqft,
            rentNum ?? existing.monthly_rent,
            depositNum ?? existing.deposit_amount,
            nextStatus,
            b.description !== undefined ? String(b.description).trim() : existing.description,
            unitId
          );

          await logAudit(
            {
              actorId: user.id,
              action: 'UNIT_UPDATED',
              entityType: 'Unit',
              entityId: unitId,
              summary: `Updated Unit ${b.unit_number ?? existing.unit_number} (Status: ${nextStatus}).`,
            },
            tx
          );

          return true;
        },
        { immediate: true }
      );

      res.json({ ok: updated });
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (isUniqueConstraintError(err)) {
        res.status(409).json({ error: 'Unit number already exists in this property.' });
        return;
      }
      throw err;
    }
  })
);

apiRouter.post(
  '/units/:id/media',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const unitId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!unitId) {
      res.status(400).json({ error: 'Invalid unit ID.' });
      return;
    }

    const { title, media_type, url, is_primary } = req.body ?? {};
    const resolvedMediaType =
      media_type !== undefined && String(media_type).trim() !== ''
        ? String(media_type).trim()
        : 'image';
    if (!MEDIA_TYPES.has(resolvedMediaType)) {
      res.status(400).json({ error: 'Invalid media_type.' });
      return;
    }

    const mediaId = await asyncDb.transaction(
      async (tx) => {
        const unit = await tx.get<{ property_id: number }>(
          `SELECT property_id FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`,
          unitId
        );
        if (!unit || !(await canManageProperty(user, unit.property_id, tx))) {
          throw new ReservationError(403, 'Access denied.');
        }

        if (!title || !url || !isSafeUrl(String(url))) {
          throw new ReservationError(400, 'Valid title and safe media URL are required.');
        }

        if (is_primary) {
          await tx.run('UPDATE "ListingMedia" SET is_primary = 0 WHERE unit_id = ?', unitId);
        }
        const nextOrderRow = await tx.get<{ n: number }>(
          'SELECT COALESCE(MAX(sort_order), 0) + 1 as n FROM "ListingMedia" WHERE unit_id = ?',
          unitId
        );
        const nextOrder = Number(nextOrderRow?.n ?? 1);
        const ins = await tx.insert(
          `INSERT INTO "ListingMedia" (unit_id, title, media_type, url, is_primary, sort_order)
           VALUES (?, ?, ?, ?, ?, ?)`,
          unitId,
          String(title).trim(),
          resolvedMediaType,
          String(url).trim(),
          is_primary ? 1 : 0,
          nextOrder
        );
        return Number(ins.lastInsertRowid);
      },
      { immediate: true }
    );

    res.status(201).json({ id: mediaId });
  })
);

apiRouter.delete(
  '/media/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const mediaId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!mediaId) {
      res.status(400).json({ error: 'Invalid media ID.' });
      return;
    }
    const media = await asyncDb.get<{ id: number; property_id: number }>(
      `SELECT lm.id, u.property_id
       FROM "ListingMedia" lm
       JOIN "Unit" u ON lm.unit_id = u.id
       WHERE lm.id = ?`,
      mediaId
    );

    if (!media || !(await canManageProperty(user, media.property_id))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    await asyncDb.run('DELETE FROM "ListingMedia" WHERE id = ?', mediaId);
    res.json({ ok: true });
  })
);

// ============================================================================
// D. TENANTS & APPLICANT ENQUIRIES
// ============================================================================
apiRouter.get(
  '/tenants',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Admin') {
      const rows = await asyncDb.all(
        `SELECT u.id, u.email, u.full_name, u.phone, u.status, u.created_at,
                COUNT(DISTINCT l.id) as lease_count,
                MAX(CASE WHEN l.status IN ('Active', 'Expiring Soon') THEN p.name || ' · Unit ' || un.unit_number END) as active_unit_label,
                COALESCE(SUM(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN (i.amount - i.paid_amount) ELSE 0 END), 0) as balance_due
         FROM "User" u
         JOIN "Role" r ON u.role_id = r.id
         LEFT JOIN "Lease" l ON l.tenant_id = u.id
         LEFT JOIN "Unit" un ON l.unit_id = un.id
         LEFT JOIN "Property" p ON un.property_id = p.id
         LEFT JOIN "Invoice" i ON i.lease_id = l.id
         WHERE r.name = 'Tenant'
         GROUP BY u.id
         ORDER BY u.full_name ASC`
      );
      res.json({ tenants: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT u.id, u.email, u.full_name, u.phone, u.status, u.created_at,
              COUNT(DISTINCT l.id) as lease_count,
              MAX(CASE WHEN l.status IN ('Active', 'Expiring Soon') THEN p.name || ' · Unit ' || un.unit_number END) as active_unit_label,
              COALESCE(SUM(CASE WHEN i.status IN ('Pending', 'Partially Paid', 'Overdue') THEN (i.amount - i.paid_amount) ELSE 0 END), 0) as balance_due
       FROM "User" u
       JOIN "Lease" l ON l.tenant_id = u.id
       JOIN "Unit" un ON l.unit_id = un.id
       JOIN "Property" p ON un.property_id = p.id
       LEFT JOIN "Invoice" i ON i.lease_id = l.id
       WHERE un.property_id IN (${propIn})
       GROUP BY u.id
       ORDER BY u.full_name ASC`,
      ...propIds
    );
    res.json({ tenants: rows });
  })
);

apiRouter.get(
  '/tenants/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!tenantId) {
      res.status(400).json({ error: 'Invalid tenant ID.' });
      return;
    }

    if (user.role_name === 'Tenant' && user.id !== tenantId) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (user.role_name === 'Property Owner' || user.role_name === 'Property Manager') {
      const propIds = await getAccessiblePropertyIds(user);
      const propIn = sqlInPlaceholders(propIds);
      const match = await asyncDb.get(
        `SELECT l.id FROM "Lease" l JOIN "Unit" u ON l.unit_id = u.id
         WHERE l.tenant_id = ? AND u.property_id IN (${propIn}) LIMIT 1`,
        tenantId,
        ...propIds
      );
      if (!match) {
        res.status(403).json({ error: 'Tenant does not belong to your accessible properties.' });
        return;
      }
    }

    const tenant = await asyncDb.get(
      `SELECT u.id, u.email, u.full_name, u.phone, u.status, u.created_at, r.name as role_name
       FROM "User" u JOIN "Role" r ON u.role_id = r.id
       WHERE u.id = ?`,
      tenantId
    );

    if (!tenant) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const leases = await asyncDb.all(
      `SELECT l.*, un.unit_number, p.name as property_name
       FROM "Lease" l
       JOIN "Unit" un ON l.unit_id = un.id
       JOIN "Property" p ON un.property_id = p.id
       WHERE l.tenant_id = ? AND un.property_id IN (${propIn})
       ORDER BY l.start_date DESC`,
      tenantId,
      ...propIds
    );

    const invoices = await asyncDb.all(
      `SELECT i.*, l.lease_number
       FROM "Invoice" i
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" un ON l.unit_id = un.id
       WHERE l.tenant_id = ? AND un.property_id IN (${propIn})
       ORDER BY i.due_date DESC`,
      tenantId,
      ...propIds
    );

    const tickets = await asyncDb.all(
      `SELECT mt.*, un.unit_number, p.name as property_name
       FROM "MaintenanceTicket" mt
       JOIN "Unit" un ON mt.unit_id = un.id
       JOIN "Property" p ON un.property_id = p.id
       WHERE mt.tenant_id = ? AND un.property_id IN (${propIn})
       ORDER BY mt.created_at DESC`,
      tenantId,
      ...propIds
    );

    const documents = await asyncDb.all(
      `SELECT d.* FROM "Document" d WHERE d.user_id = ? ORDER BY d.created_at DESC`,
      tenantId
    );

    res.json({ tenant, leases, invoices, tickets, documents });
  })
);

apiRouter.get(
  '/enquiries',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);

    const rows = await asyncDb.all(
      `SELECT ae.*, u.unit_number, u.monthly_rent, p.name as property_name, rv.full_name as reviewed_by_name
       FROM "ApplicantEnquiry" ae
       JOIN "Unit" u ON ae.unit_id = u.id
       JOIN "Property" p ON ae.property_id = p.id
       LEFT JOIN "User" rv ON ae.reviewed_by = rv.id
       WHERE ae.property_id IN (${propIn})
       ORDER BY ae.created_at DESC`,
      ...propIds
    );

    res.json({ enquiries: rows });
  })
);

apiRouter.post(
  '/enquiries',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { unit_id, applicant_name, applicant_email, applicant_phone, desired_move_in, monthly_income, notes } =
      req.body ?? {};
    const unitId = parsePositiveIntId(unit_id);
    if (!unitId) {
      res.status(400).json({ error: 'Valid unit_id is required.' });
      return;
    }
    const unit = await asyncDb.get<{ id: number; property_id: number }>(
      'SELECT id, property_id FROM "Unit" WHERE id = ?',
      unitId
    );

    if (!unit || !(await canManageProperty(user, unit.property_id))) {
      res.status(403).json({ error: 'Access denied to this unit.' });
      return;
    }
    const moveInStr = typeof desired_move_in === 'string' ? desired_move_in.trim() : '';
    const incomeNum = monthly_income !== undefined && monthly_income !== null && String(monthly_income).trim() !== ''
      ? Number(monthly_income)
      : 0;
    if (!applicant_name || !applicant_email || !parseYMD(moveInStr)) {
      res.status(400).json({ error: 'Applicant name, email, and valid YYYY-MM-DD desired move-in date are required.' });
      return;
    }
    if (!Number.isFinite(incomeNum) || incomeNum < 0) {
      res.status(400).json({ error: 'Monthly income must be a valid non-negative number.' });
      return;
    }

    const result = await asyncDb.insert(
      `INSERT INTO "ApplicantEnquiry" (unit_id, property_id, applicant_name, applicant_email, applicant_phone, desired_move_in, monthly_income, notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New')`,
      unitId,
      unit.property_id,
      String(applicant_name).trim(),
      String(applicant_email).trim(),
      applicant_phone ? String(applicant_phone).trim() : '',
      moveInStr,
      incomeNum,
      notes ? String(notes).trim() : ''
    );

    const newId = Number(result.lastInsertRowid);
    await logAudit({
      actorId: user.id,
      action: 'ENQUIRY_CREATED',
      entityType: 'ApplicantEnquiry',
      entityId: newId,
      summary: `Logged applicant enquiry from ${String(applicant_name).trim()} for unit #${unitId}.`,
    });

    await automationEngine.notifyNewEnquiry({ enquiryId: newId, isPublic: false });

    res.status(201).json({ id: newId });
  })
);

apiRouter.patch(
  '/enquiries/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const enquiryId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(enquiryId) || enquiryId <= 0) {
      res.status(400).json({ error: 'Invalid enquiry ID.' });
      return;
    }

    const { status, notes } = req.body ?? {};
    const allowedStatuses = ['New', 'Under Review', 'Approved', 'Rejected', 'Converted'];
    if (status !== undefined && !allowedStatuses.includes(String(status))) {
      res.status(400).json({ error: 'Invalid applicant enquiry status.' });
      return;
    }

    try {
      await asyncDb.transaction(
        async (tx) => {
          const ref = await tx.get<{ unit_id: number }>(
            'SELECT unit_id FROM "ApplicantEnquiry" WHERE id = ?',
            enquiryId
          );
          if (!ref) {
            throw new ReservationError(404, 'Enquiry not found.');
          }
          // Canonical lock order: Unit -> ApplicantEnquiry
          const unit = await tx.get<{ id: number; status: string }>(
            `SELECT id, status FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`,
            ref.unit_id
          );
          const enquiry = await tx.get<any>(
            `SELECT * FROM "ApplicantEnquiry" WHERE id = ?${forUpdateClause(tx)}`,
            enquiryId
          );
          if (!enquiry) {
            throw new ReservationError(404, 'Enquiry not found.');
          }
          if (!(await canManageProperty(user, enquiry.property_id, tx))) {
            throw new ReservationError(403, 'Access denied.');
          }

          const nextStatus = status !== undefined ? String(status) : enquiry.status;
          if (enquiry.status === 'Converted' && nextStatus !== 'Converted') {
            throw new ReservationError(
              409,
              'Converted enquiries linked to a lease cannot change status directly.'
            );
          }
          if (nextStatus === 'Converted' && enquiry.status !== 'Converted') {
            throw new ReservationError(
              400,
              'Convert an enquiry or reservation by creating a lease with enquiry_id.'
            );
          }

          const isReservation = await isReservationLinkedEnquiry(tx, enquiryId);
          if (nextStatus === 'Approved') {
            if (unit && unit.status === 'Vacant') {
              const safety = await canUnitSafelyBecomeVacant(tx, enquiry.unit_id, {
                excludeEnquiryId: enquiryId,
              });
              if (!safety.canBecomeVacant) {
                throw new ReservationError(
                  409,
                  'Unit already has a blocking lease or active provisional reservation.'
                );
              }
              await tx.run(
                `UPDATE "Unit" SET status = 'Reserved' WHERE id = ? AND status = 'Vacant'`,
                enquiry.unit_id
              );
            }
          }

          await tx.run(
            `UPDATE "ApplicantEnquiry" SET status = ?, notes = ?, reviewed_by = ? WHERE id = ?`,
            nextStatus,
            notes !== undefined ? String(notes) : enquiry.notes,
            user.id,
            enquiryId
          );

          if (nextStatus === 'Rejected' && isReservation && !(await hasTerminalReservationEvent(tx, enquiryId))) {
            // Record terminal cancellation FIRST before checking unit release safety.
            await logAudit(
              {
                actorId: user.id,
                action: 'PROVISIONAL_RESERVATION_CANCELLED',
                entityType: 'ApplicantEnquiry',
                entityId: enquiryId,
                summary: `Cancelled provisional reservation #${enquiryId} (${enquiry.applicant_name}).`,
                metadata: { enquiry_id: enquiryId, unit_id: enquiry.unit_id, property_id: enquiry.property_id },
              },
              tx
            );

            const safety = await canUnitSafelyBecomeVacant(tx, enquiry.unit_id, {
              excludeEnquiryId: enquiryId,
            });
            if (safety.canBecomeVacant) {
              const rel = await tx.run(
                `UPDATE "Unit" SET status = 'Vacant' WHERE id = ? AND status = 'Reserved'`,
                enquiry.unit_id
              );
              if (rel.changes > 0) {
                await logAudit(
                  {
                    actorId: user.id,
                    action: 'PROVISIONAL_RESERVATION_RELEASED',
                    entityType: 'ApplicantEnquiry',
                    entityId: enquiryId,
                    summary: `Released unit #${enquiry.unit_id} to Vacant after cancelling reservation #${enquiryId}.`,
                    metadata: { enquiry_id: enquiryId, unit_id: enquiry.unit_id, new_unit_status: 'Vacant' },
                  },
                  tx
                );
              }
            } else {
              await logAudit(
                {
                  actorId: user.id,
                  action: 'PROVISIONAL_RESERVATION_RELEASE_BLOCKED',
                  entityType: 'ApplicantEnquiry',
                  entityId: enquiryId,
                  summary: `Cancelled reservation #${enquiryId}, but unit #${enquiry.unit_id} stayed ${safety.targetFallbackStatus} due to blocking lease(s) or hold(s).`,
                  metadata: {
                    enquiry_id: enquiryId,
                    unit_id: enquiry.unit_id,
                    preserved_unit_status: safety.targetFallbackStatus,
                    blocking_lease_ids: safety.blockingLeases.map((l) => l.id),
                  },
                },
                tx
              );
            }
          }

          await logAudit(
            {
              actorId: user.id,
              action: 'ENQUIRY_STATUS_UPDATED',
              entityType: 'ApplicantEnquiry',
              entityId: enquiryId,
              summary: `Updated applicant enquiry (${enquiry.applicant_name}) status to ${nextStatus}.`,
            },
            tx
          );
        },
        { immediate: true }
      );

      res.json({ ok: true });
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

// ============================================================================
// E. LEASES, SIGNERS & DOCUMENTS
// ============================================================================
apiRouter.get(
  '/leases',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Contractors do not have access to lease records.' });
      return;
    }

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT l.*, u.unit_number, p.name as property_name, p.id as property_id, t.full_name as tenant_name, t.email as tenant_email
         FROM "Lease" l
         JOIN "Unit" u ON l.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" t ON l.tenant_id = t.id
         WHERE l.tenant_id = ?
         ORDER BY l.start_date DESC`,
        user.id
      );
      res.json({ leases: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT l.*, u.unit_number, p.name as property_name, p.id as property_id, t.full_name as tenant_name, t.email as tenant_email
       FROM "Lease" l
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       WHERE u.property_id IN (${propIn})
       ORDER BY l.start_date DESC`,
      ...propIds
    );
    res.json({ leases: rows });
  })
);

apiRouter.get(
  '/leases/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const leaseId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(leaseId) || !(await canAccessLease(user, leaseId))) {
      res.status(403).json({ error: 'Access denied to this lease.' });
      return;
    }

    const lease = await asyncDb.get(
      `SELECT l.*, u.unit_number, u.bedrooms, u.bathrooms, u.sqft,
              p.id as property_id, p.name as property_name, p.address_line1, p.city, p.state,
              t.full_name as tenant_name, t.email as tenant_email, t.phone as tenant_phone
       FROM "Lease" l
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       WHERE l.id = ?`,
      leaseId
    );

    if (!lease) {
      res.status(404).json({ error: 'Lease not found.' });
      return;
    }

    const signers = await asyncDb.all('SELECT * FROM "LeaseSigner" WHERE lease_id = ? ORDER BY id ASC', leaseId);
    const documents = await asyncDb.all(
      `SELECT d.*, up.full_name as uploaded_by_name
       FROM "Document" d
       JOIN "User" up ON d.uploaded_by = up.id
       WHERE d.lease_id = ?
       ORDER BY d.created_at DESC`,
      leaseId
    );
    const invoices = await asyncDb.all('SELECT * FROM "Invoice" WHERE lease_id = ? ORDER BY due_date DESC', leaseId);

    res.json({ lease, signers, documents, invoices });
  })
);

apiRouter.post(
  '/leases',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const {
      unit_id,
      tenant_id,
      enquiry_id,
      start_date,
      end_date,
      monthly_rent,
      security_deposit,
      payment_due_day,
      status,
      terms_summary,
    } = req.body ?? {};

    const unitId = Number(unit_id);
    const hasExplicitTenantId =
      tenant_id !== undefined && tenant_id !== null && String(tenant_id).trim() !== '';
    const tenantId = hasExplicitTenantId ? Number(tenant_id) : null;
    const enquiryId =
      enquiry_id !== undefined && enquiry_id !== null && enquiry_id !== ''
        ? Number(enquiry_id)
        : null;

    if (!Number.isInteger(unitId) || unitId <= 0) {
      res.status(400).json({ error: 'Valid unit_id is required.' });
      return;
    }
    if (tenantId !== null && (!Number.isInteger(tenantId) || tenantId <= 0)) {
      res.status(400).json({ error: 'Valid tenant_id is required.' });
      return;
    }
    if (tenantId === null && enquiryId === null) {
      res.status(400).json({ error: 'Valid tenant_id is required.' });
      return;
    }
    if (enquiryId !== null && (!Number.isInteger(enquiryId) || enquiryId <= 0)) {
      res.status(400).json({ error: 'Invalid enquiry_id.' });
      return;
    }

    const startStr = typeof start_date === 'string' ? start_date.trim() : '';
    const endStr = typeof end_date === 'string' ? end_date.trim() : '';
    if (!startStr || !endStr || !parseYMD(startStr) || !parseYMD(endStr) || endStr <= startStr) {
      res.status(400).json({ error: 'Valid start_date and end_date (end_date after start_date) are required.' });
      return;
    }

    const leaseStatus = status ? String(status) : 'Pending Signature';
    if (leaseStatus !== 'Draft' && leaseStatus !== 'Pending Signature') {
      res.status(409).json({
        error:
          'New leases cannot start as Active until all required lease signers sign independently. Use Draft or Pending Signature.',
      });
      return;
    }

    try {
      const created = await asyncDb.transaction(
        async (tx) => {
          const unit = await tx.get<{
            id: number;
            property_id: number;
            unit_number: string;
            monthly_rent: number;
            status: string;
          }>(
            `SELECT id, property_id, unit_number, monthly_rent, status FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`,
            unitId
          );

          if (!unit) {
            throw new ReservationError(404, 'Unit not found.');
          }
          if (!(await canManageProperty(user, unit.property_id, tx))) {
            throw new ReservationError(403, 'Access denied to this unit.');
          }

          let tenant:
            | { id: number; full_name: string; email: string; status: string; role_name: string }
            | undefined;
          let resolvedTenantId = tenantId;
          let tenantCreated = false;
          let createdInvite: {
            email: string;
            full_name: string;
            phone: string;
            inviteToken: string;
            inviteUrl: string;
            expiresAt: string;
          } | null = null;

          if (resolvedTenantId !== null) {
            tenant = await tx.get<{
              id: number;
              full_name: string;
              email: string;
              status: string;
              role_name: string;
            }>(
              `SELECT u.id, u.full_name, u.email, u.status, r.name as role_name
               FROM "User" u JOIN "Role" r ON u.role_id = r.id
               WHERE u.id = ?`,
              resolvedTenantId
            );

            if (!tenant || tenant.role_name !== 'Tenant' || tenant.status === 'Suspended') {
              throw new ReservationError(400, 'Valid non-suspended tenant user is required.');
            }
          }

          const rentAmt = monthly_rent !== undefined ? Number(monthly_rent) : Number(unit.monthly_rent);
          const depositAmt =
            security_deposit !== undefined ? Number(security_deposit) : Number(unit.monthly_rent);
          const dueDay = payment_due_day !== undefined ? Number(payment_due_day) : 1;

          if (!Number.isFinite(rentAmt) || rentAmt <= 0) {
            throw new ReservationError(400, 'Monthly rent must be a positive number.');
          }
          if (!Number.isFinite(depositAmt) || depositAmt < 0) {
            throw new ReservationError(400, 'Security deposit must be zero or positive.');
          }
          if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
            throw new ReservationError(400, 'Payment due day must be an integer between 1 and 31.');
          }

          if (unit.status === 'Occupied' || unit.status === 'Maintenance') {
            throw new ReservationError(
              409,
              `Unit ${unit.unit_number} is currently ${unit.status} and cannot accept a new lease.`
            );
          }

          const blockingLease = await tx.get<{ id: number; lease_number: string; status: string }>(
            `SELECT id, lease_number, status
             FROM "Lease"
             WHERE unit_id = ? AND status IN ('Active', 'Expiring Soon', 'Pending Signature')
             LIMIT 1`,
            unitId
          );

          if (blockingLease) {
            throw new ReservationError(
              409,
              `Unit ${unit.unit_number} already has a ${blockingLease.status} lease (${blockingLease.lease_number}).`
            );
          }

          let convertingReservation = false;
          if (enquiryId !== null) {
            const enq = await tx.get<any>(
              `SELECT * FROM "ApplicantEnquiry" WHERE id = ?${forUpdateClause(tx)}`,
              enquiryId
            );
            if (!enq) {
              throw new ReservationError(404, 'Referenced enquiry was not found.');
            }
            if (enq.unit_id !== unitId || enq.property_id !== unit.property_id) {
              throw new ReservationError(
                400,
                'Referenced enquiry does not belong to the selected unit and property.'
              );
            }
            if (enq.status === 'Converted' || enq.status === 'Rejected') {
              throw new ReservationError(
                409,
                `Enquiry #${enquiryId} has already been marked ${enq.status}.`
              );
            }
            if (await hasTerminalReservationEvent(tx, enquiryId)) {
              throw new ReservationError(
                409,
                `Provisional reservation #${enquiryId} is no longer active and cannot be converted.`
              );
            }
            convertingReservation = await isReservationLinkedEnquiry(tx, enquiryId);

            const otherActiveHolds = await getActiveReservationsForUnit(tx, unitId, {
              excludeEnquiryId: enquiryId,
            });
            if (otherActiveHolds.length > 0) {
              throw new ReservationError(
                409,
                `Unit ${unit.unit_number} has another conflicting active reservation.`
              );
            }

            if (resolvedTenantId === null) {
              const enqEmail = String(enq.applicant_email || '').trim().toLowerCase();
              const enqName = String(enq.applicant_name || '').trim();
              const enqPhone = String(enq.applicant_phone || '').trim();
              if (!enqEmail || !enqName) {
                throw new ReservationError(
                  400,
                  'Enquiry applicant email and name are required to create a tenant account automatically.'
                );
              }

              const existingByEmail = await tx.get<{
                id: number;
                full_name: string;
                email: string;
                status: string;
                role_name: string;
              }>(
                `SELECT u.id, u.full_name, u.email, u.status, r.name as role_name
                 FROM "User" u JOIN "Role" r ON u.role_id = r.id
                 WHERE LOWER(u.email) = ?`,
                enqEmail
              );

              if (existingByEmail) {
                if (existingByEmail.role_name !== 'Tenant') {
                  throw new ReservationError(
                    409,
                    `A non-tenant user with email ${enqEmail} already exists (${existingByEmail.role_name}).`
                  );
                }
                if (existingByEmail.status === 'Suspended') {
                  throw new ReservationError(
                    409,
                    `User account for ${enqEmail} is suspended and cannot be assigned to a lease.`
                  );
                }
                tenant = existingByEmail;
                resolvedTenantId = existingByEmail.id;
              } else {
                const tenantRole = await tx.get<{ id: number }>(
                  `SELECT id FROM "Role" WHERE name = 'Tenant'`
                );
                if (!tenantRole) {
                  throw new Error('Tenant role not found in database.');
                }

              const originRes = resolvePublicOrigin({
  env: process.env,
  port: Number(process.env.PORT || 3000),
});
                const rawToken = crypto.randomBytes(24).toString('base64url');
                const expiresAt = nowUtcSql(new Date(Date.now() + 48 * 60 * 60 * 1000));
                const tokenHash = hashScopedToken('invite', rawToken);

                const newUserRes = await tx.insert(
                  `INSERT INTO "User" (role_id, email, full_name, phone, status, company_name, specialty, reset_token_hash, reset_token_expires_at)
                   VALUES (?, ?, ?, ?, 'Invited', '', '', ?, ?)`,
                  tenantRole.id,
                  enqEmail,
                  enqName,
                  enqPhone,
                  tokenHash,
                  expiresAt
                );

                const newTenantId = Number(newUserRes.lastInsertRowid);
                tenantCreated = true;
                resolvedTenantId = newTenantId;
                tenant = {
                  id: newTenantId,
                  full_name: enqName,
                  email: enqEmail,
                  status: 'Invited',
                  role_name: 'Tenant',
                };

                await logAudit(
                  {
                    actorId: user.id,
                    action: 'USER_CREATED',
                    entityType: 'User',
                    entityId: newTenantId,
                    summary: `Created invited user account ${enqName} (${enqEmail}).`,
                    metadata: { source: 'enquiry_conversion', enquiry_id: enquiryId },
                  },
                  tx
                );

                await logAudit(
                  {
                    actorId: user.id,
                    action: 'USER_INVITE_ISSUED',
                    entityType: 'User',
                    entityId: newTenantId,
                    summary: `Issued 48-hour single-use activation link for ${enqEmail}.`,
                    metadata: { expires_at: expiresAt, source: 'enquiry_conversion' },
                  },
                  tx
                );

                if (originRes.ok) {
                  createdInvite = {
                    email: enqEmail,
                    full_name: enqName,
                    phone: enqPhone,
                    inviteToken: rawToken,
                    inviteUrl: `${originRes.origin}/#invite=${rawToken}&email=${encodeURIComponent(enqEmail)}`,
                    expiresAt,
                  };
                }
              }
            }
          } else {
            const activeHolds = await getActiveReservationsForUnit(tx, unitId);
            if (activeHolds.length > 0) {
              throw new ReservationError(
                409,
                `Unit ${unit.unit_number} has an active provisional reservation (#${activeHolds[0].id}). Convert that reservation via enquiry_id or cancel/expire it first.`
              );
            }
          }

          if (!tenant || resolvedTenantId === null) {
            throw new ReservationError(400, 'Valid non-suspended tenant user is required.');
          }

          let leaseNumber = '';
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = `LSE-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            const exists = await tx.get('SELECT 1 FROM "Lease" WHERE lease_number = ? LIMIT 1', candidate);
            if (!exists) {
              leaseNumber = candidate;
              break;
            }
          }
          if (!leaseNumber) {
            throw new Error('Failed to generate unique lease number.');
          }

          const ins = await tx.insert(
            `INSERT INTO "Lease" (unit_id, tenant_id, lease_number, start_date, end_date, monthly_rent, security_deposit, payment_due_day, status, terms_summary)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            unitId,
            resolvedTenantId,
            leaseNumber,
            startStr,
            endStr,
            rentAmt,
            depositAmt,
            dueDay,
            leaseStatus,
            terms_summary ? String(terms_summary).trim() : ''
          );
          const id = Number(ins.lastInsertRowid);

          await tx.run(
            `INSERT INTO "LeaseSigner" (lease_id, user_id, signer_name, signer_email, signer_role, signed_status)
             VALUES (?, ?, ?, ?, 'Tenant', 'Pending')`,
            id,
            tenant.id,
            tenant.full_name,
            tenant.email
          );

          await tx.run(
            `INSERT INTO "LeaseSigner" (lease_id, user_id, signer_name, signer_email, signer_role, signed_status)
             VALUES (?, ?, ?, ?, ?, 'Pending')`,
            id,
            user.id,
            user.full_name,
            user.email,
            user.role_name === 'Property Owner' ? 'Landlord' : 'Manager'
          );

          if (leaseStatus === 'Pending Signature' || convertingReservation) {
            await tx.run(
              `UPDATE "Unit" SET status = 'Reserved' WHERE id = ? AND status IN ('Vacant', 'Reserved')`,
              unitId
            );
          }

          if (enquiryId !== null) {
            const enqUpd = await tx.run(
              `UPDATE "ApplicantEnquiry"
               SET status = 'Converted', reviewed_by = ?
               WHERE id = ? AND status NOT IN ('Converted', 'Rejected')`,
              user.id,
              enquiryId
            );
            if (enqUpd.changes !== 1) {
              throw new ReservationError(409, 'Enquiry could not be converted due to a concurrent update.');
            }

            await logAudit(
              {
                actorId: user.id,
                action: convertingReservation
                  ? 'PROVISIONAL_RESERVATION_CONVERTED'
                  : 'ENQUIRY_CONVERTED_TO_LEASE',
                entityType: 'ApplicantEnquiry',
                entityId: enquiryId,
                summary: `Converted ${convertingReservation ? 'provisional reservation' : 'enquiry'} #${enquiryId} into Lease ${leaseNumber}.`,
                metadata: {
                  enquiry_id: enquiryId,
                  lease_id: id,
                  lease_number: leaseNumber,
                  unit_id: unitId,
                  property_id: unit.property_id,
                },
              },
              tx
            );
          }

          await createNotification(
            {
              recipientId: tenant.id,
              title: `New Lease Prepared (${leaseNumber})`,
              body: `A lease agreement for ${startStr} to ${endStr} is ready for your review and signature.`,
              category: 'Lease',
              relatedEntityType: 'Lease',
              relatedEntityId: id,
            },
            tx
          );

          await logAudit(
            {
              actorId: user.id,
              action: 'LEASE_CREATED',
              entityType: 'Lease',
              entityId: id,
              summary: `Created lease ${leaseNumber} for tenant ${tenant.full_name}.`,
              metadata: {
                unit_id: unitId,
                tenant_id: resolvedTenantId,
                enquiry_id: enquiryId,
                lease_number: leaseNumber,
                status: leaseStatus,
              },
            },
            tx
          );

          return {
            id,
            lease_number: leaseNumber,
            status: leaseStatus,
            tenant_id: resolvedTenantId,
            tenant_created: tenantCreated,
            invite: createdInvite,
          };
        },
        { immediate: true }
      );

      res.status(201).json(created);
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (isUniqueConstraintError(err)) {
        res.status(409).json({
          error: 'Unit already has an active or pending lease, or the tenant email is already registered.',
        });
        return;
      }
      throw err;
    }
  })
);

apiRouter.patch(
  '/leases/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const leaseId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(leaseId) || !(await canAccessLease(user, leaseId))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const b = req.body ?? {};
    const allowedStatuses = [
      'Draft',
      'Pending Signature',
      'Active',
      'Expiring Soon',
      'Expired',
      'Terminated',
    ];
    if (b.status !== undefined && !allowedStatuses.includes(String(b.status))) {
      res.status(400).json({ error: 'Invalid lease status.' });
      return;
    }

    try {
      await asyncDb.transaction(
        async (tx) => {
          const leaseMeta = await tx.get<{ unit_id: number }>(
            'SELECT unit_id FROM "Lease" WHERE id = ?',
            leaseId
          );
          if (!leaseMeta) {
            throw new ReservationError(404, 'Lease not found.');
          }
          await tx.get(`SELECT id FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`, leaseMeta.unit_id);

          const existing = await tx.get<any>(
            `SELECT * FROM "Lease" WHERE id = ?${forUpdateClause(tx)}`,
            leaseId
          );
          if (!existing) {
            throw new ReservationError(404, 'Lease not found.');
          }

          const nextStatus = b.status !== undefined ? String(b.status) : existing.status;
          const nextStart = b.start_date !== undefined ? String(b.start_date).trim() : existing.start_date;
          const nextEnd = b.end_date !== undefined ? String(b.end_date).trim() : existing.end_date;
          const nextRent = b.monthly_rent !== undefined ? Number(b.monthly_rent) : Number(existing.monthly_rent);

          if (!parseYMD(nextStart) || !parseYMD(nextEnd) || nextEnd <= nextStart) {
            throw new ReservationError(
              400,
              'Start and end dates must be valid YYYY-MM-DD dates with end_date after start_date.'
            );
          }
          if (!Number.isFinite(nextRent) || nextRent <= 0) {
            throw new ReservationError(400, 'Monthly rent must be a positive number.');
          }

          if (nextStatus === 'Active' || nextStatus === 'Expiring Soon') {
            const signerSummary = (await tx.get<{ total: number; unsigned: number | null }>(
              `SELECT COUNT(*) AS total,
                      SUM(CASE WHEN signed_status != 'Signed' THEN 1 ELSE 0 END) AS unsigned
               FROM "LeaseSigner"
               WHERE lease_id = ?`,
              leaseId
            ))!;

            if (signerSummary.total === 0 || Number(signerSummary.unsigned ?? 0) > 0) {
              throw new ReservationError(
                409,
                'Lease cannot become Active until all required lease signers have independently signed.'
              );
            }

            const otherActive = await tx.get<{ id: number; lease_number: string }>(
              `SELECT id, lease_number FROM "Lease"
               WHERE unit_id = ? AND id != ? AND status IN ('Active', 'Expiring Soon')
               LIMIT 1`,
              existing.unit_id,
              leaseId
            );
            if (otherActive) {
              throw new ReservationError(
                409,
                `Unit already has another active lease (${otherActive.lease_number}).`
              );
            }
          } else if (nextStatus === 'Pending Signature') {
            const otherBlocking = await tx.get<{ id: number; lease_number: string; status: string }>(
              `SELECT id, lease_number, status FROM "Lease"
               WHERE unit_id = ? AND id != ? AND status IN ('Active', 'Expiring Soon', 'Pending Signature')
               LIMIT 1`,
              existing.unit_id,
              leaseId
            );
            if (otherBlocking) {
              throw new ReservationError(
                409,
                `Unit already has a ${otherBlocking.status} lease (${otherBlocking.lease_number}).`
              );
            }
          }

          await tx.run(
            `UPDATE "Lease" SET start_date = ?, end_date = ?, monthly_rent = ?, status = ?, terms_summary = ? WHERE id = ?`,
            nextStart,
            nextEnd,
            nextRent,
            nextStatus,
            b.terms_summary ?? existing.terms_summary,
            leaseId
          );

          if (nextStatus === 'Active' || nextStatus === 'Expiring Soon') {
            await tx.run(`UPDATE "Unit" SET status = 'Occupied' WHERE id = ?`, existing.unit_id);
          } else if (nextStatus === 'Pending Signature') {
            await tx.run(
              `UPDATE "Unit" SET status = 'Reserved' WHERE id = ? AND status != 'Maintenance'`,
              existing.unit_id
            );
          } else if (
            nextStatus === 'Expired' ||
            nextStatus === 'Terminated' ||
            nextStatus === 'Draft'
          ) {
            const safety = await canUnitSafelyBecomeVacant(tx, existing.unit_id, { excludeLeaseId: leaseId });
            if (safety.canBecomeVacant) {
              await tx.run(
                `UPDATE "Unit" SET status = 'Vacant' WHERE id = ? AND status IN ('Occupied', 'Reserved')`,
                existing.unit_id
              );
            } else {
              await tx.run(
                `UPDATE "Unit" SET status = ? WHERE id = ? AND status != 'Maintenance'`,
                safety.targetFallbackStatus,
                existing.unit_id
              );
            }
          }

          await logAudit(
            {
              actorId: user.id,
              action: 'LEASE_UPDATED',
              entityType: 'Lease',
              entityId: leaseId,
              summary: `Updated lease ${existing.lease_number} status to ${nextStatus}.`,
            },
            tx
          );
        },
        { immediate: true }
      );

      res.json({ ok: true });
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (isUniqueConstraintError(err)) {
        res.status(409).json({ error: 'Unit already has a conflicting active or pending lease.' });
        return;
      }
      throw err;
    }
  })
);

apiRouter.patch(
  '/lease-signers/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const signerId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(signerId) || signerId <= 0) {
      res.status(400).json({ error: 'Invalid lease signer ID.' });
      return;
    }

    const rawStatus = req.body?.signed_status;
    if (rawStatus !== 'Signed' && rawStatus !== 'Declined') {
      res.status(400).json({ error: 'signed_status must be Signed or Declined.' });
      return;
    }
    const nextStatus: 'Signed' | 'Declined' = rawStatus;

    try {
      const result = await asyncDb.transaction(
        async (tx) => {
          const signerMeta = await tx.get<{ lease_id: number; unit_id: number }>(
            `SELECT ls.lease_id, l.unit_id
             FROM "LeaseSigner" ls
             JOIN "Lease" l ON ls.lease_id = l.id
             WHERE ls.id = ?`,
            signerId
          );
          if (!signerMeta) {
            throw new ReservationError(404, 'Lease signer not found.');
          }

          await tx.get(`SELECT id FROM "Unit" WHERE id = ?${forUpdateClause(tx)}`, signerMeta.unit_id);
          const lease = await tx.get<{
            id: number;
            unit_id: number;
            tenant_id: number;
            lease_number: string;
            status: string;
          }>(
            `SELECT id, unit_id, tenant_id, lease_number, status FROM "Lease" WHERE id = ?${forUpdateClause(tx)}`,
            signerMeta.lease_id
          );
          if (!lease) {
            throw new ReservationError(404, 'Parent lease not found.');
          }

          const signer = await tx.get<any>(
            `SELECT * FROM "LeaseSigner" WHERE id = ?${forUpdateClause(tx)}`,
            signerId
          );
          if (!signer) {
            throw new ReservationError(404, 'Lease signer not found.');
          }

          // Strict self-only signer authorization: Admins, Owners, and Managers CANNOT sign on behalf of another user.
          const isOwnSigner =
            signer.user_id !== null
              ? signer.user_id === user.id
              : signer.signer_email.trim().toLowerCase() === user.email.trim().toLowerCase();

          if (!isOwnSigner) {
            throw new ReservationError(
              403,
              'Only the authorized signer may sign or decline their own signature record.'
            );
          }

          if (lease.status !== 'Pending Signature') {
            throw new ReservationError(
              409,
              `Signatures can only be recorded while lease ${lease.lease_number} is Pending Signature (current status: ${lease.status}).`
            );
          }
          if (signer.signed_status === 'Signed' && nextStatus === 'Declined') {
            throw new ReservationError(409, 'A completed signature cannot be declined.');
          }

          const signedAt = nextStatus === 'Signed' ? nowUtcSql() : null;
          await tx.run(
            `UPDATE "LeaseSigner" SET signed_status = ?, signed_at = ? WHERE id = ?`,
            nextStatus,
            signedAt,
            signerId
          );

          const counts = (await tx.get<{ total: number; unsigned_count: number | null }>(
            `SELECT COUNT(*) AS total,
                    SUM(CASE WHEN signed_status != 'Signed' THEN 1 ELSE 0 END) AS unsigned_count
             FROM "LeaseSigner"
             WHERE lease_id = ?`,
            signer.lease_id
          ))!;

          let finalLeaseStatus = lease.status;
          if (counts.total >= 1 && Number(counts.unsigned_count ?? 0) === 0) {
            const conflictingActive = await tx.get<{ id: number; lease_number: string }>(
              `SELECT id, lease_number FROM "Lease"
               WHERE unit_id = ? AND id != ? AND status IN ('Active', 'Expiring Soon')
               LIMIT 1`,
              lease.unit_id,
              lease.id
            );

            if (conflictingActive) {
              throw new ReservationError(
                409,
                `Cannot activate lease ${lease.lease_number}: unit already has active lease ${conflictingActive.lease_number}.`
              );
            }

            await tx.run(
              `UPDATE "Lease" SET status = 'Active' WHERE id = ? AND status = 'Pending Signature'`,
              lease.id
            );
            await tx.run(`UPDATE "Unit" SET status = 'Occupied' WHERE id = ?`, lease.unit_id);
            finalLeaseStatus = 'Active';

            await logAudit(
              {
                actorId: user.id,
                action: 'LEASE_ACTIVATED',
                entityType: 'Lease',
                entityId: lease.id,
                summary: `Lease ${lease.lease_number} became Active after all ${counts.total} required signers signed independently.`,
                metadata: { lease_id: lease.id, unit_id: lease.unit_id, signer_count: counts.total },
              },
              tx
            );

            const propInfo = (await tx.get<{ property_id: number; unit_number: string }>(
              'SELECT property_id, unit_number FROM "Unit" WHERE id = ?',
              lease.unit_id
            ))!;
            const staffIds = await resolveEscalationStaffRecipients(tx, propInfo.property_id);
            const notifyIds = Array.from(new Set([lease.tenant_id, ...staffIds]));
            for (const recipientId of notifyIds) {
              await createNotification(
                {
                  recipientId,
                  title: `Lease Activated (${lease.lease_number})`,
                  body: `All required signatures are complete for ${lease.lease_number} (Unit ${propInfo.unit_number}). The lease is now Active.`,
                  category: 'Lease',
                  relatedEntityType: 'Lease',
                  relatedEntityId: lease.id,
                },
                tx
              );
            }
          } else if (nextStatus === 'Declined') {
            const propInfo = (await tx.get<{ property_id: number; unit_number: string }>(
              'SELECT property_id, unit_number FROM "Unit" WHERE id = ?',
              lease.unit_id
            ))!;
            const staffIds = await resolveEscalationStaffRecipients(tx, propInfo.property_id);
            for (const recipientId of staffIds) {
              await createNotification(
                {
                  recipientId,
                  title: `Lease Signature Declined (${lease.lease_number})`,
                  body: `${signer.signer_name} (${signer.signer_role}) declined to sign ${lease.lease_number} (Unit ${propInfo.unit_number}).`,
                  category: 'Lease',
                  relatedEntityType: 'Lease',
                  relatedEntityId: lease.id,
                },
                tx
              );
            }
          }

          const unitAfter = (await tx.get<{ status: string }>(
            'SELECT status FROM "Unit" WHERE id = ?',
            lease.unit_id
          ))!;

          await logAudit(
            {
              actorId: user.id,
              action: 'LEASE_SIGNER_UPDATED',
              entityType: 'LeaseSigner',
              entityId: signerId,
              summary: `${signer.signer_name} marked lease #${signer.lease_id} signature as ${nextStatus}.`,
            },
            tx
          );

          return {
            signed_status: nextStatus,
            lease_status: finalLeaseStatus,
            unit_status: unitAfter.status,
          };
        },
        { immediate: true }
      );

      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ReservationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (isUniqueConstraintError(err)) {
        res.status(409).json({ error: 'Unit already has an active lease conflict.' });
        return;
      }
      throw err;
    }
  })
);

apiRouter.post(
  '/leases/:id/remind-signers',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const leaseId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(leaseId) || !(await canAccessLease(user, leaseId))) {
      res.status(403).json({ error: 'Access denied to this lease.' });
      return;
    }

    const lease = await asyncDb.get<{
      id: number;
      lease_number: string;
      status: string;
      unit_number: string;
      property_name: string;
    }>(
      `SELECT l.id, l.lease_number, l.status, u.unit_number, p.name as property_name
       FROM "Lease" l
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       WHERE l.id = ?`,
      leaseId
    );

    if (!lease) {
      res.status(404).json({ error: 'Lease not found.' });
      return;
    }
    if (lease.status !== 'Pending Signature') {
      res.status(409).json({
        error: `Signature reminders can only be sent for Pending Signature leases (current status: ${lease.status}).`,
      });
      return;
    }

    const pendingSigners = await asyncDb.all<{
      id: number;
      user_id: number | null;
      signer_name: string;
      signer_email: string;
      signer_role: string;
    }>(
      `SELECT ls.id, ls.user_id, ls.signer_name, ls.signer_email, ls.signer_role
       FROM "LeaseSigner" ls
       WHERE ls.lease_id = ? AND ls.signed_status = 'Pending'
       ORDER BY ls.id ASC`,
      leaseId
    );

    let remindedCount = 0;
    for (const signer of pendingSigners) {
      let recipientId = signer.user_id;
      if (!recipientId) {
        const matched = await asyncDb.get<{ id: number }>(
          `SELECT id FROM "User" WHERE LOWER(email) = ? AND status = 'Active'`,
          signer.signer_email.trim().toLowerCase()
        );
        recipientId = matched?.id ?? null;
      }
      if (recipientId) {
        await createNotification({
          recipientId,
          title: `Signature Reminder: ${lease.lease_number}`,
          body: `Please review and sign lease ${lease.lease_number} for ${lease.property_name} Unit ${lease.unit_number}.`,
          category: 'Lease',
          relatedEntityType: 'Lease',
          relatedEntityId: lease.id,
        });
        remindedCount += 1;
      }
    }

    await logAudit({
      actorId: user.id,
      action: 'LEASE_SIGNERS_REMINDED',
      entityType: 'Lease',
      entityId: lease.id,
      summary: `Sent signature reminder for ${lease.lease_number} (${remindedCount} pending signer recipient(s) notified).`,
      metadata: {
        lease_id: lease.id,
        pending_signer_ids: pendingSigners.map((s) => s.id),
        reminded_count: remindedCount,
      },
    });

    res.json({
      ok: true,
      reminded_count: remindedCount,
      pending_signers: pendingSigners.map((s) => ({
        id: s.id,
        signer_name: s.signer_name,
        signer_role: s.signer_role,
      })),
    });
  })
);

apiRouter.get(
  '/documents',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Contractors do not have access to lease documents.' });
      return;
    }

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT d.*, l.lease_number, up.full_name as uploaded_by_name
         FROM "Document" d
         LEFT JOIN "Lease" l ON d.lease_id = l.id
         JOIN "User" up ON d.uploaded_by = up.id
         WHERE d.user_id = ? OR l.tenant_id = ?
         ORDER BY d.created_at DESC`,
        user.id,
        user.id
      );
      res.json({ documents: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT DISTINCT d.*, l.lease_number, up.full_name as uploaded_by_name, u.full_name as subject_user_name
       FROM "Document" d
       LEFT JOIN "Lease" l ON d.lease_id = l.id
       LEFT JOIN "Unit" un ON l.unit_id = un.id
       JOIN "User" up ON d.uploaded_by = up.id
       LEFT JOIN "User" u ON d.user_id = u.id
       WHERE ${user.role_name === 'Admin' ? '1=1' : `un.property_id IN (${propIn})`}
       ORDER BY d.created_at DESC`,
      ...(user.role_name === 'Admin' ? [] : propIds)
    );

    res.json({ documents: rows });
  })
);

apiRouter.post(
  '/documents',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Contractors cannot upload lease documents.' });
      return;
    }

    const { title, category, file_url, file_size, lease_id, user_id } = req.body ?? {};
    const categoryStr = typeof category === 'string' ? category.trim() : '';
    if (!title || !DOCUMENT_CATEGORIES.has(categoryStr) || !file_url || !isSafeUrl(String(file_url))) {
      res.status(400).json({ error: 'Valid document title, category, and safe URL are required.' });
      return;
    }

    const parsedLeaseId = parseOptionalPositiveIntId(lease_id);
    if (!parsedLeaseId.ok) {
      res.status(400).json({ error: 'Invalid lease_id.' });
      return;
    }
    const leaseIdNum = parsedLeaseId.value;
    if (leaseIdNum && !(await canAccessLease(user, leaseIdNum))) {
      res.status(403).json({ error: 'Access denied to the referenced lease.' });
      return;
    }

    const parsedSubjectUser = parseOptionalPositiveIntId(user_id);
    if (!parsedSubjectUser.ok) {
      res.status(400).json({ error: 'Invalid user_id.' });
      return;
    }
    const subjectUserId = user.role_name === 'Tenant' ? user.id : parsedSubjectUser.value;
    if (subjectUserId !== null && subjectUserId !== user.id) {
      const targetUser = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', subjectUserId);
      if (!targetUser) {
        res.status(400).json({ error: 'Referenced user was not found.' });
        return;
      }
    }

    const result = await asyncDb.insert(
      `INSERT INTO "Document" (title, category, file_url, file_size, user_id, lease_id, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      String(title).trim(),
      categoryStr,
      String(file_url).trim(),
      file_size ? String(file_size) : '320 KB',
      subjectUserId,
      leaseIdNum,
      user.id
    );

    const newId = Number(result.lastInsertRowid);
    await logAudit({
      actorId: user.id,
      action: 'DOCUMENT_UPLOADED',
      entityType: 'Document',
      entityId: newId,
      summary: `Uploaded document "${String(title).trim()}" (${String(category)}).`,
    });

    res.status(201).json({ id: newId });
  })
);

// ============================================================================
// F. FINANCIAL MANAGEMENT (INVOICES, PAYMENTS, LEDGER)
// ============================================================================
apiRouter.get(
  '/invoices',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Contractors cannot access tenant invoices.' });
      return;
    }

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT i.*, l.lease_number, u.unit_number, p.name as property_name, t.full_name as tenant_name
         FROM "Invoice" i
         JOIN "Lease" l ON i.lease_id = l.id
         JOIN "Unit" u ON l.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" t ON l.tenant_id = t.id
         WHERE l.tenant_id = ?
         ORDER BY i.due_date DESC`,
        user.id
      );
      res.json({ invoices: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT i.*, l.lease_number, u.unit_number, p.name as property_name, p.id as property_id, t.full_name as tenant_name
       FROM "Invoice" i
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       WHERE u.property_id IN (${propIn})
       ORDER BY i.due_date DESC`,
      ...propIds
    );
    res.json({ invoices: rows });
  })
);

apiRouter.get(
  '/invoices/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const invoiceId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(invoiceId) || !(await canAccessInvoice(user, invoiceId))) {
      res.status(403).json({ error: 'Access denied to this invoice.' });
      return;
    }

    const invoice = await asyncDb.get(
      `SELECT i.*, l.lease_number, l.tenant_id, u.unit_number, p.id as property_id, p.name as property_name,
              t.full_name as tenant_name, t.email as tenant_email
       FROM "Invoice" i
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       WHERE i.id = ?`,
      invoiceId
    );

    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    const payments = await asyncDb.all(
      `SELECT pt.*, rb.full_name as recorded_by_name
       FROM "PaymentTransaction" pt
       JOIN "User" rb ON pt.recorded_by = rb.id
       WHERE pt.invoice_id = ?
       ORDER BY pt.payment_date DESC, pt.id DESC`,
      invoiceId
    );

    const ledgerEntries =
      user.role_name === 'Tenant'
        ? []
        : await asyncDb.all(
            'SELECT * FROM "LedgerEntry" WHERE invoice_id = ? ORDER BY entry_date DESC, id DESC',
            invoiceId
          );

    res.json({ invoice, payments, ledgerEntries });
  })
);

apiRouter.post(
  '/invoices',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { lease_id, issue_date, due_date, amount, description, status } = req.body ?? {};
    const leaseId = parsePositiveIntId(lease_id);
    if (!leaseId) {
      res.status(400).json({ error: 'Valid lease_id is required.' });
      return;
    }
    if (!(await canAccessLease(user, leaseId))) {
      res.status(403).json({ error: 'Access denied to this lease.' });
      return;
    }

    const amt = Number(amount);
    const dueStr = typeof due_date === 'string' ? due_date.trim() : '';
    const issueStr =
      issue_date !== undefined && issue_date !== null && String(issue_date).trim() !== ''
        ? String(issue_date).trim()
        : new Date().toISOString().slice(0, 10);
    const invStatus = status !== undefined && String(status).trim() !== '' ? String(status).trim() : 'Pending';

    if (!parseYMD(dueStr) || !parseYMD(issueStr) || !description || !Number.isFinite(amt) || amt <= 0) {
      res.status(400).json({ error: 'Valid dates, description, and a positive amount are required.' });
      return;
    }
    if (!INVOICE_STATUSES.has(invStatus)) {
      res.status(400).json({ error: 'Invalid invoice status.' });
      return;
    }

    const lease = await asyncDb.get<{ tenant_id: number; property_id: number; unit_number: string }>(
      `SELECT l.tenant_id, u.property_id, u.unit_number
       FROM "Lease" l JOIN "Unit" u ON l.unit_id = u.id WHERE l.id = ?`,
      leaseId
    );
    if (!lease) {
      res.status(404).json({ error: 'Lease not found.' });
      return;
    }

    const { invId, invNumber } = await asyncDb.transaction(
      async (tx) => {
        const year = new Date().getFullYear();
        let chosenNumber = '';
        for (let attempt = 0; attempt < 8; attempt++) {
          const suffix =
            attempt < 5
              ? String(crypto.randomInt(1000, 10000))
              : crypto.randomBytes(3).toString('hex').toUpperCase();
          const candidate = `INV-${year}-${suffix}`;
          const exists = await tx.get(
            'SELECT 1 FROM "Invoice" WHERE invoice_number = ? LIMIT 1',
            candidate
          );
          if (!exists) {
            chosenNumber = candidate;
            break;
          }
        }
        if (!chosenNumber) {
          throw new Error('Failed to generate unique invoice number.');
        }

        const ins = await tx.insert(
          `INSERT INTO "Invoice" (lease_id, invoice_number, issue_date, due_date, amount, paid_amount, description, status)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
          leaseId,
          chosenNumber,
          issueStr,
          dueStr,
          amt,
          String(description).trim(),
          invStatus
        );

        const id = Number(ins.lastInsertRowid);
        await createNotification(
          {
            recipientId: lease.tenant_id,
            title: `New Invoice Issued (${chosenNumber})`,
            body: `Invoice for $${amt.toLocaleString()} (${String(description).trim()}) is due on ${dueStr}.`,
            category: 'Financial',
            relatedEntityType: 'Invoice',
            relatedEntityId: id,
          },
          tx
        );
        return { invId: id, invNumber: chosenNumber };
      },
      { immediate: true }
    );

    await logAudit({
      actorId: user.id,
      action: 'INVOICE_CREATED',
      entityType: 'Invoice',
      entityId: invId,
      summary: `Issued invoice ${invNumber} ($${amt}) for lease #${leaseId}.`,
    });

    res.status(201).json({ id: invId, invoice_number: invNumber });
  })
);

apiRouter.get(
  '/payments',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT pt.*, i.invoice_number, l.lease_number, u.unit_number, p.name as property_name, rb.full_name as recorded_by_name
         FROM "PaymentTransaction" pt
         JOIN "Invoice" i ON pt.invoice_id = i.id
         JOIN "Lease" l ON i.lease_id = l.id
         JOIN "Unit" u ON l.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" rb ON pt.recorded_by = rb.id
         WHERE l.tenant_id = ?
         ORDER BY pt.payment_date DESC, pt.id DESC`,
        user.id
      );
      res.json({ payments: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT pt.*, i.invoice_number, l.lease_number, u.unit_number, p.name as property_name,
              t.full_name as tenant_name, rb.full_name as recorded_by_name
       FROM "PaymentTransaction" pt
       JOIN "Invoice" i ON pt.invoice_id = i.id
       JOIN "Lease" l ON i.lease_id = l.id
       JOIN "Unit" u ON l.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON l.tenant_id = t.id
       JOIN "User" rb ON pt.recorded_by = rb.id
       WHERE u.property_id IN (${propIn})
       ORDER BY pt.payment_date DESC, pt.id DESC`,
      ...propIds
    );
    res.json({ payments: rows });
  })
);

// Honest manual/offline payment recording (no simulated card gateway!)
apiRouter.post(
  '/payments',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { invoice_id, amount, payment_method, transaction_ref, payment_date, notes } = req.body ?? {};
    const invoiceId = parsePositiveIntId(invoice_id);
    if (!invoiceId) {
      res.status(400).json({ error: 'Valid invoice_id is required.' });
      return;
    }
    if (!(await canAccessInvoice(user, invoiceId))) {
      res.status(403).json({ error: 'Access denied to this invoice.' });
      return;
    }

    const methodStr = typeof payment_method === 'string' ? payment_method.trim() : '';
    if (!transaction_ref || !PAYMENT_METHODS.has(methodStr)) {
      res.status(400).json({ error: 'Valid payment method and external transaction reference are required.' });
      return;
    }

    const amt = Number(amount);
    const payDate =
      payment_date !== undefined && payment_date !== null && String(payment_date).trim() !== ''
        ? String(payment_date).trim()
        : new Date().toISOString().slice(0, 10);
    if (!parseYMD(payDate)) {
      res.status(400).json({ error: 'Payment date must be a valid YYYY-MM-DD date.' });
      return;
    }

    const { paymentId, invoiceNumber } = await asyncDb.transaction(
      async (tx) => {
        const invoice = await tx.get<any>(
          `SELECT i.*, l.tenant_id, u.property_id, u.unit_number
           FROM "Invoice" i
           JOIN "Lease" l ON i.lease_id = l.id
           JOIN "Unit" u ON l.unit_id = u.id
           WHERE i.id = ?${forUpdateClause(tx, 'i')}`,
          invoiceId
        );

        if (!invoice) {
          throw new ReservationError(404, 'Invoice not found.');
        }
        if (invoice.status === 'Void' || invoice.status === 'Paid') {
          throw new ReservationError(400, `Cannot record payment against a ${invoice.status} invoice.`);
        }

        const remaining = Number((Number(invoice.amount) - Number(invoice.paid_amount)).toFixed(2));
        if (!Number.isFinite(amt) || amt <= 0 || amt > remaining + 0.01) {
          throw new ReservationError(400, `Payment amount must be between $0.01 and $${remaining.toFixed(2)}.`);
        }

        const ins = await tx.insert(
          `INSERT INTO "PaymentTransaction" (invoice_id, recorded_by, transaction_ref, amount, payment_method, payment_date, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, 'Recorded', ?)`,
          invoiceId,
          user.id,
          String(transaction_ref).trim(),
          amt,
          String(payment_method),
          payDate,
          notes ? String(notes).trim() : ''
        );
        const pid = Number(ins.lastInsertRowid);

        const newPaid = Number((Number(invoice.paid_amount) + amt).toFixed(2));
        const newStatus = newPaid >= Number(invoice.amount) ? 'Paid' : 'Partially Paid';
        await tx.run(`UPDATE "Invoice" SET paid_amount = ?, status = ? WHERE id = ?`, newPaid, newStatus, invoiceId);

        await tx.run(
          `INSERT INTO "LedgerEntry" (property_id, invoice_id, payment_transaction_id, entry_date, entry_type, category, amount, description)
           VALUES (?, ?, ?, ?, 'Credit', 'Rent Payment', ?, ?)`,
          invoice.property_id,
          invoiceId,
          pid,
          payDate,
          amt,
          `${String(payment_method)} ${String(transaction_ref).trim()} — ${invoice.invoice_number}`
        );

        await createNotification(
          {
            recipientId: invoice.tenant_id,
            title: `Payment Recorded (${invoice.invoice_number})`,
            body: `A ${payment_method} payment of $${amt.toLocaleString()} (Ref: ${String(transaction_ref).trim()}) was recorded. Invoice status: ${newStatus}.`,
            category: 'Financial',
            relatedEntityType: 'Invoice',
            relatedEntityId: invoiceId,
          },
          tx
        );

        return { paymentId: pid, invoiceNumber: invoice.invoice_number };
      },
      { immediate: true }
    );

    await logAudit({
      actorId: user.id,
      action: 'PAYMENT_RECORDED',
      entityType: 'PaymentTransaction',
      entityId: paymentId,
      summary: `Recorded ${payment_method} payment of $${amt} for ${invoiceNumber} (Ref: ${String(transaction_ref).trim()}).`,
    });

    res.status(201).json({ id: paymentId });
  })
);

apiRouter.get(
  '/ledger',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);

    const rows = await asyncDb.all(
      `SELECT le.*, p.name as property_name, i.invoice_number, pt.transaction_ref
       FROM "LedgerEntry" le
       JOIN "Property" p ON le.property_id = p.id
       LEFT JOIN "Invoice" i ON le.invoice_id = i.id
       LEFT JOIN "PaymentTransaction" pt ON le.payment_transaction_id = pt.id
       WHERE le.property_id IN (${propIn})
       ORDER BY le.entry_date DESC, le.id DESC`,
      ...propIds
    );

    res.json({ entries: rows });
  })
);

apiRouter.post(
  '/ledger',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { property_id, entry_date, entry_type, category, amount, description } = req.body ?? {};
    const propId = parsePositiveIntId(property_id);
    if (!propId) {
      res.status(400).json({ error: 'Valid property_id is required.' });
      return;
    }
    if (!(await canManageProperty(user, propId))) {
      res.status(403).json({ error: 'Access denied to this property.' });
      return;
    }

    const amt = Number(amount);
    const entryTypeStr = typeof entry_type === 'string' ? entry_type.trim() : '';
    const categoryStr = typeof category === 'string' ? category.trim() : '';
    const entryDateStr =
      entry_date !== undefined && entry_date !== null && String(entry_date).trim() !== ''
        ? String(entry_date).trim()
        : new Date().toISOString().slice(0, 10);

    if (
      !LEDGER_ENTRY_TYPES.has(entryTypeStr) ||
      !LEDGER_CATEGORIES.has(categoryStr) ||
      !parseYMD(entryDateStr) ||
      !description ||
      !Number.isFinite(amt) ||
      amt <= 0
    ) {
      res.status(400).json({ error: 'Valid entry type, category, date, description, and positive amount are required.' });
      return;
    }

    const result = await asyncDb.insert(
      `INSERT INTO "LedgerEntry" (property_id, entry_date, entry_type, category, amount, description)
       VALUES (?, ?, ?, ?, ?, ?)`,
      propId,
      entryDateStr,
      entryTypeStr,
      categoryStr,
      amt,
      String(description).trim()
    );

    const newId = Number(result.lastInsertRowid);
    await logAudit({
      actorId: user.id,
      action: 'LEDGER_ENTRY_CREATED',
      entityType: 'LedgerEntry',
      entityId: newId,
      summary: `Logged ${entry_type} ledger entry ($${amt} · ${category}) for property #${propId}.`,
    });

    res.status(201).json({ id: newId });
  })
);

// ============================================================================
// G. MAINTENANCE TICKETS, ATTACHMENTS, WORK ORDERS & STATUS HISTORY
// ============================================================================
apiRouter.get(
  '/tickets',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;

    if (user.role_name === 'Tenant') {
      const rows = await asyncDb.all(
        `SELECT mt.*, u.unit_number, p.name as property_name, t.full_name as tenant_name
         FROM "MaintenanceTicket" mt
         JOIN "Unit" u ON mt.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" t ON mt.tenant_id = t.id
         WHERE mt.tenant_id = ?
         ORDER BY mt.updated_at DESC`,
        user.id
      );
      res.json({ tickets: rows });
      return;
    }

    if (user.role_name === 'Contractor') {
      const rows = await asyncDb.all(
        `SELECT DISTINCT mt.*, u.unit_number, p.name as property_name, t.full_name as tenant_name
         FROM "MaintenanceTicket" mt
         JOIN "WorkOrder" w ON w.ticket_id = mt.id
         JOIN "Unit" u ON mt.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" t ON mt.tenant_id = t.id
         WHERE w.contractor_id = ?
         ORDER BY mt.updated_at DESC`,
        user.id
      );
      res.json({ tickets: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT mt.*, u.unit_number, p.name as property_name, p.id as property_id, t.full_name as tenant_name
       FROM "MaintenanceTicket" mt
       JOIN "Unit" u ON mt.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON mt.tenant_id = t.id
       WHERE u.property_id IN (${propIn})
       ORDER BY mt.updated_at DESC`,
      ...propIds
    );
    res.json({ tickets: rows });
  })
);

apiRouter.get(
  '/tickets/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const ticketId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(ticketId) || !(await canAccessTicket(user, ticketId))) {
      res.status(403).json({ error: 'Access denied to this maintenance ticket.' });
      return;
    }

    const ticket = await asyncDb.get(
      `SELECT mt.*, u.unit_number, p.id as property_id, p.name as property_name, p.address_line1,
              t.full_name as tenant_name, t.email as tenant_email, t.phone as tenant_phone
       FROM "MaintenanceTicket" mt
       JOIN "Unit" u ON mt.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" t ON mt.tenant_id = t.id
       WHERE mt.id = ?`,
      ticketId
    );

    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    const attachments = await asyncDb.all(
      `SELECT ta.*, u.full_name as uploaded_by_name
       FROM "TicketAttachment" ta
       JOIN "User" u ON ta.uploaded_by = u.id
       WHERE ta.ticket_id = ?
       ORDER BY ta.created_at DESC`,
      ticketId
    );

    const workOrders =
      user.role_name === 'Contractor'
        ? await asyncDb.all(
            `SELECT w.*, c.full_name as contractor_name, c.company_name, ab.full_name as assigned_by_name
             FROM "WorkOrder" w
             JOIN "User" c ON w.contractor_id = c.id
             JOIN "User" ab ON w.assigned_by = ab.id
             WHERE w.ticket_id = ? AND w.contractor_id = ?
             ORDER BY w.created_at DESC`,
            ticketId,
            user.id
          )
        : await asyncDb.all(
            `SELECT w.*, c.full_name as contractor_name, c.company_name, ab.full_name as assigned_by_name
             FROM "WorkOrder" w
             JOIN "User" c ON w.contractor_id = c.id
             JOIN "User" ab ON w.assigned_by = ab.id
             WHERE w.ticket_id = ?
             ORDER BY w.created_at DESC`,
            ticketId
          );

    const statusHistory = await asyncDb.all(
      `SELECT h.*, u.full_name as changed_by_name
       FROM "TicketStatusHistory" h
       JOIN "User" u ON h.changed_by = u.id
       WHERE h.ticket_id = ?
       ORDER BY h.changed_at ASC, h.id ASC`,
      ticketId
    );

    res.json({ ticket, attachments, workOrders, statusHistory });
  })
);

apiRouter.post(
  '/tickets',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Contractor') {
      res.status(403).json({ error: 'Contractors cannot create maintenance tickets.' });
      return;
    }

    const { unit_id, tenant_id, title, description, category, priority, attachment_url, attachment_name } =
      req.body ?? {};
    const unitId = parsePositiveIntId(unit_id);
    const ticketCategory = category !== undefined && String(category).trim() !== '' ? String(category).trim() : 'General';
    const ticketPriority = priority !== undefined && String(priority).trim() !== '' ? String(priority).trim() : 'Medium';

    if (!unitId || !title || !description) {
      res.status(400).json({ error: 'Valid unit_id, title, and description are required.' });
      return;
    }
    if (!TICKET_CATEGORIES.has(ticketCategory)) {
      res.status(400).json({ error: 'Invalid maintenance category.' });
      return;
    }
    if (!TICKET_PRIORITIES.has(ticketPriority)) {
      res.status(400).json({ error: 'Invalid ticket priority.' });
      return;
    }

    let resolvedTenantId = user.id;
    if (user.role_name === 'Tenant') {
      const activeLease = await asyncDb.get(
        `SELECT id FROM "Lease" WHERE unit_id = ? AND tenant_id = ? AND status IN ('Active', 'Expiring Soon')`,
        unitId,
        user.id
      );
      if (!activeLease) {
        res.status(403).json({ error: 'You can only submit tickets for your actively leased unit.' });
        return;
      }
    } else {
      if (!(await canAccessUnit(user, unitId))) {
        res.status(403).json({ error: 'Access denied to this unit.' });
        return;
      }
      const parsedTenantId = parseOptionalPositiveIntId(tenant_id);
      if (!parsedTenantId.ok) {
        res.status(400).json({ error: 'Invalid tenant_id.' });
        return;
      }
      if (parsedTenantId.value !== null) {
        const tenantRow = await asyncDb.get('SELECT id FROM "User" WHERE id = ?', parsedTenantId.value);
        if (!tenantRow) {
          res.status(400).json({ error: 'Referenced tenant was not found.' });
          return;
        }
        resolvedTenantId = parsedTenantId.value;
      } else {
        const lease = await asyncDb.get<{ tenant_id: number }>(
          `SELECT tenant_id FROM "Lease" WHERE unit_id = ? AND status IN ('Active', 'Expiring Soon') LIMIT 1`,
          unitId
        );
        resolvedTenantId = lease?.tenant_id ?? user.id;
      }
    }

    const unitInfo = await asyncDb.get<{
      unit_number: string;
      property_id: number;
      property_name: string;
      manager_id: number | null;
    }>(
      'SELECT u.unit_number, p.id as property_id, p.name as property_name, p.manager_id FROM "Unit" u JOIN "Property" p ON u.property_id = p.id WHERE u.id = ?',
      unitId
    );
    if (!unitInfo) {
      res.status(404).json({ error: 'Unit not found.' });
      return;
    }

    const { ticketId, ticketNumber } = await asyncDb.transaction(
      async (tx) => {
        const year = new Date().getFullYear();
        let chosenNumber = '';
        for (let attempt = 0; attempt < 8; attempt++) {
          const suffix =
            attempt < 5
              ? String(crypto.randomInt(100, 1000))
              : crypto.randomBytes(3).toString('hex').toUpperCase();
          const candidate = `MNT-${year}-${suffix}`;
          const exists = await tx.get(
            'SELECT 1 FROM "MaintenanceTicket" WHERE ticket_number = ? LIMIT 1',
            candidate
          );
          if (!exists) {
            chosenNumber = candidate;
            break;
          }
        }
        if (!chosenNumber) {
          throw new Error('Failed to generate unique ticket number.');
        }

        const ins = await tx.insert(
          `INSERT INTO "MaintenanceTicket" (unit_id, tenant_id, ticket_number, title, description, category, priority, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Open')`,
          unitId,
          resolvedTenantId,
          chosenNumber,
          String(title).trim(),
          String(description).trim(),
          ticketCategory,
          ticketPriority
        );
        const id = Number(ins.lastInsertRowid);

        await tx.run(
          `INSERT INTO "TicketStatusHistory" (ticket_id, changed_by, from_status, to_status, note)
           VALUES (?, ?, NULL, 'Open', ?)`,
          id,
          user.id,
          `Ticket submitted by ${user.full_name}.`
        );

        if (attachment_url && isSafeUrl(String(attachment_url))) {
          await tx.run(
            `INSERT INTO "TicketAttachment" (ticket_id, uploaded_by, file_name, file_url, file_type)
             VALUES (?, ?, ?, ?, 'image/jpeg')`,
            id,
            user.id,
            attachment_name ? String(attachment_name).trim() : 'attachment.jpg',
            String(attachment_url).trim()
          );
        }

        if (unitInfo.manager_id && unitInfo.manager_id !== user.id) {
          await createNotification(
            {
              recipientId: unitInfo.manager_id,
              title: `New Maintenance Ticket (${chosenNumber})`,
              body: `${String(title).trim()} at ${unitInfo.property_name} · Unit ${unitInfo.unit_number}.`,
              category: 'Maintenance',
              relatedEntityType: 'MaintenanceTicket',
              relatedEntityId: id,
            },
            tx
          );
        }

        return { ticketId: id, ticketNumber: chosenNumber };
      },
      { immediate: true }
    );

    await logAudit({
      actorId: user.id,
      action: 'TICKET_CREATED',
      entityType: 'MaintenanceTicket',
      entityId: ticketId,
      summary: `Submitted maintenance ticket ${ticketNumber}: ${String(title).trim()}.`,
    });

    res.status(201).json({ id: ticketId, ticket_number: ticketNumber });
  })
);

apiRouter.patch(
  '/tickets/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const ticketId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!ticketId) {
      res.status(400).json({ error: 'Invalid ticket ID.' });
      return;
    }
    if (req.body?.status !== undefined && !TICKET_STATUSES.has(String(req.body.status))) {
      res.status(400).json({ error: 'Invalid ticket status.' });
      return;
    }
    if (req.body?.priority !== undefined && !TICKET_PRIORITIES.has(String(req.body.priority))) {
      res.status(400).json({ error: 'Invalid ticket priority.' });
      return;
    }

    const result = await asyncDb.transaction(
      async (tx) => {
        if (!(await canAccessTicket(user, ticketId, tx))) {
          throw new ReservationError(403, 'Access denied.');
        }

        const existing = await tx.get<any>(
          `SELECT * FROM "MaintenanceTicket" WHERE id = ?${forUpdateClause(tx)}`,
          ticketId
        );
        if (!existing) {
          throw new ReservationError(404, 'Ticket not found.');
        }

        const nextStatus = req.body?.status ?? existing.status;
        const nextPriority = req.body?.priority ?? existing.priority;
        const note = req.body?.note ? String(req.body.note).trim() : `Status changed to ${nextStatus}.`;
        const nowTs = nowUtcSql();

        await tx.run(
          `UPDATE "MaintenanceTicket" SET status = ?, priority = ?, updated_at = ? WHERE id = ?`,
          nextStatus,
          nextPriority,
          nowTs,
          ticketId
        );

        if (nextStatus !== existing.status) {
          await tx.run(
            `INSERT INTO "TicketStatusHistory" (ticket_id, changed_by, from_status, to_status, note)
             VALUES (?, ?, ?, ?, ?)`,
            ticketId,
            user.id,
            existing.status,
            nextStatus,
            note
          );

          await createNotification(
            {
              recipientId: existing.tenant_id,
              title: `Ticket ${existing.ticket_number} Updated`,
              body: `Status changed from ${existing.status} to ${nextStatus}.`,
              category: 'Maintenance',
              relatedEntityType: 'MaintenanceTicket',
              relatedEntityId: ticketId,
            },
            tx
          );
        }

        await logAudit(
          {
            actorId: user.id,
            action: 'TICKET_UPDATED',
            entityType: 'MaintenanceTicket',
            entityId: ticketId,
            summary: `Updated ticket ${existing.ticket_number} (${nextStatus}, ${nextPriority}).`,
          },
          tx
        );

        return { ok: true };
      },
      { immediate: true }
    );

    res.json(result);
  })
);

apiRouter.post(
  '/tickets/:id/attachments',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const ticketId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!ticketId) {
      res.status(400).json({ error: 'Invalid ticket ID.' });
      return;
    }
    if (!(await canAccessTicket(user, ticketId))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const ticketExists = await asyncDb.get('SELECT id FROM "MaintenanceTicket" WHERE id = ?', ticketId);
    if (!ticketExists) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    const { file_name, file_url, file_type } = req.body ?? {};
    if (!file_name || !file_url || !isSafeUrl(String(file_url))) {
      res.status(400).json({ error: 'Valid file name and safe file URL are required.' });
      return;
    }

    const ins = await asyncDb.insert(
      `INSERT INTO "TicketAttachment" (ticket_id, uploaded_by, file_name, file_url, file_type)
       VALUES (?, ?, ?, ?, ?)`,
      ticketId,
      user.id,
      String(file_name).trim(),
      String(file_url).trim(),
      file_type ? String(file_type).trim() : 'image/jpeg'
    );

    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  })
);

apiRouter.get(
  '/work-orders',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    if (user.role_name === 'Tenant') {
      res.status(403).json({ error: 'Tenants view progress through Maintenance Tickets.' });
      return;
    }

    if (user.role_name === 'Contractor') {
      const rows = await asyncDb.all(
        `SELECT w.*, mt.ticket_number, mt.title as ticket_title, mt.description as ticket_description,
                mt.category, mt.priority, u.unit_number, p.name as property_name, p.address_line1, p.city,
                c.full_name as contractor_name
         FROM "WorkOrder" w
         JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
         JOIN "Unit" u ON mt.unit_id = u.id
         JOIN "Property" p ON u.property_id = p.id
         JOIN "User" c ON w.contractor_id = c.id
         WHERE w.contractor_id = ?
         ORDER BY w.created_at DESC`,
        user.id
      );
      res.json({ workOrders: rows });
      return;
    }

    const propIds = await getAccessiblePropertyIds(user);
    const propIn = sqlInPlaceholders(propIds);
    const rows = await asyncDb.all(
      `SELECT w.*, mt.ticket_number, mt.title as ticket_title, mt.category, mt.priority,
              u.unit_number, p.name as property_name, c.full_name as contractor_name, c.company_name
       FROM "WorkOrder" w
       JOIN "MaintenanceTicket" mt ON w.ticket_id = mt.id
       JOIN "Unit" u ON mt.unit_id = u.id
       JOIN "Property" p ON u.property_id = p.id
       JOIN "User" c ON w.contractor_id = c.id
       WHERE u.property_id IN (${propIn})
       ORDER BY w.created_at DESC`,
      ...propIds
    );
    res.json({ workOrders: rows });
  })
);

apiRouter.post(
  '/work-orders',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { ticket_id, contractor_id, scope_of_work, scheduled_date, estimated_cost } = req.body ?? {};
    const ticketId = parsePositiveIntId(ticket_id);
    const contractorId = parsePositiveIntId(contractor_id);

    if (!ticketId || !contractorId) {
      res.status(400).json({ error: 'Valid ticket_id and contractor_id are required.' });
      return;
    }
    if (!(await canAccessTicket(user, ticketId))) {
      res.status(403).json({ error: 'Access denied to this ticket.' });
      return;
    }

    const contractor = await asyncDb.get<{ id: number; full_name: string; role_name: string }>(
      `SELECT u.id, u.full_name, r.name as role_name FROM "User" u JOIN "Role" r ON u.role_id = r.id WHERE u.id = ?`,
      contractorId
    );

    if (!contractor || contractor.role_name !== 'Contractor') {
      res.status(400).json({ error: 'Valid contractor is required.' });
      return;
    }

    const schedStr = typeof scheduled_date === 'string' ? scheduled_date.trim() : '';
    const estCostNum =
      estimated_cost !== undefined && estimated_cost !== null && String(estimated_cost).trim() !== ''
        ? Number(estimated_cost)
        : 0;
    if (!scope_of_work || !parseYMD(schedStr)) {
      res.status(400).json({ error: 'Scope of work and valid YYYY-MM-DD scheduled date are required.' });
      return;
    }
    if (!Number.isFinite(estCostNum) || estCostNum < 0) {
      res.status(400).json({ error: 'Estimated cost must be a valid non-negative number.' });
      return;
    }

    const ticket = await asyncDb.get<any>('SELECT * FROM "MaintenanceTicket" WHERE id = ?', ticketId);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const nowTs = nowUtcSql();

    const { woId, woNumber } = await asyncDb.transaction(
      async (tx) => {
        const year = new Date().getFullYear();
        let chosenNumber = '';
        for (let attempt = 0; attempt < 8; attempt++) {
          const suffix =
            attempt < 5
              ? String(crypto.randomInt(100, 1000))
              : crypto.randomBytes(3).toString('hex').toUpperCase();
          const candidate = `WO-${year}-${suffix}`;
          const exists = await tx.get(
            'SELECT 1 FROM "WorkOrder" WHERE work_order_number = ? LIMIT 1',
            candidate
          );
          if (!exists) {
            chosenNumber = candidate;
            break;
          }
        }
        if (!chosenNumber) {
          throw new Error('Failed to generate unique work order number.');
        }

        const ins = await tx.insert(
          `INSERT INTO "WorkOrder" (ticket_id, contractor_id, assigned_by, work_order_number, scope_of_work, scheduled_date, estimated_cost, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Assigned')`,
          ticketId,
          contractorId,
          user.id,
          chosenNumber,
          String(scope_of_work).trim(),
          schedStr,
          estCostNum
        );

        const id = Number(ins.lastInsertRowid);
        if (ticket.status === 'Open' || ticket.status === 'In Review') {
          await tx.run(`UPDATE "MaintenanceTicket" SET status = 'Assigned', updated_at = ? WHERE id = ?`, nowTs, ticketId);
          await tx.run(
            `INSERT INTO "TicketStatusHistory" (ticket_id, changed_by, from_status, to_status, note)
             VALUES (?, ?, ?, 'Assigned', ?)`,
            ticketId,
            user.id,
            ticket.status,
            `Assigned Work Order ${chosenNumber} to ${contractor.full_name}.`
          );
        }

        await createNotification(
          {
            recipientId: contractorId,
            title: `New Work Order Assigned (${chosenNumber})`,
            body: `Scheduled for ${schedStr}: ${String(scope_of_work).trim()}`,
            category: 'Maintenance',
            relatedEntityType: 'WorkOrder',
            relatedEntityId: id,
          },
          tx
        );

        return { woId: id, woNumber: chosenNumber };
      },
      { immediate: true }
    );

    await logAudit({
      actorId: user.id,
      action: 'WORK_ORDER_ASSIGNED',
      entityType: 'WorkOrder',
      entityId: woId,
      summary: `Assigned ${woNumber} on ticket ${ticket.ticket_number} to ${contractor.full_name}.`,
    });

    res.status(201).json({ id: woId, work_order_number: woNumber });
  })
);

apiRouter.patch(
  '/work-orders/:id',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager', 'Contractor'),
  asyncHandler(async (req: Request, res: Response) => {
    const woId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!woId) {
      res.status(400).json({ error: 'Invalid work order ID.' });
      return;
    }

    const { status, actual_cost, completion_notes } = req.body ?? {};
    if (status !== undefined && !WORK_ORDER_STATUSES.has(String(status))) {
      res.status(400).json({ error: 'Invalid work order status.' });
      return;
    }
    const actualCostNum =
      actual_cost !== undefined && actual_cost !== null && String(actual_cost).trim() !== ''
        ? Number(actual_cost)
        : undefined;
    if (actualCostNum !== undefined && (!Number.isFinite(actualCostNum) || actualCostNum < 0)) {
      res.status(400).json({ error: 'Actual cost must be a valid non-negative number.' });
      return;
    }

    const result = await asyncDb.transaction(
      async (tx) => {
        if (!(await canAccessWorkOrder(user, woId, tx))) {
          throw new ReservationError(403, 'Access denied to this work order.');
        }

        const woMeta = await tx.get<{ ticket_id: number }>(
          'SELECT ticket_id FROM "WorkOrder" WHERE id = ?',
          woId
        );
        if (!woMeta) {
          throw new ReservationError(404, 'Work order not found.');
        }

        // Canonical lock order: parent MaintenanceTicket -> child WorkOrder
        const ticket = await tx.get<any>(
          `SELECT * FROM "MaintenanceTicket" WHERE id = ?${forUpdateClause(tx)}`,
          woMeta.ticket_id
        );
        if (!ticket) {
          throw new ReservationError(404, 'Ticket not found.');
        }

        const wo = await tx.get<any>(
          `SELECT * FROM "WorkOrder" WHERE id = ?${forUpdateClause(tx)}`,
          woId
        );
        if (!wo) {
          throw new ReservationError(404, 'Work order not found.');
        }
        if (user.role_name === 'Contractor' && wo.contractor_id !== user.id) {
          throw new ReservationError(403, 'Contractors can only update their own assigned work orders.');
        }

        const nextStatus = status ?? wo.status;
        const completedAt = nextStatus === 'Completed' ? nowUtcSql() : wo.completed_at;
        const nowTs = nowUtcSql();

        await tx.run(
          `UPDATE "WorkOrder" SET status = ?, actual_cost = ?, completion_notes = ?, completed_at = ? WHERE id = ?`,
          nextStatus,
          actualCostNum ?? wo.actual_cost,
          completion_notes !== undefined ? String(completion_notes).trim() : wo.completion_notes,
          completedAt,
          woId
        );

        let mappedTicketStatus = ticket.status;
        if (nextStatus === 'Accepted' || nextStatus === 'In Progress') {
          mappedTicketStatus = 'In Progress';
        } else if (nextStatus === 'Completed') {
          mappedTicketStatus = 'Completed';
        }

        if (mappedTicketStatus !== ticket.status) {
          await tx.run(
            `UPDATE "MaintenanceTicket" SET status = ?, updated_at = ? WHERE id = ?`,
            mappedTicketStatus,
            nowTs,
            ticket.id
          );
          await tx.run(
            `INSERT INTO "TicketStatusHistory" (ticket_id, changed_by, from_status, to_status, note)
             VALUES (?, ?, ?, ?, ?)`,
            ticket.id,
            user.id,
            ticket.status,
            mappedTicketStatus,
            completion_notes
              ? String(completion_notes).trim()
              : `Work Order ${wo.work_order_number} marked ${nextStatus}.`
          );

          await createNotification(
            {
              recipientId: ticket.tenant_id,
              title: `Maintenance Update (${ticket.ticket_number})`,
              body: `Work Order ${wo.work_order_number} is now ${nextStatus}.`,
              category: 'Maintenance',
              relatedEntityType: 'MaintenanceTicket',
              relatedEntityId: ticket.id,
            },
            tx
          );
        }

        await logAudit(
          {
            actorId: user.id,
            action: 'WORK_ORDER_UPDATED',
            entityType: 'WorkOrder',
            entityId: woId,
            summary: `Updated Work Order ${wo.work_order_number} to ${nextStatus}.`,
          },
          tx
        );

        return { ok: true };
      },
      { immediate: true }
    );

    res.json(result);
  })
);

// ============================================================================
// H. COMMUNICATION (NOTIFICATIONS, MESSAGE THREADS, MESSAGES)
// ============================================================================
apiRouter.get(
  '/notifications',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const rows = await asyncDb.all(
      'SELECT * FROM "Notification" WHERE recipient_id = ? ORDER BY is_read ASC, created_at DESC LIMIT 50',
      req.authUser!.id
    );
    res.json({ notifications: rows });
  })
);

apiRouter.patch(
  '/notifications/:id/read',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const notifId = parsePositiveIntId(req.params.id);
    if (!notifId) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    const updated = await markNotificationReadForUser(notifId, req.authUser!.id);
    if (!updated) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/notifications/read-all',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    await markAllNotificationsReadForUser(req.authUser!.id);
    res.json({ ok: true });
  })
);

apiRouter.get(
  '/threads',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const rows = await listThreadsForUser(req.authUser!);
    res.json({ threads: rows });
  })
);

apiRouter.get(
  '/threads/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const threadId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(threadId) || !(await canAccessThread(user, threadId))) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const { thread, messages } = await getThreadDetail(threadId);
    if (!thread) {
      res.status(404).json({ error: 'Thread not found.' });
      return;
    }

    res.json({ thread, messages });
  })
);

apiRouter.post(
  '/threads',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { property_id, subject, body, related_entity_type, related_entity_id } = req.body ?? {};
    if (!subject || !body) {
      res.status(400).json({ error: 'Subject and initial message body are required.' });
      return;
    }

    const parsedPropId = parseOptionalPositiveIntId(property_id);
    if (!parsedPropId.ok) {
      res.status(400).json({ error: 'Invalid property_id.' });
      return;
    }
    const propId = parsedPropId.value;
    if (propId && !(await canAccessProperty(user, propId))) {
      res.status(403).json({ error: 'Access denied to the referenced property.' });
      return;
    }

    const parsedRelatedEntityId = parseOptionalPositiveIntId(related_entity_id);
    if (!parsedRelatedEntityId.ok) {
      res.status(400).json({ error: 'Invalid related_entity_id.' });
      return;
    }

    const threadId = await asyncDb.transaction(async (tx) => {
      const ins = await tx.insert(
        `INSERT INTO "MessageThread" (property_id, created_by, subject, related_entity_type, related_entity_id, status)
         VALUES (?, ?, ?, ?, ?, 'Open')`,
        propId,
        user.id,
        String(subject).trim(),
        related_entity_type ? String(related_entity_type).trim() : '',
        parsedRelatedEntityId.value
      );
      const id = Number(ins.lastInsertRowid);

      await tx.run(
        `INSERT INTO "Message" (thread_id, sender_id, body) VALUES (?, ?, ?)`,
        id,
        user.id,
        String(body).trim()
      );

      if (propId) {
        const prop = await tx.get<{ manager_id: number | null; owner_id: number }>(
          'SELECT manager_id, owner_id FROM "Property" WHERE id = ?',
          propId
        );
        if (prop?.manager_id && prop.manager_id !== user.id) {
          await createNotification(
            {
              recipientId: prop.manager_id,
              title: `New Message: ${String(subject).trim()}`,
              body: `${user.full_name} started a conversation.`,
              category: 'Message',
              relatedEntityType: 'MessageThread',
              relatedEntityId: id,
            },
            tx
          );
        }
      }

      return id;
    });

    res.status(201).json({ id: threadId });
  })
);

apiRouter.post(
  '/threads/:id/messages',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const threadId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!threadId) {
      res.status(400).json({ error: 'Invalid thread ID.' });
      return;
    }
    if (!(await canAccessThread(user, threadId))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }

    const nowTs = nowUtcSql();
    const msgId = await asyncDb.transaction(async (tx) => {
      const ins = await tx.insert(
        'INSERT INTO "Message" (thread_id, sender_id, body) VALUES (?, ?, ?)',
        threadId,
        user.id,
        body
      );
      await tx.run(`UPDATE "MessageThread" SET updated_at = ? WHERE id = ?`, nowTs, threadId);
      return Number(ins.lastInsertRowid);
    });

    res.status(201).json({ id: msgId });
  })
);

apiRouter.patch(
  '/threads/:id/status',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const threadId = parsePositiveIntId(req.params.id);
    const user = req.authUser!;
    if (!threadId) {
      res.status(400).json({ error: 'Invalid thread ID.' });
      return;
    }
    if (!(await canAccessThread(user, threadId))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const rawStatus = req.body?.status;
    if (rawStatus !== undefined && rawStatus !== 'Open' && rawStatus !== 'Resolved') {
      res.status(400).json({ error: 'Thread status must be Open or Resolved.' });
      return;
    }
    const status = rawStatus === 'Resolved' ? 'Resolved' : 'Open';
    await updateThreadStatus(threadId, status);
    res.json({ ok: true });
  })
);

// ============================================================================
// I. LOOKUPS & ADMINISTRATION (USERS, ROLES, AUDIT EVENTS)
// ============================================================================
apiRouter.get(
  '/lookups/staff',
  requireAuth,
  requireRole('Admin', 'Property Owner', 'Property Manager'),
  asyncHandler(async (_req: Request, res: Response) => {
    const users = await asyncDb.all(
      `SELECT u.id, u.full_name, u.email, r.name as role_name, u.company_name, u.specialty, u.status
       FROM "User" u
       JOIN "Role" r ON u.role_id = r.id
       WHERE u.status = 'Active' OR (r.name = 'Tenant' AND u.status = 'Invited')
       ORDER BY r.id, u.full_name`
    );
    res.json({ users });
  })
);

apiRouter.get(
  '/admin/users',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (_req: Request, res: Response) => {
    const users = await asyncDb.all(
      `SELECT u.id, u.role_id, r.name as role_name, u.email, u.full_name, u.phone, u.status,
              u.company_name, u.specialty, u.created_at,
              CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END as is_activated
       FROM "User" u
       JOIN "Role" r ON u.role_id = r.id
       ORDER BY r.id ASC, u.full_name ASC`
    );
    res.json({ users });
  })
);

apiRouter.post(
  '/admin/users',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const { role_id, email, full_name, phone, company_name, specialty, status } = req.body ?? {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const roleIdNum = Number(role_id);
    if (!Number.isInteger(roleIdNum) || !normalizedEmail || !full_name) {
      res.status(400).json({ error: 'Valid role, email, and full name are required.' });
      return;
    }

    const roleExists = await asyncDb.get('SELECT id FROM "Role" WHERE id = ?', roleIdNum);
    if (!roleExists) {
      res.status(400).json({ error: 'Selected role was not found.' });
      return;
    }

    const existing = await asyncDb.get('SELECT id FROM "User" WHERE LOWER(email) = ?', normalizedEmail);
    if (existing) {
      res.status(409).json({ error: 'A user with this email already exists in PropRent DB.' });
      return;
    }

    const initialStatus = status === 'Suspended' ? 'Suspended' : 'Invited';
    let newId: number;
    try {
      const result = await asyncDb.insert(
        `INSERT INTO "User" (role_id, email, full_name, phone, status, company_name, specialty)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        roleIdNum,
        normalizedEmail,
        String(full_name).trim(),
        phone ? String(phone).trim() : '',
        initialStatus,
        company_name ? String(company_name).trim() : '',
        specialty ? String(specialty).trim() : ''
      );
      newId = Number(result.lastInsertRowid);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        res.status(409).json({ error: 'A user with this email already exists in PropRent DB.' });
        return;
      }
      throw err;
    }

    await logAudit({
      actorId: req.authUser!.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: newId,
      summary: `Created invited user account ${String(full_name).trim()} (${normalizedEmail}).`,
    });

    res.status(201).json({ id: newId, status: initialStatus });
  })
);

apiRouter.patch(
  '/admin/users/:id',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const targetId = parsePositiveIntId(req.params.id);
    if (!targetId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const existing = await asyncDb.get<any>('SELECT * FROM "User" WHERE id = ?', targetId);
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const b = req.body ?? {};
    const nextStatus = b.status !== undefined ? String(b.status) : existing.status;
    if (!['Active', 'Invited', 'Suspended'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid user status.' });
      return;
    }
    if (nextStatus === 'Active' && existing.password_hash === null) {
      res.status(400).json({ error: 'Unactivated accounts cannot be marked Active until activated with an invitation token.' });
      return;
    }
    if (nextStatus === 'Invited' && existing.password_hash !== null) {
      res.status(400).json({ error: 'Already activated accounts cannot revert to Invited status.' });
      return;
    }

    const nextRoleId = b.role_id !== undefined ? Number(b.role_id) : existing.role_id;
    if (!Number.isInteger(nextRoleId) || nextRoleId <= 0) {
      res.status(400).json({ error: 'Invalid role_id.' });
      return;
    }
    const roleExists = await asyncDb.get('SELECT id FROM "Role" WHERE id = ?', nextRoleId);
    if (!roleExists) {
      res.status(400).json({ error: 'Selected role was not found.' });
      return;
    }

    await asyncDb.run(
      `UPDATE "User" SET role_id = ?, full_name = ?, phone = ?, status = ?, company_name = ?, specialty = ? WHERE id = ?`,
      nextRoleId,
      b.full_name ?? existing.full_name,
      b.phone ?? existing.phone,
      nextStatus,
      b.company_name ?? existing.company_name,
      b.specialty ?? existing.specialty,
      targetId
    );

    await logAudit({
      actorId: req.authUser!.id,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: targetId,
      summary: `Updated user ${b.full_name ?? existing.full_name} (${nextStatus}).`,
    });

    res.json({ ok: true });
  })
);

apiRouter.post(
  '/admin/users/:id/invite',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const targetId = parsePositiveIntId(req.params.id);
    if (!targetId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const target = await asyncDb.get<{
      id: number;
      email: string;
      full_name: string;
      phone: string;
      status: string;
      password_hash: string | null;
    }>('SELECT id, email, full_name, phone, status, password_hash FROM "User" WHERE id = ?', targetId);

    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.password_hash !== null) {
      res.status(400).json({ error: 'User is already activated. Issue a password reset code instead.' });
      return;
    }
    if (target.status === 'Suspended') {
      res.status(400).json({ error: 'Cannot issue an invitation for a suspended user.' });
      return;
    }

    const originRes = resolvePublicOrigin({ port: Number(process.env.PORT || 3000) });
    if (!originRes.ok) {
      res.status(503).json({ error: 'Application public origin (APP_URL) is not configured for invitation links.' });
      return;
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const expiresAt = nowUtcSql(new Date(Date.now() + 48 * 60 * 60 * 1000));
    const tokenHash = hashScopedToken('invite', rawToken);

    await asyncDb.run(
      `UPDATE "User" SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ? AND password_hash IS NULL`,
      tokenHash,
      expiresAt,
      targetId
    );

    await logAudit({
      actorId: req.authUser!.id,
      action: 'USER_INVITE_ISSUED',
      entityType: 'User',
      entityId: targetId,
      summary: `Issued 48-hour single-use activation link for ${target.email}.`,
      metadata: { expires_at: expiresAt },
    });

    const inviteUrl = `${originRes.origin}/#invite=${rawToken}&email=${encodeURIComponent(target.email)}`;
    res.json({
      email: target.email,
      full_name: target.full_name,
      phone: target.phone || '',
      inviteToken: rawToken,
      inviteUrl,
      expiresAt,
    });
  })
);

apiRouter.post(
  '/admin/users/:id/reset-token',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const targetId = parsePositiveIntId(req.params.id);
    if (!targetId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const target = await asyncDb.get<{
      id: number;
      email: string;
      full_name: string;
      status: string;
      password_hash: string | null;
    }>('SELECT id, email, full_name, status, password_hash FROM "User" WHERE id = ?', targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.password_hash === null || target.status !== 'Active') {
      res.status(400).json({ error: 'Password reset codes can only be issued for Active, password-activated accounts. Use an invitation link instead.' });
      return;
    }

    const rawToken = crypto.randomBytes(6).toString('hex').toUpperCase();
    const expiresAt = nowUtcSql(new Date(Date.now() + 60 * 60 * 1000));
    await asyncDb.run(
      `UPDATE "User" SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?`,
      hashScopedToken('reset', rawToken),
      expiresAt,
      targetId
    );

    await logAudit({
      actorId: req.authUser!.id,
      action: 'RESET_TOKEN_ISSUED',
      entityType: 'User',
      entityId: targetId,
      summary: `Issued 1-hour password reset code for ${target.email}.`,
    });

    res.json({ resetToken: rawToken, expiresAt, email: target.email });
  })
);

apiRouter.get(
  '/admin/roles',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (_req: Request, res: Response) => {
    const roles = await asyncDb.all(
      `SELECT r.*, COUNT(u.id) as user_count
       FROM "Role" r
       LEFT JOIN "User" u ON u.role_id = r.id
       GROUP BY r.id
       ORDER BY r.id ASC`
    );
    res.json({ roles });
  })
);

apiRouter.patch(
  '/admin/roles/:id',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (req: Request, res: Response) => {
    const roleId = parsePositiveIntId(req.params.id);
    if (!roleId) {
      res.status(400).json({ error: 'Invalid role ID.' });
      return;
    }
    const existing = await asyncDb.get<any>('SELECT * FROM "Role" WHERE id = ?', roleId);
    if (!existing) {
      res.status(404).json({ error: 'Role not found.' });
      return;
    }

    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : existing.description;
    await asyncDb.run('UPDATE "Role" SET description = ? WHERE id = ?', description, roleId);

    await logAudit({
      actorId: req.authUser!.id,
      action: 'ROLE_UPDATED',
      entityType: 'Role',
      entityId: roleId,
      summary: `Updated description for role ${existing.name}.`,
    });

    res.json({ ok: true });
  })
);

apiRouter.get(
  '/admin/audit-events',
  requireAuth,
  requireRole('Admin'),
  asyncHandler(async (_req: Request, res: Response) => {
    const events = await listRecentAuditEvents(150);
    res.json({ events });
  })
);

apiRouter.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ReservationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  console.error(
    `[PropRent API Error]${code ? ` (${code})` : ''}`,
    sanitizePgErrorMessage(err)
  );
  if (!res.headersSent) {
    res.status(500).json({ error: 'Internal server error.' });
  }
});
