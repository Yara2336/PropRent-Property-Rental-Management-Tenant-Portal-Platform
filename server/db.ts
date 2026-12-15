import dns from 'node:dns';
import fs from 'fs';
import os from 'os';
import path from 'path';
import pg from 'pg';
import Database from './sqlite-compat.ts';
import {
  configurePgTypeParsers,
  createPostgresAsyncDb,
  createSqliteAsyncDb,
  type AsyncDatabase,
  type DbDialect,
  type DbExecutor,
} from './db-adapter.ts';

export const SQLITE_SCHEMA_SQL = `
  -- 1. "Role"
  CREATE TABLE IF NOT EXISTS Role (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 2. "User"
  CREATE TABLE IF NOT EXISTS User (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_id INTEGER NOT NULL REFERENCES Role(id),
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    password_hash TEXT DEFAULT NULL,
    reset_token_hash TEXT DEFAULT NULL,
    reset_token_expires_at TEXT DEFAULT NULL,
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Invited', 'Suspended')),
    avatar_url TEXT DEFAULT '',
    company_name TEXT DEFAULT '',
    specialty TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 3. "Property"
  CREATE TABLE IF NOT EXISTS Property (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    address_line1 TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    property_type TEXT NOT NULL CHECK (property_type IN ('Multifamily', 'Townhomes', 'Mixed-Use', 'Single Family', 'Commercial')),
    total_units_count INTEGER NOT NULL DEFAULT 0,
    owner_id INTEGER NOT NULL REFERENCES User(id),
    manager_id INTEGER REFERENCES User(id),
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Under Renovation', 'Inactive')),
    description TEXT DEFAULT '',
    year_built INTEGER,
    cover_image_url TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 4. "Unit"
  CREATE TABLE IF NOT EXISTS Unit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    property_id INTEGER NOT NULL REFERENCES Property(id) ON DELETE CASCADE,
    unit_number TEXT NOT NULL,
    floor INTEGER NOT NULL DEFAULT 1,
    bedrooms REAL NOT NULL DEFAULT 1,
    bathrooms REAL NOT NULL DEFAULT 1,
    sqft INTEGER NOT NULL DEFAULT 650,
    monthly_rent REAL NOT NULL,
    deposit_amount REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Vacant' CHECK (status IN ('Occupied', 'Vacant', 'Maintenance', 'Reserved')),
    description TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(property_id, unit_number)
  );

  -- 5. "ListingMedia"
  CREATE TABLE IF NOT EXISTS ListingMedia (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id INTEGER NOT NULL REFERENCES Unit(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'floorplan', 'video')),
    url TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 6. "ApplicantEnquiry"
  CREATE TABLE IF NOT EXISTS ApplicantEnquiry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id INTEGER NOT NULL REFERENCES Unit(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES Property(id) ON DELETE CASCADE,
    applicant_name TEXT NOT NULL,
    applicant_email TEXT NOT NULL,
    applicant_phone TEXT DEFAULT '',
    desired_move_in TEXT NOT NULL,
    monthly_income REAL DEFAULT 0,
    notes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Under Review', 'Approved', 'Rejected', 'Converted')),
    reviewed_by INTEGER REFERENCES User(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 7. "Lease"
  CREATE TABLE IF NOT EXISTS Lease (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id INTEGER NOT NULL REFERENCES Unit(id) ON DELETE CASCADE,
    tenant_id INTEGER NOT NULL REFERENCES User(id),
    lease_number TEXT NOT NULL UNIQUE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    monthly_rent REAL NOT NULL,
    security_deposit REAL NOT NULL DEFAULT 0,
    payment_due_day INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'Pending Signature' CHECK (status IN ('Draft', 'Pending Signature', 'Active', 'Expiring Soon', 'Expired', 'Terminated')),
    terms_summary TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 8. "LeaseSigner"
  CREATE TABLE IF NOT EXISTS LeaseSigner (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lease_id INTEGER NOT NULL REFERENCES Lease(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES User(id),
    signer_name TEXT NOT NULL,
    signer_email TEXT NOT NULL,
    signer_role TEXT NOT NULL CHECK (signer_role IN ('Tenant', 'Landlord', 'Co-Signer', 'Manager')),
    signed_status TEXT NOT NULL DEFAULT 'Pending' CHECK (signed_status IN ('Pending', 'Signed', 'Declined')),
    signed_at TEXT
  );

  -- 9. "Document"
  CREATE TABLE IF NOT EXISTS Document (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Lease Agreement', 'ID Verification', 'Insurance', 'Inspection Report', 'Addendum', 'Receipt')),
    file_url TEXT NOT NULL,
    file_size TEXT DEFAULT '240 KB',
    user_id INTEGER REFERENCES User(id),
    lease_id INTEGER REFERENCES Lease(id) ON DELETE SET NULL,
    uploaded_by INTEGER NOT NULL REFERENCES User(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 10. "Invoice"
  CREATE TABLE IF NOT EXISTS Invoice (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lease_id INTEGER NOT NULL REFERENCES Lease(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL UNIQUE,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    amount REAL NOT NULL,
    paid_amount REAL NOT NULL DEFAULT 0,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Draft', 'Pending', 'Partially Paid', 'Paid', 'Overdue', 'Void')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 11. "PaymentTransaction"
  CREATE TABLE IF NOT EXISTS PaymentTransaction (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES Invoice(id) ON DELETE CASCADE,
    recorded_by INTEGER NOT NULL REFERENCES User(id),
    transaction_ref TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('Bank Transfer', 'ACH', 'Check', 'Wire', 'Manual Adjustment')),
    payment_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Recorded' CHECK (status IN ('Pending Verification', 'Recorded', 'Failed', 'Refunded')),
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 12. "LedgerEntry"
  CREATE TABLE IF NOT EXISTS LedgerEntry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    property_id INTEGER NOT NULL REFERENCES Property(id) ON DELETE CASCADE,
    invoice_id INTEGER REFERENCES Invoice(id) ON DELETE SET NULL,
    payment_transaction_id INTEGER REFERENCES PaymentTransaction(id) ON DELETE SET NULL,
    entry_date TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('Debit', 'Credit')),
    category TEXT NOT NULL CHECK (category IN ('Rent Charge', 'Rent Payment', 'Security Deposit', 'Maintenance Expense', 'Late Fee', 'Owner Distribution')),
    amount REAL NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 13. "MaintenanceTicket"
  CREATE TABLE IF NOT EXISTS MaintenanceTicket (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id INTEGER NOT NULL REFERENCES Unit(id) ON DELETE CASCADE,
    tenant_id INTEGER NOT NULL REFERENCES User(id),
    ticket_number TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Plumbing', 'Electrical', 'HVAC', 'Appliance', 'Structural', 'General')),
    priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent')),
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Review', 'Assigned', 'In Progress', 'Completed', 'Closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 14. "TicketAttachment"
  CREATE TABLE IF NOT EXISTS TicketAttachment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES MaintenanceTicket(id) ON DELETE CASCADE,
    uploaded_by INTEGER NOT NULL REFERENCES User(id),
    file_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_type TEXT DEFAULT 'image/jpeg',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 15. "WorkOrder"
  CREATE TABLE IF NOT EXISTS WorkOrder (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES MaintenanceTicket(id) ON DELETE CASCADE,
    contractor_id INTEGER NOT NULL REFERENCES User(id),
    assigned_by INTEGER NOT NULL REFERENCES User(id),
    work_order_number TEXT NOT NULL UNIQUE,
    scope_of_work TEXT NOT NULL,
    scheduled_date TEXT NOT NULL,
    estimated_cost REAL DEFAULT 0,
    actual_cost REAL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Assigned' CHECK (status IN ('Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled')),
    completion_notes TEXT DEFAULT '',
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 16. "TicketStatusHistory"
  CREATE TABLE IF NOT EXISTS TicketStatusHistory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES MaintenanceTicket(id) ON DELETE CASCADE,
    changed_by INTEGER NOT NULL REFERENCES User(id),
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT DEFAULT '',
    changed_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 17. "Notification"
  CREATE TABLE IF NOT EXISTS Notification (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_id INTEGER NOT NULL REFERENCES User(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Lease', 'Financial', 'Maintenance', 'Message', 'System')),
    related_entity_type TEXT DEFAULT '',
    related_entity_id INTEGER,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 18. "MessageThread"
  CREATE TABLE IF NOT EXISTS MessageThread (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    property_id INTEGER REFERENCES Property(id) ON DELETE SET NULL,
    created_by INTEGER NOT NULL REFERENCES User(id),
    subject TEXT NOT NULL,
    related_entity_type TEXT DEFAULT '',
    related_entity_id INTEGER,
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Resolved')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 19. "Message"
  CREATE TABLE IF NOT EXISTS Message (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL REFERENCES MessageThread(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES User(id),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- 20. "AuditEvent"
  CREATE TABLE IF NOT EXISTS AuditEvent (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER REFERENCES User(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    summary TEXT NOT NULL,
    metadata_json TEXT DEFAULT '{}',
    ip_address TEXT DEFAULT 'internal',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Non-breaking performance indexes for automation & dashboard queries
  CREATE INDEX IF NOT EXISTS idx_audit_action_entity
    ON AuditEvent(action, entity_type, entity_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_invoice_lease_due_status
    ON Invoice(lease_id, due_date, status);
  CREATE INDEX IF NOT EXISTS idx_lease_status_end
    ON Lease(status, end_date);
  CREATE INDEX IF NOT EXISTS idx_workorder_status_sched
    ON WorkOrder(status, scheduled_date);
  CREATE INDEX IF NOT EXISTS idx_enquiry_status_created
    ON ApplicantEnquiry(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_notif_recipient_read
    ON Notification(recipient_id, is_read, created_at);
  CREATE INDEX IF NOT EXISTS idx_lease_unit_status
    ON Lease(unit_id, status);
`;

export const POSTGRES_SCHEMA_SQL = `
  -- 1. Role
  CREATE TABLE IF NOT EXISTS "Role" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 2. User
  CREATE TABLE IF NOT EXISTS "User" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    role_id INTEGER NOT NULL REFERENCES "Role"(id),
    email TEXT NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    password_hash TEXT DEFAULT NULL,
    reset_token_hash TEXT DEFAULT NULL,
    reset_token_expires_at TEXT DEFAULT NULL,
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Invited', 'Suspended')),
    avatar_url TEXT DEFAULT '',
    company_name TEXT DEFAULT '',
    specialty TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_user_email_lower ON "User" (LOWER(email));

  -- 3. Property
  CREATE TABLE IF NOT EXISTS "Property" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    address_line1 TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    property_type TEXT NOT NULL CHECK (property_type IN ('Multifamily', 'Townhomes', 'Mixed-Use', 'Single Family', 'Commercial')),
    total_units_count INTEGER NOT NULL DEFAULT 0,
    owner_id INTEGER NOT NULL REFERENCES "User"(id),
    manager_id INTEGER REFERENCES "User"(id),
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Under Renovation', 'Inactive')),
    description TEXT DEFAULT '',
    year_built INTEGER,
    cover_image_url TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 4. Unit
  CREATE TABLE IF NOT EXISTS "Unit" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    property_id INTEGER NOT NULL REFERENCES "Property"(id) ON DELETE CASCADE,
    unit_number TEXT NOT NULL,
    floor INTEGER NOT NULL DEFAULT 1,
    bedrooms DOUBLE PRECISION NOT NULL DEFAULT 1,
    bathrooms DOUBLE PRECISION NOT NULL DEFAULT 1,
    sqft INTEGER NOT NULL DEFAULT 650,
    monthly_rent DOUBLE PRECISION NOT NULL,
    deposit_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Vacant' CHECK (status IN ('Occupied', 'Vacant', 'Maintenance', 'Reserved')),
    description TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS')),
    UNIQUE (property_id, unit_number)
  );

  -- 5. ListingMedia
  CREATE TABLE IF NOT EXISTS "ListingMedia" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    unit_id INTEGER NOT NULL REFERENCES "Unit"(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'floorplan', 'video')),
    url TEXT NOT NULL,
    is_primary SMALLINT NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 6. ApplicantEnquiry
  CREATE TABLE IF NOT EXISTS "ApplicantEnquiry" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    unit_id INTEGER NOT NULL REFERENCES "Unit"(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES "Property"(id) ON DELETE CASCADE,
    applicant_name TEXT NOT NULL,
    applicant_email TEXT NOT NULL,
    applicant_phone TEXT DEFAULT '',
    desired_move_in TEXT NOT NULL,
    monthly_income DOUBLE PRECISION DEFAULT 0,
    notes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Under Review', 'Approved', 'Rejected', 'Converted')),
    reviewed_by INTEGER REFERENCES "User"(id),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 7. Lease
  CREATE TABLE IF NOT EXISTS "Lease" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    unit_id INTEGER NOT NULL REFERENCES "Unit"(id) ON DELETE CASCADE,
    tenant_id INTEGER NOT NULL REFERENCES "User"(id),
    lease_number TEXT NOT NULL UNIQUE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    monthly_rent DOUBLE PRECISION NOT NULL,
    security_deposit DOUBLE PRECISION NOT NULL DEFAULT 0,
    payment_due_day INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'Pending Signature' CHECK (status IN ('Draft', 'Pending Signature', 'Active', 'Expiring Soon', 'Expired', 'Terminated')),
    terms_summary TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 8. LeaseSigner
  CREATE TABLE IF NOT EXISTS "LeaseSigner" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    lease_id INTEGER NOT NULL REFERENCES "Lease"(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES "User"(id),
    signer_name TEXT NOT NULL,
    signer_email TEXT NOT NULL,
    signer_role TEXT NOT NULL CHECK (signer_role IN ('Tenant', 'Landlord', 'Co-Signer', 'Manager')),
    signed_status TEXT NOT NULL DEFAULT 'Pending' CHECK (signed_status IN ('Pending', 'Signed', 'Declined')),
    signed_at TEXT
  );

  -- 9. Document
  CREATE TABLE IF NOT EXISTS "Document" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Lease Agreement', 'ID Verification', 'Insurance', 'Inspection Report', 'Addendum', 'Receipt')),
    file_url TEXT NOT NULL,
    file_size TEXT DEFAULT '240 KB',
    user_id INTEGER REFERENCES "User"(id),
    lease_id INTEGER REFERENCES "Lease"(id) ON DELETE SET NULL,
    uploaded_by INTEGER NOT NULL REFERENCES "User"(id),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 10. Invoice
  CREATE TABLE IF NOT EXISTS "Invoice" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    lease_id INTEGER NOT NULL REFERENCES "Lease"(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL UNIQUE,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Draft', 'Pending', 'Partially Paid', 'Paid', 'Overdue', 'Void')),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 11. PaymentTransaction
  CREATE TABLE IF NOT EXISTS "PaymentTransaction" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES "Invoice"(id) ON DELETE CASCADE,
    recorded_by INTEGER NOT NULL REFERENCES "User"(id),
    transaction_ref TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('Bank Transfer', 'ACH', 'Check', 'Wire', 'Manual Adjustment')),
    payment_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Recorded' CHECK (status IN ('Pending Verification', 'Recorded', 'Failed', 'Refunded')),
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 12. LedgerEntry
  CREATE TABLE IF NOT EXISTS "LedgerEntry" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    property_id INTEGER NOT NULL REFERENCES "Property"(id) ON DELETE CASCADE,
    invoice_id INTEGER REFERENCES "Invoice"(id) ON DELETE SET NULL,
    payment_transaction_id INTEGER REFERENCES "PaymentTransaction"(id) ON DELETE SET NULL,
    entry_date TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('Debit', 'Credit')),
    category TEXT NOT NULL CHECK (category IN ('Rent Charge', 'Rent Payment', 'Security Deposit', 'Maintenance Expense', 'Late Fee', 'Owner Distribution')),
    amount DOUBLE PRECISION NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 13. MaintenanceTicket
  CREATE TABLE IF NOT EXISTS "MaintenanceTicket" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    unit_id INTEGER NOT NULL REFERENCES "Unit"(id) ON DELETE CASCADE,
    tenant_id INTEGER NOT NULL REFERENCES "User"(id),
    ticket_number TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Plumbing', 'Electrical', 'HVAC', 'Appliance', 'Structural', 'General')),
    priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent')),
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Review', 'Assigned', 'In Progress', 'Completed', 'Closed')),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 14. TicketAttachment
  CREATE TABLE IF NOT EXISTS "TicketAttachment" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES "MaintenanceTicket"(id) ON DELETE CASCADE,
    uploaded_by INTEGER NOT NULL REFERENCES "User"(id),
    file_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_type TEXT DEFAULT 'image/jpeg',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 15. WorkOrder
  CREATE TABLE IF NOT EXISTS "WorkOrder" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES "MaintenanceTicket"(id) ON DELETE CASCADE,
    contractor_id INTEGER NOT NULL REFERENCES "User"(id),
    assigned_by INTEGER NOT NULL REFERENCES "User"(id),
    work_order_number TEXT NOT NULL UNIQUE,
    scope_of_work TEXT NOT NULL,
    scheduled_date TEXT NOT NULL,
    estimated_cost DOUBLE PRECISION DEFAULT 0,
    actual_cost DOUBLE PRECISION DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Assigned' CHECK (status IN ('Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled')),
    completion_notes TEXT DEFAULT '',
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 16. TicketStatusHistory
  CREATE TABLE IF NOT EXISTS "TicketStatusHistory" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES "MaintenanceTicket"(id) ON DELETE CASCADE,
    changed_by INTEGER NOT NULL REFERENCES "User"(id),
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT DEFAULT '',
    changed_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 17. Notification
  CREATE TABLE IF NOT EXISTS "Notification" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    recipient_id INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Lease', 'Financial', 'Maintenance', 'Message', 'System')),
    related_entity_type TEXT DEFAULT '',
    related_entity_id INTEGER,
    is_read SMALLINT NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 18. MessageThread
  CREATE TABLE IF NOT EXISTS "MessageThread" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    property_id INTEGER REFERENCES "Property"(id) ON DELETE SET NULL,
    created_by INTEGER NOT NULL REFERENCES "User"(id),
    subject TEXT NOT NULL,
    related_entity_type TEXT DEFAULT '',
    related_entity_id INTEGER,
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Resolved')),
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 19. Message
  CREATE TABLE IF NOT EXISTS "Message" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES "MessageThread"(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES "User"(id),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- 20. AuditEvent
  CREATE TABLE IF NOT EXISTS "AuditEvent" (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    actor_id INTEGER REFERENCES "User"(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    summary TEXT NOT NULL,
    metadata_json TEXT DEFAULT '{}',
    ip_address TEXT DEFAULT 'internal',
    created_at TEXT NOT NULL DEFAULT (to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS'))
  );

  -- Performance & concurrency-guard indexes
  CREATE INDEX IF NOT EXISTS idx_audit_action_entity
    ON "AuditEvent"(action, entity_type, entity_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_invoice_lease_due_status
    ON "Invoice"(lease_id, due_date, status);
  CREATE INDEX IF NOT EXISTS idx_lease_status_end
    ON "Lease"(status, end_date);
  CREATE INDEX IF NOT EXISTS idx_workorder_status_sched
    ON "WorkOrder"(status, scheduled_date);
  CREATE INDEX IF NOT EXISTS idx_enquiry_status_created
    ON "ApplicantEnquiry"(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_notif_recipient_read
    ON "Notification"(recipient_id, is_read, created_at);
  CREATE INDEX IF NOT EXISTS idx_lease_unit_status
    ON "Lease"(unit_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_lease_unit_blocking
    ON "Lease"(unit_id)
    WHERE status IN ('Active', 'Expiring Soon', 'Pending Signature');
`;

export function resolveDbClient(env: NodeJS.ProcessEnv = process.env): DbDialect {
  const raw = (env.DB_CLIENT || 'sqlite').trim().toLowerCase();
  if (raw === '' || raw === 'sqlite') return 'sqlite';
  if (raw === 'postgres' || raw === 'postgresql') return 'postgres';
  throw new Error(
    `[PropRent DB ERROR] Unsupported DB_CLIENT "${env.DB_CLIENT}". Expected "sqlite" or "postgres".`
  );
}

function normalizeCaCertificatePem(rawInput: string): string {
  const unescaped = rawInput
    .trim()
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n');

  const matches = [
    ...unescaped.matchAll(
      /-----BEGIN (CERTIFICATE|TRUSTED CERTIFICATE)-----([\s\S]*?)-----END \1-----/g
    ),
  ];

  if (matches.length === 0) {
    if (unescaped.includes('-----BEGIN ')) {
      throw new Error(
        '[PropRent DB ERROR] Invalid PEM certificate in PG_CA_CERT: missing matching END marker.'
      );
    }
    return unescaped;
  }

  return matches
    .map((match) => {
      const label = match[1];
      const body = match[2].replace(/\s+/g, '');
      if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
        throw new Error(
          `[PropRent DB ERROR] Invalid PEM certificate body in PG_CA_CERT for ${label}.`
        );
      }
      const wrappedLines = (body.match(/.{1,64}/g) ?? []).join('\n');
      return `-----BEGIN ${label}-----\n${wrappedLines}\n-----END ${label}-----`;
    })
    .join('\n');
}

function readCaCertificate(rawCa: string): string {
  const trimmed = rawCa.trim();
  const content = trimmed.includes('-----BEGIN ')
    ? trimmed
    : fs.readFileSync(path.resolve(process.cwd(), trimmed), 'utf8');
  return normalizeCaCertificatePem(content);
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function sanitizePgErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/\b(postgres(?:ql)?|prisma\+postgres(?:ql)?):\/\/[^\s'"`]+/gi, '$1://***REDACTED***')
    .replace(
      /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g,
      '[REDACTED_PEM_BLOCK]'
    );
}

export function buildPgPoolConfig(env: NodeJS.ProcessEnv = process.env): pg.PoolConfig {
  const rawUrl = (env.DATABASE_URL || '').trim();
  if (!rawUrl) {
    throw new Error(
      '[PropRent DB ERROR] DATABASE_URL must be configured when DB_CLIENT=postgres.'
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('[PropRent DB ERROR] DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  if (parsedUrl.protocol === 'prisma+postgres:' || parsedUrl.protocol === 'prisma+postgresql:') {
    throw new Error(
      '[PropRent DB ERROR] DATABASE_URL uses "prisma+postgres://" (Prisma Accelerate). Configure the direct or pooled PostgreSQL TCP URL ("postgres://" or "postgresql://") instead.'
    );
  }

  if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
    throw new Error(
      `[PropRent DB ERROR] Unsupported DATABASE_URL protocol "${parsedUrl.protocol}". Expected "postgres://" or "postgresql://".`
    );
  }

  // Extract and remove URL SSL parameters so pg-connection-string does not
  // overwrite explicit Node TLS options (ca, rejectUnauthorized) after merge.
  const urlSslMode = parsedUrl.searchParams.get('sslmode')?.trim().toLowerCase() ?? '';
  const urlSslParam = parsedUrl.searchParams.get('ssl')?.trim().toLowerCase() ?? '';
  const urlSslRootCert = parsedUrl.searchParams.get('sslrootcert')?.trim() ?? '';
  parsedUrl.searchParams.delete('sslmode');
  parsedUrl.searchParams.delete('ssl');
  parsedUrl.searchParams.delete('sslrootcert');

  const max = parsePositiveIntEnv(env.PG_POOL_MAX, 10);
  const idleTimeoutMillis = parsePositiveIntEnv(env.PG_IDLE_TIMEOUT_MS, 10_000);
  const connectionTimeoutMillis = parsePositiveIntEnv(env.PG_CONNECTION_TIMEOUT_MS, 15_000);
  const queryTimeoutMs = parsePositiveIntEnv(env.PG_QUERY_TIMEOUT_MS, 25_000);
  const keepAliveInitialDelayMillis = parsePositiveIntEnv(
    env.PG_KEEPALIVE_INITIAL_DELAY_MS,
    10_000
  );
  const maxLifetimeSeconds = parsePositiveIntEnv(env.PG_MAX_LIFETIME_SECONDS, 300);

  const rawCa = (env.PG_CA_CERT || env.PGSSLROOTCERT || urlSslRootCert).trim();
  const rejectUnauthorizedEnv = (env.PG_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase();
  let rejectUnauthorized =
    rejectUnauthorizedEnv === 'false' || rejectUnauthorizedEnv === '0' ? false : true;
  if (
    (urlSslMode === 'no-verify' || urlSslParam === 'no-verify') &&
    rejectUnauthorizedEnv !== 'true' &&
    rejectUnauthorizedEnv !== '1'
  ) {
    rejectUnauthorized = false;
  }

  let ssl: pg.PoolConfig['ssl'];
  if (
    urlSslMode === 'disable' ||
    urlSslParam === 'false' ||
    urlSslParam === '0' ||
    (env.PG_SSL || '').trim().toLowerCase() === 'false'
  ) {
    ssl = false;
  } else if (rawCa) {
    ssl = {
      ca: readCaCertificate(rawCa),
      rejectUnauthorized,
    };
  } else {
    ssl = {
      rejectUnauthorized,
    };
  }

  const config: pg.PoolConfig = {
    connectionString: parsedUrl.toString(),
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    query_timeout: queryTimeoutMs,
    keepAlive: true,
    keepAliveInitialDelayMillis,
    maxLifetimeSeconds,
    allowExitOnIdle: false,
    ssl,
  };

  // Only forward statement_timeout in startup options when explicitly configured;
  // some managed poolers reject unrecognized startup parameters by default.
  if (env.PG_STATEMENT_TIMEOUT_MS && env.PG_STATEMENT_TIMEOUT_MS.trim() !== '') {
    config.statement_timeout = parsePositiveIntEnv(env.PG_STATEMENT_TIMEOUT_MS, 25_000);
  }

  return config;
}

export const activeDbClient: DbDialect = resolveDbClient();

let sqliteDbInstance: Database | null = null;
let pgPoolInstance: pg.Pool | null = null;

function createConfiguredAsyncDb(): AsyncDatabase {
  if (activeDbClient === 'postgres') {
    if (
      (process.env.PG_DNS_IPV4_FIRST || '').trim().toLowerCase() !== 'false' &&
      typeof dns.setDefaultResultOrder === 'function'
    ) {
      try {
        dns.setDefaultResultOrder('ipv4first');
      } catch {
        // Ignore on runtimes where DNS result ordering cannot be changed
      }
    }
    configurePgTypeParsers();
    const pool = new pg.Pool(buildPgPoolConfig());
    pool.on('error', (err) => {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      console.error(
        `[PropRent PG Pool Error]${code ? ` (${code})` : ''}`,
        sanitizePgErrorMessage(err)
      );
    });
    pgPoolInstance = pool;
    return createPostgresAsyncDb(pool);
  }

  const configuredPath = (process.env.SQLITE_PATH || '').trim();
  let dbPath = configuredPath
    ? path.resolve(configuredPath)
    : path.resolve(process.cwd(), 'proprent.db');
  let sqlite: Database;
  try {
    sqlite = new Database(dbPath);
  } catch (err) {
    if (configuredPath) {
      throw err;
    }
    // The Service's own folder is read-only on Prisma Compute, so the default
    // location may be unwritable; fall back to the OS temp directory.
    console.warn(
      `[PropRent DB] Could not open SQLite database at ${dbPath} (${err instanceof Error ? err.message : String(err)}); falling back to ${os.tmpdir()}.`
    );
    dbPath = path.join(os.tmpdir(), 'proprent.db');
    sqlite = new Database(dbPath);
  }
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('busy_timeout = 5000');
  sqliteDbInstance = sqlite;
  return createSqliteAsyncDb(sqlite);
}

export const db: Database | null = (() => {
  // Initialize active database engine once at module load
  return null;
})();

export const asyncDb: AsyncDatabase = createConfiguredAsyncDb();

export function getSqliteInstance(): Database | null {
  return sqliteDbInstance;
}

export function getPgPool(): pg.Pool | null {
  return pgPoolInstance;
}

export async function closeDb(): Promise<void> {
  await asyncDb.close();
}

export function getSchemaSql(dialect: DbDialect): string {
  return dialect === 'postgres' ? POSTGRES_SCHEMA_SQL : SQLITE_SCHEMA_SQL;
}

export async function initializeSchema(executor: DbExecutor = asyncDb): Promise<void> {
  await executor.exec(getSchemaSql(executor.dialect));
}

export async function logAudit(
  params: {
    actorId: number | null;
    action: string;
    entityType: string;
    entityId?: number | null;
    summary: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
  },
  executor: DbExecutor = asyncDb
): Promise<number> {
  const res = await executor.insert(
    `INSERT INTO "AuditEvent" (actor_id, action, entity_type, entity_id, summary, metadata_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    params.actorId,
    params.action,
    params.entityType,
    params.entityId ?? null,
    params.summary,
    JSON.stringify(params.metadata ?? {}),
    params.ipAddress ?? 'internal'
  );
  return res.lastInsertRowid;
}

export async function createNotification(
  params: {
    recipientId: number;
    title: string;
    body: string;
    category: 'Lease' | 'Financial' | 'Maintenance' | 'Message' | 'System';
    relatedEntityType?: string;
    relatedEntityId?: number | null;
  },
  executor: DbExecutor = asyncDb
): Promise<number> {
  const res = await executor.insert(
    `INSERT INTO "Notification" (recipient_id, title, body, category, related_entity_type, related_entity_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    params.recipientId,
    params.title,
    params.body,
    params.category,
    params.relatedEntityType ?? '',
    params.relatedEntityId ?? null
  );
  return res.lastInsertRowid;
}
