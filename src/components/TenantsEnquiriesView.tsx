import React, { useEffect, useState } from 'react';
import { ArrowLeft, FileText, Mail, Phone, Plus, Search, UserPlus } from 'lucide-react';
import { apiRequest, formatCurrency, formatDate } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type { ApplicantEnquiryItem, AuthUser, StaffLookupUser, UnitItem } from '../types.ts';
import { InviteLinkModal, type InviteResult } from './AdministrationView.tsx';
import { StatusText } from './StatusText.tsx';

interface TenantsEnquiriesViewProps {
  user: AuthUser;
}

export function TenantsEnquiriesView({ user: _user }: TenantsEnquiriesViewProps) {
  const { lang, t, trValue } = useI18n();
  const [tab, setTab] = useState<'tenants' | 'enquiries'>('tenants');
  const [tenants, setTenants] = useState<any[]>([]);
  const [tenantLookups, setTenantLookups] = useState<StaffLookupUser[]>([]);
  const [enquiries, setEnquiries] = useState<ApplicantEnquiryItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [search, setSearch] = useState('');
  const [enquiryStatusFilter, setEnquiryStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [selectedTenantId, setSelectedTenantId] = useState<number | null>(null);
  const [tenantDetail, setTenantDetail] = useState<any>(null);
  const [showEnquiryModal, setShowEnquiryModal] = useState(false);
  const [convertingEnquiry, setConvertingEnquiry] = useState<ApplicantEnquiryItem | null>(null);
  const [createdInvite, setCreatedInvite] = useState<InviteResult | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [tRes, eRes, uRes, sRes] = await Promise.all([
        apiRequest<{ tenants: any[] }>('/tenants'),
        apiRequest<{ enquiries: ApplicantEnquiryItem[] }>('/enquiries'),
        apiRequest<{ units: UnitItem[] }>('/units'),
        apiRequest<{ users: StaffLookupUser[] }>('/lookups/staff'),
      ]);
      setTenants(tRes.tenants || []);
      setEnquiries(eRes.enquiries || []);
      setUnits(uRes.units || []);
      setTenantLookups((sRes.users || []).filter((s) => s.role_name === 'Tenant'));
    } catch (err: any) {
      setError(err?.message || 'Failed to load tenant & enquiry data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (selectedTenantId) {
      apiRequest(`/tenants/${selectedTenantId}`)
        .then((res) => setTenantDetail(res))
        .catch((err) => setError(err?.message || 'Unable to load tenant details.'));
    } else {
      setTenantDetail(null);
    }
  }, [selectedTenantId]);

  const updateEnquiryStatus = async (id: number, status: string) => {
    setError(null);
    setInfoMessage(null);
    try {
      await apiRequest(`/enquiries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update enquiry status.');
    }
  };

  if (selectedTenantId && tenantDetail) {
    const tn = tenantDetail.tenant;
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setSelectedTenantId(null)}
            className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold text-slate-900">{tn.full_name}</h1>
              <StatusText status={tn.status} />
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-3 mt-0.5">
              <span className="inline-flex items-center gap-1" dir="ltr">
                <Mail className="w-3.5 h-3.5" /> {tn.email}
              </span>
              {tn.phone && (
                <span className="inline-flex items-center gap-1" dir="ltr">
                  <Phone className="w-3.5 h-3.5" /> {tn.phone}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {t('leasesTab')} ({tenantDetail.leases.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {tenantDetail.leases.map((l: any) => (
                <div key={l.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {trValue(l.property_name)} · {l.unit_number}
                    </p>
                    <p className="text-xs font-mono text-slate-500 tabular-nums">
                      {l.lease_number} · {l.start_date} — {l.end_date}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCurrency(l.monthly_rent)}
                    </p>
                    <StatusText status={l.status} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {t('invoicesTab')} ({tenantDetail.invoices.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {tenantDetail.invoices.map((inv: any) => (
                <div key={inv.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{trValue(inv.description)}</p>
                    <p className="text-xs font-mono text-slate-500 tabular-nums">
                      {inv.invoice_number} · {formatDate(inv.due_date)}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCurrency(inv.amount)}
                    </p>
                    <StatusText status={inv.status} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('ticketsTab')} ({tenantDetail.tickets.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {tenantDetail.tickets.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">{t('noData')}</p>
            ) : (
              tenantDetail.tickets.map((mt: any) => (
                <div key={mt.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{trValue(mt.title)}</p>
                    <p className="text-xs text-slate-500 font-mono">
                      {mt.ticket_number} · {trValue(mt.category)} · {trValue(mt.priority)}
                    </p>
                  </div>
                  <StatusText status={mt.status} />
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  const filteredTenants = tenants.filter((tItem) => {
    const q = search.toLowerCase();
    return (
      !q ||
      tItem.full_name.toLowerCase().includes(q) ||
      tItem.email.toLowerCase().includes(q) ||
      (tItem.active_unit_label || '').toLowerCase().includes(q) ||
      trValue(tItem.active_unit_label).toLowerCase().includes(q)
    );
  });

  const filteredEnquiries = enquiries.filter((e) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      e.applicant_name.toLowerCase().includes(q) ||
      e.applicant_email.toLowerCase().includes(q) ||
      (e.property_name || '').toLowerCase().includes(q) ||
      trValue(e.property_name).toLowerCase().includes(q) ||
      trValue(e.notes).toLowerCase().includes(q);
    const matchesStatus = enquiryStatusFilter === 'All' || e.status === enquiryStatusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('tenantsTitle')}</h1>
          <p className="text-sm text-slate-500">{t('tenantsSub')}</p>
        </div>
        <button
          onClick={() => setShowEnquiryModal(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {t('logEnquiry')}
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            onClick={() => setTab('tenants')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'tenants'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('tenantDirectoryTab')} ({tenants.length})
          </button>
          <button
            onClick={() => setTab('enquiries')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'enquiries'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('enquiriesTab')} ({enquiries.length})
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
          {tab === 'enquiries' && (
            <select
              value={enquiryStatusFilter}
              onChange={(e) => setEnquiryStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="All">{t('allStatuses')}</option>
              <option value="New">{trValue('New')}</option>
              <option value="Under Review">{trValue('Under Review')}</option>
              <option value="Approved">{trValue('Approved')}</option>
              <option value="Rejected">{trValue('Rejected')}</option>
              <option value="Converted">{trValue('Converted')}</option>
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}
      {infoMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md text-sm text-emerald-800">{infoMessage}</div>
      )}

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'tenants' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'اسم المستأجر' : 'Tenant Name'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'بيانات التواصل' : 'Contact'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الوحدة النشطة' : 'Active Assignment'}</th>
                  <th className="py-2.5 px-4 text-end">{t('leasesTab')}</th>
                  <th className="py-2.5 px-4 text-end">{t('balanceDue')}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredTenants.map((tn) => (
                  <tr
                    key={tn.id}
                    onClick={() => setSelectedTenantId(tn.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-medium text-slate-900">{tn.full_name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div dir="ltr" className="text-start">{tn.email}</div>
                      <div className="text-slate-400" dir="ltr">{tn.phone}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {trValue(tn.active_unit_label) || '—'}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums">
                      {tn.lease_count}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums font-semibold text-slate-900">
                      {formatCurrency(tn.balance_due)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={tn.status} />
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
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المتقدم' : 'Applicant'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'تاريخ الانتقال' : 'Move-In'}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الدخل الشهري' : 'Monthly Income'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'القرار' : 'Decision'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEnquiries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{e.applicant_name}</div>
                      <div className="text-xs text-slate-500" dir="ltr">{e.applicant_email}</div>
                      {e.applicant_phone && (
                        <div className="text-xs text-slate-400" dir="ltr">{e.applicant_phone}</div>
                      )}
                      {e.notes && (
                        <div className="text-xs text-slate-500 mt-0.5 max-w-xs truncate">
                          {trValue(e.notes)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {trValue(e.property_name)} · {e.unit_number}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(e.desired_move_in)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-slate-900">
                      {Number(e.monthly_income) > 0 ? formatCurrency(e.monthly_income) : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={e.status} />
                    </td>
                    <td className="py-3 px-4 text-end">
                      {e.status === 'Converted' ? (
                        <span className="text-xs font-medium text-emerald-700">
                          {lang === 'ar' ? 'تم التحويل لعقد' : 'Converted to Lease'}
                        </span>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-2">
                          <select
                            value={e.status}
                            onChange={(ev) => updateEnquiryStatus(e.id, ev.target.value)}
                            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                          >
                            <option value="New">{trValue('New')}</option>
                            <option value="Under Review">{trValue('Under Review')}</option>
                            <option value="Approved">{trValue('Approved')}</option>
                            <option value="Rejected">{trValue('Rejected')}</option>
                          </select>
                          {e.status !== 'Rejected' && (
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setInfoMessage(null);
                                setConvertingEnquiry(e);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded whitespace-nowrap"
                            >
                              <FileText className="w-3 h-3" />
                              {lang === 'ar' ? 'تحويل إلى عقد' : 'Convert to Lease'}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showEnquiryModal && (
        <NewEnquiryModal
          units={units}
          onClose={() => setShowEnquiryModal(false)}
          onSaved={() => {
            setShowEnquiryModal(false);
            loadData();
          }}
        />
      )}

      {convertingEnquiry && (
        <ConvertEnquiryToLeaseModal
          enquiry={convertingEnquiry}
          units={units}
          tenants={tenantLookups}
          onClose={() => setConvertingEnquiry(null)}
          onConverted={(res) => {
            setConvertingEnquiry(null);
            if (res.invite) {
              setCreatedInvite(res.invite);
            }
            setInfoMessage(
              lang === 'ar'
                ? res.tenant_created
                  ? `تم إنشاء حساب مستأجر تلقائياً وتحويل الطلب إلى عقد إيجار (${res.lease_number}) بحالة «بانتظار التوقيع». شارك رابط الدعوة مع المستأجر ليتمكن من التفعيل والتوقيع.`
                  : `تم تحويل الطلب إلى عقد إيجار (${res.lease_number}) بحالة «بانتظار التوقيع». يمكنك متابعة التوقيعات من قسم العقود والمستندات.`
                : res.tenant_created
                  ? `Automatically created a Tenant user account and converted enquiry into Lease ${res.lease_number} (Pending Signature). Share the activation link so they can sign.`
                  : `Enquiry converted into Lease ${res.lease_number} (Pending Signature). Track signatures in Leases & Documents.`
            );
            loadData();
          }}
        />
      )}

      {createdInvite && (
        <InviteLinkModal invite={createdInvite} onClose={() => setCreatedInvite(null)} />
      )}
    </div>
  );
}

function NewEnquiryModal({
  units,
  onClose,
  onSaved,
}: {
  units: UnitItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [unitId, setUnitId] = useState(units[0] ? String(units[0].id) : '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [moveIn, setMoveIn] = useState('2026-12-15');
  const [income, setIncome] = useState('12000');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          unit_id: Number(unitId),
          applicant_name: name,
          applicant_email: email,
          applicant_phone: phone,
          desired_move_in: moveIn,
          monthly_income: Number(income),
          notes,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to log enquiry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <div className="flex items-center gap-2 text-blue-700 mb-1">
          <UserPlus className="w-4 h-4" />
          <span className="text-xs font-medium">
            {lang === 'ar' ? 'متقدم محتمل' : 'Prospective Resident'}
          </span>
        </div>
        <h3 className="text-lg font-semibold text-slate-900">{t('logEnquiry')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الوحدة *' : 'Unit *'}
            </label>
            <select
              required
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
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
              {lang === 'ar' ? 'اسم المتقدم *' : 'Applicant Name *'}
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('email')} *
              </label>
              <input
                type="email"
                dir="ltr"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('phone')}</label>
              <input
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'تاريخ الانتقال المطلوب *' : 'Desired Move-In *'}
              </label>
              <input
                type="date"
                required
                value={moveIn}
                onChange={(e) => setMoveIn(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الدخل الشهري ($)' : 'Monthly Income ($)'}
              </label>
              <input
                type="number"
                value={income}
                onChange={(e) => setIncome(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'ملاحظات الفحص' : 'Screening Notes'}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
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
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ConvertEnquiryToLeaseModal({
  enquiry,
  units,
  tenants,
  onClose,
  onConverted,
}: {
  enquiry: ApplicantEnquiryItem;
  units: UnitItem[];
  tenants: StaffLookupUser[];
  onClose: () => void;
  onConverted: (res: {
    lease_number: string;
    tenant_created?: boolean;
    invite?: InviteResult | null;
  }) => void;
}) {
  const { lang, t, trValue } = useI18n();
  const matchedTenant = tenants.find(
    (tn) => tn.email.trim().toLowerCase() === enquiry.applicant_email.trim().toLowerCase()
  );
  const unitInfo = units.find((u) => u.id === enquiry.unit_id);
  const defaultRent = String(unitInfo?.monthly_rent || enquiry.monthly_rent || 3000);
  const defaultStart = enquiry.desired_move_in || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const defaultEnd = (() => {
    const d = new Date(`${defaultStart}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '2027-11-30';
    d.setUTCFullYear(d.getUTCFullYear() + 1);
    return d.toISOString().slice(0, 10);
  })();

  const [tenantMode, setTenantMode] = useState<'auto' | 'existing'>(matchedTenant ? 'existing' : 'auto');
  const [tenantId, setTenantId] = useState(
    matchedTenant ? String(matchedTenant.id) : tenants[0] ? String(tenants[0].id) : ''
  );
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [monthlyRent, setMonthlyRent] = useState(defaultRent);
  const [securityDeposit, setSecurityDeposit] = useState(defaultRent);
  const [status, setStatus] = useState<'Pending Signature' | 'Draft'>('Pending Signature');
  const [terms, setTerms] = useState(
    lang === 'ar' ? 'عقد إيجار سكني قياسي لمدة 12 شهراً.' : 'Standard 12-month residential lease.'
  );
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tenantMode === 'existing' && !tenantId) {
      setErr(
        lang === 'ar'
          ? 'اختر حساب مستأجر مسجل أو اختر الإنشاء التلقائي للمتقدم.'
          : 'Select a registered Tenant account or choose auto-create for the applicant.'
      );
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const created = await apiRequest<{
        id: number;
        lease_number: string;
        tenant_created?: boolean;
        invite?: InviteResult | null;
      }>('/leases', {
        method: 'POST',
        body: JSON.stringify({
          unit_id: enquiry.unit_id,
          ...(tenantMode === 'existing' ? { tenant_id: Number(tenantId) } : { auto_create_tenant: true }),
          enquiry_id: enquiry.id,
          start_date: startDate,
          end_date: endDate,
          monthly_rent: Number(monthlyRent),
          security_deposit: Number(securityDeposit),
          status,
          terms_summary: terms,
        }),
      });
      onConverted(created);
    } catch (error: any) {
      setErr(error?.message || 'Failed to convert enquiry to lease.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'تحويل الطلب إلى عقد إيجار' : 'Convert Enquiry to Lease'}
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          {enquiry.applicant_name} · {trValue(enquiry.property_name)} ·{' '}
          {lang === 'ar' ? `وحدة ${enquiry.unit_number}` : `Unit ${enquiry.unit_number}`}
        </p>

        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}

        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'حساب المستأجر *' : 'Tenant Account *'}
            </label>
            {!matchedTenant && (
              <div className="flex gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => setTenantMode('auto')}
                  className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded border transition-colors ${
                    tenantMode === 'auto'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {lang === 'ar' ? 'إنشاء حساب تلقائياً للمتقدم' : 'Auto-create Tenant User'}
                </button>
                {tenants.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTenantMode('existing')}
                    className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded border transition-colors ${
                      tenantMode === 'existing'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {lang === 'ar' ? 'اختيار مستأجر مسجل' : 'Choose Existing Tenant'}
                  </button>
                )}
              </div>
            )}

            {tenantMode === 'auto' ? (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900 space-y-1">
                <p className="font-semibold">
                  {lang === 'ar'
                    ? 'سيتم إنشاء حساب مستأجر تلقائياً عند التحويل:'
                    : 'A Tenant user account will be created automatically:'}
                </p>
                <p>
                  {enquiry.applicant_name} · <span dir="ltr" className="font-mono">{enquiry.applicant_email}</span>
                </p>
                <p className="text-[11px] text-blue-700">
                  {lang === 'ar'
                    ? 'سيظهر لك رابط ورمز الدعوة فوراً لإرساله للمستأجر عبر واتساب حتى يفعّل حسابه ويوقّع العقد بنفسه.'
                    : 'You will immediately receive an invitation link and token to share via WhatsApp so they can activate and sign.'}
                </p>
              </div>
            ) : (
              <select
                required
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {tenants.length === 0 && (
                  <option value="">
                    {lang === 'ar' ? 'لا يوجد مستأجرون متاحون' : 'No tenants available'}
                  </option>
                )}
                {tenants.map((tn) => (
                  <option key={tn.id} value={tn.id}>
                    {tn.full_name} ({tn.email})
                  </option>
                ))}
              </select>
            )}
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
                min={1}
                value={monthlyRent}
                onChange={(e) => setMonthlyRent(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('securityDeposit')} ($) *
              </label>
              <input
                type="number"
                required
                min={0}
                value={securityDeposit}
                onChange={(e) => setSecurityDeposit(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الحالة الأولية' : 'Initial Status'}
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'Pending Signature' | 'Draft')}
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
              {saving ? t('saving') : lang === 'ar' ? 'إنشاء العقد وتحويل الطلب' : 'Create Lease & Convert'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
