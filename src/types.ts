export type RoleName =
  | 'Admin'
  | 'Property Owner'
  | 'Property Manager'
  | 'Tenant'
  | 'Contractor';

export type NavSection =
  | 'dashboard'
  | 'properties'
  | 'tenants'
  | 'leases'
  | 'financials'
  | 'maintenance'
  | 'communication'
  | 'administration';

export interface AuthUser {
  id: number;
  role_id: number;
  role_name: RoleName;
  email: string;
  full_name: string;
  phone: string;
  status: string;
  company_name: string;
  specialty: string;
}

export interface UnclaimedAccount {
  email: string;
  full_name: string;
  role_name: RoleName;
  company_name: string;
  specialty: string;
}

export interface PropertyItem {
  id: number;
  name: string;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
  property_type: string;
  total_units_count: number;
  actual_unit_count?: number;
  occupied_units?: number;
  vacant_units?: number;
  owner_id: number;
  owner_name?: string;
  owner_email?: string;
  manager_id: number | null;
  manager_name?: string;
  manager_email?: string;
  status: string;
  description: string;
  year_built: number | null;
  cover_image_url: string;
  created_at: string;
}

export interface UnitItem {
  id: number;
  property_id: number;
  property_name?: string;
  city?: string;
  state?: string;
  address_line1?: string;
  postal_code?: string;
  unit_number: string;
  floor: number;
  bedrooms: number;
  bathrooms: number;
  sqft: number;
  monthly_rent: number;
  deposit_amount: number;
  status: 'Occupied' | 'Vacant' | 'Maintenance' | 'Reserved';
  description: string;
  primary_image?: string;
  current_tenant_name?: string;
  created_at: string;
}

export interface ListingMediaItem {
  id: number;
  unit_id: number;
  title: string;
  media_type: 'image' | 'floorplan' | 'video';
  url: string;
  is_primary: number;
  sort_order: number;
  created_at: string;
}

export interface ApplicantEnquiryItem {
  id: number;
  unit_id: number;
  property_id: number;
  unit_number?: string;
  monthly_rent?: number;
  property_name?: string;
  applicant_name: string;
  applicant_email: string;
  applicant_phone: string;
  desired_move_in: string;
  monthly_income: number;
  notes: string;
  status: 'New' | 'Under Review' | 'Approved' | 'Rejected' | 'Converted';
  reviewed_by: number | null;
  reviewed_by_name?: string;
  created_at: string;
}

export interface LeaseItem {
  id: number;
  unit_id: number;
  tenant_id: number;
  lease_number: string;
  start_date: string;
  end_date: string;
  monthly_rent: number;
  security_deposit: number;
  payment_due_day: number;
  status: 'Draft' | 'Pending Signature' | 'Active' | 'Expiring Soon' | 'Expired' | 'Terminated';
  terms_summary: string;
  unit_number?: string;
  property_id?: number;
  property_name?: string;
  address_line1?: string;
  city?: string;
  state?: string;
  bedrooms?: number;
  bathrooms?: number;
  sqft?: number;
  tenant_name?: string;
  tenant_email?: string;
  tenant_phone?: string;
  created_at: string;
}

export interface LeaseSignerItem {
  id: number;
  lease_id: number;
  user_id: number | null;
  signer_name: string;
  signer_email: string;
  signer_role: 'Tenant' | 'Landlord' | 'Co-Signer' | 'Manager';
  signed_status: 'Pending' | 'Signed' | 'Declined';
  signed_at: string | null;
}

export interface DocumentItem {
  id: number;
  title: string;
  category: string;
  file_url: string;
  file_size: string;
  user_id: number | null;
  lease_id: number | null;
  lease_number?: string;
  uploaded_by: number;
  uploaded_by_name?: string;
  subject_user_name?: string;
  created_at: string;
}

export interface InvoiceItem {
  id: number;
  lease_id: number;
  lease_number?: string;
  unit_number?: string;
  property_id?: number;
  property_name?: string;
  tenant_name?: string;
  tenant_email?: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  amount: number;
  paid_amount: number;
  description: string;
  status: 'Draft' | 'Pending' | 'Partially Paid' | 'Paid' | 'Overdue' | 'Void';
  created_at: string;
}

export interface PaymentTransactionItem {
  id: number;
  invoice_id: number;
  invoice_number?: string;
  lease_number?: string;
  unit_number?: string;
  property_name?: string;
  tenant_name?: string;
  recorded_by: number;
  recorded_by_name?: string;
  transaction_ref: string;
  amount: number;
  payment_method: string;
  payment_date: string;
  status: string;
  notes: string;
  created_at: string;
}

export interface LedgerEntryItem {
  id: number;
  property_id: number;
  property_name?: string;
  invoice_id: number | null;
  invoice_number?: string;
  payment_transaction_id: number | null;
  transaction_ref?: string;
  entry_date: string;
  entry_type: 'Debit' | 'Credit';
  category: string;
  amount: number;
  description: string;
  created_at: string;
}

export interface MaintenanceTicketItem {
  id: number;
  unit_id: number;
  tenant_id: number;
  unit_number?: string;
  property_id?: number;
  property_name?: string;
  address_line1?: string;
  tenant_name?: string;
  tenant_email?: string;
  tenant_phone?: string;
  ticket_number: string;
  title: string;
  description: string;
  category: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  status: 'Open' | 'In Review' | 'Assigned' | 'In Progress' | 'Completed' | 'Closed';
  created_at: string;
  updated_at: string;
}

export interface TicketAttachmentItem {
  id: number;
  ticket_id: number;
  uploaded_by: number;
  uploaded_by_name?: string;
  file_name: string;
  file_url: string;
  file_type: string;
  created_at: string;
}

export interface WorkOrderItem {
  id: number;
  ticket_id: number;
  ticket_number?: string;
  ticket_title?: string;
  ticket_description?: string;
  category?: string;
  priority?: string;
  unit_number?: string;
  property_name?: string;
  address_line1?: string;
  city?: string;
  contractor_id: number;
  contractor_name?: string;
  company_name?: string;
  assigned_by: number;
  assigned_by_name?: string;
  work_order_number: string;
  scope_of_work: string;
  scheduled_date: string;
  estimated_cost: number;
  actual_cost: number;
  status: 'Assigned' | 'Accepted' | 'In Progress' | 'Completed' | 'Cancelled';
  completion_notes: string;
  completed_at: string | null;
  created_at: string;
}

export interface TicketStatusHistoryItem {
  id: number;
  ticket_id: number;
  changed_by: number;
  changed_by_name?: string;
  from_status: string | null;
  to_status: string;
  note: string;
  changed_at: string;
}

export interface NotificationItem {
  id: number;
  recipient_id: number;
  title: string;
  body: string;
  category: string;
  related_entity_type: string;
  related_entity_id: number | null;
  is_read: number;
  created_at: string;
}

export interface MessageThreadItem {
  id: number;
  property_id: number | null;
  property_name?: string;
  created_by: number;
  creator_name?: string;
  subject: string;
  related_entity_type: string;
  related_entity_id: number | null;
  status: 'Open' | 'Resolved';
  message_count?: number;
  last_message?: string;
  created_at: string;
  updated_at: string;
}

export interface MessageItem {
  id: number;
  thread_id: number;
  sender_id: number;
  sender_name: string;
  sender_role: string;
  body: string;
  created_at: string;
}

export interface AuditEventItem {
  id: number;
  actor_id: number | null;
  actor_name?: string;
  actor_email?: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  summary: string;
  metadata_json: string;
  created_at: string;
}

export interface StaffLookupUser {
  id: number;
  full_name: string;
  email: string;
  role_name: RoleName;
  company_name: string;
  specialty: string;
}

export interface PublicUnitItem {
  id: number;
  property_id: number;
  unit_number: string;
  floor: number;
  bedrooms: number;
  bathrooms: number;
  sqft: number;
  monthly_rent: number;
  deposit_amount: number;
  status: 'Vacant' | 'Reserved';
  description: string;
  primary_image?: string | null;
}

export interface PublicListingMediaItem {
  id: number;
  unit_id: number;
  title: string;
  media_type: 'image' | 'floorplan' | 'video';
  url: string;
  is_primary: number;
  sort_order: number;
}

export interface PublicPropertyItem {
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
  available_units_count: number;
  vacant_units_count: number;
  reserved_units_count: number;
  min_rent: number | null;
  max_rent: number | null;
  units: PublicUnitItem[];
}

export interface PublicPropertyDetailResponse {
  property: Omit<
    PublicPropertyItem,
    'available_units_count' | 'vacant_units_count' | 'reserved_units_count' | 'min_rent' | 'max_rent' | 'units'
  >;
  units: PublicUnitItem[];
  media: PublicListingMediaItem[];
}
