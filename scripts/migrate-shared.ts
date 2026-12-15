import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const LIVE_SQLITE_DB_PATH = '/app/applet/proprent.db';
export const DEFAULT_SNAPSHOT_PATH = '/app/proprent-migration-snapshot.db';
export const SERVER_DB_TS_PATH = path.resolve(PROJECT_ROOT, 'server', 'db.ts');

export const TABLES_IN_ORDER = [
  'Role',
  'User',
  'Property',
  'Unit',
  'ListingMedia',
  'ApplicantEnquiry',
  'Lease',
  'LeaseSigner',
  'Document',
  'Invoice',
  'PaymentTransaction',
  'LedgerEntry',
  'MaintenanceTicket',
  'TicketAttachment',
  'WorkOrder',
  'TicketStatusHistory',
  'Notification',
  'MessageThread',
  'Message',
  'AuditEvent',
] as const;

export type TableName = (typeof TABLES_IN_ORDER)[number];

export const EXPECTED_INDEXES = [
  'uq_user_email_lower',
  'idx_audit_action_entity',
  'idx_invoice_lease_due_status',
  'idx_lease_status_end',
  'idx_workorder_status_sched',
  'idx_enquiry_status_created',
  'idx_notif_recipient_read',
  'idx_lease_unit_status',
  'uq_lease_unit_blocking',
] as const;

export interface ColumnSpec {
  name: string;
  type: 'integer' | 'smallint' | 'double precision' | 'text';
  notNull: boolean;
  identity?: 'd';
  defaultNorm?: string | null;
}

export interface FkSpec {
  col: string;
  refTable: TableName;
  refCol: string;
  onDelete: 'a' | 'c' | 'n'; // a = NO ACTION, c = CASCADE, n = SET NULL
}

export interface TableSpec {
  columns: ColumnSpec[];
  uniques: string[][];
  fks: FkSpec[];
  minChecks: number;
}

export const UTC_DEFAULT_NORM = "to_char(timezone('UTC', now()), 'YYYY-MM-DD HH24:MI:SS')";

export const EXPECTED_SCHEMA: Record<TableName, TableSpec> = {
  Role: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'name', type: 'text', notNull: true },
      { name: 'description', type: 'text', notNull: true },
      { name: 'permissions_json', type: 'text', notNull: true, defaultNorm: "'{}'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['name']],
    fks: [],
    minChecks: 0,
  },
  User: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'role_id', type: 'integer', notNull: true },
      { name: 'email', type: 'text', notNull: true },
      { name: 'full_name', type: 'text', notNull: true },
      { name: 'phone', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'password_hash', type: 'text', notNull: false, defaultNorm: 'NULL' },
      { name: 'reset_token_hash', type: 'text', notNull: false, defaultNorm: 'NULL' },
      { name: 'reset_token_expires_at', type: 'text', notNull: false, defaultNorm: 'NULL' },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Active'" },
      { name: 'avatar_url', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'company_name', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'specialty', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [{ col: 'role_id', refTable: 'Role', refCol: 'id', onDelete: 'a' }],
    minChecks: 1,
  },
  Property: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'name', type: 'text', notNull: true },
      { name: 'address_line1', type: 'text', notNull: true },
      { name: 'city', type: 'text', notNull: true },
      { name: 'state', type: 'text', notNull: true },
      { name: 'postal_code', type: 'text', notNull: true },
      { name: 'property_type', type: 'text', notNull: true },
      { name: 'total_units_count', type: 'integer', notNull: true, defaultNorm: '0' },
      { name: 'owner_id', type: 'integer', notNull: true },
      { name: 'manager_id', type: 'integer', notNull: false },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Active'" },
      { name: 'description', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'year_built', type: 'integer', notNull: false },
      { name: 'cover_image_url', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'owner_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
      { col: 'manager_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 2,
  },
  Unit: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'property_id', type: 'integer', notNull: true },
      { name: 'unit_number', type: 'text', notNull: true },
      { name: 'floor', type: 'integer', notNull: true, defaultNorm: '1' },
      { name: 'bedrooms', type: 'double precision', notNull: true, defaultNorm: '1' },
      { name: 'bathrooms', type: 'double precision', notNull: true, defaultNorm: '1' },
      { name: 'sqft', type: 'integer', notNull: true, defaultNorm: '650' },
      { name: 'monthly_rent', type: 'double precision', notNull: true },
      { name: 'deposit_amount', type: 'double precision', notNull: true, defaultNorm: '0' },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Vacant'" },
      { name: 'description', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['property_id', 'unit_number']],
    fks: [{ col: 'property_id', refTable: 'Property', refCol: 'id', onDelete: 'c' }],
    minChecks: 1,
  },
  ListingMedia: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'unit_id', type: 'integer', notNull: true },
      { name: 'title', type: 'text', notNull: true },
      { name: 'media_type', type: 'text', notNull: true, defaultNorm: "'image'" },
      { name: 'url', type: 'text', notNull: true },
      { name: 'is_primary', type: 'smallint', notNull: true, defaultNorm: '0' },
      { name: 'sort_order', type: 'integer', notNull: true, defaultNorm: '0' },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [{ col: 'unit_id', refTable: 'Unit', refCol: 'id', onDelete: 'c' }],
    minChecks: 2,
  },
  ApplicantEnquiry: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'unit_id', type: 'integer', notNull: true },
      { name: 'property_id', type: 'integer', notNull: true },
      { name: 'applicant_name', type: 'text', notNull: true },
      { name: 'applicant_email', type: 'text', notNull: true },
      { name: 'applicant_phone', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'desired_move_in', type: 'text', notNull: true },
      { name: 'monthly_income', type: 'double precision', notNull: false, defaultNorm: '0' },
      { name: 'notes', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'New'" },
      { name: 'reviewed_by', type: 'integer', notNull: false },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'unit_id', refTable: 'Unit', refCol: 'id', onDelete: 'c' },
      { col: 'property_id', refTable: 'Property', refCol: 'id', onDelete: 'c' },
      { col: 'reviewed_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 1,
  },
  Lease: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'unit_id', type: 'integer', notNull: true },
      { name: 'tenant_id', type: 'integer', notNull: true },
      { name: 'lease_number', type: 'text', notNull: true },
      { name: 'start_date', type: 'text', notNull: true },
      { name: 'end_date', type: 'text', notNull: true },
      { name: 'monthly_rent', type: 'double precision', notNull: true },
      { name: 'security_deposit', type: 'double precision', notNull: true, defaultNorm: '0' },
      { name: 'payment_due_day', type: 'integer', notNull: true, defaultNorm: '1' },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Pending Signature'" },
      { name: 'terms_summary', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['lease_number']],
    fks: [
      { col: 'unit_id', refTable: 'Unit', refCol: 'id', onDelete: 'c' },
      { col: 'tenant_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 1,
  },
  LeaseSigner: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'lease_id', type: 'integer', notNull: true },
      { name: 'user_id', type: 'integer', notNull: false },
      { name: 'signer_name', type: 'text', notNull: true },
      { name: 'signer_email', type: 'text', notNull: true },
      { name: 'signer_role', type: 'text', notNull: true },
      { name: 'signed_status', type: 'text', notNull: true, defaultNorm: "'Pending'" },
      { name: 'signed_at', type: 'text', notNull: false },
    ],
    uniques: [],
    fks: [
      { col: 'lease_id', refTable: 'Lease', refCol: 'id', onDelete: 'c' },
      { col: 'user_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 2,
  },
  Document: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'title', type: 'text', notNull: true },
      { name: 'category', type: 'text', notNull: true },
      { name: 'file_url', type: 'text', notNull: true },
      { name: 'file_size', type: 'text', notNull: false, defaultNorm: "'240 KB'" },
      { name: 'user_id', type: 'integer', notNull: false },
      { name: 'lease_id', type: 'integer', notNull: false },
      { name: 'uploaded_by', type: 'integer', notNull: true },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'user_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
      { col: 'lease_id', refTable: 'Lease', refCol: 'id', onDelete: 'n' },
      { col: 'uploaded_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 1,
  },
  Invoice: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'lease_id', type: 'integer', notNull: true },
      { name: 'invoice_number', type: 'text', notNull: true },
      { name: 'issue_date', type: 'text', notNull: true },
      { name: 'due_date', type: 'text', notNull: true },
      { name: 'amount', type: 'double precision', notNull: true },
      { name: 'paid_amount', type: 'double precision', notNull: true, defaultNorm: '0' },
      { name: 'description', type: 'text', notNull: true },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Pending'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['invoice_number']],
    fks: [{ col: 'lease_id', refTable: 'Lease', refCol: 'id', onDelete: 'c' }],
    minChecks: 1,
  },
  PaymentTransaction: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'invoice_id', type: 'integer', notNull: true },
      { name: 'recorded_by', type: 'integer', notNull: true },
      { name: 'transaction_ref', type: 'text', notNull: true },
      { name: 'amount', type: 'double precision', notNull: true },
      { name: 'payment_method', type: 'text', notNull: true },
      { name: 'payment_date', type: 'text', notNull: true },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Recorded'" },
      { name: 'notes', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'invoice_id', refTable: 'Invoice', refCol: 'id', onDelete: 'c' },
      { col: 'recorded_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 2,
  },
  LedgerEntry: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'property_id', type: 'integer', notNull: true },
      { name: 'invoice_id', type: 'integer', notNull: false },
      { name: 'payment_transaction_id', type: 'integer', notNull: false },
      { name: 'entry_date', type: 'text', notNull: true },
      { name: 'entry_type', type: 'text', notNull: true },
      { name: 'category', type: 'text', notNull: true },
      { name: 'amount', type: 'double precision', notNull: true },
      { name: 'description', type: 'text', notNull: true },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'property_id', refTable: 'Property', refCol: 'id', onDelete: 'c' },
      { col: 'invoice_id', refTable: 'Invoice', refCol: 'id', onDelete: 'n' },
      { col: 'payment_transaction_id', refTable: 'PaymentTransaction', refCol: 'id', onDelete: 'n' },
    ],
    minChecks: 2,
  },
  MaintenanceTicket: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'unit_id', type: 'integer', notNull: true },
      { name: 'tenant_id', type: 'integer', notNull: true },
      { name: 'ticket_number', type: 'text', notNull: true },
      { name: 'title', type: 'text', notNull: true },
      { name: 'description', type: 'text', notNull: true },
      { name: 'category', type: 'text', notNull: true },
      { name: 'priority', type: 'text', notNull: true, defaultNorm: "'Medium'" },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Open'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
      { name: 'updated_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['ticket_number']],
    fks: [
      { col: 'unit_id', refTable: 'Unit', refCol: 'id', onDelete: 'c' },
      { col: 'tenant_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 3,
  },
  TicketAttachment: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'ticket_id', type: 'integer', notNull: true },
      { name: 'uploaded_by', type: 'integer', notNull: true },
      { name: 'file_name', type: 'text', notNull: true },
      { name: 'file_url', type: 'text', notNull: true },
      { name: 'file_type', type: 'text', notNull: false, defaultNorm: "'image/jpeg'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'ticket_id', refTable: 'MaintenanceTicket', refCol: 'id', onDelete: 'c' },
      { col: 'uploaded_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 0,
  },
  WorkOrder: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'ticket_id', type: 'integer', notNull: true },
      { name: 'contractor_id', type: 'integer', notNull: true },
      { name: 'assigned_by', type: 'integer', notNull: true },
      { name: 'work_order_number', type: 'text', notNull: true },
      { name: 'scope_of_work', type: 'text', notNull: true },
      { name: 'scheduled_date', type: 'text', notNull: true },
      { name: 'estimated_cost', type: 'double precision', notNull: false, defaultNorm: '0' },
      { name: 'actual_cost', type: 'double precision', notNull: false, defaultNorm: '0' },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Assigned'" },
      { name: 'completion_notes', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'completed_at', type: 'text', notNull: false },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [['work_order_number']],
    fks: [
      { col: 'ticket_id', refTable: 'MaintenanceTicket', refCol: 'id', onDelete: 'c' },
      { col: 'contractor_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
      { col: 'assigned_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 1,
  },
  TicketStatusHistory: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'ticket_id', type: 'integer', notNull: true },
      { name: 'changed_by', type: 'integer', notNull: true },
      { name: 'from_status', type: 'text', notNull: false },
      { name: 'to_status', type: 'text', notNull: true },
      { name: 'note', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'changed_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'ticket_id', refTable: 'MaintenanceTicket', refCol: 'id', onDelete: 'c' },
      { col: 'changed_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 0,
  },
  Notification: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'recipient_id', type: 'integer', notNull: true },
      { name: 'title', type: 'text', notNull: true },
      { name: 'body', type: 'text', notNull: true },
      { name: 'category', type: 'text', notNull: true },
      { name: 'related_entity_type', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'related_entity_id', type: 'integer', notNull: false },
      { name: 'is_read', type: 'smallint', notNull: true, defaultNorm: '0' },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [{ col: 'recipient_id', refTable: 'User', refCol: 'id', onDelete: 'c' }],
    minChecks: 2,
  },
  MessageThread: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'property_id', type: 'integer', notNull: false },
      { name: 'created_by', type: 'integer', notNull: true },
      { name: 'subject', type: 'text', notNull: true },
      { name: 'related_entity_type', type: 'text', notNull: false, defaultNorm: "''" },
      { name: 'related_entity_id', type: 'integer', notNull: false },
      { name: 'status', type: 'text', notNull: true, defaultNorm: "'Open'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
      { name: 'updated_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'property_id', refTable: 'Property', refCol: 'id', onDelete: 'n' },
      { col: 'created_by', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 1,
  },
  Message: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'thread_id', type: 'integer', notNull: true },
      { name: 'sender_id', type: 'integer', notNull: true },
      { name: 'body', type: 'text', notNull: true },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [
      { col: 'thread_id', refTable: 'MessageThread', refCol: 'id', onDelete: 'c' },
      { col: 'sender_id', refTable: 'User', refCol: 'id', onDelete: 'a' },
    ],
    minChecks: 0,
  },
  AuditEvent: {
    columns: [
      { name: 'id', type: 'integer', notNull: true, identity: 'd' },
      { name: 'actor_id', type: 'integer', notNull: false },
      { name: 'action', type: 'text', notNull: true },
      { name: 'entity_type', type: 'text', notNull: true },
      { name: 'entity_id', type: 'integer', notNull: false },
      { name: 'summary', type: 'text', notNull: true },
      { name: 'metadata_json', type: 'text', notNull: false, defaultNorm: "'{}'" },
      { name: 'ip_address', type: 'text', notNull: false, defaultNorm: "'internal'" },
      { name: 'created_at', type: 'text', notNull: true, defaultNorm: UTC_DEFAULT_NORM },
    ],
    uniques: [],
    fks: [{ col: 'actor_id', refTable: 'User', refCol: 'id', onDelete: 'n' }],
    minChecks: 0,
  },
};

export interface FileDigest {
  path: string;
  exists: boolean;
  bytes: number | null;
  sha256: string | null;
}

export interface SqliteDigestSet {
  db: FileDigest;
  wal: FileDigest;
  shm: FileDigest;
}

export function inspectFileDigest(filePath: string, required = false): FileDigest {
  if (!fs.existsSync(filePath)) {
    if (required) {
      throw new Error(`Required database file does not exist: ${filePath}`);
    }
    return { path: filePath, exists: false, bytes: null, sha256: null };
  }
  const stat = fs.statSync(filePath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  return {
    path: filePath,
    exists: true,
    bytes: stat.size,
    sha256,
  };
}

export function captureSqliteDigests(dbPath: string = LIVE_SQLITE_DB_PATH): SqliteDigestSet {
  return {
    db: inspectFileDigest(dbPath, true),
    wal: inspectFileDigest(`${dbPath}-wal`, false),
    shm: inspectFileDigest(`${dbPath}-shm`, false),
  };
}

export function assertSafeWalPairForReadonly(digests: SqliteDigestSet): void {
  if (digests.wal.exists && (digests.wal.bytes ?? 0) > 0 && !digests.shm.exists) {
    throw new Error(
      `Detected non-empty WAL (${digests.wal.path}, ${digests.wal.bytes} bytes) without SHM (${digests.shm.path}). Refusing readonly open to prevent WAL corruption or missed frames.`
    );
  }
}

export function extractPostgresSchemaSql(dbTsPath: string = SERVER_DB_TS_PATH): string {
  const source = fs.readFileSync(dbTsPath, 'utf8');
  const match = source.match(
    /^export\s+const\s+POSTGRES_SCHEMA_SQL(?:\s*:\s*string)?\s*=\s*`([\s\S]*?)^`;/m
  );
  if (!match) {
    throw new Error(`Failed to extract POSTGRES_SCHEMA_SQL from ${dbTsPath}`);
  }
  const sql = match[1];
  if (sql.includes('`') || sql.includes('${')) {
    throw new Error('Extracted POSTGRES_SCHEMA_SQL contains unexpected backtick or template interpolation.');
  }
  const tableMatches = [...sql.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"/g)].map(
    (m) => m[1]
  );
  if (
    tableMatches.length !== TABLES_IN_ORDER.length ||
    TABLES_IN_ORDER.some((t, idx) => tableMatches[idx] !== t)
  ) {
    throw new Error(
      `Extracted POSTGRES_SCHEMA_SQL table list mismatch. Found: ${JSON.stringify(tableMatches)}`
    );
  }
  for (const idxName of EXPECTED_INDEXES) {
    const idxRe = new RegExp(
      `CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+${idxName}\\b`
    );
    if (!idxRe.test(sql)) {
      throw new Error(`Extracted POSTGRES_SCHEMA_SQL is missing expected index "${idxName}".`);
    }
  }
  return sql;
}

export function normalizeCaCertificatePem(rawInput: string): string {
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
      throw new Error('Invalid PEM certificate in PG_CA_CERT: missing matching END marker.');
    }
    return unescaped;
  }

  return matches
    .map((match) => {
      const label = match[1];
      const body = match[2].replace(/\s+/g, '');
      if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
        throw new Error(`Invalid PEM certificate body in PG_CA_CERT for ${label}.`);
      }
      const wrappedLines = (body.match(/.{1,64}/g) ?? []).join('\n');
      return `-----BEGIN ${label}-----\n${wrappedLines}\n-----END ${label}-----`;
    })
    .join('\n');
}

export function readCaCertificate(rawCa: string, baseDir: string = PROJECT_ROOT): string {
  const trimmed = rawCa.trim();
  const content = trimmed.includes('-----BEGIN ')
    ? trimmed
    : fs.readFileSync(path.resolve(baseDir, trimmed), 'utf8');
  return normalizeCaCertificatePem(content);
}

const RUNTIME_PG_ENV_KEYS = new Set([
  'DATABASE_URL',
  'PG_CA_CERT',
  'PGSSLROOTCERT',
  'PG_SSL_REJECT_UNAUTHORIZED',
  'PG_SSL',
  'PG_POOL_MAX',
]);

export interface ResolveCliPgEnvOptions {
  devPidPath?: string;
  procRoot?: string;
  projectRoot?: string;
}

function isExpectedDevServerCmdline(cmdlineRaw: string): boolean {
  const args = cmdlineRaw.split('\0').filter(Boolean);
  if (args.length === 0) return false;
  const joined = args.join(' ');
  const isNpmDev = /\bnpm\b/.test(joined) && /\brun\b/.test(joined) && /\bdev\b/.test(joined);
  const isTsxServer = /\btsx\b/.test(joined) && /\bserver\.ts\b/.test(joined);
  return isNpmDev || isTsxServer;
}

export function resolveCliPgEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  options: ResolveCliPgEnvOptions = {}
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...baseEnv };
  const hasUrl = Boolean((merged.DATABASE_URL || '').trim());
  const hasCa = Boolean((merged.PG_CA_CERT || merged.PGSSLROOTCERT || '').trim());
  const sslDisabled =
    (merged.PG_SSL || '').trim().toLowerCase() === 'false' ||
    (merged.PG_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase() === 'false';

  if (hasUrl && (hasCa || sslDisabled)) {
    return merged;
  }

  const devPidPath = options.devPidPath ?? '/app/.dev.pid';
  const procRoot = options.procRoot ?? '/proc';
  const projectRoot = options.projectRoot ?? PROJECT_ROOT;

  if ((process.platform !== 'linux' && !options.procRoot) || !fs.existsSync(devPidPath)) {
    return merged;
  }

  const pid = fs.readFileSync(devPidPath, 'utf8').trim();
  if (!/^\d+$/.test(pid) || Number(pid) <= 0) {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: dev server PID file contains an invalid PID.'
    );
  }

  const procDir = path.join(procRoot, pid);
  if (!fs.existsSync(procDir)) {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: dev server process is not running (stale PID).'
    );
  }

  let actualCwd: string;
  let expectedCwd: string;
  try {
    actualCwd = fs.realpathSync(path.join(procDir, 'cwd'));
    expectedCwd = fs.realpathSync(projectRoot);
  } catch {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: unable to verify dev server working directory.'
    );
  }
  if (actualCwd !== expectedCwd) {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: dev server working directory does not match project root.'
    );
  }

  let cmdlineRaw: string;
  try {
    cmdlineRaw = fs.readFileSync(path.join(procDir, 'cmdline'), 'utf8');
  } catch {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: unable to verify dev server command line.'
    );
  }
  if (!isExpectedDevServerCmdline(cmdlineRaw)) {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: target PID does not match the PropRent dev server command.'
    );
  }

  let rawEnviron: string;
  try {
    rawEnviron = fs.readFileSync(path.join(procDir, 'environ'), 'utf8');
  } catch {
    throw new Error(
      'Refusing to read runtime PostgreSQL configuration: unable to read dev server environment.'
    );
  }

  const entries = rawEnviron.split('\0').filter(Boolean);
  const expectedAppletId = (merged.APPLET_ID || '').trim();
  if (expectedAppletId) {
    let actualAppletId = '';
    for (const entry of entries) {
      if (entry.startsWith('APPLET_ID=')) {
        actualAppletId = entry.slice('APPLET_ID='.length).trim();
        break;
      }
    }
    if (!actualAppletId || actualAppletId !== expectedAppletId) {
      throw new Error(
        'Refusing to read runtime PostgreSQL configuration: dev server APPLET_ID mismatch.'
      );
    }
  }

  for (const entry of entries) {
    const eqIdx = entry.indexOf('=');
    if (eqIdx === -1) continue;
    const key = entry.slice(0, eqIdx);
    if (!RUNTIME_PG_ENV_KEYS.has(key)) continue;
    const val = entry.slice(eqIdx + 1);
    if (!(merged[key] || '').trim() && val.trim()) {
      merged[key] = val;
    }
  }

  return merged;
}

export async function closePgClientSafely(
  client: pg.Client,
  hasPrimaryError: boolean
): Promise<void> {
  try {
    await client.end();
  } catch (closeErr) {
    if (!hasPrimaryError) {
      throw closeErr;
    }
  }
}

export async function closeVerificationResources(
  snapDb: { close(): void } | null,
  client: pg.Client | null,
  primaryError: boolean
): Promise<void> {
  let cleanupError: unknown = null;

  if (snapDb) {
    try {
      snapDb.close();
    } catch (snapCloseErr) {
      if (!primaryError && cleanupError === null) {
        cleanupError = snapCloseErr;
      }
    }
  }

  if (client) {
    try {
      await closePgClientSafely(client, primaryError || cleanupError !== null);
    } catch (pgCloseErr) {
      if (!primaryError && cleanupError === null) {
        cleanupError = pgCloseErr;
      }
    }
  }

  if (!primaryError && cleanupError !== null) {
    throw cleanupError;
  }
}

export function sanitizeCliError(err: unknown): string {
  const raw = err instanceof Error ? err.stack || err.message : String(err);
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(
      /-----BEGIN (?:CERTIFICATE|TRUSTED CERTIFICATE)-----[\s\S]*?(?:-----END (?:CERTIFICATE|TRUSTED CERTIFICATE)-----|$)/g,
      '[REDACTED_PEM_CERT]'
    );
}

export function buildPgClientConfig(env: NodeJS.ProcessEnv = process.env): pg.ClientConfig {
  const rawUrl = (env.DATABASE_URL || '').trim();
  if (!rawUrl) {
    throw new Error('DATABASE_URL must be configured before connecting to PostgreSQL.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  const urlSslMode = parsedUrl.searchParams.get('sslmode')?.toLowerCase() ?? '';
  parsedUrl.searchParams.delete('sslmode');

  const rawCa = (env.PG_CA_CERT || env.PGSSLROOTCERT || '').trim();
  const rejectEnv = (env.PG_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase();
  const rejectUnauthorized = rejectEnv === 'false' || rejectEnv === '0' ? false : true;

  let ssl: pg.ClientConfig['ssl'];
  if (urlSslMode === 'disable' || (env.PG_SSL || '').trim().toLowerCase() === 'false') {
    ssl = false;
  } else if (rawCa) {
    const ca = readCaCertificate(rawCa, PROJECT_ROOT);
    ssl = { ca, rejectUnauthorized };
  } else {
    ssl = { rejectUnauthorized };
  }

  return {
    connectionString: parsedUrl.toString(),
    connectionTimeoutMillis: 10_000,
    ssl,
  };
}

export function normDefaultExpr(expr: string | null): string | null {
  if (expr === null) return null;
  return expr
    .replace(/::(?:text|smallint|integer|double precision|character varying)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export function assertValidRowForPg(
  table: TableName,
  row: Record<string, unknown>
): Record<string, unknown> {
  const spec = EXPECTED_SCHEMA[table];
  const expectedCols = new Set(spec.columns.map((c) => c.name));
  const rowKeys = Object.keys(row);
  for (const key of rowKeys) {
    if (!expectedCols.has(key)) {
      throw new Error(`Unexpected column "${key}" in SQLite table "${table}".`);
    }
  }

  const normalized: Record<string, unknown> = {};
  for (const col of spec.columns) {
    const rawVal = row[col.name];
    const val = rawVal === undefined ? null : rawVal;

    if (val === null) {
      if (col.notNull) {
        throw new Error(`NULL value found in NOT NULL column ${table}.${col.name} (id=${String(row.id)}).`);
      }
      normalized[col.name] = null;
      continue;
    }

    if (typeof val === 'string' && val.includes('\u0000')) {
      throw new Error(`NUL byte (\\u0000) detected in ${table}.${col.name} (id=${String(row.id)}).`);
    }

    if (col.type === 'integer' || col.type === 'smallint') {
      if (typeof val !== 'number' || !Number.isInteger(val)) {
        throw new Error(
          `Expected integer in ${table}.${col.name} (id=${String(row.id)}), got ${typeof val}: ${JSON.stringify(val)}`
        );
      }
      if (col.type === 'smallint' && (val !== 0 && val !== 1)) {
        throw new Error(
          `Expected 0 or 1 in ${table}.${col.name} (id=${String(row.id)}), got ${val}`
        );
      }
      normalized[col.name] = val;
    } else if (col.type === 'double precision') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(
          `Expected finite number in ${table}.${col.name} (id=${String(row.id)}), got ${typeof val}: ${JSON.stringify(val)}`
        );
      }
      normalized[col.name] = val;
    } else {
      if (typeof val !== 'string') {
        throw new Error(
          `Expected text string in ${table}.${col.name} (id=${String(row.id)}), got ${typeof val}`
        );
      }
      normalized[col.name] = val;
    }
  }

  return normalized;
}

export function getCliArg(argv: string[], prefix: string): string | undefined {
  const match = argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

export interface ExpectedIndexSpec {
  name: string;
  table: TableName;
  unique: boolean;
  keys: string[];
  whereNorm: string | null;
}

function stripBalancedOuterParens(input: string): string {
  let s = input.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let inSingleQuote = false;
    let wrapsWhole = true;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inSingleQuote) {
        if (ch === "'" && s[i + 1] === "'") {
          i += 1;
        } else if (ch === "'") {
          inSingleQuote = false;
        }
        continue;
      }
      if (ch === "'") {
        inSingleQuote = true;
      } else if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        depth -= 1;
        if (depth === 0 && i < s.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function splitTopLevelComma(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let inSingleQuote = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inSingleQuote) {
      current += ch;
      if (ch === "'" && input[i + 1] === "'") {
        current += input[i + 1];
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
    } else if (ch === '(' || ch === '[') {
      depth += 1;
      current += ch;
    } else if (ch === ')' || ch === ']') {
      depth -= 1;
      current += ch;
    } else if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

function splitTopLevelOr(input: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let inSingleQuote = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inSingleQuote) {
      if (ch === "'" && input[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (
      depth === 0 &&
      input.slice(i, i + 2).toUpperCase() === 'OR' &&
      (i === 0 || /\s|\)/.test(input[i - 1])) &&
      (i + 2 >= input.length || /\s|\(/.test(input[i + 2]))
    ) {
      parts.push(input.slice(start, i).trim());
      start = i + 2;
      i += 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts;
}

function stripPgTypeCastsOutsideQuotes(input: string): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (input[i] === "'") {
      const start = i;
      i += 1;
      while (i < input.length) {
        if (input[i] === "'" && input[i + 1] === "'") {
          i += 2;
        } else if (input[i] === "'") {
          i += 1;
          break;
        } else {
          i += 1;
        }
      }
      out += input.slice(start, i);
      continue;
    }
    if (input[i] === ':' && input[i + 1] === ':') {
      const rest = input.slice(i);
      const castMatch = rest.match(
        /^::(?:double\s+precision|character\s+varying|text|smallint|integer|bpchar|numeric)(?:\[\])?/i
      );
      if (castMatch) {
        i += castMatch[0].length;
        continue;
      }
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function parsePgArrayTextLiteral(pgArrayInner: string): string[] {
  const items: string[] = [];
  let i = 0;
  while (i < pgArrayInner.length) {
    while (i < pgArrayInner.length && /[\s,]/.test(pgArrayInner[i])) {
      i += 1;
    }
    if (i >= pgArrayInner.length) break;

    if (pgArrayInner[i] === '"') {
      i += 1;
      let val = '';
      while (i < pgArrayInner.length) {
        if (pgArrayInner[i] === '\\' && i + 1 < pgArrayInner.length) {
          val += pgArrayInner[i + 1];
          i += 2;
        } else if (pgArrayInner[i] === '"') {
          i += 1;
          break;
        } else {
          val += pgArrayInner[i];
          i += 1;
        }
      }
      items.push(`'${val.replace(/'/g, "''")}'`);
    } else {
      const start = i;
      while (i < pgArrayInner.length && pgArrayInner[i] !== ',') {
        i += 1;
      }
      const rawToken = pgArrayInner.slice(start, i).trim();
      if (/^-?\d+(?:\.\d+)?$/.test(rawToken)) {
        items.push(rawToken);
      } else {
        items.push(`'${rawToken.replace(/'/g, "''")}'`);
      }
    }
  }
  return items;
}

function normalizeSqlLiteralToken(token: string): string {
  const clean = stripBalancedOuterParens(stripPgTypeCastsOutsideQuotes(token).trim());
  return clean;
}

function extractBareColumnIdent(rawLhs: string): string | null {
  const unwrapped = stripBalancedOuterParens(rawLhs);
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(unwrapped) ? unwrapped.toLowerCase() : null;
}

export function canonicalizeCheckExpr(raw: string): string {
  let expr = raw.replace(/^\s*CHECK\s+/i, '').trim();
  expr = stripBalancedOuterParens(stripPgTypeCastsOutsideQuotes(expr));

  // Case 1: col = ANY (ARRAY[...]) (including PG parenthesized casts like (is_primary)::integer)
  const anyArrayMatch = expr.match(/^([\s\S]+?)\s*=\s*ANY\s*\(\s*ARRAY\[([\s\S]*)\]\s*\)$/i);
  if (anyArrayMatch) {
    const col = extractBareColumnIdent(anyArrayMatch[1]);
    if (col) {
      const items = splitTopLevelComma(anyArrayMatch[2]).map(normalizeSqlLiteralToken);
      return `${col} IN (${items.join(',')})`;
    }
  }

  // Case 2: col = ANY ('{...}')
  const anyTextArrayMatch = expr.match(/^([\s\S]+?)\s*=\s*ANY\s*\(\s*'\{([\s\S]*)\}'\s*\)$/i);
  if (anyTextArrayMatch) {
    const col = extractBareColumnIdent(anyTextArrayMatch[1]);
    if (col) {
      const items = parsePgArrayTextLiteral(anyTextArrayMatch[2]);
      return `${col} IN (${items.join(',')})`;
    }
  }

  // Case 3: col IN (...)
  const inMatch = expr.match(/^([\s\S]+?)\s+IN\s*\(([\s\S]*)\)$/i);
  if (inMatch) {
    const col = extractBareColumnIdent(inMatch[1]);
    if (col) {
      const items = splitTopLevelComma(inMatch[2]).map(normalizeSqlLiteralToken);
      return `${col} IN (${items.join(',')})`;
    }
  }

  // Case 4: (col = a OR col = b ...)
  const orParts = splitTopLevelOr(expr);
  if (orParts.length > 1) {
    const eqValues: string[] = [];
    let commonCol: string | null = null;
    let allSimpleEq = true;
    for (const part of orParts) {
      const inner = stripBalancedOuterParens(part);
      const eqMatch = inner.match(/^([\s\S]+?)\s*=\s*([\s\S]+)$/);
      if (!eqMatch) {
        allSimpleEq = false;
        break;
      }
      const col = extractBareColumnIdent(eqMatch[1]);
      if (!col) {
        allSimpleEq = false;
        break;
      }
      if (commonCol === null) commonCol = col;
      if (col !== commonCol) {
        allSimpleEq = false;
        break;
      }
      eqValues.push(normalizeSqlLiteralToken(eqMatch[2]));
    }
    if (allSimpleEq && commonCol) {
      return `${commonCol} IN (${eqValues.join(',')})`;
    }
  }

  return expr.replace(/\s+/g, ' ').trim();
}

export function canonicalizeIndexKey(raw: string): string {
  return stripBalancedOuterParens(raw).replace(/\s+/g, '').toLowerCase();
}

function readParenthesizedBlock(sql: string, openParenIdx: number): { content: string; endIdx: number } {
  let depth = 0;
  let inSingleQuote = false;
  for (let i = openParenIdx; i < sql.length; i++) {
    const ch = sql[i];
    if (inSingleQuote) {
      if (ch === "'" && sql[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return { content: sql.slice(openParenIdx + 1, i), endIdx: i };
      }
    }
  }
  throw new Error('Unbalanced parentheses while parsing POSTGRES_SCHEMA_SQL.');
}

export function extractExpectedSchemaChecksAndIndexes(dbTsPath: string = SERVER_DB_TS_PATH): {
  checksByTable: Map<TableName, string[]>;
  indexesByName: Map<string, ExpectedIndexSpec>;
} {
  const schemaSql = extractPostgresSchemaSql(dbTsPath);
  const checksByTable = new Map<TableName, string[]>();

  for (const table of TABLES_IN_ORDER) {
    const headerRe = new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+"${table}"\\s*\\(`);
    const match = headerRe.exec(schemaSql);
    if (!match) {
      throw new Error(`Could not locate CREATE TABLE for "${table}" in POSTGRES_SCHEMA_SQL.`);
    }
    const openIdx = match.index + match[0].length - 1;
    const { content } = readParenthesizedBlock(schemaSql, openIdx);

    const checks: string[] = [];
    const checkRe = /\bCHECK\s*\(/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = checkRe.exec(content)) !== null) {
      const checkOpenIdx = cMatch.index + cMatch[0].length - 1;
      const checkBlock = readParenthesizedBlock(content, checkOpenIdx);
      checks.push(canonicalizeCheckExpr(checkBlock.content));
      checkRe.lastIndex = checkBlock.endIdx + 1;
    }
    checks.sort();
    checksByTable.set(table, checks);
  }

  const indexesByName = new Map<string, ExpectedIndexSpec>();
  const indexHeaderRe = /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+"([^"]+)"\s*\(/gi;
  let iMatch: RegExpExecArray | null;
  while ((iMatch = indexHeaderRe.exec(schemaSql)) !== null) {
    const unique = Boolean(iMatch[1]);
    const name = iMatch[2];
    const table = iMatch[3] as TableName;
    const openIdx = iMatch.index + iMatch[0].length - 1;
    const keysBlock = readParenthesizedBlock(schemaSql, openIdx);
    const semiIdx = schemaSql.indexOf(';', keysBlock.endIdx + 1);
    if (semiIdx === -1) {
      throw new Error(`Missing semicolon after CREATE INDEX ${name}`);
    }
    const tail = schemaSql.slice(keysBlock.endIdx + 1, semiIdx).trim();
    let whereNorm: string | null = null;
    if (tail) {
      const whereMatch = tail.match(/^WHERE\s+([\s\S]+)$/i);
      if (!whereMatch) {
        throw new Error(`Unexpected trailing clause on index ${name}: "${tail}"`);
      }
      whereNorm = canonicalizeCheckExpr(whereMatch[1]);
    }

    indexesByName.set(name, {
      name,
      table,
      unique,
      keys: splitTopLevelComma(keysBlock.content).map(canonicalizeIndexKey),
      whereNorm,
    });
    indexHeaderRe.lastIndex = semiIdx + 1;
  }

  if (indexesByName.size !== EXPECTED_INDEXES.length) {
    throw new Error(
      `Expected ${EXPECTED_INDEXES.length} indexes in POSTGRES_SCHEMA_SQL, parsed ${indexesByName.size}.`
    );
  }
  for (const idxName of EXPECTED_INDEXES) {
    if (!indexesByName.has(idxName)) {
      throw new Error(`Missing expected index "${idxName}" when parsing POSTGRES_SCHEMA_SQL.`);
    }
  }

  return { checksByTable, indexesByName };
}

export interface PgQueryable {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface PgSequenceMeta {
  nspname: string;
  relname: string;
  qualifiedSeq: string;
}

export async function verifyPgIndexes(
  client: PgQueryable,
  expectedIndexesByName: Map<string, ExpectedIndexSpec>,
  options: { targetTables?: Set<TableName>; requireAll?: boolean } = {}
): Promise<void> {
  const requireAll = options.requireAll ?? true;
  const idxRes = await client.query<{
    index_name: string;
    table_name: string;
    is_unique: boolean;
    is_valid: boolean;
    is_ready: boolean;
    am_name: string;
    total_attrs: number;
    key_attrs: number;
    keys: string[];
    where_expr: string | null;
  }>(
    `SELECT ic.relname AS index_name,
            tc.relname AS table_name,
            i.indisunique AS is_unique,
            i.indisvalid AS is_valid,
            i.indisready AS is_ready,
            am.amname AS am_name,
            i.indnatts::int AS total_attrs,
            i.indnkeyatts::int AS key_attrs,
            ARRAY(
              SELECT pg_get_indexdef(i.indexrelid, k, true)
              FROM generate_series(1, i.indnkeyatts) AS k
              ORDER BY k
            ) AS keys,
            pg_get_expr(i.indpred, i.indrelid) AS where_expr
     FROM pg_index i
     JOIN pg_class ic ON ic.oid = i.indexrelid
     JOIN pg_class tc ON tc.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = ic.relnamespace
     JOIN pg_am am ON am.oid = ic.relam
     WHERE n.nspname = 'public'
       AND ic.relname = ANY($1::text[])`,
    [[...EXPECTED_INDEXES]]
  );

  const actualIndexes = new Map(idxRes.rows.map((r) => [r.index_name, r]));
  for (const reqIdx of EXPECTED_INDEXES) {
    const exp = expectedIndexesByName.get(reqIdx);
    if (!exp) {
      throw new Error(`Internal error: missing expected index spec for "${reqIdx}"`);
    }
    const act = actualIndexes.get(reqIdx);
    if (options.targetTables && !options.targetTables.has(exp.table)) {
      if (act && act.table_name !== exp.table) {
        throw new Error(
          `Index "${reqIdx}" targets table "${act.table_name}", expected "${exp.table}"`
        );
      }
      continue;
    }
    if (!act) {
      if (!requireAll) {
        continue;
      }
      throw new Error(`Missing required index in PostgreSQL public schema: "${reqIdx}"`);
    }
    if (!act.is_valid || !act.is_ready) {
      throw new Error(
        `Index "${reqIdx}" is not valid/ready: is_valid=${act.is_valid}, is_ready=${act.is_ready}`
      );
    }
    if (act.table_name !== exp.table) {
      throw new Error(
        `Index "${reqIdx}" targets table "${act.table_name}", expected "${exp.table}"`
      );
    }
    if (act.is_unique !== exp.unique) {
      throw new Error(
        `Index "${reqIdx}" uniqueness mismatch: actual=${act.is_unique}, expected=${exp.unique}`
      );
    }
    if (act.am_name !== 'btree') {
      throw new Error(`Index "${reqIdx}" access method is "${act.am_name}", expected "btree"`);
    }
    if (act.total_attrs !== act.key_attrs) {
      throw new Error(
        `Index "${reqIdx}" includes unexpected non-key INCLUDE columns: indnatts=${act.total_attrs}, indnkeyatts=${act.key_attrs}`
      );
    }
    const actKeys = act.keys.map(canonicalizeIndexKey);
    if (JSON.stringify(actKeys) !== JSON.stringify(exp.keys)) {
      throw new Error(
        `Index "${reqIdx}" key mismatch: actual=${JSON.stringify(actKeys)}, expected=${JSON.stringify(exp.keys)}`
      );
    }
    const actWhere = act.where_expr ? canonicalizeCheckExpr(act.where_expr) : null;
    if (actWhere !== exp.whereNorm) {
      throw new Error(
        `Index "${reqIdx}" WHERE predicate mismatch: actual="${actWhere}", expected="${exp.whereNorm}"`
      );
    }
  }

  const checkedTables = options.targetTables ? [...options.targetTables] : [...TABLES_IN_ORDER];
  if (checkedTables.length > 0) {
    const extraUqRes = await client.query<{ table_name: string; index_name: string }>(
      `SELECT tc.relname AS table_name,
              ic.relname AS index_name
       FROM pg_index i
       JOIN pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_class tc ON tc.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = tc.relnamespace
       LEFT JOIN pg_constraint con ON con.conindid = i.indexrelid AND con.contype IN ('p', 'u')
       WHERE n.nspname = 'public'
         AND tc.relname = ANY($1::text[])
         AND i.indisunique = true
         AND con.oid IS NULL
         AND NOT (ic.relname = ANY($2::text[]))
       ORDER BY tc.relname, ic.relname`,
      [checkedTables, [...EXPECTED_INDEXES]]
    );
    if (extraUqRes.rows.length > 0) {
      const details = extraUqRes.rows.map((r) => `${r.table_name}.${r.index_name}`).join(', ');
      throw new Error(
        `Unexpected standalone UNIQUE index(es) on PropRent tables in public schema: ${details}`
      );
    }
  }
}

export async function verifyPgTableSchema(
  client: PgQueryable,
  table: TableName,
  expectedChecks: string[]
): Promise<PgSequenceMeta> {
  const spec = EXPECTED_SCHEMA[table];

  const colRes = await client.query<{
    name: string;
    type: string;
    not_null: boolean;
    identity: string;
    default_expr: string | null;
  }>(
    `SELECT a.attname AS name,
            pg_catalog.format_type(a.atttypid, a.atttypmod) AS type,
            a.attnotnull AS not_null,
            a.attidentity::text AS identity,
            pg_get_expr(d.adbin, d.adrelid) AS default_expr
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE n.nspname = 'public'
       AND c.relname = $1
       AND a.attnum > 0
       AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [table]
  );

  if (colRes.rows.length !== spec.columns.length) {
    throw new Error(
      `Column count mismatch on public."${table}": expected ${spec.columns.length}, got ${colRes.rows.length}`
    );
  }

  for (let i = 0; i < spec.columns.length; i++) {
    const exp = spec.columns[i];
    const act = colRes.rows[i];
    if (act.name !== exp.name || act.type !== exp.type || act.not_null !== exp.notNull) {
      throw new Error(
        `Column definition mismatch on ${table}.${exp.name}: actual=${JSON.stringify(act)}, expected=${JSON.stringify(exp)}`
      );
    }
    if ((exp.identity ?? '') !== act.identity) {
      throw new Error(
        `Identity mismatch on ${table}.${exp.name}: actual="${act.identity}", expected="${exp.identity ?? ''}"`
      );
    }
    const actDef = normDefaultExpr(act.default_expr);
    const expDef = exp.defaultNorm ?? null;
    if (expDef === 'NULL') {
      if (actDef !== 'NULL' && actDef !== null) {
        throw new Error(
          `Default mismatch on ${table}.${exp.name}: actual="${actDef}", expected="NULL"`
        );
      }
    } else if (actDef !== expDef) {
      throw new Error(
        `Default mismatch on ${table}.${exp.name}: actual="${actDef}", expected="${expDef}"`
      );
    }
  }

  const conRes = await client.query<{
    contype: string;
    confupdtype: string;
    confdeltype: string;
    convalidated: boolean;
    condef: string;
    cols: string[];
    ref_table: string | null;
    ref_cols: string[] | null;
  }>(
    `SELECT con.contype::text AS contype,
            con.confupdtype::text AS confupdtype,
            con.confdeltype::text AS confdeltype,
            con.convalidated AS convalidated,
            pg_get_constraintdef(con.oid, true) AS condef,
            ARRAY(
              SELECT a.attname
              FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
              ORDER BY k.ord
            ) AS cols,
            rc.relname AS ref_table,
            CASE WHEN con.confrelid <> 0 THEN
              ARRAY(
                SELECT a.attname
                FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
                ORDER BY k.ord
              )
            ELSE NULL END AS ref_cols
     FROM pg_constraint con
     JOIN pg_class c ON c.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_class rc ON rc.oid = con.confrelid
     WHERE n.nspname = 'public' AND c.relname = $1`,
    [table]
  );

  const pks = conRes.rows.filter((r) => r.contype === 'p');
  if (pks.length !== 1 || JSON.stringify(pks[0].cols) !== '["id"]') {
    throw new Error(`Primary key mismatch on ${table}: ${JSON.stringify(pks)}`);
  }

  const actualUniques = conRes.rows
    .filter((r) => r.contype === 'u')
    .map((r) => JSON.stringify(r.cols))
    .sort();
  const expectedUniques = spec.uniques.map((u) => JSON.stringify(u)).sort();
  if (JSON.stringify(actualUniques) !== JSON.stringify(expectedUniques)) {
    throw new Error(
      `UNIQUE constraint mismatch on ${table}: actual=${JSON.stringify(actualUniques)}, expected=${JSON.stringify(expectedUniques)}`
    );
  }

  const checkRows = conRes.rows.filter((r) => r.contype === 'c');
  const invalidCheck = checkRows.find((r) => r.convalidated !== true);
  if (invalidCheck) {
    throw new Error(
      `Unvalidated (NOT VALID) CHECK constraint on ${table}: ${invalidCheck.condef}`
    );
  }
  const actualChecks = checkRows
    .map((r) => canonicalizeCheckExpr(r.condef))
    .sort();
  if (JSON.stringify(actualChecks) !== JSON.stringify(expectedChecks)) {
    throw new Error(
      `CHECK constraint expression mismatch on ${table}: actual=${JSON.stringify(actualChecks)}, expected=${JSON.stringify(expectedChecks)}`
    );
  }

  const fks = conRes.rows.filter((r) => r.contype === 'f');
  const invalidFk = fks.find((r) => r.convalidated !== true);
  if (invalidFk) {
    throw new Error(
      `Unvalidated (NOT VALID) FOREIGN KEY constraint on ${table}: ${invalidFk.condef}`
    );
  }
  if (fks.length !== spec.fks.length) {
    throw new Error(
      `Foreign key count mismatch on ${table}: got ${fks.length}, expected ${spec.fks.length}`
    );
  }
  for (const efk of spec.fks) {
    const matched = fks.some(
      (f) =>
        f.cols.length === 1 &&
        f.cols[0] === efk.col &&
        f.ref_table === efk.refTable &&
        f.ref_cols?.length === 1 &&
        f.ref_cols[0] === efk.refCol &&
        f.confupdtype === 'a' &&
        f.confdeltype === efk.onDelete &&
        f.convalidated === true
    );
    if (!matched) {
      throw new Error(`Missing or mismatched FK on ${table}: ${JSON.stringify(efk)}`);
    }
  }

  const seqMeta = await client.query<{ nspname: string; relname: string }>(
    `SELECT n.nspname, c.relname
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.oid = pg_get_serial_sequence($1, 'id')::regclass
       AND c.relkind = 'S'`,
    [`public.${quoteIdent(table)}`]
  );
  if (seqMeta.rows.length !== 1 || seqMeta.rows[0].nspname !== 'public') {
    throw new Error(`Invalid identity sequence metadata for public."${table}".id`);
  }

  return {
    nspname: seqMeta.rows[0].nspname,
    relname: seqMeta.rows[0].relname,
    qualifiedSeq: `${quoteIdent(seqMeta.rows[0].nspname)}.${quoteIdent(seqMeta.rows[0].relname)}`,
  };
}

export interface PreExistingSeqState {
  qualifiedSeq: string;
  lastValue: number;
  isCalled: boolean;
  maxId: number;
}

export interface ImportPreflightResult {
  preExistingTables: TableName[];
  preExistingEmpty: boolean;
  preExistingSeqStates: Map<TableName, PreExistingSeqState>;
}

export async function preflightImportTarget(
  client: PgQueryable,
  options: {
    allowTruncateExisting: boolean;
    checksByTable: Map<TableName, string[]>;
    indexesByName: Map<string, ExpectedIndexSpec>;
  }
): Promise<ImportPreflightResult> {
  const schemaPrivRes = await client.query<{
    public_exists: boolean;
    has_usage: boolean;
    has_create: boolean;
  }>(
    `SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'public') AS public_exists,
            has_schema_privilege(current_user, 'public', 'USAGE') AS has_usage,
            has_schema_privilege(current_user, 'public', 'CREATE') AS has_create`
  );
  const schemaPriv = schemaPrivRes.rows[0];
  if (!schemaPriv?.public_exists) {
    throw new Error('Target schema "public" does not exist in PostgreSQL.');
  }
  if (!schemaPriv.has_usage || !schemaPriv.has_create) {
    throw new Error(
      `Insufficient PostgreSQL privileges on schema "public": USAGE=${String(schemaPriv.has_usage)}, CREATE=${String(schemaPriv.has_create)}.`
    );
  }

  const existingRes = await client.query<{ tablename: string }>(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename = ANY($1::text[])`,
    [[...TABLES_IN_ORDER]]
  );
  const existingSet = new Set(existingRes.rows.map((r) => r.tablename));
  const preExistingTables = TABLES_IN_ORDER.filter((t) => existingSet.has(t));

  if (preExistingTables.length === 0) {
    return {
      preExistingTables: [],
      preExistingEmpty: true,
      preExistingSeqStates: new Map(),
    };
  }

  if (preExistingTables.length < TABLES_IN_ORDER.length && !options.allowTruncateExisting) {
    throw new Error(
      `Partial pre-existing PropRent tables detected in public: ${preExistingTables.join(', ')}. Inspect target database or re-run with --truncate-existing if safe.`
    );
  }

  let preExistingEmpty = true;
  const preExistingSeqStates = new Map<TableName, PreExistingSeqState>();
  const seqMetaByTable = new Map<TableName, PgSequenceMeta>();

  for (const tableName of preExistingTables) {
    const privRes = await client.query<{
      can_select: boolean;
      can_insert: boolean;
      can_truncate: boolean;
    }>(
      `SELECT has_table_privilege(current_user, $1, 'SELECT') AS can_select,
              has_table_privilege(current_user, $1, 'INSERT') AS can_insert,
              has_table_privilege(current_user, $1, 'TRUNCATE') AS can_truncate`,
      [`public.${quoteIdent(tableName)}`]
    );
    const priv = privRes.rows[0];
    if (!priv?.can_select || !priv.can_insert || !priv.can_truncate) {
      throw new Error(
        `Insufficient PostgreSQL table privileges on public.${quoteIdent(tableName)}: SELECT=${String(priv?.can_select ?? false)}, INSERT=${String(priv?.can_insert ?? false)}, TRUNCATE=${String(priv?.can_truncate ?? false)}.`
      );
    }

    const seqMeta = await verifyPgTableSchema(
      client,
      tableName,
      options.checksByTable.get(tableName) ?? []
    );
    seqMetaByTable.set(tableName, seqMeta);

    const seqPrivRes = await client.query<{ can_select: boolean; can_update: boolean }>(
      `SELECT has_sequence_privilege(current_user, $1::regclass, 'SELECT') AS can_select,
              has_sequence_privilege(current_user, $1::regclass, 'UPDATE') AS can_update`,
      [seqMeta.qualifiedSeq]
    );
    const seqPriv = seqPrivRes.rows[0];
    if (!seqPriv?.can_select || !seqPriv.can_update) {
      throw new Error(
        `Insufficient PostgreSQL sequence privileges on ${seqMeta.qualifiedSeq}: SELECT=${String(seqPriv?.can_select ?? false)}, UPDATE=${String(seqPriv?.can_update ?? false)}.`
      );
    }
  }

  await verifyPgIndexes(client, options.indexesByName, {
    targetTables: new Set(preExistingTables),
    requireAll: false,
  });

  for (const tableName of preExistingTables) {
    const cntRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM "public".${quoteIdent(tableName)}`
    );
    const cnt = Number(cntRes.rows[0]?.cnt ?? '0');
    if (cnt > 0) {
      preExistingEmpty = false;
      if (!options.allowTruncateExisting) {
        throw new Error(
          `Target table public.${quoteIdent(tableName)} already contains ${cnt} row(s). Aborting to protect existing data. Re-run with --truncate-existing only if replacing target contents is explicitly intended.`
        );
      }
    }

    const seqMeta = seqMetaByTable.get(tableName)!;
    const seqStateRes = await client.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value::bigint::text AS last_value, is_called FROM ${seqMeta.qualifiedSeq}`
    );
    const maxRes = await client.query<{ max_id: string }>(
      `SELECT COALESCE(MAX(id), 0)::text AS max_id FROM "public".${quoteIdent(tableName)}`
    );
    preExistingSeqStates.set(tableName, {
      qualifiedSeq: seqMeta.qualifiedSeq,
      lastValue: Number(seqStateRes.rows[0]?.last_value ?? '1'),
      isCalled: Boolean(seqStateRes.rows[0]?.is_called),
      maxId: Number(maxRes.rows[0]?.max_id ?? '0'),
    });
  }

  return {
    preExistingTables,
    preExistingEmpty,
    preExistingSeqStates,
  };
}

export interface CompletedSetvalRecord {
  table: TableName;
  qualifiedSeq: string;
  targetVal: number;
  isCalled: boolean;
}

export interface SequenceReconciliationResult {
  sequenceReconciliationSucceeded: boolean;
  sequencesReconciled: Array<{
    table: TableName;
    sequence: string;
    restoredVal: number;
    restoredIsCalled: boolean;
  }>;
  sequencesRemainingOutOfSync: Array<{
    table: TableName;
    sequence: string;
    setvalTarget: number;
    isCalled: boolean;
  }>;
}

export async function reconcileSequencesAfterRollback(
  client: PgQueryable,
  options: {
    rollbackSucceeded: boolean;
    preExistingTables: TableName[];
    preExistingEmpty: boolean;
    preExistingSeqStates: Map<TableName, PreExistingSeqState>;
    completedSetvals: CompletedSetvalRecord[];
  }
): Promise<SequenceReconciliationResult> {
  const preExistingSet = new Set(options.preExistingTables);
  const preExistingTouched = options.completedSetvals.filter((s) => preExistingSet.has(s.table));

  if (options.preExistingTables.length === 0 || preExistingTouched.length === 0) {
    return {
      sequenceReconciliationSucceeded: true,
      sequencesReconciled: [],
      sequencesRemainingOutOfSync: [],
    };
  }

  if (!options.rollbackSucceeded) {
    return {
      sequenceReconciliationSucceeded: false,
      sequencesReconciled: [],
      sequencesRemainingOutOfSync: preExistingTouched.map((s) => ({
        table: s.table,
        sequence: s.qualifiedSeq,
        setvalTarget: s.targetVal,
        isCalled: s.isCalled,
      })),
    };
  }

  const sequencesReconciled: SequenceReconciliationResult['sequencesReconciled'] = [];

  for (let i = 0; i < preExistingTouched.length; i++) {
    const touched = preExistingTouched[i];
    try {
      if (options.preExistingEmpty) {
        await client.query(`SELECT setval($1::regclass, 1, false)`, [touched.qualifiedSeq]);
        sequencesReconciled.push({
          table: touched.table,
          sequence: touched.qualifiedSeq,
          restoredVal: 1,
          restoredIsCalled: false,
        });
      } else {
        const prev = options.preExistingSeqStates.get(touched.table);
        if (!prev) {
          throw new Error(`Missing pre-existing sequence snapshot for "${touched.table}".`);
        }
        if (prev.maxId === 0 && !prev.isCalled) {
          await client.query(`SELECT setval($1::regclass, 1, false)`, [touched.qualifiedSeq]);
          sequencesReconciled.push({
            table: touched.table,
            sequence: touched.qualifiedSeq,
            restoredVal: 1,
            restoredIsCalled: false,
          });
        } else {
          const safeVal = Math.max(1, prev.lastValue, prev.maxId);
          const safeCalled = prev.maxId > 0 ? true : prev.isCalled;
          await client.query(`SELECT setval($1::regclass, $2::bigint, $3)`, [
            touched.qualifiedSeq,
            safeVal,
            safeCalled,
          ]);
          sequencesReconciled.push({
            table: touched.table,
            sequence: touched.qualifiedSeq,
            restoredVal: safeVal,
            restoredIsCalled: safeCalled,
          });
        }
      }
    } catch {
      return {
        sequenceReconciliationSucceeded: false,
        sequencesReconciled,
        sequencesRemainingOutOfSync: preExistingTouched.slice(i).map((s) => ({
          table: s.table,
          sequence: s.qualifiedSeq,
          setvalTarget: s.targetVal,
          isCalled: s.isCalled,
        })),
      };
    }
  }

  return {
    sequenceReconciliationSucceeded: true,
    sequencesReconciled,
    sequencesRemainingOutOfSync: [],
  };
}

