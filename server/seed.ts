import { asyncDb } from './db.ts';
import { acquirePgAdvisoryXactLock, type AsyncDatabase } from './db-adapter.ts';

export async function seedInitialData(database: AsyncDatabase = asyncDb): Promise<void> {
  const roleCountRow = await database.get<{ c: number }>('SELECT COUNT(*) as c FROM "Role"');
  if ((roleCountRow?.c ?? 0) > 0) {
    return;
  }

  await database.transaction(async (tx) => {
    await acquirePgAdvisoryXactLock(tx, 'proprent:seed_initial_data');
    const roleCountInTx = await tx.get<{ c: number }>('SELECT COUNT(*) as c FROM "Role"');
    if ((roleCountInTx?.c ?? 0) > 0) {
      return;
    }

    // 1. Roles (5 core roles)
    const insertRoleSql = `INSERT INTO "Role" (name, description, permissions_json) VALUES (?, ?, ?)`;
    const adminRoleId = (
      await tx.insert(
        insertRoleSql,
        'Admin',
        'Full system access across users, roles, properties, finances, maintenance, and audit logs.',
        JSON.stringify({ all: true })
      )
    ).lastInsertRowid;
    const ownerRoleId = (
      await tx.insert(
        insertRoleSql,
        'Property Owner',
        'View owned properties, units, related leases, tenants, and financial performance.',
        JSON.stringify({ scope: 'owned_properties', financials: true, maintenance: 'read' })
      )
    ).lastInsertRowid;
    const managerRoleId = (
      await tx.insert(
        insertRoleSql,
        'Property Manager',
        'Manage assigned properties, units, enquiries, leases, invoices, and maintenance work orders.',
        JSON.stringify({ scope: 'assigned_properties', operations: true })
      )
    ).lastInsertRowid;
    const tenantRoleId = (
      await tx.insert(
        insertRoleSql,
        'Tenant',
        'View personal lease, documents, invoices, payment history, and submit maintenance requests.',
        JSON.stringify({ scope: 'self_lease', maintenance: 'create_and_view' })
      )
    ).lastInsertRowid;
    const contractorRoleId = (
      await tx.insert(
        insertRoleSql,
        'Contractor',
        'View assigned work orders, update progress status, and record completion details.',
        JSON.stringify({ scope: 'assigned_work_orders', work_orders: 'update' })
      )
    ).lastInsertRowid;

    // 2. Users (no hardcoded passwords — accounts start Invited on an empty DB and require single-use invite activation)
    const insertUserSql = `INSERT INTO "User" (role_id, email, full_name, phone, status, company_name, specialty)
       VALUES (?, ?, ?, ?, 'Invited', ?, ?)`;
    const adminId = (
      await tx.insert(
        insertUserSql,
        adminRoleId,
        'mg5718383@gmail.com',
        'Elena Vance',
        '+1 (415) 555-0101',
        'PropRent Corp',
        'Portfolio Administration'
      )
    ).lastInsertRowid;
    const owner1Id = (
      await tx.insert(
        insertUserSql,
        ownerRoleId,
        'marcus.hale@proprent.io',
        'Marcus Hale',
        '+1 (415) 555-0118',
        'Hale Capital Holdings',
        'Urban Multifamily'
      )
    ).lastInsertRowid;
    const owner2Id = (
      await tx.insert(
        insertUserSql,
        ownerRoleId,
        'claire.bennett@proprent.io',
        'Claire Bennett',
        '+1 (206) 555-0142',
        'Bennett Residential Trust',
        'Townhome Portfolios'
      )
    ).lastInsertRowid;
    const manager1Id = (
      await tx.insert(
        insertUserSql,
        managerRoleId,
        'david.chen@proprent.io',
        'David Chen',
        '+1 (415) 555-0133',
        'PropRent Operations',
        'Senior Property Manager'
      )
    ).lastInsertRowid;
    const manager2Id = (
      await tx.insert(
        insertUserSql,
        managerRoleId,
        'sarah.okonkwo@proprent.io',
        'Sarah Okonkwo',
        '+1 (206) 555-0169',
        'PropRent Operations',
        'Regional Manager'
      )
    ).lastInsertRowid;
    const tenant1Id = (
      await tx.insert(insertUserSql, tenantRoleId, 'olivia.grant@tenant.io', 'Olivia Grant', '+1 (415) 555-0181', '', '')
    ).lastInsertRowid;
    const tenant2Id = (
      await tx.insert(insertUserSql, tenantRoleId, 'liam.patel@tenant.io', 'Liam Patel', '+1 (415) 555-0194', '', '')
    ).lastInsertRowid;
    const tenant3Id = (
      await tx.insert(insertUserSql, tenantRoleId, 'nina.rodriguez@tenant.io', 'Nina Rodriguez', '+1 (206) 555-0177', '', '')
    ).lastInsertRowid;
    const contractor1Id = (
      await tx.insert(
        insertUserSql,
        contractorRoleId,
        'carlos.mendez@apexmechanical.io',
        'Carlos Mendez',
        '+1 (415) 555-0210',
        'Apex Mechanical LLC',
        'HVAC & Plumbing'
      )
    ).lastInsertRowid;
    const contractor2Id = (
      await tx.insert(
        insertUserSql,
        contractorRoleId,
        'hannah.kim@voltworks.io',
        'Hannah Kim',
        '+1 (206) 555-0225',
        'VoltWorks Services',
        'Electrical & Appliances'
      )
    ).lastInsertRowid;

    // 3. Properties
    const insertPropertySql = `INSERT INTO "Property" (name, address_line1, city, state, postal_code, property_type, total_units_count, owner_id, manager_id, status, description, year_built, cover_image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const prop1Id = (
      await tx.insert(
        insertPropertySql,
        'Harborview Residences',
        '420 Embarcadero West',
        'San Francisco',
        'CA',
        '94107',
        'Multifamily',
        4,
        owner1Id,
        manager1Id,
        'Active',
        'Modern limestone and anodized steel mid-rise with courtyard plaza and bay-facing balconies.',
        2021,
        '/src/assets/images/prop_harborview_exterior_1795561464800.jpg'
      )
    ).lastInsertRowid;
    const prop2Id = (
      await tx.insert(
        insertPropertySql,
        'Oakridge Townhomes',
        '1840 Cedar Avenue',
        'Seattle',
        'WA',
        '98122',
        'Townhomes',
        3,
        owner2Id,
        manager2Id,
        'Active',
        'Contemporary brick and cedar townhomes along a quiet tree-lined residential corridor.',
        2022,
        '/src/assets/images/prop_oakridge_townhomes_1795561464118.jpg'
      )
    ).lastInsertRowid;
    const prop3Id = (
      await tx.insert(
        insertPropertySql,
        'Mercer Commons',
        '915 Mercer Street',
        'Seattle',
        'WA',
        '98109',
        'Mixed-Use',
        2,
        owner1Id,
        manager2Id,
        'Active',
        'Boutique mixed-use building featuring upper-level executive residences above neighborhood retail.',
        2019,
        '/src/assets/images/prop_harborview_exterior_1795561464800.jpg'
      )
    ).lastInsertRowid;
    const prop4Id = (
      await tx.insert(
        insertPropertySql,
        'Pacific Heights Villas',
        '2450 Broadway Street',
        'San Francisco',
        'CA',
        '94115',
        'Multifamily',
        3,
        owner1Id,
        manager1Id,
        'Active',
        'Limestone and glass courtyard residences offering panoramic Golden Gate views and private terraces.',
        2023,
        '/src/assets/images/prop_pacific_heights_villa_1796057819480.jpg'
      )
    ).lastInsertRowid;
    const prop5Id = (
      await tx.insert(
        insertPropertySql,
        'Willow Creek Lofts',
        '710 NW Flanders Street',
        'Portland',
        'OR',
        '97209',
        'Mixed-Use',
        3,
        owner2Id,
        manager2Id,
        'Active',
        'Boutique brick and heavy-timber loft residences in the Pearl District with private balconies.',
        2021,
        '/src/assets/images/prop_willow_creek_lofts_1796057818756.jpg'
      )
    ).lastInsertRowid;

    // 4. Units
    const insertUnitSql = `INSERT INTO "Unit" (property_id, unit_number, floor, bedrooms, bathrooms, sqft, monthly_rent, deposit_amount, status, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const u101 = (await tx.insert(insertUnitSql, prop1Id, '204', 2, 2, 2, 1120, 3850, 3850, 'Occupied', 'Corner 2BR residence with white oak floors, marble kitchen island, and private balcony.')).lastInsertRowid;
    const u102 = (await tx.insert(insertUnitSql, prop1Id, '308', 3, 1, 1, 780, 2950, 2950, 'Occupied', 'Sunlit 1BR residence overlooking landscaped courtyard with floor-to-ceiling glazing.')).lastInsertRowid;
    const u103 = (await tx.insert(insertUnitSql, prop1Id, '402', 4, 2, 2, 1180, 4100, 4100, 'Vacant', 'Top-floor 2BR residence freshly painted and ready for immediate move-in.')).lastInsertRowid;
    await tx.run(insertUnitSql, prop1Id, '105', 1, 1, 1, 740, 2750, 2750, 'Maintenance', 'Garden-level 1BR undergoing scheduled HVAC heat-pump calibration.');

    const u201 = (await tx.insert(insertUnitSql, prop2Id, 'TH-01', 1, 3, 2.5, 1680, 4400, 4400, 'Occupied', 'Three-story end-unit townhome with private rooftop terrace and attached garage.')).lastInsertRowid;
    const u202 = (await tx.insert(insertUnitSql, prop2Id, 'TH-02', 1, 3, 2.5, 1620, 4250, 4250, 'Vacant', 'Modern cedar-accent townhome with dual home-office alcoves and glass balcony.')).lastInsertRowid;
    const u203 = (await tx.insert(insertUnitSql, prop2Id, 'TH-03', 1, 2, 2, 1340, 3600, 3600, 'Reserved', 'Two-bedroom townhome reserved pending final applicant lease countersignature.')).lastInsertRowid;

    const u301 = (await tx.insert(insertUnitSql, prop3Id, '3A', 3, 2, 2, 1050, 3300, 3300, 'Occupied', 'Bright corner loft residence with acoustic triple-pane glazing.')).lastInsertRowid;
    const u302 = (await tx.insert(insertUnitSql, prop3Id, '3B', 3, 1, 1, 720, 2650, 2650, 'Vacant', 'Efficient one-bedroom executive suite with walk-in closet.')).lastInsertRowid;

    const u401 = (await tx.insert(insertUnitSql, prop4Id, 'PH-101', 1, 2, 2, 1240, 4600, 4600, 'Vacant', 'Garden-level residence opening onto a landscaped olive-tree courtyard with limestone patio.')).lastInsertRowid;
    const u402 = (await tx.insert(insertUnitSql, prop4Id, 'PH-202', 2, 3, 2.5, 1680, 5800, 5800, 'Vacant', 'Corner three-bedroom residence with wrap-around glass balcony and chef-grade kitchen.')).lastInsertRowid;
    const u403 = (await tx.insert(insertUnitSql, prop4Id, 'PH-301', 3, 2, 2, 1320, 4950, 4950, 'Vacant', 'Elevated terrace residence with floor-to-ceiling glazing and bay horizon views.')).lastInsertRowid;

    const u501 = (await tx.insert(insertUnitSql, prop5Id, 'L-201', 2, 1, 1, 860, 2650, 2650, 'Vacant', 'Timber-beam one-bedroom loft with exposed brick wall and Juliet balcony.')).lastInsertRowid;
    const u502 = (await tx.insert(insertUnitSql, prop5Id, 'L-304', 3, 2, 2, 1210, 3450, 3450, 'Vacant', 'Spacious two-bedroom corner loft with oversized industrial windows and walk-in pantry.')).lastInsertRowid;
    const u503 = (await tx.insert(insertUnitSql, prop5Id, 'L-402', 4, 2, 2, 1280, 3700, 3700, 'Vacant', 'Top-floor timber loft featuring vaulted ceilings and covered sunset terrace.')).lastInsertRowid;

    // 5. ListingMedia
    const insertMediaSql = `INSERT INTO "ListingMedia" (unit_id, title, media_type, url, is_primary, sort_order) VALUES (?, ?, ?, ?, ?, ?)`;
    await tx.run(insertMediaSql, u101, 'Open Living Room & Marble Island', 'image', '/src/assets/images/unit_interior_living_1795561465455.jpg', 1, 1);
    await tx.run(insertMediaSql, u101, 'Primary Bedroom Suite', 'image', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 0, 2);
    await tx.run(insertMediaSql, u103, 'Living Area & City View', 'image', '/src/assets/images/unit_interior_living_1795561465455.jpg', 1, 1);
    await tx.run(insertMediaSql, u103, 'Primary Bedroom Daylight', 'image', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 0, 2);
    await tx.run(insertMediaSql, u201, 'Oakridge Townhome Exterior', 'image', '/src/assets/images/prop_oakridge_townhomes_1795561464118.jpg', 1, 1);
    await tx.run(insertMediaSql, u202, 'Main Living Floor', 'image', '/src/assets/images/unit_interior_living_1795561465455.jpg', 1, 1);
    await tx.run(insertMediaSql, u302, 'Bedroom Suite', 'image', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 1, 1);
    await tx.run(insertMediaSql, u401, 'Courtyard Villa Exterior', 'image', '/src/assets/images/prop_pacific_heights_villa_1796057819480.jpg', 1, 1);
    await tx.run(insertMediaSql, u402, 'Pacific Heights Living Room', 'image', '/src/assets/images/unit_interior_living_1795561465455.jpg', 1, 1);
    await tx.run(insertMediaSql, u403, 'Terrace Suite Bedroom', 'image', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 1, 1);
    await tx.run(insertMediaSql, u501, 'Pearl District Brick Loft Exterior', 'image', '/src/assets/images/prop_willow_creek_lofts_1796057818756.jpg', 1, 1);
    await tx.run(insertMediaSql, u502, 'Corner Timber Loft Living Area', 'image', '/src/assets/images/unit_interior_living_1795561465455.jpg', 1, 1);
    await tx.run(insertMediaSql, u503, 'Vaulted Loft Bedroom Suite', 'image', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 1, 1);

    // 6. ApplicantEnquiry
    const insertEnquirySql = `INSERT INTO "ApplicantEnquiry" (unit_id, property_id, applicant_name, applicant_email, applicant_phone, desired_move_in, monthly_income, notes, status, reviewed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertEnquirySql, u103, prop1Id, 'Maya Lin', 'maya.lin@example.com', '+1 (415) 555-0311', '2026-12-15', 14200, 'Relocating for product engineering role; zero pets, strong landlord references.', 'Under Review', manager1Id);
    await tx.run(insertEnquirySql, u202, prop2Id, 'Ethan Brooks', 'ethan.brooks@example.com', '+1 (206) 555-0349', '2026-12-01', 15800, 'Interested in 24-month lease term with EV charger access.', 'New', null);
    await tx.run(insertEnquirySql, u203, prop2Id, 'Sofia Alvarez', 'sofia.alvarez@example.com', '+1 (206) 555-0388', '2026-12-01', 12900, 'Income & credit verification cleared; unit placed on Reserved hold.', 'Approved', manager2Id);

    // 7. Leases
    const insertLeaseSql = `INSERT INTO "Lease" (unit_id, tenant_id, lease_number, start_date, end_date, monthly_rent, security_deposit, payment_due_day, status, terms_summary)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const lease1Id = (await tx.insert(insertLeaseSql, u101, tenant1Id, 'LSE-2026-0101', '2026-01-01', '2026-12-31', 3850, 3850, 1, 'Expiring Soon', '12-month standard residential lease; water and trash included.')).lastInsertRowid;
    const lease2Id = (await tx.insert(insertLeaseSql, u102, tenant2Id, 'LSE-2026-0102', '2026-05-01', '2027-04-30', 2950, 2950, 1, 'Active', '12-month residential lease with 1 assigned underground parking stall.')).lastInsertRowid;
    const lease3Id = (await tx.insert(insertLeaseSql, u201, tenant3Id, 'LSE-2026-0201', '2026-03-01', '2027-02-28', 4400, 4400, 1, 'Active', '12-month townhome lease; tenant responsible for electric & gas utilities.')).lastInsertRowid;
    await tx.run(insertLeaseSql, u301, tenant2Id, 'LSE-2025-0301', '2025-04-01', '2026-03-31', 3300, 3300, 1, 'Expired', 'Completed prior lease term at Mercer Commons Unit 3A.');

    // 8. LeaseSigner
    const insertSignerSql = `INSERT INTO "LeaseSigner" (lease_id, user_id, signer_name, signer_email, signer_role, signed_status, signed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertSignerSql, lease1Id, tenant1Id, 'Olivia Grant', 'olivia.grant@tenant.io', 'Tenant', 'Signed', '2025-12-18 14:22:00');
    await tx.run(insertSignerSql, lease1Id, manager1Id, 'David Chen', 'david.chen@proprent.io', 'Manager', 'Signed', '2025-12-18 16:05:00');
    await tx.run(insertSignerSql, lease2Id, tenant2Id, 'Liam Patel', 'liam.patel@tenant.io', 'Tenant', 'Signed', '2026-04-20 10:15:00');
    await tx.run(insertSignerSql, lease2Id, owner1Id, 'Marcus Hale', 'marcus.hale@proprent.io', 'Landlord', 'Signed', '2026-04-20 11:40:00');
    await tx.run(insertSignerSql, lease3Id, tenant3Id, 'Nina Rodriguez', 'nina.rodriguez@tenant.io', 'Tenant', 'Signed', '2026-02-14 09:30:00');
    await tx.run(insertSignerSql, lease3Id, manager2Id, 'Sarah Okonkwo', 'sarah.okonkwo@proprent.io', 'Manager', 'Signed', '2026-02-14 11:15:00');

    // 9. Document
    const insertDocSql = `INSERT INTO "Document" (title, category, file_url, file_size, user_id, lease_id, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertDocSql, 'Harborview Unit 204 Executed Lease', 'Lease Agreement', '/documents/LSE-2026-0101-executed.pdf', '1.4 MB', tenant1Id, lease1Id, manager1Id);
    await tx.run(insertDocSql, 'Olivia Grant Renters Insurance COI', 'Insurance', '/documents/grant-coi-2026.pdf', '420 KB', tenant1Id, lease1Id, tenant1Id);
    await tx.run(insertDocSql, 'Harborview Unit 308 Move-In Inspection', 'Inspection Report', '/documents/unit-308-checkin.pdf', '2.1 MB', tenant2Id, lease2Id, manager1Id);
    await tx.run(insertDocSql, 'Oakridge TH-01 Townhome Lease Agreement', 'Lease Agreement', '/documents/LSE-2026-0201.pdf', '1.6 MB', tenant3Id, lease3Id, manager2Id);

    // 10. Invoices
    const insertInvoiceSql = `INSERT INTO "Invoice" (lease_id, invoice_number, issue_date, due_date, amount, paid_amount, description, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    const inv1 = (await tx.insert(insertInvoiceSql, lease1Id, 'INV-2026-1001', '2026-10-01', '2026-10-05', 3850, 3850, 'October 2026 Monthly Rent — Unit 204', 'Paid')).lastInsertRowid;
    const inv2 = (await tx.insert(insertInvoiceSql, lease2Id, 'INV-2026-1002', '2026-10-01', '2026-10-05', 2950, 2950, 'October 2026 Monthly Rent — Unit 308', 'Paid')).lastInsertRowid;
    const inv3 = (await tx.insert(insertInvoiceSql, lease3Id, 'INV-2026-1003', '2026-10-01', '2026-10-05', 4400, 4400, 'October 2026 Monthly Rent — Unit TH-01', 'Paid')).lastInsertRowid;
    const inv4 = (await tx.insert(insertInvoiceSql, lease1Id, 'INV-2026-1101', '2026-11-01', '2026-11-05', 3850, 3850, 'November 2026 Monthly Rent — Unit 204', 'Paid')).lastInsertRowid;
    const inv5 = (await tx.insert(insertInvoiceSql, lease2Id, 'INV-2026-1102', '2026-11-01', '2026-11-05', 2950, 1500, 'November 2026 Monthly Rent — Unit 308', 'Partially Paid')).lastInsertRowid;
    const inv6 = (await tx.insert(insertInvoiceSql, lease3Id, 'INV-2026-1103', '2026-11-01', '2026-11-05', 4400, 0, 'November 2026 Monthly Rent — Unit TH-01', 'Overdue')).lastInsertRowid;
    const inv7 = (await tx.insert(insertInvoiceSql, lease1Id, 'INV-2026-1201', '2026-11-24', '2026-12-01', 3850, 0, 'December 2026 Monthly Rent — Unit 204', 'Pending')).lastInsertRowid;

    // 11. PaymentTransaction
    const insertPaymentSql = `INSERT INTO "PaymentTransaction" (invoice_id, recorded_by, transaction_ref, amount, payment_method, payment_date, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    const pay1 = (await tx.insert(insertPaymentSql, inv1, manager1Id, 'ACH-884120', 3850, 'ACH', '2026-10-02', 'Recorded', 'Cleared via bank ACH batch #104')).lastInsertRowid;
    const pay2 = (await tx.insert(insertPaymentSql, inv2, manager1Id, 'ACH-884125', 2950, 'ACH', '2026-10-03', 'Recorded', 'Cleared via bank ACH batch #104')).lastInsertRowid;
    const pay3 = (await tx.insert(insertPaymentSql, inv3, manager2Id, 'WIRE-552019', 4400, 'Wire', '2026-10-04', 'Recorded', 'Verified wire transfer receipt')).lastInsertRowid;
    const pay4 = (await tx.insert(insertPaymentSql, inv4, manager1Id, 'ACH-901244', 3850, 'ACH', '2026-11-02', 'Recorded', 'Cleared on schedule')).lastInsertRowid;
    const pay5 = (await tx.insert(insertPaymentSql, inv5, manager1Id, 'CHK-4410', 1500, 'Check', '2026-11-06', 'Recorded', 'Partial payment check #4410 deposited; balance pending')).lastInsertRowid;

    // 12. LedgerEntry
    const insertLedgerSql = `INSERT INTO "LedgerEntry" (property_id, invoice_id, payment_transaction_id, entry_date, entry_type, category, amount, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertLedgerSql, prop1Id, inv1, pay1, '2026-10-02', 'Credit', 'Rent Payment', 3850, 'Oct rent received — Harborview Unit 204');
    await tx.run(insertLedgerSql, prop1Id, inv2, pay2, '2026-10-03', 'Credit', 'Rent Payment', 2950, 'Oct rent received — Harborview Unit 308');
    await tx.run(insertLedgerSql, prop2Id, inv3, pay3, '2026-10-04', 'Credit', 'Rent Payment', 4400, 'Oct rent received — Oakridge TH-01');
    await tx.run(insertLedgerSql, prop1Id, inv4, pay4, '2026-11-02', 'Credit', 'Rent Payment', 3850, 'Nov rent received — Harborview Unit 204');
    await tx.run(insertLedgerSql, prop1Id, inv5, pay5, '2026-11-06', 'Credit', 'Rent Payment', 1500, 'Nov partial rent — Harborview Unit 308');
    await tx.run(insertLedgerSql, prop1Id, null, null, '2026-10-18', 'Debit', 'Maintenance Expense', 640, 'Common corridor boiler valve replacement');
    await tx.run(insertLedgerSql, prop2Id, null, null, '2026-11-10', 'Debit', 'Maintenance Expense', 425, 'Roof gutter & drainage seasonal service');

    // 13. MaintenanceTicket
    const insertTicketSql = `INSERT INTO "MaintenanceTicket" (unit_id, tenant_id, ticket_number, title, description, category, priority, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const t1 = (await tx.insert(insertTicketSql, u101, tenant1Id, 'MNT-2026-041', 'Kitchen island under-sink P-trap slow leak', 'Noticed minor moisture pooling inside the sink cabinet after running the dishwasher cycle.', 'Plumbing', 'High', 'In Progress', '2026-11-18 09:15:00', '2026-11-20 11:00:00')).lastInsertRowid;
    const t2 = (await tx.insert(insertTicketSql, u201, tenant3Id, 'MNT-2026-042', 'Primary suite smart thermostat display unresponsive', 'Thermostat screen went blank overnight; heating zone 2 is not responding to schedule.', 'HVAC', 'Urgent', 'Assigned', '2026-11-21 08:30:00', '2026-11-22 10:15:00')).lastInsertRowid;
    const t3 = (await tx.insert(insertTicketSql, u102, tenant2Id, 'MNT-2026-043', 'Hallway recessed dimmer switch flickering', 'LED dimmer switch near bedroom entry flickers intermittently at 50% brightness.', 'Electrical', 'Medium', 'Open', '2026-11-23 16:40:00', '2026-11-23 16:40:00')).lastInsertRowid;
    const t4 = (await tx.insert(insertTicketSql, u101, tenant1Id, 'MNT-2026-038', 'Balcony sliding door weatherstripping replacement', 'Replaced worn lower track seal prior to winter rain.', 'Structural', 'Low', 'Completed', '2026-10-28 11:00:00', '2026-11-04 15:20:00')).lastInsertRowid;

    // 14. TicketAttachment
    const insertAttachmentSql = `INSERT INTO "TicketAttachment" (ticket_id, uploaded_by, file_name, file_url, file_type)
       VALUES (?, ?, ?, ?, ?)`;
    await tx.run(insertAttachmentSql, t1, tenant1Id, 'kitchen-cabinet-valve.jpg', '/src/assets/images/unit_interior_living_1795561465455.jpg', 'image/jpeg');
    await tx.run(insertAttachmentSql, t2, tenant3Id, 'thermostat-panel.jpg', '/src/assets/images/unit_interior_bedroom_1795561465158.jpg', 'image/jpeg');

    // 15. WorkOrder
    const insertWOSql = `INSERT INTO "WorkOrder" (ticket_id, contractor_id, assigned_by, work_order_number, scope_of_work, scheduled_date, estimated_cost, actual_cost, status, completion_notes, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertWOSql, t1, contractor1Id, manager1Id, 'WO-2026-088', 'Inspect dishwasher drain line & replace brass P-trap compression gasket.', '2026-11-25', 280, 0, 'In Progress', 'Ordered OEM compression seal; scheduled final pressure test.', null);
    await tx.run(insertWOSql, t2, contractor1Id, manager2Id, 'WO-2026-089', 'Test 24V C-wire transformer and replace zone 2 thermostat if faulty.', '2026-11-25', 350, 0, 'Assigned', '', null);
    await tx.run(insertWOSql, t4, contractor2Id, manager1Id, 'WO-2026-079', 'Install new EPDM weatherstripping along balcony slider track.', '2026-11-03', 190, 175, 'Completed', 'Installed heavy-duty EPDM seal and verified water-tight closure.', '2026-11-04 15:20:00');

    // 16. TicketStatusHistory
    const insertHistorySql = `INSERT INTO "TicketStatusHistory" (ticket_id, changed_by, from_status, to_status, note, changed_at)
       VALUES (?, ?, ?, ?, ?, ?)`;
    await tx.run(insertHistorySql, t1, tenant1Id, null, 'Open', 'Ticket submitted by tenant Olivia Grant.', '2026-11-18 09:15:00');
    await tx.run(insertHistorySql, t1, manager1Id, 'Open', 'Assigned', 'Assigned Work Order WO-2026-088 to Apex Mechanical LLC.', '2026-11-19 10:05:00');
    await tx.run(insertHistorySql, t1, contractor1Id, 'Assigned', 'In Progress', 'On-site inspection completed; replacement gasket ordered.', '2026-11-20 11:00:00');
    await tx.run(insertHistorySql, t2, tenant3Id, null, 'Open', 'Urgent HVAC report submitted by tenant Nina Rodriguez.', '2026-11-21 08:30:00');
    await tx.run(insertHistorySql, t2, manager2Id, 'Open', 'Assigned', 'Assigned Work Order WO-2026-089 to Carlos Mendez.', '2026-11-22 10:15:00');
    await tx.run(insertHistorySql, t3, tenant2Id, null, 'Open', 'Electrical flickering logged by Liam Patel.', '2026-11-23 16:40:00');
    await tx.run(insertHistorySql, t4, contractor2Id, 'In Progress', 'Completed', 'Seal replaced and tested.', '2026-11-04 15:20:00');

    // 17. Notification
    const insertNotifSql = `INSERT INTO "Notification" (recipient_id, title, body, category, related_entity_type, related_entity_id, is_read)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    await tx.run(insertNotifSql, adminId, 'Overdue Rent Invoice Flagged', 'Invoice INV-2026-1103 ($4,400) for Oakridge TH-01 is past due.', 'Financial', 'Invoice', inv6, 0);
    await tx.run(insertNotifSql, adminId, 'Lease Expiring in 37 Days', 'Lease LSE-2026-0101 for Harborview Unit 204 ends on 2026-12-31.', 'Lease', 'Lease', lease1Id, 0);
    await tx.run(insertNotifSql, manager1Id, 'New Electrical Maintenance Ticket', 'Liam Patel submitted MNT-2026-043 for Unit 308.', 'Maintenance', 'MaintenanceTicket', t3, 0);
    await tx.run(insertNotifSql, tenant1Id, 'December Rent Invoice Issued', 'Invoice INV-2026-1201 for $3,850 is due 2026-12-01.', 'Financial', 'Invoice', inv7, 0);
    await tx.run(insertNotifSql, contractor1Id, 'New Urgent Work Order Assigned', 'WO-2026-089 assigned at Oakridge Townhomes TH-01.', 'Maintenance', 'WorkOrder', 2, 0);

    // 18. MessageThread & 19. Message
    const insertThreadSql = `INSERT INTO "MessageThread" (property_id, created_by, subject, related_entity_type, related_entity_id, status)
       VALUES (?, ?, ?, ?, ?, ?)`;
    const th1 = (await tx.insert(insertThreadSql, prop1Id, tenant1Id, 'Unit 204 Lease Renewal & Kitchen Sink Update', 'MaintenanceTicket', t1, 'Open')).lastInsertRowid;
    const th2 = (await tx.insert(insertThreadSql, prop2Id, manager2Id, 'Oakridge TH-01 November Rent & Thermostat Dispatch', 'Property', prop2Id, 'Open')).lastInsertRowid;

    const insertMsgSql = `INSERT INTO "Message" (thread_id, sender_id, body) VALUES (?, ?, ?)`;
    await tx.run(insertMsgSql, th1, tenant1Id, 'Hi David, checking when Carlos will return with the sink gasket, and also hoping to discuss renewing LSE-2026-0101 for another 12 months.');
    await tx.run(insertMsgSql, th1, manager1Id, 'Hi Olivia! Carlos is scheduled for tomorrow morning at 9:30 AM. I will prepare a 12-month renewal addendum for your review this Friday.');
    await tx.run(insertMsgSql, th2, manager2Id, 'Hi Nina, Carlos Mendez has been dispatched for the zone 2 thermostat tomorrow morning. Please also let us know once your November wire reference clears.');
    await tx.run(insertMsgSql, th2, tenant3Id, 'Thanks Sarah! Access code for the front entry has been left in the work order notes, and I am sending the wire transfer confirmation shortly.');

    // 20. AuditEvent
    const insertAuditSql = `INSERT INTO "AuditEvent" (actor_id, action, entity_type, entity_id, summary, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?)`;
    await tx.run(insertAuditSql, adminId, 'PORTFOLIO_INITIALIZED', 'System', null, 'Initialized PropRent DB relational schema with 20 operational tables.', JSON.stringify({ tables: 20 }));
    await tx.run(insertAuditSql, manager1Id, 'PAYMENT_RECORDED', 'PaymentTransaction', pay5, 'Recorded partial check payment ($1,500) for INV-2026-1102.', JSON.stringify({ invoice_id: inv5, amount: 1500 }));
    await tx.run(insertAuditSql, manager2Id, 'WORK_ORDER_ASSIGNED', 'WorkOrder', 2, 'Assigned WO-2026-089 (Urgent HVAC) to Carlos Mendez.', JSON.stringify({ ticket_id: t2, contractor_id: contractor1Id }));
    await tx.run(insertAuditSql, manager2Id, 'ENQUIRY_APPROVED', 'ApplicantEnquiry', 3, 'Approved applicant Sofia Alvarez for Oakridge TH-03.', JSON.stringify({ unit_id: u203 }));
  });
}
