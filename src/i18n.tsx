import React, { createContext, useContext, useEffect, useState } from 'react';

export type Language = 'en' | 'ar';

const STORAGE_KEY = 'proprent_lang';

const TRANSLATIONS: Record<string, { en: string; ar: string }> = {
  // Brand & Common
  brand: { en: 'PropRent', ar: 'بروب رينت' },
  alerts: { en: 'Alerts', ar: 'التنبيهات' },
  signOut: { en: 'Sign Out', ar: 'تسجيل الخروج' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  save: { en: 'Save', ar: 'حفظ' },
  saving: { en: 'Saving...', ar: 'جارٍ الحفظ...' },
  search: { en: 'Search...', ar: 'بحث...' },
  allStatuses: { en: 'All Statuses', ar: 'كل الحالات' },
  status: { en: 'Status', ar: 'الحالة' },
  actions: { en: 'Actions', ar: 'الإجراءات' },
  action: { en: 'Action', ar: 'إجراء' },
  date: { en: 'Date', ar: 'التاريخ' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  description: { en: 'Description', ar: 'الوصف' },
  notes: { en: 'Notes', ar: 'ملاحظات' },
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  phone: { en: 'Phone', ar: 'الهاتف' },
  viewAll: { en: 'View all', ar: 'عرض الكل' },
  noData: { en: 'No records found.', ar: 'لا توجد سجلات.' },
  dismiss: { en: 'Dismiss', ar: 'إغلاق' },

  // Navigation
  nav_dashboard: { en: 'Dashboard', ar: 'لوحة التحكم' },
  nav_properties: { en: 'Properties & Units', ar: 'العقارات والوحدات' },
  nav_myUnit: { en: 'My Unit', ar: 'وحدتي' },
  nav_tenants: { en: 'Tenants & Enquiries', ar: 'المستأجرون والطلبات' },
  nav_leases: { en: 'Leases & Documents', ar: 'العقود والمستندات' },
  nav_myLeases: { en: 'My Lease & Docs', ar: 'عقدي ومستنداتي' },
  nav_financials: { en: 'Financials', ar: 'المالية' },
  nav_myFinancials: { en: 'Invoices & Payments', ar: 'الفواتير والمدفوعات' },
  nav_maintenance: { en: 'Maintenance', ar: 'الصيانة' },
  nav_workOrders: { en: 'Work Orders', ar: 'أوامر العمل' },
  nav_communication: { en: 'Messages & Alerts', ar: 'الرسائل والتنبيهات' },
  nav_administration: { en: 'Administration', ar: 'إدارة النظام' },

  // Auth
  authHeroTitle: {
    en: 'Centralized Rental Operations & Portfolio Control',
    ar: 'إدارة مركزية للعمليات الإيجارية والتحكم بالمحفظة العقارية',
  },
  authHeroDesc: {
    en: 'Connecting administrators, property owners, property managers, tenants, and maintenance contractors with strict role-scoped access to PropRent DB.',
    ar: 'ربط المسؤولين وملاك العقارات ومديري العقارات والمستأجرين ومقاولي الصيانة في نظام موحد بصلاحيات دقيقة على قاعدة بيانات بروب رينت.',
  },
  signInTab: { en: 'Sign In', ar: 'تسجيل الدخول' },
  activateTab: { en: 'First-Time Activation', ar: 'تفعيل الحساب لأول مرة' },
  signInHeading: { en: 'Sign in to PropRent', ar: 'تسجيل الدخول إلى بروب رينت' },
  signInSub: {
    en: 'Your email maps directly to your existing User record and assigned Role.',
    ar: 'يرتبط بريدك الإلكتروني مباشرة بسجل المستخدم والدور المخصص لك.',
  },
  emailLabel: { en: 'Email Address', ar: 'البريد الإلكتروني' },
  passwordLabel: { en: 'Password', ar: 'كلمة المرور' },
  forgotPassword: { en: 'Forgot password?', ar: 'نسيت كلمة المرور؟' },
  signingIn: { en: 'Signing in...', ar: 'جارٍ تسجيل الدخول...' },
  haveResetCode: { en: 'Have a reset code from Admin?', ar: 'لديك رمز إعادة تعيين من المسؤول؟' },
  useResetCode: { en: 'Use Reset Code', ar: 'استخدام رمز التعيين' },
  activationKicker: {
    en: 'Existing PropRent DB User Activation',
    ar: 'تفعيل حساب مستخدم مسجل في قاعدة البيانات',
  },
  setPasswordHeading: { en: 'Set Your Account Password', ar: 'تعيين كلمة مرور حسابك' },
  setPasswordSub: {
    en: 'Open your single-use invitation link or enter your email and invitation token below to set your password.',
    ar: 'افتح رابط الدعوة لمرة واحدة أو أدخل بريدك الإلكتروني ورمز الدعوة أدناه لتعيين كلمة مرورك.',
  },
  inviteTokenLabel: { en: 'Invitation Token', ar: 'رمز الدعوة' },
  inviteTokenPlaceholder: { en: 'Paste single-use invitation token', ar: 'الصق رمز الدعوة لمرة واحدة' },
  inviteTokenHint: {
    en: 'Single-use invitation tokens are provided via your administrator link and cannot be bypassed with email alone.',
    ar: 'يُمنح رمز الدعوة لمرة واحدة عبر رابط المسؤول ولا يمكن تفعيل الحساب بالبريد الإلكتروني وحده.',
  },
  newPasswordLabel: { en: 'New Password (8+ characters)', ar: 'كلمة المرور الجديدة (8 أحرف فأكثر)' },
  confirmPasswordLabel: { en: 'Confirm Password', ar: 'تأكيد كلمة المرور' },
  activateAndSignIn: { en: 'Activate & Sign In', ar: 'تفعيل وتسجيل الدخول' },
  activating: { en: 'Activating...', ar: 'جارٍ التفعيل...' },
  forgotHeading: { en: 'Forgot Password', ar: 'استعادة كلمة المرور' },
  forgotSub: {
    en: 'Submit your email address to notify an administrator to issue a one-time password reset code.',
    ar: 'أدخل بريدك الإلكتروني لإشعار المسؤول بإصدار رمز إعادة تعيين مؤقت لمرة واحدة.',
  },
  requestResetBtn: { en: 'Request Password Reset', ar: 'طلب إعادة تعيين كلمة المرور' },
  backToSignIn: { en: 'Back to Sign In', ar: 'العودة لتسجيل الدخول' },
  enterResetCode: { en: 'Enter Reset Code', ar: 'إدخال رمز التعيين' },
  resetHeading: { en: 'Reset Password', ar: 'إعادة تعيين كلمة المرور' },
  resetCodeLabel: { en: 'Reset Code', ar: 'رمز إعادة التعيين' },
  updatePasswordBtn: { en: 'Update Password', ar: 'تحديث كلمة المرور' },
  securityFooter: {
    en: 'Server-enforced RBAC · Passwords hashed with scrypt · Record-level permissions active',
    ar: 'صلاحيات محمية على الخادم · تشفير كلمات المرور بخوارزمية scrypt · تقييد الوصول على مستوى السجل',
  },

  // Dashboard
  adminDashTitle: { en: 'Portfolio & System Overview', ar: 'نظرة عامة على المحفظة والنظام' },
  ownerDashTitle: { en: 'Owner Portfolio Performance', ar: 'أداء محفظة المالك' },
  managerDashTitle: { en: 'Managed Operations Dashboard', ar: 'لوحة العمليات العقارية المُدارة' },
  dashSubtitle: {
    en: 'Real-time occupancy, lease activity, rent collections, and maintenance operations.',
    ar: 'متابعة فورية للإشغال ونشاط العقود وتحصيل الإيجارات وعمليات الصيانة.',
  },
  residentOverview: { en: 'Resident Overview', ar: 'ملخص المستأجر' },
  residentSub: {
    en: 'Your active leases, upcoming rent invoices, and maintenance requests.',
    ar: 'عقود الإيجار النشطة والفواتير المستحقة وطلبات الصيانة الخاصة بك.',
  },
  contractorOverview: { en: 'Contractor Dispatch Overview', ar: 'ملخص مهام المقاول' },
  submitMaintBtn: { en: 'Submit Maintenance Request', ar: 'تقديم طلب صيانة' },
  manageWorkOrdersBtn: { en: 'Manage Work Orders', ar: 'إدارة أوامر العمل' },
  exportPortfolioCsv: { en: 'Export Portfolio CSV', ar: 'تصدير تقرير المحفظة CSV' },
  viewProperties: { en: 'View Properties', ar: 'عرض العقارات' },
  totalProperties: { en: 'Total Properties', ar: 'إجمالي العقارات' },
  occupancyRate: { en: 'Occupancy Rate', ar: 'نسبة الإشغال' },
  activeLeasesTenants: { en: 'Active Leases & Tenants', ar: 'العقود والمستأجرون النشطون' },
  monthlyRentRoll: { en: 'Monthly Rent Roll', ar: 'إجمالي الإيجار الشهري' },
  paymentsReceived: { en: 'Payments Received', ar: 'المدفوعات المستلمة' },
  pendingInvoices: { en: 'Pending Invoices', ar: 'الفواتير المعلقة' },
  openMaintenance: { en: 'Open Maintenance', ar: 'تذاكر الصيانة المفتوحة' },
  vacantHoldUnits: { en: 'Vacant / Hold Units', ar: 'الوحدات الشاغرة / المحجوزة' },
  monthlyRevVsExp: { en: 'Monthly Revenue vs Expenses', ar: 'الإيرادات مقابل المصروفات الشهرية' },
  ledgerAggregation: {
    en: 'Aggregated directly from PropRent DB LedgerEntry',
    ar: 'مُجمّعة مباشرة من سجل القيود المالية',
  },
  creditsIncome: { en: 'Credits (Income)', ar: 'دائن (إيرادات)' },
  debitsExpense: { en: 'Debits (Expense)', ar: 'مدين (مصروفات)' },
  unitStatusDist: { en: 'Unit Status Distribution', ar: 'توزيع حالات الوحدات' },
  collectionEfficiency: { en: 'Collection Efficiency', ar: 'كفاءة التحصيل' },
  portfolioPerfByProp: { en: 'Portfolio Performance by Property', ar: 'أداء المحفظة حسب العقار' },
  recentInvoices: { en: 'Recent Invoices', ar: 'أحدث الفواتير' },
  recentSysActivity: { en: 'Recent System Activity', ar: 'أحدث نشاطات النظام' },
  recentMaintActivity: { en: 'Recent Maintenance Activity', ar: 'أحدث نشاطات الصيانة' },
  manageInvoices: { en: 'Manage invoices', ar: 'إدارة الفواتير' },
  viewFullLog: { en: 'View full log', ar: 'عرض السجل الكامل' },
  balanceDue: { en: 'Balance Due', ar: 'الرصيد المستحق' },
  openTickets: { en: 'Open Tickets', ar: 'التذاكر المفتوحة' },
  activeLeases: { en: 'Active Leases', ar: 'العقود النشطة' },
  myMaintRequests: { en: 'My Maintenance Requests', ar: 'طلبات الصيانة الخاصة بي' },
  assignedQueue: { en: 'Assigned Queue', ar: 'المهام المسندة' },
  inProgress: { en: 'In Progress', ar: 'قيد التنفيذ' },
  completedJobs: { en: 'Completed Jobs', ar: 'الأعمال المكتملة' },
  completedValue: { en: 'Completed Value', ar: 'قيمة الأعمال المكتملة' },
  assignedWorkOrders: { en: 'Assigned Work Orders', ar: 'أوامر العمل المسندة' },

  // Properties & Units
  propertiesTitle: { en: 'Properties & Units', ar: 'العقارات والوحدات' },
  propertiesSub: {
    en: 'Manage rental buildings, unit availability, pricing, and listing media.',
    ar: 'إدارة المباني السكنية وتوافر الوحدات والأسعار ووسائط العرض.',
  },
  newProperty: { en: 'New Property', ar: 'إضافة عقار' },
  propertiesTab: { en: 'Properties', ar: 'العقارات' },
  allUnitsTab: { en: 'All Units', ar: 'جميع الوحدات' },
  searchProperties: { en: 'Search properties...', ar: 'ابحث عن عقار...' },
  searchUnits: { en: 'Search units...', ar: 'ابحث عن وحدة...' },
  editProperty: { en: 'Edit Property', ar: 'تعديل العقار' },
  addUnit: { en: 'Add Unit', ar: 'إضافة وحدة' },
  editUnit: { en: 'Edit Unit', ar: 'تعديل الوحدة' },
  addMedia: { en: 'Add Media', ar: 'إضافة وسائط' },
  listingMediaGallery: { en: 'Listing Media Gallery', ar: 'معرض صور ووسائط الوحدة' },
  monthlyRent: { en: 'Monthly Rent', ar: 'الإيجار الشهري' },
  securityDeposit: { en: 'Security Deposit', ar: 'مبلغ التأمين' },
  dimensions: { en: 'Dimensions', ar: 'المساحة' },
  unitStatus: { en: 'Unit Status', ar: 'حالة الوحدة' },
  propertyOwner: { en: 'Property Owner', ar: 'مالك العقار' },
  propertyManager: { en: 'Property Manager', ar: 'مدير العقار' },
  ledgerCredits: { en: 'Ledger Credits', ar: 'إجمالي الإيرادات' },
  ledgerExpenses: { en: 'Ledger Expenses', ar: 'إجمالي المصروفات' },

  // Tenants & Enquiries
  tenantsTitle: { en: 'Tenants & Applicant Enquiries', ar: 'المستأجرون وطلبات الاستئجار' },
  tenantsSub: {
    en: 'Directory of active residents and prospective applicant pipeline.',
    ar: 'دليل المستأجرين الحاليين وطلبات المتقدمين المحتملين.',
  },
  logEnquiry: { en: 'Log Applicant Enquiry', ar: 'تسجيل طلب استئجار' },
  tenantDirectoryTab: { en: 'Tenant Directory', ar: 'دليل المستأجرين' },
  enquiriesTab: { en: 'Applicant Enquiries', ar: 'طلبات المتقدمين' },

  // Leases & Documents
  leasesTitle: { en: 'Leases & Documents', ar: 'العقود والمستندات' },
  leasesSub: {
    en: 'Track lease terms, digital signers, renewals, and compliance documents.',
    ar: 'متابعة شروط العقود والموقعين والتجديدات والمستندات المرفقة.',
  },
  newLease: { en: 'New Lease', ar: 'عقد جديد' },
  uploadDocument: { en: 'Upload Document', ar: 'إرفاق مستند' },
  leasesTab: { en: 'Leases', ar: 'العقود' },
  documentsTab: { en: 'Documents', ar: 'المستندات' },
  leaseSigners: { en: 'Lease Signers', ar: 'أطراف التوقيع على العقد' },
  leaseDocuments: { en: 'Lease Documents', ar: 'مستندات العقد' },
  leaseBillingSchedule: { en: 'Lease Billing Schedule', ar: 'جدول فواتير العقد' },

  // Financials
  financialsTitle: { en: 'Financial Management', ar: 'الإدارة المالية' },
  financialsSub: {
    en: 'Rent invoicing, verified payment recording, and property accounting ledger.',
    ar: 'إصدار الفواتير، تسجيل المدفوعات المؤكدة، وسجل القيود المالية للعقارات.',
  },
  exportCsv: { en: 'Export CSV', ar: 'تصدير CSV' },
  createInvoice: { en: 'Create Invoice', ar: 'إنشاء فاتورة' },
  addLedgerEntry: { en: 'Add Ledger Entry', ar: 'إضافة قيد مالي' },
  totalBilled: { en: 'Total Billed', ar: 'إجمالي المفوتر' },
  paymentsCollected: { en: 'Payments Collected', ar: 'المدفوعات المحصلة' },
  outstandingBalance: { en: 'Outstanding Balance', ar: 'الرصيد غير المسدد' },
  invoicesTab: { en: 'Invoices', ar: 'الفواتير' },
  paymentsTab: { en: 'Payments', ar: 'المدفوعات' },
  ledgerTab: { en: 'Property Ledger', ar: 'دفتر الأستاذ العقاري' },
  recordManualPayment: { en: 'Record Manual Payment', ar: 'تسجيل دفعة مؤكدة' },

  // Maintenance
  maintenanceTitle: { en: 'Maintenance & Work Orders', ar: 'الصيانة وأوامر العمل' },
  maintenanceSub: {
    en: 'Track service requests, contractor dispatches, and resolution history.',
    ar: 'متابعة طلبات الصيانة، إسناد المقاولين، وسجل مراحل الإنجاز.',
  },
  contractorMaintSub: {
    en: 'Update work progress, record completion notes, and log actual costs.',
    ar: 'تحديث تقدم العمل، تسجيل ملاحظات الإنجاز، وإدخال التكلفة الفعلية.',
  },
  ticketsTab: { en: 'Tickets', ar: 'تذاكر الصيانة' },
  workOrdersTab: { en: 'Work Orders', ar: 'أوامر العمل' },
  assignWorkOrder: { en: 'Assign Work Order', ar: 'إسناد أمر عمل' },
  addAttachment: { en: 'Add Attachment', ar: 'إضافة مرفق' },
  ticketStatusHistory: { en: 'Ticket Status History', ar: 'سجل تغيّر حالة التذكرة' },

  // Communication
  commTitle: { en: 'Messages & Notifications', ar: 'الرسائل والتنبيهات' },
  commSub: {
    en: 'Property-linked communication threads and real-time operational alerts.',
    ar: 'محادثات مرتبطة بالعقارات وتنبيهات تشغيلية فورية.',
  },
  newMessageThread: { en: 'New Message Thread', ar: 'محادثة جديدة' },
  messageThreadsTab: { en: 'Message Threads', ar: 'سلاسل الرسائل' },
  notificationsTab: { en: 'Notifications', ar: 'الإشعارات' },
  markAllRead: { en: 'Mark All Read', ar: 'تحديد الكل كمقروء' },
  markRead: { en: 'Mark Read', ar: 'تحديد كمقروء' },
  send: { en: 'Send', ar: 'إرسال' },

  // Administration
  adminTitle: { en: 'System Administration', ar: 'إدارة النظام' },
  adminSub: {
    en: 'Manage PropRent DB users, role definitions, password resets, and audit events.',
    ar: 'إدارة المستخدمين والأدوار وإعادة تعيين كلمات المرور وسجل التدقيق.',
  },
  addUser: { en: 'Add User', ar: 'إضافة مستخدم' },
  usersTab: { en: 'Users', ar: 'المستخدمون' },
  rolesTab: { en: 'Roles', ar: 'الأدوار' },
  auditTab: { en: 'Audit Events', ar: 'سجل التدقيق' },
  resetCodeBtn: { en: 'Reset Code', ar: 'رمز التعيين' },
  suspendBtn: { en: 'Suspend', ar: 'إيقاف' },
  activateBtn: { en: 'Activate', ar: 'تفعيل' },
  assignedWorkOrdersTitle: { en: 'Assigned Work Orders', ar: 'أوامر العمل المسندة' },
  submitMaintReq: { en: 'Submit Maintenance Request', ar: 'تقديم طلب صيانة' },
  updateProgress: { en: 'Update Progress', ar: 'تحديث التقدم' },
  update: { en: 'Update', ar: 'تحديث' },

  // ============================================================
  // Public Website
  // ============================================================
  publicHome: { en: 'Home', ar: 'الرئيسية' },
  publicProperties: { en: 'Available Rentals', ar: 'العقارات المتاحة' },
  publicCategories: { en: 'Property Types', ar: 'أنواع العقارات' },
  publicSignIn: { en: 'Sign In', ar: 'تسجيل الدخول' },
  backToPublicPortal: { en: 'Browse Properties', ar: 'تصفح العقارات المتاحة' },

  // ---- Hero ----
  publicHeroTitle: {
    en: 'Find verified rental residences managed with clarity.',
    ar: 'اكتشف وحدات سكنية متاحة للإيجار بإدارة احترافية موثوقة.',
  },
  publicHeroTitleLead: { en: 'Find your', ar: 'ابحث عن' },
  publicHeroTitleAccent: { en: 'perfect home', ar: 'منزلك المثالي' },
  publicHeroSub: {
    en: 'Explore published properties, compare available floorplans and monthly rates, and send your rental enquiry directly to our property management team.',
    ar: 'تصفح العقارات المنشورة، وقارن تفاصيل الوحدات المتاحة والأسعار الشهرية، وأرسل طلب الاستئجار مباشرة إلى فريق إدارة العقارات.',
  },
  publicHeroEyebrow: {
    en: 'New properties available',
    ar: 'عقارات جديدة متاحة الآن',
  },
  publicTrustVerified: { en: 'Fully verified', ar: 'موثّق بالكامل' },
  publicTrustNoFees: { en: 'No hidden fees', ar: 'بدون رسوم خفية' },
  publicTrustTenants: { en: '2,400+ tenants', ar: '+2,400 مستأجر' },
  publicFeaturedBadge: { en: 'Featured', ar: 'مميز' },

  // ---- Search ----
  publicSearchPlaceholder: {
    en: 'Search by property name, street, or city...',
    ar: 'ابحث باسم العقار أو الحي أو المدينة...',
  },
  publicSearchBtn: { en: 'Search Properties', ar: 'ابحث عن عقار' },
  publicExploreCta: { en: 'Explore Available Properties', ar: 'استكشف العقارات المتاحة' },

  // ---- Sections ----
  publicFeaturedTitle: { en: 'Featured Available Properties', ar: 'عقارات مميزة متاحة للإيجار' },
  publicFeaturedSub: {
    en: 'Published residences with verified open units ready for enquiries.',
    ar: 'عقارات منشورة تضم وحدات شاغرة أو محجوزة مبدئياً ومتاحة للاستفسار.',
  },
  publicCategoriesTitle: { en: 'Browse by Property Type', ar: 'تصفح حسب نوع العقار' },
  publicCategoriesSub: {
    en: 'Filter directly to multifamily mid-rises, townhomes, or mixed-use residences.',
    ar: 'اختر الفئة المناسبة من المجمعات السكنية أو التاون هاوس أو المباني متعددة الاستخدام.',
  },
  publicBrowseEyebrow: { en: 'Browse', ar: 'تصفح' },
  publicExploreCategories: { en: 'Explore', ar: 'استكشف' },
  publicViewAllProperties: { en: 'View all listings', ar: 'عرض جميع العقارات' },

  // ---- Card labels ----
  publicAvailableUnits: { en: 'available units', ar: 'وحدات متاحة' },
  publicSingleAvailableUnit: { en: 'available unit', ar: 'وحدة متاحة' },
  publicUnitsAvailableShort: { en: 'available', ar: 'متاح' },
  publicStartingAt: { en: 'From', ar: 'يبدأ من' },
  publicFromMonth: { en: 'From', ar: 'تبدأ من' },
  publicPerMonth: { en: '/ mo', ar: '/ شهرياً' },
  publicPerMonthShort: { en: '/mo', ar: '/شهر' },
  publicViewDetails: { en: 'View Details', ar: 'عرض التفاصيل' },
  publicEnquireNow: { en: 'Enquire Now', ar: 'استفسر الآن' },
  publicSaveProperty: { en: 'Save property', ar: 'حفظ العقار' },
  publicVariousBeds: { en: 'Various BD', ar: 'غرف متنوعة' },
  publicUnitsLabel: { en: 'Units', ar: 'الوحدات' },
  publicPropertiesLabel: { en: 'Properties', ar: 'عقارات' },
  publicUnitsShortLabel: { en: 'units', ar: 'وحدات' },
  publicStartingFrom: { en: 'Starting from', ar: 'يبدأ من' },
  publicOpenUnitsLabel: { en: 'Open units', ar: 'وحدات متاحة' },

  // ---- Listings ----
  publicListingsTitle: { en: 'Available Rental Properties', ar: 'العقارات المتاحة للإيجار' },
  publicListingsSub: {
    en: 'Browse verified published properties and open units without needing an account.',
    ar: 'تصفح العقارات المنشورة والوحدات المتاحة مباشرة دون الحاجة لتسجيل الدخول.',
  },
  publicPropertyMatched: { en: 'property matched', ar: 'عقار متاح' },
  publicPropertiesMatched: { en: 'properties matched', ar: 'عقارات متاحة' },
  publicFilterLocation: { en: 'Location', ar: 'الموقع / المدينة' },
  publicAllLocations: { en: 'All Locations', ar: 'جميع المواقع' },
  publicFilterType: { en: 'Property Type', ar: 'نوع العقار' },
  publicAllTypes: { en: 'All Types', ar: 'جميع الأنواع' },
  publicFilterPrice: { en: 'Price Range', ar: 'نطاق السعر' },
  publicFilterMinPrice: { en: 'Min Rent ($)', ar: 'الحد الأدنى ($)' },
  publicFilterMaxPrice: { en: 'Max Rent ($)', ar: 'الحد الأقصى ($)' },
  publicFilterBedrooms: { en: 'Bedrooms', ar: 'غرف النوم' },
  publicAnyBedrooms: { en: 'Any Bedrooms', ar: 'أي عدد غرف' },
  publicFilterAvailability: { en: 'Availability', ar: 'حالة التوافر' },
  publicAllAvailable: { en: 'All Available', ar: 'جميع الوحدات المتاحة' },
  publicResetFilters: { en: 'Reset Filters', ar: 'إعادة ضبط الفلاتر' },
  publicNoMatches: {
    en: 'No published properties match your current filters.',
    ar: 'لا توجد عقارات متاحة تطابق معايير البحث الحالية.',
  },
  publicNoMatchesTitle: { en: 'No matches found', ar: 'لا توجد نتائج' },

  // ---- Details ----
  publicBackToListings: { en: 'Back to Properties', ar: 'العودة إلى قائمة العقارات' },
  publicGalleryTitle: { en: 'Property & Unit Gallery', ar: 'معرض صور العقار والوحدات' },
  publicPhotos: { en: 'photos', ar: 'صور' },
  publicAboutProperty: { en: 'About this property', ar: 'عن العقار' },
  publicAvailableUnitsHeading: { en: 'Available Units', ar: 'الوحدات المتاحة' },
  publicArea: { en: 'Area', ar: 'المساحة' },
  publicSecureView: {
    en: 'Secure view · No commitment',
    ar: 'عرض آمن · بدون التزام',
  },
  publicBuiltIn: { en: 'Built', ar: 'بُني' },
  publicFloor: { en: 'Fl', ar: 'الطابق' },
  publicUnitLabel: { en: 'Unit', ar: 'وحدة' },
  publicBedroomsShort: { en: 'BD', ar: 'غرف' },
  publicBathroomsShort: { en: 'BA', ar: 'حمام' },
  publicSqft: { en: 'sqft', ar: 'قدم²' },

  // ---- Enquiry Form ----
  publicEnquiryTitle: { en: 'Submit a Rental Enquiry', ar: 'إرسال طلب استئجار أو استفسار' },
  publicEnquirySub: {
    en: 'No account required. Your enquiry goes directly to the assigned property manager.',
    ar: 'لا يتطلب إنشاء حساب. يصل طلبك مباشرة إلى مدير العقار المختص.',
  },
  publicFullName: { en: 'Full Name', ar: 'الاسم الكامل' },
  publicSelectProperty: { en: 'Property', ar: 'العقار' },
  publicSelectUnit: { en: 'Unit', ar: 'الوحدة' },
  publicDesiredMoveIn: { en: 'Desired Move-In Date', ar: 'تاريخ الانتقال المطلوب' },
  publicMessageLabel: { en: 'Message / Enquiry Details', ar: 'تفاصيل الاستفسار أو الرسالة' },
  publicMessagePlaceholder: {
    en: 'Share your preferred move-in timeline, tour availability, or questions about the unit...',
    ar: 'اكتب استفسارك أو الموعد المناسب للمعاينة أو أي تفاصيل إضافية...',
  },
  publicSubmitEnquiry: { en: 'Send Enquiry', ar: 'إرسال الطلب' },
  publicSubmitting: { en: 'Sending...', ar: 'جارٍ الإرسال...' },
  publicEnquirySuccessTitle: { en: 'Enquiry Received', ar: 'تم استلام طلبك بنجاح' },
  publicEnquirySuccessDesc: {
    en: 'Our property management team has received your enquiry and will follow up via email or phone.',
    ar: 'استلم فريق إدارة العقار طلبك بنجاح وسيتواصل معك عبر البريد الإلكتروني أو الهاتف.',
  },
  publicSendAnother: { en: 'Send Another Enquiry', ar: 'إرسال طلب آخر' },
  publicReference: { en: 'Reference', ar: 'المرجع' },

  // ---- Portal Banner / Footer ----
  publicPortalBannerTitle: {
    en: 'Already a resident, owner, manager, or contractor?',
    ar: 'هل لديك حساب مستأجر أو مالك أو مدير عقار أو مقاول؟',
  },
  publicPortalBannerSub: {
    en: 'Sign in to access private leases, rent invoices, work orders, and property operations.',
    ar: 'سجّل الدخول للوصول إلى العقود الخاصة والفواتير وأوامر العمل وإدارة العمليات.',
  },
  publicFooterTagline: {
    en: 'Property Management',
    ar: 'منصة إدارة العقارات',
  },

  // ---- Common UI ----
  publicDismiss: { en: 'Dismiss', ar: 'إغلاق' },
  publicEmailPlaceholder: { en: 'name@example.com', ar: 'name@example.com' },
  publicPhonePlaceholder: { en: '+1 (555) 010-2000', ar: '+1 (555) 010-2000' },
  publicValidationFullName: {
    en: 'Please enter your full name.',
    ar: 'يرجى إدخال الاسم الكامل.',
  },
  publicValidationEmail: {
    en: 'Please enter a valid email address.',
    ar: 'يرجى إدخال بريد إلكتروني صحيح.',
  },
  publicValidationPhone: {
    en: 'Please enter a valid phone number.',
    ar: 'يرجى إدخال رقم هاتف صحيح.',
  },
  publicSubmitError: {
    en: 'Unable to submit enquiry.',
    ar: 'تعذر إرسال الطلب.',
  },
};

const VALUE_AR: Record<string, string> = {
  // Roles & Signer Roles
  Admin: 'مسؤول النظام',
  'Property Owner': 'مالك عقار',
  'Property Manager': 'مدير عقار',
  Tenant: 'مستأجر',
  Contractor: 'مقاول صيانة',
  Landlord: 'المؤجّر / المالك',
  Manager: 'مدير العقار',

  // Role Descriptions
  'Full system access across users, roles, properties, finances, maintenance, and audit logs.':
    'صلاحية كاملة على النظام تشمل المستخدمين والأدوار والعقارات والمالية والصيانة وسجل التدقيق.',
  'View owned properties, units, related leases, tenants, and financial performance.':
    'استعراض العقارات المملوكة والوحدات والعقود والمستأجرين والأداء المالي المرتبط بها.',
  'Manage assigned properties, units, enquiries, leases, invoices, and maintenance work orders.':
    'إدارة العقارات المُسنَدة والوحدات وطلبات الاستئجار والعقود والفواتير وأوامر الصيانة.',
  'View personal lease, documents, invoices, payment history, and submit maintenance requests.':
    'استعراض العقد الشخصي والمستندات والفواتير وسجل المدفوعات وتقديم طلبات الصيانة.',
  'View assigned work orders, update progress status, and record completion details.':
    'استعراض أوامر العمل المسندة وتحديث حالة الإنجاز وتسجيل تفاصيل إتمام الصيانة.',

  // Statuses & Priorities
  Active: 'نشط',
  Occupied: 'مؤجرة',
  Vacant: 'شاغرة',
  Reserved: 'محجوزة',
  Maintenance: 'تحت الصيانة',
  'Under Renovation': 'قيد التجديد',
  Inactive: 'غير نشط',
  Paid: 'مدفوعة',
  'Partially Paid': 'مدفوعة جزئياً',
  Pending: 'قيد الانتظار',
  'Pending Signature': 'بانتظار التوقيع',
  'Pending Verification': 'بانتظار التحقق',
  Overdue: 'متأخرة',
  Void: 'ملغاة',
  Draft: 'مسودة',
  'Expiring Soon': 'ينتهي قريباً',
  Expired: 'منتهي',
  Terminated: 'منهي',
  Signed: 'موقّع',
  Declined: 'مرفوض',
  New: 'جديد',
  'Under Review': 'قيد المراجعة',
  Approved: 'مقبول',
  Rejected: 'مرفوض',
  Converted: 'محوّل لعقد',
  Open: 'مفتوح',
  'In Review': 'قيد الفحص',
  Assigned: 'مُسنَد',
  Accepted: 'مقبول',
  'In Progress': 'قيد التنفيذ',
  Completed: 'مكتمل',
  Closed: 'مغلق',
  Cancelled: 'ملغى',
  Recorded: 'مسجل',
  Failed: 'فشل',
  Refunded: 'مسترد',
  Resolved: 'محلول',
  Invited: 'مدعو',
  Suspended: 'موقوف',
  Credit: 'دائن',
  Debit: 'مدين',
  Low: 'منخفض',
  Medium: 'متوسط',
  High: 'عالي',
  Urgent: 'عاجل',

  // Property Types, Maintenance Categories, Payment Methods, Document, Ledger & Notification Categories
  Multifamily: 'مبنى سكني متعدد الوحدات',
  Townhomes: 'منازل متلاصقة (تاون هاوس)',
  'Mixed-Use': 'متعدد الاستخدامات',
  'Single Family': 'منزل مستقل',
  Commercial: 'تجاري',
  Plumbing: 'سباكة',
  Electrical: 'كهرباء',
  HVAC: 'تكييف وتبريد',
  Appliance: 'أجهزة منزلية',
  Structural: 'أعمال إنشائية',
  General: 'عام',
  Financial: 'مالية',
  Lease: 'العقود',
  System: 'النظام',
  ACH: 'تحويل ACH',
  'Bank Transfer': 'تحويل بنكي',
  Wire: 'حوالة بنكية',
  Check: 'شيك',
  'Manual Adjustment': 'تسوية يدوية',
  'Maintenance Expense': 'مصروفات صيانة',
  'Owner Distribution': 'توزيع أرباح المالك',
  'Security Deposit': 'مبلغ تأمين',
  'Late Fee': 'رسوم تأخير',
  'Rent Payment': 'دفعة إيجار',
  'Lease Agreement': 'عقد إيجار',
  'ID Verification': 'إثبات هوية',
  Insurance: 'وثيقة تأمين',
  'Inspection Report': 'تقرير معاينة',
  Addendum: 'ملحق عقد',
  Receipt: 'إيصال',
  image: 'صورة',
  floorplan: 'مخطط طابقي',
  video: 'فيديو',

  // Properties, Addresses, Cities & Descriptions
  'Harborview Residences': 'مساكن هاربورفيو',
  'Oakridge Townhomes': 'تاون هاوس أوكريدج',
  'Mercer Commons': 'مجمع ميرسر كومنز',
  'Pacific Heights Villas': 'فلل باسيفيك هايتس',
  'Willow Creek Lofts': 'لوفت ويلو كريك',
  '420 Embarcadero West': '420 شارع إمباركاديرو الغربي',
  '1840 Cedar Avenue': '1840 شارع سيدار',
  '915 Mercer Street': '915 شارع ميرسر',
  '2450 Broadway Street': '2450 شارع برودواي',
  '710 NW Flanders Street': '710 شارع فلاندرز الشمالي الغربي',
  'San Francisco': 'سان فرانسيسكو',
  Seattle: 'سياتل',
  Portland: 'بورتلاند',
  'Modern limestone and anodized steel mid-rise with courtyard plaza and bay-facing balconies.':
    'مبنى حديث من الحجر الجيري والفولاذ المؤكسد متوسط الارتفاع مع ساحة فناء داخلية وشرفات مطلة على الخليج.',
  'Contemporary brick and cedar townhomes along a quiet tree-lined residential corridor.':
    'منازل تاون هاوس عصرية من الطوب وخشب الأرز على طول ممر سكني هادئ تصطف فيه الأشجار.',
  'Boutique mixed-use building featuring upper-level executive residences above neighborhood retail.':
    'مبنى بوتيكي متعدد الاستخدامات يضم وحدات سكنية تنفيذية في الطوابق العليا فوق متاجر محلية.',
  'Limestone and glass courtyard residences offering panoramic Golden Gate views and private terraces.':
    'مساكن فناء من الحجر الجيري والزجاج توفر إطلالات بانورامية على جسر البوابة الذهبية وشرفات خاصة.',
  'Boutique brick and heavy-timber loft residences in the Pearl District with private balconies.':
    'شقق لوفت بوتيكية من الطوب والأخشاب الثقيلة في حي اللؤلؤة مع شرفات خاصة.',

  // Unit Descriptions
  'Corner 2BR residence with white oak floors, marble kitchen island, and private balcony.':
    'وحدة زاوية بغرفتي نوم مع أرضيات بلوط أبيض، وجزيرة مطبخ رخامية، وشرفة خاصة.',
  'Sunlit 1BR residence overlooking landscaped courtyard with floor-to-ceiling glazing.':
    'وحدة مشمسة بغرفة نوم واحدة مطلة على الفناء المنسق مع واجهات زجاجية ممتدة من الأرض حتى السقف.',
  'Top-floor 2BR residence freshly painted and ready for immediate move-in.':
    'وحدة في الطابق العلوي بغرفتي نوم مطلية حديثاً وجاهزة للسكن الفوري.',
  'Garden-level 1BR undergoing scheduled HVAC heat-pump calibration.':
    'وحدة في الطابق الأرضي بغرفة نوم واحدة تخضع حالياً لمعايرة مجدولة لمضخة التكييف والتدفئة.',
  'Three-story end-unit townhome with private rooftop terrace and attached garage.':
    'تاون هاوس طرفي من ثلاثة طوابق مع شرفة سطح خاصة ومرآب سيارات ملحق.',
  'Modern cedar-accent townhome with dual home-office alcoves and glass balcony.':
    'تاون هاوس عصري بلمسات خشب الأرز مع ركنين للمكتب المنزلي وشرفة زجاجية.',
  'Two-bedroom townhome reserved pending final applicant lease countersignature.':
    'تاون هاوس بغرفتي نوم محجوز حالياً بانتظار التوقيع النهائي على العقد من المتقدم.',
  'Bright corner loft residence with acoustic triple-pane glazing.':
    'شقة لوفت زاوية مضيئة بنوافذ زجاجية ثلاثية عازلة للصوت.',
  'Efficient one-bedroom executive suite with walk-in closet.':
    'جناح تنفيذي عملي بغرفة نوم واحدة مع غرفة ملابس مستقلة.',
  'Garden-level residence opening onto a landscaped olive-tree courtyard with limestone patio.':
    'وحدة بمستوى الحديقة تفتح على فناء منسق بأشجار الزيتون وفناء من الحجر الجيري.',
  'Corner three-bedroom residence with wrap-around glass balcony and chef-grade kitchen.':
    'وحدة زاوية بثلاث غرف نوم مع شرفة زجاجية محيطة ومطبخ مجهز بمواصفات احترافية.',
  'Elevated terrace residence with floor-to-ceiling glazing and bay horizon views.':
    'وحدة بشرفة مرتفعة مع واجهات زجاجية من الأرض إلى السقف وإطلالات على أفق الخليج.',
  'Timber-beam one-bedroom loft with exposed brick wall and Juliet balcony.':
    'شقة لوفت بغرفة نوم واحدة وعوارض خشبية مع جدار من الطوب المكشوف وشرفة جولييت.',
  'Spacious two-bedroom corner loft with oversized industrial windows and walk-in pantry.':
    'شقة لوفت زاوية واسعة بغرفتي نوم مع نوافذ صناعية كبيرة ومخزن مطبخ مستقل.',
  'Top-floor timber loft featuring vaulted ceilings and covered sunset terrace.':
    'شقة لوفت خشبية في الطابق العلوي تتميز بأسقف مقببة وشرفة مغطاة بإطلالة غروب الشمس.',

  // Listing Media Titles
  'Open Living Room & Marble Island': 'غرفة المعيشة المفتوحة وجزيرة المطبخ الرخامية',
  'Primary Bedroom Suite': 'جناح غرفة النوم الرئيسية',
  'Living Area & City View': 'منطقة المعيشة وإطلالة المدينة',
  'Primary Bedroom Daylight': 'إضاءة طبيعية في غرفة النوم الرئيسية',
  'Oakridge Townhome Exterior': 'الواجهة الخارجية لتاون هاوس أوكريدج',
  'Main Living Floor': 'طابق المعيشة الرئيسي',
  'Bedroom Suite': 'جناح غرفة النوم',
  'Courtyard Villa Exterior': 'الواجهة الخارجية لفلل باسيفيك هايتس',
  'Pacific Heights Living Room': 'غرفة المعيشة في باسيفيك هايتس',
  'Terrace Suite Bedroom': 'غرفة نوم جناح الشرفة',
  'Pearl District Brick Loft Exterior': 'الواجهة الخارجية لشقق لوفت ويلو كريك',
  'Corner Timber Loft Living Area': 'منطقة المعيشة في شقة اللوفت الخشبية',
  'Vaulted Loft Bedroom Suite': 'جناح غرفة النوم ذات السقف المقبب',

  // Applicant Enquiry Notes
  'Relocating for product engineering role; zero pets, strong landlord references.':
    'ينتقل للعمل في هندسة المنتجات؛ بدون حيوانات أليفة، ولديه توصيات ممتازة من الملاك السابقين.',
  'Interested in 24-month lease term with EV charger access.':
    'مهتم بعقد إيجار لمدة 24 شهراً مع توفر شاحن للسيارات الكهربائية.',
  'Income & credit verification cleared; unit placed on Reserved hold.':
    'تم التحقق من الدخل والملاءة الائتمانية؛ وتم وضع الوحدة قيد الحجز.',

  // Lease Terms Summaries
  '12-month standard residential lease; water and trash included.':
    'عقد إيجار سكني قياسي لمدة 12 شهراً؛ يشمل المياه وخدمة النفايات.',
  '12-month residential lease with 1 assigned underground parking stall.':
    'عقد إيجار سكني لمدة 12 شهراً مع موقف سيارات مخصص تحت الأرض.',
  '12-month townhome lease; tenant responsible for electric & gas utilities.':
    'عقد إيجار تاون هاوس لمدة 12 شهراً؛ يتحمل المستأجر فواتير الكهرباء والغاز.',
  'Completed prior lease term at Mercer Commons Unit 3A.':
    'مدة عقد سابقة مكتملة في مجمع ميرسر كومنز - الوحدة 3A.',
  'Standard 12-month residential lease.': 'عقد إيجار سكني قياسي لمدة 12 شهراً.',

  // Documents
  'Harborview Unit 204 Executed Lease': 'عقد الإيجار الموقّع - هاربورفيو وحدة 204',
  'Olivia Grant Renters Insurance COI': 'وثيقة تأمين المستأجر - أوليفيا غرانت',
  'Harborview Unit 308 Move-In Inspection': 'تقرير معاينة الاستلام - هاربورفيو وحدة 308',
  'Oakridge TH-01 Townhome Lease Agreement': 'عقد إيجار تاون هاوس أوكريدج TH-01',

  // Invoices
  'October 2026 Monthly Rent — Unit 204': 'إيجار شهر أكتوبر 2026 — وحدة 204',
  'October 2026 Monthly Rent — Unit 308': 'إيجار شهر أكتوبر 2026 — وحدة 308',
  'October 2026 Monthly Rent — Unit TH-01': 'إيجار شهر أكتوبر 2026 — وحدة TH-01',
  'November 2026 Monthly Rent — Unit 204': 'إيجار شهر نوفمبر 2026 — وحدة 204',
  'November 2026 Monthly Rent — Unit 308': 'إيجار شهر نوفمبر 2026 — وحدة 308',
  'November 2026 Monthly Rent — Unit TH-01': 'إيجار شهر نوفمبر 2026 — وحدة TH-01',
  'December 2026 Monthly Rent — Unit 204': 'إيجار شهر ديسمبر 2026 — وحدة 204',
  'December 2026 Monthly Rent': 'إيجار شهر ديسمبر 2026',

  // Payment Notes
  'Cleared via bank ACH batch #104': 'تمت المقاصة عبر التحويل البنكي ACH دفعة #104',
  'Verified wire transfer receipt': 'تم التحقق من إيصال الحوالة البنكية',
  'Cleared on schedule': 'تمت التسوية في الموعد المحدد',
  'Partial payment check #4410 deposited; balance pending':
    'تم إيداع شيك سداد جزئي رقم #4410؛ والرصيد المتبقي قيد الانتظار',

  // Ledger Descriptions
  'Oct rent received — Harborview Unit 204': 'تحصيل إيجار أكتوبر — هاربورفيو وحدة 204',
  'Oct rent received — Harborview Unit 308': 'تحصيل إيجار أكتوبر — هاربورفيو وحدة 308',
  'Oct rent received — Oakridge TH-01': 'تحصيل إيجار أكتوبر — أوكريدج TH-01',
  'Nov rent received — Harborview Unit 204': 'تحصيل إيجار نوفمبر — هاربورفيو وحدة 204',
  'Nov partial rent — Harborview Unit 308': 'دفعة إيجار جزئية لنوفمبر — هاربورفيو وحدة 308',
  'Common corridor boiler valve replacement': 'استبدال صمام الغلاية في الممر المشترك',
  'Roof gutter & drainage seasonal service': 'صيانة موسمية لمزاريب السطح وتصريف المياه',

  // Maintenance Tickets (Issue Titles & Descriptions)
  'Kitchen island under-sink P-trap slow leak': 'تسرّب بطيء في أنبوب التصريف أسفل حوض المطبخ',
  'Noticed minor moisture pooling inside the sink cabinet after running the dishwasher cycle.':
    'تمت ملاحظة تجمّع بسيط للرطوبة داخل خزانة الحوض بعد تشغيل دورة غسالة الأطباق.',
  'Primary suite smart thermostat display unresponsive':
    'شاشة منظم الحرارة الذكي في الجناح الرئيسي لا تستجيب',
  'Thermostat screen went blank overnight; heating zone 2 is not responding to schedule.':
    'انطفأت شاشة منظم الحرارة خلال الليل؛ والمنطقة الحرارية رقم 2 لا تستجيب للجدول الزمني.',
  'Hallway recessed dimmer switch flickering': 'وميض متقطع في مفتاح الإضاءة الخافت بالممر',
  'LED dimmer switch near bedroom entry flickers intermittently at 50% brightness.':
    'مفتاح الإضاءة الخافت LED قرب مدخل غرفة النوم يومض بشكل متقطع عند سطوع 50%.',
  'Balcony sliding door weatherstripping replacement':
    'استبدال شريط العزل المطاطي لباب الشرفة المنزلق',
  'Replaced worn lower track seal prior to winter rain.':
    'تم استبدال مانع التسرب السفلي المتآكل قبل موسم أمطار الشتاء.',

  // Work Orders (Scope of Work & Completion Notes)
  'Inspect dishwasher drain line & replace brass P-trap compression gasket.':
    'فحص خط تصريف غسالة الأطباق واستبدال حشية الضغط النحاسية لأنبوب التصريف.',
  'Ordered OEM compression seal; scheduled final pressure test.':
    'تم طلب حشية الضغط الأصلية؛ ومجدول إجراء اختبار الضغط النهائي.',
  'Test 24V C-wire transformer and replace zone 2 thermostat if faulty.':
    'فحص محوّل الجهد 24 فولت واستبدال منظم الحرارة للمنطقة 2 إذا كان تالفاً.',
  'Install new EPDM weatherstripping along balcony slider track.':
    'تركيب شريط عزل جديد من مطاط EPDM على طول مجرى الباب المنزلق للشرفة.',
  'Installed heavy-duty EPDM seal and verified water-tight closure.':
    'تم تركيب عازل EPDM عالي التحمل والتأكد من إحكام الإغلاق ومنع التسرب.',

  // Ticket Status History Notes
  'Ticket submitted by tenant Olivia Grant.': 'تم تقديم تذكرة الصيانة من المستأجرة أوليفيا غرانت.',
  'Assigned Work Order WO-2026-088 to Apex Mechanical LLC.':
    'تم إسناد أمر العمل WO-2026-088 إلى شركة أبيكس الميكانيكية.',
  'On-site inspection completed; replacement gasket ordered.':
    'تمت المعاينة الميدانية في الموقع؛ وتم طلب حشية الاستبدال.',
  'Urgent HVAC report submitted by tenant Nina Rodriguez.':
    'تم تقديم بلاغ تكييف عاجل من المستأجرة نينا رودريغيز.',
  'Assigned Work Order WO-2026-089 to Carlos Mendez.':
    'تم إسناد أمر العمل WO-2026-089 إلى كارلوس مينديز.',
  'Electrical flickering logged by Liam Patel.':
    'تم تسجيل مشكلة الوميض الكهربائي بواسطة ليام باتيل.',
  'Seal replaced and tested.': 'تم استبدال العازل واختباره بنجاح.',

  // Notifications
  'Overdue Rent Invoice Flagged': 'تنبيه فاتورة إيجار متأخرة',
  'Invoice INV-2026-1103 ($4,400) for Oakridge TH-01 is past due.':
    'الفاتورة INV-2026-1103 بقيمة ($4,400) لوحدة أوكريدج TH-01 تجاوزت تاريخ الاستحقاق.',
  'Lease Expiring in 37 Days': 'عقد إيجار ينتهي خلال 37 يوماً',
  'Lease LSE-2026-0101 for Harborview Unit 204 ends on 2026-12-31.':
    'عقد الإيجار LSE-2026-0101 لوحدة هاربورفيو 204 ينتهي بتاريخ 2026-12-31.',
  'New Electrical Maintenance Ticket': 'تذكرة صيانة كهربائية جديدة',
  'Liam Patel submitted MNT-2026-043 for Unit 308.':
    'قدّم ليام باتيل التذكرة MNT-2026-043 للوحدة 308.',
  'December Rent Invoice Issued': 'إصدار فاتورة إيجار شهر ديسمبر',
  'Invoice INV-2026-1201 for $3,850 is due 2026-12-01.':
    'الفاتورة INV-2026-1201 بقيمة $3,850 تستحق في 2026-12-01.',
  'New Urgent Work Order Assigned': 'إسناد أمر عمل عاجل جديد',
  'WO-2026-089 assigned at Oakridge Townhomes TH-01.':
    'تم إسناد أمر العمل WO-2026-089 في تاون هاوس أوكريدج TH-01.',

  // Message Threads & Messages
  'Unit 204 Lease Renewal & Kitchen Sink Update': 'تجديد عقد الوحدة 204 وتحديث صيانة حوض المطبخ',
  'Oakridge TH-01 November Rent & Thermostat Dispatch':
    'إيجار نوفمبر لوحدة أوكريدج TH-01 وتكليف صيانة منظم الحرارة',
  'Hi David, checking when Carlos will return with the sink gasket, and also hoping to discuss renewing LSE-2026-0101 for another 12 months.':
    'مرحباً ديفيد، أستفسر عن موعد عودة كارلوس بقطعة غيار حوض المطبخ، وأرغب أيضاً في مناقشة تجديد العقد LSE-2026-0101 لمدة 12 شهراً إضافية.',
  'Hi Olivia! Carlos is scheduled for tomorrow morning at 9:30 AM. I will prepare a 12-month renewal addendum for your review this Friday.':
    'أهلاً أوليفيا! موعد كارلوس غداً صباحاً الساعة 9:30. سأقوم بتجهيز ملحق تجديد لمدة 12 شهراً لمراجعتك يوم الجمعة.',
  'Hi Nina, Carlos Mendez has been dispatched for the zone 2 thermostat tomorrow morning. Please also let us know once your November wire reference clears.':
    'مرحباً نينا، تم إسناد كارلوس مينديز لفحص منظم الحرارة في المنطقة 2 غداً صباحاً. يرجى إعلامنا فور تأكيد مرجع التحويل البنكي لإيجار نوفمبر.',
  'Thanks Sarah! Access code for the front entry has been left in the work order notes, and I am sending the wire transfer confirmation shortly.':
    'شكراً سارة! تم ترك رمز الدخول للباب الأمامي في ملاحظات أمر العمل، وسأرسل تأكيد الحوالة البنكية بعد قليل.',

  // Audit Events (Actions, Entity Types, Summaries)
  PORTFOLIO_INITIALIZED: 'تهيئة المحفظة وقاعدة البيانات',
  PAYMENT_RECORDED: 'تسجيل دفعة مالية',
  WORK_ORDER_ASSIGNED: 'إسناد أمر عمل',
  WORK_ORDER_UPDATED: 'تحديث أمر عمل',
  USER_LOGIN: 'تسجيل دخول مستخدم',
  USER_LOGOUT: 'تسجيل خروج مستخدم',
  ACCOUNT_ACTIVATED: 'تفعيل حساب مستخدم',
  PASSWORD_RESET_REQUESTED: 'طلب إعادة تعيين كلمة المرور',
  PASSWORD_RESET_COMPLETED: 'إتمام إعادة تعيين كلمة المرور',
  PROPERTY_CREATED: 'إنشاء عقار جديد',
  PROPERTY_UPDATED: 'تحديث بيانات عقار',
  UNIT_CREATED: 'إضافة وحدة جديدة',
  UNIT_UPDATED: 'تحديث بيانات وحدة',
  ENQUIRY_LOGGED: 'تسجيل طلب استئجار',
  PUBLIC_ENQUIRY_SUBMITTED: 'طلب استئجار من الزوار',
  ENQUIRY_STATUS_UPDATED: 'تحديث حالة طلب استئجار',
  ENQUIRY_CONVERTED_TO_LEASE: 'تحويل طلب استئجار إلى عقد',
  PROVISIONAL_RESERVATION_CREATED: 'إنشاء حجز مبدئي لوحدة',
  PROVISIONAL_RESERVATION_WARNING_SENT: 'إرسال تنبيه ٢٤ ساعة للحجز المبدئي',
  PROVISIONAL_RESERVATION_EXPIRED: 'انتهاء مهلة الحجز المبدئي',
  PROVISIONAL_RESERVATION_RELEASED: 'تحرير الوحدة بعد انتهاء الحجز',
  PROVISIONAL_RESERVATION_RELEASE_BLOCKED: 'تعليق تحرير الوحدة لوجود عقد/حجز مانع',
  PROVISIONAL_RESERVATION_CANCELLED: 'إلغاء الحجز المبدئي',
  PROVISIONAL_RESERVATION_CONVERTED: 'تحويل الحجز المبدئي إلى عقد',
  LEASE_CREATED: 'إنشاء عقد إيجار',
  LEASE_UPDATED: 'تحديث عقد إيجار',
  LEASE_STATUS_UPDATED: 'تحديث حالة عقد',
  LEASE_ACTIVATED: 'تفعيل عقد إيجار بعد اكتمال التوقيعات',
  LEASE_SIGNER_UPDATED: 'تحديث توقيع عقد',
  SIGNATURE_REMINDER_SENT: 'إرسال تذكير بالتوقيع',
  DOCUMENT_UPLOADED: 'رفع مستند',
  INVOICE_CREATED: 'إصدار فاتورة',
  LEDGER_ENTRY_CREATED: 'تسجيل قيد مالي',
  TICKET_CREATED: 'إنشاء تذكرة صيانة',
  TICKET_UPDATED: 'تحديث تذكرة صيانة',
  USER_CREATED: 'إنشاء مستخدم',
  USER_UPDATED: 'تحديث مستخدم',
  USER_INVITE_ISSUED: 'إصدار رابط دعوة لمستخدم',
  RESET_TOKEN_ISSUED: 'إصدار رمز إعادة تعيين',
  ROLE_UPDATED: 'تحديث وصف دور',

  User: 'مستخدم',
  Property: 'عقار',
  Unit: 'وحدة',
  LeaseSigner: 'موقّع عقد',
  Document: 'مستند',
  Invoice: 'فاتورة',
  PaymentTransaction: 'عملية دفع',
  LedgerEntry: 'قيد مالي',
  MaintenanceTicket: 'تذكرة صيانة',
  WorkOrder: 'أمر عمل',
  ApplicantEnquiry: 'طلب استئجار',
  MessageThread: 'سلسلة رسائل',
  Role: 'دور وظيفي',

  'Initialized PropRent DB relational schema with 20 operational tables.':
    'تمت تهيئة مخطط قاعدة بيانات بروب رينت العلائقية بـ 20 جدولاً تشغيلياً.',
  'Recorded partial check payment ($1,500) for INV-2026-1102.':
    'تم تسجيل دفعة شيك جزئية ($1,500) للفاتورة INV-2026-1102.',
  'Assigned WO-2026-089 (Urgent HVAC) to Carlos Mendez.':
    'تم إسناد أمر العمل WO-2026-089 (تكييف عاجل) إلى كارلوس مينديز.',
  'Approved applicant Sofia Alvarez for Oakridge TH-03.':
    'تمت الموافقة على المتقدمة صوفيا ألفاريز للوحدة أوكريدج TH-03.',

  // Companies & Specialties
  'PropRent Corp': 'مجموعة بروب رينت',
  'Hale Capital Holdings': 'هيل كابيتال القابضة',
  'Bennett Residential Trust': 'بينيت للاستثمار السكني',
  'PropRent Operations': 'عمليات بروب رينت',
  'Apex Mechanical LLC': 'شركة أبيكس الميكانيكية',
  'VoltWorks Services': 'شركة فولت ووركس للخدمات',
  'Portfolio Administration': 'إدارة المحفظة العقارية',
  'Urban Multifamily': 'المجمعات السكنية الحضرية',
  'Townhome Portfolios': 'محافظ التاون هاوس',
  'Senior Property Manager': 'مدير عقارات أول',
  'Regional Manager': 'مدير إقليمي',
  'HVAC & Plumbing': 'تكييف وسباكة',
  'Electrical & Appliances': 'كهرباء وأجهزة منزلية',

  // Common API errors
  'Invalid email or password.': 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
  'Account is suspended or inactive.': 'الحساب موقوف أو غير نشط.',
  'Account activation via invitation link is required before signing in.':
    'يجب تفعيل الحساب عبر رابط الدعوة قبل تسجيل الدخول.',
  'Email, invitation token, and password are required.':
    'البريد الإلكتروني ورمز الدعوة وكلمة المرور مطلوبة.',
  'Invalid or expired invitation token.': 'رمز الدعوة غير صالح أو منتهي الصلاحية.',
  'Invitation token has expired. Request a new invitation link from an administrator.':
    'انتهت صلاحية رمز الدعوة. اطلب رابط دعوة جديداً من المسؤول.',
  'An administrator-issued invitation token is required to activate this account.':
    'يلزم وجود رمز دعوة صادر عن المسؤول لتفعيل هذا الحساب.',
  'This account has already been activated. Please sign in with your password.':
    'تم تفعيل هذا الحساب مسبقاً. يرجى تسجيل الدخول بكلمة المرور.',
  'Email and password are required.': 'البريد الإلكتروني وكلمة المرور مطلوبان.',
  'Invalid or expired reset code.': 'رمز إعادة التعيين غير صالح أو منتهي الصلاحية.',
  'Reset code has expired. Request a new code from an administrator.':
    'انتهت صلاحية رمز إعادة التعيين. اطلب رمزاً جديداً من المسؤول.',
  'Password updated. You can now sign in.': 'تم تحديث كلمة المرور. يمكنك الآن تسجيل الدخول.',
  'If an activated account matches that email, administrators have been notified to issue a one-time password reset token.':
    'إذا كان هناك حساب مفعّل مطابق لهذا البريد، فسيتم إشعار المسؤولين لإصدار رمز إعادة تعيين لمرة واحدة.',
  'Convert an enquiry or reservation by creating a lease with enquiry_id.':
    'لا يمكن تغيير حالة الطلب إلى «تم التحويل» مباشرة؛ لتحويل الطلب أو الحجز إلى عقد، اضغط على زر «تحويل إلى عقد» لإنشاء عقد إيجار مرتبط بالطلب.',
  'Converted enquiries linked to a lease cannot change status directly.':
    'لا يمكن تغيير حالة الطلبات المحوّلة والمرتبطة بعقد إيجار مباشرة.',
  'Unit already has a blocking lease or active provisional reservation.':
    'هذه الوحدة لديها بالفعل عقد إيجار قائم أو حجز مبدئي نشط.',
  'Invalid enquiry ID.': 'معرّف طلب الاستئجار غير صالح.',
  'Invalid applicant enquiry status.': 'حالة طلب الاستئجار غير صالحة.',
  'Enquiry not found.': 'طلب الاستئجار غير موجود.',
  'Referenced enquiry was not found.': 'طلب الاستئجار المرجعي غير موجود.',
  'Referenced enquiry does not belong to the selected unit and property.':
    'طلب الاستئجار المرجعي لا ينتمي إلى الوحدة والعقار المحددين.',
  'Enquiry could not be converted due to a concurrent update.':
    'تعذّر تحويل طلب الاستئجار بسبب تحديث متزامن.',
  'Only the authorized signer may sign or decline their own signature record.':
    'يحق للموقّع المعني فقط توقيع أو رفض سجل التوقيع الخاص به.',
  'A completed signature cannot be declined.': 'لا يمكن رفض توقيع تم اعتماده مسبقاً.',
  'New leases cannot start as Active until all required lease signers sign independently. Use Draft or Pending Signature.':
    'لا يمكن أن يبدأ العقد الجديد بحالة «نشط» قبل توقيع جميع الأطراف بأنفسهم. اختر «مسودة» أو «بانتظار التوقيع».',
  'Lease cannot become Active until all required lease signers have independently signed.':
    'لا يمكن تفعيل العقد قبل توقيع جميع الأطراف المطلوبين بشكل مستقل.',
  'Valid unit_id is required.': 'يجب اختيار وحدة صالحة.',
  'Valid tenant_id is required.': 'يجب اختيار حساب مستأجر صالح.',
  'Invalid enquiry_id.': 'معرّف طلب الاستئجار غير صالح.',
  'Valid start_date and end_date (end_date after start_date) are required.':
    'يجب إدخال تاريخ بداية ونهاية صالحين (تاريخ النهاية بعد تاريخ البداية).',
  'Start and end dates must be valid YYYY-MM-DD dates with end_date after start_date.':
    'يجب أن يكون تاريخا البداية والنهاية صالحين وأن يكون تاريخ النهاية بعد البداية.',
  'Monthly rent must be a positive number.': 'يجب أن يكون الإيجار الشهري رقماً موجباً.',
  'Security deposit must be zero or positive.': 'يجب أن يكون مبلغ التأمين صفراً أو رقماً موجباً.',
  'Payment due day must be an integer between 1 and 31.': 'يجب أن يكون يوم استحقاق الدفع بين 1 و 31.',
  'Valid non-suspended tenant user is required.': 'يجب اختيار حساب مستأجر صالح وغير موقوف.',
  'Enquiry applicant email and name are required to create a tenant account automatically.':
    'يجب توفر اسم المتقدم وبريده الإلكتروني في الطلب لإنشاء حساب مستأجر تلقائياً.',
  'Invalid lease status.': 'حالة العقد غير صالحة.',
  'Lease not found.': 'العقد غير موجود.',
  'Parent lease not found.': 'العقد الرئيسي غير موجود.',
  'Invalid lease signer ID.': 'معرّف الموقّع غير صالح.',
  'Lease signer not found.': 'سجل الموقّع غير موجود.',
  'signed_status must be Signed or Declined.': 'يجب أن تكون حالة التوقيع «تم التوقيع» أو «مرفوض».',
  'Selected unit was not found.': 'الوحدة المحددة غير موجودة.',
  'Selected unit does not belong to the selected property.': 'الوحدة المحددة لا تتبع العقار المحدد.',
  'This property is not active and cannot accept immediate reservations.':
    'هذا العقار غير نشط حالياً ولا يقبل الحجز الفوري.',
  'This unit was just reserved by another applicant.': 'تم حجز هذه الوحدة للتو من قِبل متقدم آخر.',
  'Access denied.': 'غير مصرح لك بهذا الإجراء.',
  'Access denied to this unit.': 'غير مصرح لك بالوصول إلى هذه الوحدة.',
  'Access denied to this lease.': 'غير مصرح لك بالوصول إلى هذا العقد.',
  'Unit not found.': 'الوحدة غير موجودة.',
  'User not found.': 'المستخدم غير موجود.',
  'Valid role, email, and full name are required.': 'يجب إدخال الدور والبريد الإلكتروني والاسم الكامل.',
  'Selected role was not found.': 'الدور المحدد غير موجود.',
  'A user with this email already exists in PropRent DB.': 'يوجد مستخدم مسجل بهذا البريد الإلكتروني بالفعل.',
  'Invalid user status.': 'حالة المستخدم غير صالحة.',
  'Unactivated accounts cannot be marked Active until activated with an invitation token.':
    'لا يمكن تفعيل الحساب قبل تعيين كلمة المرور عبر رابط الدعوة.',
  'Already activated accounts cannot revert to Invited status.':
    'لا يمكن إعادة الحساب المفعّل إلى حالة «مدعو».',
  'User is already activated. Issue a password reset code instead.':
    'هذا الحساب مفعّل بالفعل. استخدم رمز إعادة تعيين كلمة المرور بدلاً من ذلك.',
  'Cannot issue an invitation for a suspended user.': 'لا يمكن إصدار رابط دعوة لمستخدم موقوف.',
  'Application public origin (APP_URL) is not configured for invitation links.':
    'رابط التطبيق العام غير مهيأ لإصدار روابط الدعوة.',
  'Password reset codes can only be issued for Active, password-activated accounts. Use an invitation link instead.':
    'لا يمكن إصدار رمز إعادة التعيين إلا للحسابات النشطة والمفعّلة بكلمة مرور. استخدم رابط الدعوة بدلاً من ذلك.',
};

const MONTHS_AR: Record<string, string> = {
  January: 'يناير',
  February: 'فبراير',
  March: 'مارس',
  April: 'أبريل',
  May: 'مايو',
  June: 'يونيو',
  July: 'يوليو',
  August: 'أغسطس',
  September: 'سبتمبر',
  October: 'أكتوبر',
  November: 'نوفمبر',
  December: 'ديسمبر',
};

function translateDynamicPatternAr(val: string): string | null {
  // "Harborview Residences · Unit 204"
  const propUnitMatch = val.match(/^(.+?)\s*·\s*Unit\s+(.+)$/);
  if (propUnitMatch) {
    const pName = VALUE_AR[propUnitMatch[1]] || propUnitMatch[1];
    return `${pName} · وحدة ${propUnitMatch[2]}`;
  }

  // "October 2026 Monthly Rent — Unit 204" or "December 2026 Monthly Rent"
  const rentMatch = val.match(/^([A-Za-z]+)\s+(\d{4})\s+Monthly Rent(?:\s+[—-]\s+Unit\s+(.+))?$/);
  if (rentMatch) {
    const monthAr = MONTHS_AR[rentMatch[1]] || rentMatch[1];
    const unitPart = rentMatch[3] ? ` — وحدة ${rentMatch[3]}` : '';
    return `إيجار شهر ${monthAr} ${rentMatch[2]}${unitPart}`;
  }

  // Ticket submitted by ...
  let m = val.match(/^Ticket submitted by (.+)\.$/);
  if (m) return `تم تقديم التذكرة بواسطة ${m[1]}.`;

  // Status updated by ...
  m = val.match(/^Status updated by (.+)\.$/);
  if (m) return `تم تحديث الحالة بواسطة ${m[1]}.`;

  // Assigned Work Order WO-... to ...
  m = val.match(/^Assigned Work Order (\S+) to (.+)\.$/);
  if (m) return `تم إسناد أمر العمل ${m[1]} إلى ${m[2]}.`;

  // Work Order WO-... updated to Status. Note
  m = val.match(/^Work Order (\S+) updated to ([^.]+)\.(?:\s*(.+))?$/);
  if (m) {
    const st = VALUE_AR[m[2]] || m[2];
    const extra = m[3] ? ` ${VALUE_AR[m[3]] || m[3]}` : '';
    return `تم تحديث أمر العمل ${m[1]} إلى ${st}.${extra}`;
  }

  // Notifications
  m = val.match(/^New Lease Prepared \((.+)\)$/);
  if (m) return `تم إعداد عقد إيجار جديد (${m[1]})`;

  m = val.match(/^A lease agreement for (\S+) to (\S+) is ready for your review and signature\.$/);
  if (m) return `عقد الإيجار للفترة من ${m[1]} إلى ${m[2]} جاهز للمراجعة والتوقيع.`;

  m = val.match(/^New Invoice Issued \((.+)\)$/);
  if (m) return `تم إصدار فاتورة جديدة (${m[1]})`;

  m = val.match(/^Invoice for (\$[\d,.]+) \((.+)\) is due on (\S+)\.$/);
  if (m) return `فاتورة بقيمة ${m[1]} (${VALUE_AR[m[2]] || m[2]}) مستحقة بتاريخ ${m[3]}.`;

  m = val.match(/^Payment Recorded \((.+)\)$/);
  if (m) return `تم تسجيل دفعة (${m[1]})`;

  m = val.match(/^A (.+?) payment of (\$[\d,.]+) \(Ref: (.+?)\) was recorded\. Invoice status: (.+)\.$/);
  if (m) {
    return `تم تسجيل دفعة (${VALUE_AR[m[1]] || m[1]}) بقيمة ${m[2]} (مرجع: ${m[3]}). حالة الفاتورة: ${VALUE_AR[m[4]] || m[4]}.`;
  }

  m = val.match(/^New Maintenance Ticket \((.+)\)$/);
  if (m) return `تذكرة صيانة جديدة (${m[1]})`;

  m = val.match(/^(.+?) at (.+?) · Unit (.+)\.$/);
  if (m) {
    return `${VALUE_AR[m[1]] || m[1]} في ${VALUE_AR[m[2]] || m[2]} · وحدة ${m[3]}.`;
  }

  m = val.match(/^Ticket (\S+) Updated$/);
  if (m) return `تم تحديث التذكرة ${m[1]}`;

  m = val.match(/^Status changed from (.+?) to (.+)\.$/);
  if (m) return `تغيّرت الحالة من ${VALUE_AR[m[1]] || m[1]} إلى ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^New Work Order Assigned \((.+)\)$/);
  if (m) return `تم إسناد أمر عمل جديد (${m[1]})`;

  m = val.match(/^Scheduled for (\S+): (.+)$/);
  if (m) return `مجدول بتاريخ ${m[1]}: ${VALUE_AR[m[2]] || m[2]}`;

  m = val.match(/^Maintenance Update \((.+)\)$/);
  if (m) return `تحديث الصيانة (${m[1]})`;

  m = val.match(/^Work Order (\S+) is now (.+)\.$/);
  if (m) return `أصبح أمر العمل ${m[1]} الآن بحالة: ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^New Message: (.+)$/);
  if (m) return `رسالة جديدة: ${VALUE_AR[m[1]] || m[1]}`;

  m = val.match(/^(.+?) started a conversation\.$/);
  if (m) return `بدأ ${m[1]} محادثة جديدة.`;

  if (val === 'Password Reset Requested') return 'طلب إعادة تعيين كلمة المرور';
  m = val.match(/^(.+?) \((.+?)\) submitted a password reset request\. Issue a one-time reset code from User Management\.$/);
  if (m) return `قدّم ${m[1]} (${m[2]}) طلب إعادة تعيين كلمة المرور. يرجى إصدار رمز لمرة واحدة من إدارة المستخدمين.`;

  // Audit summaries
  m = val.match(/^(.+?) \((.+?)\) signed in\.$/);
  if (m) return `قام ${m[1]} (${VALUE_AR[m[2]] || m[2]}) بتسجيل الدخول.`;

  m = val.match(/^(.+?) signed out\.$/);
  if (m) return `قام ${m[1]} بتسجيل الخروج.`;

  m = val.match(/^Activated account credentials for (\S+) \((.+?)\)\.$/);
  if (m) return `تم تفعيل بيانات الدخول للحساب ${m[1]} (${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^Submitted maintenance ticket (\S+): (.+)\.$/);
  if (m) return `تم تقديم تذكرة الصيانة ${m[1]}: ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^Updated ticket (\S+) \(([^,]+), ([^)]+)\)\.$/);
  if (m) return `تم تحديث التذكرة ${m[1]} (${VALUE_AR[m[2]] || m[2]}، ${VALUE_AR[m[3]] || m[3]}).`;

  m = val.match(/^Assigned (\S+) on ticket (\S+) to (.+)\.$/);
  if (m) return `تم إسناد ${m[1]} للتذكرة ${m[2]} إلى ${m[3]}.`;

  m = val.match(/^Updated Work Order (\S+) to (.+)\.$/);
  if (m) return `تم تحديث أمر العمل ${m[1]} إلى ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^Issued invoice (\S+) \(\$?([\d,.]+)\) for lease #(\d+)\.$/);
  if (m) return `تم إصدار الفاتورة ${m[1]} ($${m[2]}) للعقد #${m[3]}.`;

  m = val.match(/^Recorded (.+?) payment of (\$?[\d,.]+) for (\S+) \(Ref: (.+?)\)\.$/);
  if (m) return `تم تسجيل دفعة (${VALUE_AR[m[1]] || m[1]}) بقيمة ${m[2]} للفاتورة ${m[3]} (مرجع: ${m[4]}).`;

  m = val.match(/^Logged (Credit|Debit) ledger entry \(\$?([\d,.]+) · (.+?)\) for property #(\d+)\.$/);
  if (m) {
    return `تم تسجيل قيد ${VALUE_AR[m[1]] || m[1]} ($${m[2]} · ${VALUE_AR[m[3]] || m[3]}) للعقار #${m[4]}.`;
  }

  m = val.match(/^Created property (.+?) in (.+?), (.+?)\.$/);
  if (m) return `تم إنشاء العقار ${m[1]} في ${VALUE_AR[m[2]] || m[2]}، ${m[3]}.`;

  m = val.match(/^Updated property details for (.+)\.$/);
  if (m) return `تم تحديث بيانات العقار ${VALUE_AR[m[1]] || m[1]}.`;

  m = val.match(/^Added Unit (.+?) to property #(\d+)\.$/);
  if (m) return `تمت إضافة الوحدة ${m[1]} للعقار #${m[2]}.`;

  m = val.match(/^Updated Unit (.+?) \(Status: (.+)\)\.$/);
  if (m) return `تم تحديث الوحدة ${m[1]} (الحالة: ${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^Created lease (\S+) for tenant (.+)\.$/);
  if (m) return `تم إنشاء العقد ${m[1]} للمستأجر ${m[2]}.`;

  m = val.match(/^Updated lease (\S+) status to (.+)\.$/);
  if (m) return `تم تحديث حالة العقد ${m[1]} إلى ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^(.+?) marked lease #(\d+) signature as (.+)\.$/);
  if (m) return `حدّد ${m[1]} حالة التوقيع للعقد #${m[2]} كـ ${VALUE_AR[m[3]] || m[3]}.`;

  m = val.match(/^Lease (\S+) became Active after all (\d+) required signers signed independently\.$/);
  if (m) return `أصبح العقد ${m[1]} نشطاً بعد توقيع جميع الأطراف المطلوبين (${m[2]}) بشكل مستقل.`;

  m = val.match(/^Converted (provisional reservation|enquiry) #(\d+) into Lease (\S+)\.$/);
  if (m) {
    const kind = m[1] === 'provisional reservation' ? 'الحجز المبدئي' : 'طلب الاستئجار';
    return `تم تحويل ${kind} #${m[2]} إلى العقد ${m[3]}.`;
  }

  m = val.match(/^Uploaded document "(.+?)" \((.+?)\)\.$/);
  if (m) return `تم رفع المستند "${VALUE_AR[m[1]] || m[1]}" (${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^Logged applicant enquiry from (.+?) for unit #(\d+)\.$/);
  if (m) return `تم تسجيل طلب استئجار من ${m[1]} للوحدة #${m[2]}.`;

  m = val.match(/^Updated applicant enquiry \((.+?)\) status to (.+)\.$/);
  if (m) return `تم تحديث حالة طلب المتقدم (${m[1]}) إلى ${VALUE_AR[m[2]] || m[2]}.`;

  m = val.match(/^Created invited user account (.+?) \((.+?)\)\.$/);
  if (m) return `تم إنشاء حساب المستخدم المدعو ${m[1]} (${m[2]}).`;

  m = val.match(/^Created user account (.+?) \((.+?)\)\.$/);
  if (m) return `تم إنشاء حساب المستخدم ${m[1]} (${m[2]}).`;

  m = val.match(/^Issued 48-hour single-use activation link for (.+)\.$/);
  if (m) return `تم إصدار رابط تفعيل لمرة واحدة (صالح ٤٨ ساعة) للحساب ${m[1]}.`;

  m = val.match(/^A non-tenant user with email (.+?) already exists \((.+?)\)\.$/);
  if (m) return `يوجد مستخدم مسجل بهذا البريد (${m[1]}) بدور مختلف (${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^User account for (.+?) is suspended and cannot be assigned to a lease\.$/);
  if (m) return `حساب المستخدم (${m[1]}) موقوف حالياً ولا يمكن ربطه بعقد إيجار.`;

  m = val.match(/^Updated user (.+?) \((.+?)\)\.$/);
  if (m) return `تم تحديث المستخدم ${m[1]} (${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^Issued 1-hour password reset code for (.+)\.$/);
  if (m) return `تم إصدار رمز إعادة تعيين كلمة المرور لمدة ساعة للحساب ${m[1]}.`;

  m = val.match(/^Password reset requested for (.+)\.$/);
  if (m) return `تم طلب إعادة تعيين كلمة المرور للحساب ${m[1]}.`;

  m = val.match(/^Password reset completed via one-time token for (.+)\.$/);
  if (m) return `تم إتمام إعادة تعيين كلمة المرور للحساب ${m[1]}.`;

  m = val.match(/^Updated description for role (.+)\.$/);
  if (m) return `تم تحديث وصف الدور ${VALUE_AR[m[1]] || m[1]}.`;

  m = val.match(/^New Public Rental Enquiry \((.+)\)$/);
  if (m) return `طلب استئجار عام جديد (${VALUE_AR[m[1]] || m[1]})`;

  m = val.match(/^New Rental Enquiry \((.+)\)$/);
  if (m) return `طلب استئجار جديد (${VALUE_AR[m[1]] || m[1]})`;

  m = val.match(/^24-Hour Enquiry Follow-Up Required \((.+)\)$/);
  if (m) return `متابعة مطلوبة لطلب استئجار مرّ عليه ٢٤ ساعة (${VALUE_AR[m[1]] || m[1]})`;

  m = val.match(/^(.+?) enquired about (.+?) Unit (.+)\.$/);
  if (m) return `أرسل ${m[1]} استفساراً حول ${VALUE_AR[m[2]] || m[2]} الوحدة ${m[3]}.`;

  m = val.match(/^Applicant (.+?) has been waiting over 24 hours for a review on (.+?) Unit (.+)\.$/);
  if (m) return `ينتظر المتقدم ${m[1]} منذ أكثر من ٢٤ ساعة لمراجعة طلبه على ${VALUE_AR[m[2]] || m[2]} الوحدة ${m[3]}.`;

  m = val.match(/^Public visitor (.+?) submitted rental enquiry for (.+?) Unit (.+)\.$/);
  if (m) return `أرسل الزائر ${m[1]} طلب استئجار لـ ${VALUE_AR[m[2]] || m[2]} الوحدة ${m[3]}.`;

  m = val.match(/^Dispatched new-enquiry notification for enquiry #(\d+) \((.+?), (.+?) Unit (.+)\)\.$/);
  if (m) return `تم إرسال إشعار طلب الاستئجار الجديد #${m[1]} (${m[2]}، ${VALUE_AR[m[3]] || m[3]} الوحدة ${m[4]}).`;

  m = val.match(/^Created 24-hour follow-up reminder for enquiry #(\d+) \((.+?), (.+?) Unit (.+)\)\.$/);
  if (m) return `تم إنشاء تذكير متابعة بعد ٢٤ ساعة للطلب #${m[1]} (${m[2]}، ${VALUE_AR[m[3]] || m[3]} الوحدة ${m[4]}).`;

  // Reservation & Lease conversion dynamic errors
  m = val.match(/^Unit (.+?) is currently (.+?) and cannot (accept a new lease|be reserved)\.$/);
  if (m) {
    const actionAr = m[3] === 'be reserved' ? 'حجزها' : 'إنشاء عقد إيجار جديد عليها';
    return `الوحدة ${m[1]} حالتها الحالية «${VALUE_AR[m[2]] || m[2]}» ولا يمكن ${actionAr}.`;
  }

  m = val.match(/^Unit (.+?) has an active or pending lease and cannot be reserved\.$/);
  if (m) return `الوحدة ${m[1]} مرتبطة بعقد إيجار نشط أو بانتظار التوقيع ولا يمكن حجزها.`;

  m = val.match(/^Unit (.+?) already has an active provisional reservation\.$/);
  if (m) return `الوحدة ${m[1]} محجوزة بالفعل بحجز مبدئي نشط.`;

  m = val.match(/^Unit (.+?) already has a (.+?) lease \((.+?)\)\.$/);
  if (m) return `الوحدة ${m[1]} لديها بالفعل عقد إيجار بحالة «${VALUE_AR[m[2]] || m[2]}» (${m[3]}).`;

  m = val.match(/^Unit (.+?) has another conflicting active reservation\.$/);
  if (m) return `الوحدة ${m[1]} لديها حجز نشط آخر متعارض.`;

  m = val.match(/^Unit (.+?) has an active provisional reservation \(#(\d+)\)\. Convert that reservation via enquiry_id or cancel\/expire it first\.$/);
  if (m) return `الوحدة ${m[1]} عليها حجز مبدئي نشط (#${m[2]}). قم بتحويله إلى عقد من صفحة الطلبات أو ألغِه أولاً.`;

  m = val.match(/^Provisional reservation #(\d+) is no longer active and cannot be converted\.$/);
  if (m) return `لم يعد الحجز المبدئي #${m[1]} نشطاً ولا يمكن تحويله إلى عقد.`;

  m = val.match(/^Enquiry #(\d+) has already been marked (.+)\.$/);
  if (m) return `تم تحديد حالة الطلب #${m[1]} مسبقاً كـ «${VALUE_AR[m[2]] || m[2]}».`;

  m = val.match(/^Cannot activate lease (\S+): unit already has active lease (\S+)\.$/);
  if (m) return `تعذّر تفعيل العقد ${m[1]}: الوحدة لديها عقد نشط آخر (${m[2]}).`;

  m = val.match(/^Unit already has another active lease \((.+?)\)\.$/);
  if (m) return `الوحدة لديها بالفعل عقد إيجار نشط آخر (${m[1]}).`;

  m = val.match(/^Unit already has a (.+?) lease \((.+?)\)\.$/);
  if (m) return `الوحدة لديها بالفعل عقد بحالة «${VALUE_AR[m[1]] || m[1]}» (${m[2]}).`;

  m = val.match(/^Signatures can only be recorded while lease (\S+) is Pending Signature \(current status: (.+)\)\.$/);
  if (m) return `يمكن تسجيل التوقيع فقط عندما يكون العقد ${m[1]} في حالة «بانتظار التوقيع» (الحالة الحالية: ${VALUE_AR[m[2]] || m[2]}).`;

  m = val.match(/^Signature reminders can only be sent for Pending Signature leases \(current status: (.+)\)\.$/);
  if (m) return `يمكن إرسال تذكيرات التوقيع فقط للعقود التي بحالة «بانتظار التوقيع» (الحالة الحالية: ${VALUE_AR[m[1]] || m[1]}).`;

  return null;
}

interface LanguageContextValue {
  lang: Language;
  dir: 'ltr' | 'rtl';
  setLang: (l: Language) => void;
  toggleLang: () => void;
  t: (key: string) => string;
  trValue: (val: string | null | undefined) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  dir: 'ltr',
  setLang: () => {},
  toggleLang: () => {},
  t: (k) => k,
  trValue: (v) => v || '',
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'ar' || saved === 'en') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'en';
  });

  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  const setLang = (next: Language) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  };

  useEffect(() => {
    document.documentElement.dir = dir;
    document.documentElement.lang = lang;
    document.title =
      lang === 'ar'
        ? 'بروب رينت — منصة إدارة العقارات والإيجارات'
        : 'PropRent — Property Rental Management Platform';
  }, [dir, lang]);

  const toggleLang = () => setLang(lang === 'en' ? 'ar' : 'en');

  const t = (key: string): string => {
    const entry = TRANSLATIONS[key];
    if (!entry) return key;
    return entry[lang] || entry.en;
  };

  const trValue = (val: string | null | undefined): string => {
    if (!val) return '';
    if (lang === 'en') return val;
    const direct = VALUE_AR[val];
    if (direct) return direct;
    const trimmed = val.trim();
    if (VALUE_AR[trimmed]) return VALUE_AR[trimmed];
    return translateDynamicPatternAr(trimmed) || val;
  };

  return (
    <LanguageContext.Provider value={{ lang, dir, setLang, toggleLang, t, trValue }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useI18n() {
  return useContext(LanguageContext);
}