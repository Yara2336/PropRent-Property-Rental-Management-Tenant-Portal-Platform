import React, { useEffect, useState } from 'react';
import { ArrowLeft, Bell, Check, FileText, Plus, Search, Upload, X } from 'lucide-react';
import { apiRequest, formatCurrency, formatDate } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type {
  AuthUser,
  DocumentItem,
  InvoiceItem,
  LeaseItem,
  LeaseSignerItem,
  StaffLookupUser,
  UnitItem,
} from '../types.ts';
import { StatusText } from './StatusText.tsx';

interface LeasesDocumentsViewProps {
  user: AuthUser;
}

export function LeasesDocumentsView({ user }: LeasesDocumentsViewProps) {
  const { lang, t, trValue } = useI18n();
  const [tab, setTab] = useState<'leases' | 'documents'>('leases');
  const [leases, setLeases] = useState<LeaseItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [tenants, setTenants] = useState<StaffLookupUser[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [sendingReminder, setSendingReminder] = useState(false);

  const [selectedLeaseId, setSelectedLeaseId] = useState<number | null>(null);
  const [leaseDetail, setLeaseDetail] = useState<{
    lease: LeaseItem;
    signers: LeaseSignerItem[];
    documents: DocumentItem[];
    invoices: InvoiceItem[];
  } | null>(null);

  const [showCreateLease, setShowCreateLease] = useState(false);
  const [showUploadDoc, setShowUploadDoc] = useState(false);

  const canManageLeases =
    user.role_name === 'Admin' ||
    user.role_name === 'Property Owner' ||
    user.role_name === 'Property Manager';

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [lRes, dRes] = await Promise.all([
        apiRequest<{ leases: LeaseItem[] }>('/leases'),
        apiRequest<{ documents: DocumentItem[] }>('/documents'),
      ]);
      setLeases(lRes.leases || []);
      setDocuments(dRes.documents || []);

      if (canManageLeases) {
        const [uRes, sRes] = await Promise.all([
          apiRequest<{ units: UnitItem[] }>('/units'),
          apiRequest<{ users: StaffLookupUser[] }>('/lookups/staff'),
        ]);
        setUnits(uRes.units || []);
        setTenants((sRes.users || []).filter((s) => s.role_name === 'Tenant'));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load leases and documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const refreshLeaseDetail = async (id: number) => {
    const res = await apiRequest(`/leases/${id}`);
    setLeaseDetail(res);
  };

  useEffect(() => {
    if (selectedLeaseId) {
      refreshLeaseDetail(selectedLeaseId).catch((err) =>
        setError(err?.message || 'Unable to load lease details.')
      );
    } else {
      setLeaseDetail(null);
    }
  }, [selectedLeaseId]);

  const handleSignerAction = async (signerId: number, signedStatus: 'Signed' | 'Declined') => {
    setError(null);
    setInfoMessage(null);
    try {
      await apiRequest(`/lease-signers/${signerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ signed_status: signedStatus }),
      });
      if (selectedLeaseId) await refreshLeaseDetail(selectedLeaseId);
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update signature.');
    }
  };

  const handleSendSignerReminders = async (leaseId: number) => {
    setSendingReminder(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; reminded_count: number }>(`/leases/${leaseId}/remind-signers`, {
        method: 'POST',
      });
      setInfoMessage(
        lang === 'ar'
          ? `تم إرسال تذكير التوقيع إلى ${res.reminded_count} طرف/أطراف بانتظار التوقيع.`
          : `Signature reminder sent to ${res.reminded_count} pending signer(s).`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to send signature reminders.');
    } finally {
      setSendingReminder(false);
    }
  };

  const handleLeaseStatusChange = async (leaseId: number, status: string) => {
    setError(null);
    setInfoMessage(null);
    try {
      await apiRequest(`/leases/${leaseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshLeaseDetail(leaseId);
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update lease status.');
    }
  };

  if (selectedLeaseId && leaseDetail) {
    const l = leaseDetail.lease;
    const hasPendingSigners = leaseDetail.signers.some((s) => s.signed_status === 'Pending');
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setSelectedLeaseId(null);
                setError(null);
                setInfoMessage(null);
              }}
              className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900 font-mono">{l.lease_number}</h1>
                <StatusText status={l.status} />
              </div>
              <p className="text-xs text-slate-500">
                {trValue(l.property_name)} · {l.unit_number} · {l.tenant_name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {canManageLeases && (
              <select
                value={l.status}
                onChange={(e) => handleLeaseStatusChange(l.id, e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="Draft">{trValue('Draft')}</option>
                <option value="Pending Signature">{trValue('Pending Signature')}</option>
                <option value="Active">{trValue('Active')}</option>
                <option value="Expiring Soon">{trValue('Expiring Soon')}</option>
                <option value="Expired">{trValue('Expired')}</option>
                <option value="Terminated">{trValue('Terminated')}</option>
              </select>
            )}
            <button
              onClick={() => setShowUploadDoc(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
            >
              <Upload className="w-3.5 h-3.5" />
              {t('uploadDocument')}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
            {trValue(error)}
          </div>
        )}
        {infoMessage && (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-md text-sm text-blue-700">
            {trValue(infoMessage)}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('monthlyRent')}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(l.monthly_rent)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('securityDeposit')}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(l.security_deposit)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{lang === 'ar' ? 'بداية العقد' : 'Lease Start'}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatDate(l.start_date)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{lang === 'ar' ? 'نهاية العقد' : 'Lease End'}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatDate(l.end_date)}
            </p>
          </div>
        </div>

        {l.terms_summary && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 text-sm text-slate-700">
            <span className="text-xs font-medium text-slate-500 block mb-1">
              {lang === 'ar' ? 'ملخص الشروط' : 'Terms Summary'}
            </span>
            {trValue(l.terms_summary)}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{t('leaseSigners')}</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {lang === 'ar'
                    ? 'يجب على كل طرف التوقيع بنفسه من حسابه الشخصي.'
                    : 'Each signer must sign independently from their own account.'}
                </p>
              </div>
              {canManageLeases && l.status === 'Pending Signature' && hasPendingSigners && (
                <button
                  type="button"
                  disabled={sendingReminder}
                  onClick={() => handleSendSignerReminders(l.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md shrink-0 disabled:opacity-50"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {sendingReminder
                    ? lang === 'ar'
                      ? 'جارٍ الإرسال...'
                      : 'Sending...'
                    : lang === 'ar'
                      ? 'تذكير بالتوقيع'
                      : 'Send Reminder'}
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {leaseDetail.signers.map((s) => {
                const isOwnSigner =
                  s.user_id !== null
                    ? s.user_id === user.id
                    : s.signer_email.trim().toLowerCase() === user.email.trim().toLowerCase();
                const canSign =
                  l.status === 'Pending Signature' &&
                  s.signed_status === 'Pending' &&
                  isOwnSigner;
                return (
                  <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {s.signer_name} ·{' '}
                        <span className="text-xs text-slate-500">{trValue(s.signer_role)}</span>
                      </p>
                      <p className="text-xs text-slate-500" dir="ltr">
                        {s.signer_email}
                        {s.signed_at ? ` · ${formatDate(s.signed_at)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusText status={s.signed_status} />
                      {canSign ? (
                        <>
                          <button
                            onClick={() => handleSignerAction(s.id, 'Signed')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded"
                            title={lang === 'ar' ? 'توقيع العقد' : 'Sign Lease'}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'توقيع' : 'Sign'}</span>
                          </button>
                          <button
                            onClick={() => handleSignerAction(s.id, 'Declined')}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium rounded border border-red-200"
                            title={lang === 'ar' ? 'رفض' : 'Decline'}
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'رفض' : 'Decline'}</span>
                          </button>
                        </>
                      ) : (
                        s.signed_status === 'Pending' &&
                        l.status === 'Pending Signature' && (
                          <span className="text-[11px] text-slate-400">
                            {lang === 'ar' ? 'بانتظار توقيعه الشخصي' : 'Awaiting their own signature'}
                          </span>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {t('leaseDocuments')} ({leaseDetail.documents.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {leaseDetail.documents.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">{t('noData')}</p>
              ) : (
                leaseDetail.documents.map((d) => (
                  <div key={d.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{trValue(d.title)}</p>
                      <p className="text-xs text-slate-500">
                        {trValue(d.category)} · {d.file_size} · {d.uploaded_by_name}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-400 shrink-0">
                      {formatDate(d.created_at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('leaseBillingSchedule')} ({leaseDetail.invoices.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">#</th>
                  <th className="py-2.5 px-4">{t('description')}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'تاريخ الاستحقاق' : 'Due Date'}</th>
                  <th className="py-2.5 px-4 text-end">{t('amount')}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'المدفوع' : 'Paid'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {leaseDetail.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900">
                      {inv.invoice_number}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{trValue(inv.description)}</td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(inv.due_date)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs tabular-nums">
                      {formatCurrency(inv.amount)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs tabular-nums text-emerald-700">
                      {formatCurrency(inv.paid_amount)}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={inv.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {showUploadDoc && (
          <UploadDocModal
            leaseId={l.id}
            onClose={() => setShowUploadDoc(false)}
            onSaved={async () => {
              setShowUploadDoc(false);
              await refreshLeaseDetail(l.id);
              loadData();
            }}
          />
        )}
      </div>
    );
  }

  const filteredLeases = leases.filter((l) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      l.lease_number.toLowerCase().includes(q) ||
      (l.tenant_name || '').toLowerCase().includes(q) ||
      (l.property_name || '').toLowerCase().includes(q) ||
      trValue(l.property_name).toLowerCase().includes(q) ||
      trValue(l.terms_summary).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || l.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const filteredDocs = documents.filter((d) => {
    const q = search.toLowerCase();
    return (
      !q ||
      d.title.toLowerCase().includes(q) ||
      trValue(d.title).toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q) ||
      trValue(d.category).toLowerCase().includes(q) ||
      (d.lease_number || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('leasesTitle')}</h1>
          <p className="text-sm text-slate-500">{t('leasesSub')}</p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => setShowUploadDoc(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
          >
            <Upload className="w-3.5 h-3.5" />
            {t('uploadDocument')}
          </button>
          {canManageLeases && (
            <button
              onClick={() => setShowCreateLease(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
            >
              <Plus className="w-4 h-4" />
              {t('newLease')}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            onClick={() => setTab('leases')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'leases'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('leasesTab')} ({leases.length})
          </button>
          <button
            onClick={() => setTab('documents')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'documents'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('documentsTab')} ({documents.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('search')}
              className="w-full ps-9 pe-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
            />
          </div>
          {tab === 'leases' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="All">{t('allStatuses')}</option>
              <option value="Active">{trValue('Active')}</option>
              <option value="Pending Signature">{trValue('Pending Signature')}</option>
              <option value="Expiring Soon">{trValue('Expiring Soon')}</option>
              <option value="Expired">{trValue('Expired')}</option>
              <option value="Terminated">{trValue('Terminated')}</option>
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'leases' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'رقم العقد' : 'Lease #'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المستأجر' : 'Tenant'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الفترة' : 'Start — End'}</th>
                  <th className="py-2.5 px-4 text-end">{t('monthlyRent')}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLeases.map((l) => (
                  <tr
                    key={l.id}
                    onClick={() => setSelectedLeaseId(l.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700">
                      {l.lease_number}
                    </td>
                    <td className="py-3 px-4 text-slate-800">
                      {trValue(l.property_name)} · {l.unit_number}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{l.tenant_name}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(l.start_date)} — {formatDate(l.end_date)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs font-medium tabular-nums text-slate-900">
                      {formatCurrency(l.monthly_rent)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={l.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'عنوان المستند' : 'Document Title'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'التصنيف' : 'Category'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقد المرتبط' : 'Linked Lease'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'رُفع بواسطة' : 'Uploaded By'}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الحجم' : 'Size'}</th>
                  <th className="py-2.5 px-4 text-end">{t('date')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredDocs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{trValue(d.title)}</span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{trValue(d.category)}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      {d.lease_number || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{d.uploaded_by_name}</td>
                    <td className="py-3 px-4 text-end font-mono text-xs text-slate-500">
                      {d.file_size}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-slate-500">
                      {formatDate(d.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreateLease && (
        <CreateLeaseModal
          units={units}
          tenants={tenants}
          onClose={() => setShowCreateLease(false)}
          onSaved={() => {
            setShowCreateLease(false);
            loadData();
          }}
        />
      )}

      {showUploadDoc && (
        <UploadDocModal
          leases={leases}
          onClose={() => setShowUploadDoc(false)}
          onSaved={() => {
            setShowUploadDoc(false);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function CreateLeaseModal({
  units,
  tenants,
  onClose,
  onSaved,
}: {
  units: UnitItem[];
  tenants: StaffLookupUser[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [unitId, setUnitId] = useState(units[0] ? String(units[0].id) : '');
  const [tenantId, setTenantId] = useState(tenants[0] ? String(tenants[0].id) : '');
  const [startDate, setStartDate] = useState('2026-12-01');
  const [endDate, setEndDate] = useState('2027-11-30');
  const [monthlyRent, setMonthlyRent] = useState(
    units[0] ? String(units[0].monthly_rent) : '3000'
  );
  const [status, setStatus] = useState('Pending Signature');
  const [terms, setTerms] = useState(
    lang === 'ar' ? 'عقد إيجار سكني قياسي لمدة 12 شهراً.' : 'Standard 12-month residential lease.'
  );
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/leases', {
        method: 'POST',
        body: JSON.stringify({
          unit_id: Number(unitId),
          tenant_id: Number(tenantId),
          start_date: startDate,
          end_date: endDate,
          monthly_rent: Number(monthlyRent),
          security_deposit: Number(monthlyRent),
          status,
          terms_summary: terms,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to create lease.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">{t('newLease')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الوحدة *' : 'Unit *'}
            </label>
            <select
              required
              value={unitId}
              onChange={(e) => {
                setUnitId(e.target.value);
                const found = units.find((u) => String(u.id) === e.target.value);
                if (found) setMonthlyRent(String(found.monthly_rent));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {trValue(u.property_name)} · {u.unit_number} ({trValue(u.status)} · {formatCurrency(u.monthly_rent)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'المستأجر *' : 'Tenant *'}
            </label>
            <select
              required
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {tenants.map((tn) => (
                <option key={tn.id} value={tn.id}>
                  {tn.full_name} ({tn.email})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'تاريخ البداية *' : 'Start Date *'}
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'تاريخ النهاية *' : 'End Date *'}
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('monthlyRent')} ($) *
              </label>
              <input
                type="number"
                required
                value={monthlyRent}
                onChange={(e) => setMonthlyRent(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الحالة الأولية' : 'Initial Status'}
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Pending Signature">{trValue('Pending Signature')}</option>
                <option value="Draft">{trValue('Draft')}</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {lang === 'ar'
                  ? 'يصبح العقد نشطاً تلقائياً فقط بعد توقيع كل طرف بنفسه.'
                  : 'Lease activates automatically only after all signers sign independently.'}
              </p>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'ملخص الشروط' : 'Terms Summary'}
            </label>
            <textarea
              rows={2}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
            >
              {saving ? t('saving') : t('newLease')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UploadDocModal({
  leaseId,
  leases,
  onClose,
  onSaved,
}: {
  leaseId?: number;
  leases?: LeaseItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Lease Agreement');
  const [selectedLeaseId, setSelectedLeaseId] = useState(
    leaseId ? String(leaseId) : leases?.[0] ? String(leases[0].id) : ''
  );
  const [fileUrl, setFileUrl] = useState('/documents/lease-addendum.pdf');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/documents', {
        method: 'POST',
        body: JSON.stringify({
          title,
          category,
          file_url: fileUrl,
          lease_id: selectedLeaseId ? Number(selectedLeaseId) : null,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to upload document.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">{t('uploadDocument')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'عنوان المستند *' : 'Document Title *'}
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'ar' ? 'مثال: وثيقة تأمين 2026' : 'e.g. 2026 Renters Insurance Policy'}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'التصنيف' : 'Category'}
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="Lease Agreement">{trValue('Lease Agreement')}</option>
              <option value="ID Verification">{trValue('ID Verification')}</option>
              <option value="Insurance">{trValue('Insurance')}</option>
              <option value="Inspection Report">{trValue('Inspection Report')}</option>
              <option value="Addendum">{trValue('Addendum')}</option>
              <option value="Receipt">{trValue('Receipt')}</option>
            </select>
          </div>
          {!leaseId && leases && leases.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'العقد المرتبط' : 'Related Lease'}
              </label>
              <select
                value={selectedLeaseId}
                onChange={(e) => setSelectedLeaseId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">{lang === 'ar' ? 'لا يوجد (مستند شخصي)' : 'None (Profile Document)'}</option>
                {leases.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lease_number} — {trValue(l.property_name)} {l.unit_number}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'مسار / رابط المستند *' : 'Document Path / URL *'}
            </label>
            <input
              required
              dir="ltr"
              value={fileUrl}
              onChange={(e) => setFileUrl(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
