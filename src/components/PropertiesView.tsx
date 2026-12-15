import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Edit3,
  ImagePlus,
  MapPin,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatCurrency } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type {
  ApplicantEnquiryItem,
  AuthUser,
  LeaseItem,
  ListingMediaItem,
  PropertyItem,
  StaffLookupUser,
  UnitItem,
} from '../types.ts';
import { SafeImage, StatusText } from './StatusText.tsx';

interface PropertiesViewProps {
  user: AuthUser;
  initialPropertyId?: number | null;
  onSelectPropertyId?: (propertyId: number | null) => void;
}

export function PropertiesView({
  user,
  initialPropertyId = null,
  onSelectPropertyId,
}: PropertiesViewProps) {
  const { lang, t, trValue } = useI18n();
  const [tab, setTab] = useState<'properties' | 'units'>('properties');
  const [properties, setProperties] = useState<PropertyItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [staff, setStaff] = useState<StaffLookupUser[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Detail state
  const [selectedPropertyId, setSelectedPropertyId] = useState<number | null>(
    initialPropertyId ?? null
  );
  const [propertyDetail, setPropertyDetail] = useState<{
    property: PropertyItem;
    units: UnitItem[];
    ledgerSummary: { total_credits: number; total_debits: number } | null;
  } | null>(null);

  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
  const [unitDetail, setUnitDetail] = useState<{
    unit: UnitItem;
    media: ListingMediaItem[];
    leases: LeaseItem[];
    enquiries: ApplicantEnquiryItem[];
  } | null>(null);

  // Modals
  const [showPropertyModal, setShowPropertyModal] = useState(false);
  const [editingProperty, setEditingProperty] = useState<PropertyItem | null>(null);
  const [showUnitModal, setShowUnitModal] = useState(false);
  const [editingUnit, setEditingUnit] = useState<UnitItem | null>(null);
  const [showMediaModal, setShowMediaModal] = useState(false);

  const canCreateProperty = user.role_name === 'Admin' || user.role_name === 'Property Owner';
  const canManageUnits =
    user.role_name === 'Admin' ||
    user.role_name === 'Property Owner' ||
    user.role_name === 'Property Manager';

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, uRes] = await Promise.all([
        apiRequest<{ properties: PropertyItem[] }>('/properties'),
        apiRequest<{ units: UnitItem[] }>('/units'),
      ]);
      setProperties(pRes.properties || []);
      setUnits(uRes.units || []);

      if (canManageUnits) {
        const sRes = await apiRequest<{ users: StaffLookupUser[] }>('/lookups/staff');
        setStaff(sRes.users || []);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load properties.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    setSelectedPropertyId(initialPropertyId ?? null);
    setSelectedUnitId(null);
  }, [initialPropertyId]);

  useEffect(() => {
    if (selectedPropertyId) {
      apiRequest(`/properties/${selectedPropertyId}`)
        .then((res) => setPropertyDetail(res))
        .catch((err) => setError(err?.message || 'Unable to load property details.'));
    } else {
      setPropertyDetail(null);
    }
  }, [selectedPropertyId]);

  useEffect(() => {
    if (selectedUnitId) {
      apiRequest(`/units/${selectedUnitId}`)
        .then((res) => setUnitDetail(res))
        .catch((err) => setError(err?.message || 'Unable to load unit details.'));
    } else {
      setUnitDetail(null);
    }
  }, [selectedUnitId]);

  // UNIT DETAIL VIEW
  if (selectedUnitId && unitDetail) {
    const u = unitDetail.unit;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedUnitId(null)}
              className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
              aria-label={lang === 'ar' ? 'رجوع' : 'Back'}
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900">
                  {trValue(u.property_name)} · {lang === 'ar' ? `وحدة ${u.unit_number}` : `Unit ${u.unit_number}`}
                </h1>
                <StatusText status={u.status} />
              </div>
              <p className="text-xs text-slate-500">
                {trValue(u.address_line1)}، {trValue(u.city)}، {u.state} ·{' '}
                {lang === 'ar'
                  ? `${u.bedrooms} غرف / ${u.bathrooms} حمام`
                  : `${u.bedrooms} BD / ${u.bathrooms} BA`}{' '}
                ·{' '}
                <span className="font-mono tabular-nums">
                  {u.sqft} {lang === 'ar' ? 'قدم²' : 'sqft'}
                </span>
              </p>
            </div>
          </div>
          {canManageUnits && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowMediaModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {t('addMedia')}
              </button>
              <button
                onClick={() => {
                  setEditingUnit(u);
                  setShowUnitModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {t('editUnit')}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('monthlyRent')}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(u.monthly_rent)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('securityDeposit')}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(u.deposit_amount)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('dimensions')}</span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {u.sqft} {lang === 'ar' ? 'قدم²' : 'sqft'}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">{t('unitStatus')}</span>
            <div className="mt-2">
              <StatusText status={u.status} />
            </div>
          </div>
        </div>

        {u.description && (
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900">{t('description')}</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">{trValue(u.description)}</p>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t('listingMediaGallery')}</h2>
            </div>
          </div>

          {unitDetail.media.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
              {t('noData')}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {unitDetail.media.map((m) => (
                <div key={m.id} className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <SafeImage
                    src={m.url}
                    alt={trValue(m.title)}
                    className="w-full h-44 object-cover"
                    fallbackTitle={trValue(m.title)}
                  />
                  <div className="p-3 bg-white flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">{trValue(m.title)}</p>
                      <p className="text-xs text-slate-500">
                        {trValue(m.media_type)}{' '}
                        {m.is_primary ? (lang === 'ar' ? '· رئيسية' : '· Primary') : ''}
                      </p>
                    </div>
                    {canManageUnits && (
                      <button
                        onClick={async () => {
                          await apiRequest(`/media/${m.id}`, { method: 'DELETE' });
                          const updated = await apiRequest(`/units/${selectedUnitId}`);
                          setUnitDetail(updated);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                        title={lang === 'ar' ? 'حذف الوسائط' : 'Remove media'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {unitDetail.leases.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">{t('leasesTab')}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">#</th>
                    <th className="py-2.5 px-4">{lang === 'ar' ? 'المستأجر' : 'Tenant'}</th>
                    <th className="py-2.5 px-4">{lang === 'ar' ? 'المدة' : 'Term'}</th>
                    <th className="py-2.5 px-4 text-end">{t('monthlyRent')}</th>
                    <th className="py-2.5 px-4">{t('status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {unitDetail.leases.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900">
                        {l.lease_number}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{l.tenant_name}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums">
                        {l.start_date} — {l.end_date}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs tabular-nums">
                        {formatCurrency(l.monthly_rent)}
                      </td>
                      <td className="py-2.5 px-4">
                        <StatusText status={l.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {showMediaModal && (
          <AddMediaModal
            unitId={u.id}
            onClose={() => setShowMediaModal(false)}
            onSaved={async () => {
              setShowMediaModal(false);
              const updated = await apiRequest(`/units/${u.id}`);
              setUnitDetail(updated);
            }}
          />
        )}

        {showUnitModal && editingUnit && (
          <UnitFormModal
            propertyId={u.property_id}
            unit={editingUnit}
            onClose={() => {
              setShowUnitModal(false);
              setEditingUnit(null);
            }}
            onSaved={async () => {
              setShowUnitModal(false);
              setEditingUnit(null);
              const updated = await apiRequest(`/units/${u.id}`);
              setUnitDetail(updated);
              loadAll();
            }}
          />
        )}
      </div>
    );
  }

  // PROPERTY DETAIL VIEW
  if (selectedPropertyId && propertyDetail) {
    const p = propertyDetail.property;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setSelectedPropertyId(null);
                onSelectPropertyId?.(null);
              }}
              className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
              aria-label={lang === 'ar' ? 'العودة إلى العقارات' : 'Back to properties'}
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900">{trValue(p.name)}</h1>
                <StatusText status={p.status} />
              </div>
              <p className="text-xs text-slate-500">
                {trValue(p.address_line1)}، {trValue(p.city)}، {p.state} {p.postal_code} ·{' '}
                {trValue(p.property_type)}
              </p>
            </div>
          </div>
          {canManageUnits && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setEditingProperty(p);
                  setShowPropertyModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {t('editProperty')}
              </button>
              <button
                onClick={() => {
                  setEditingUnit(null);
                  setShowUnitModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('addUnit')}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <SafeImage
              src={p.cover_image_url}
              alt={trValue(p.name)}
              className="w-full h-52 object-cover"
              fallbackTitle={trValue(p.name)}
            />
          </div>
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{t('description')}</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                {p.description ? trValue(p.description) : '—'}
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <span className="text-slate-500 block">{t('propertyOwner')}</span>
                <span className="font-medium text-slate-900">{p.owner_name}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{t('propertyManager')}</span>
                <span className="font-medium text-slate-900">{p.manager_name || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{t('ledgerCredits')}</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {propertyDetail.ledgerSummary
                    ? formatCurrency(propertyDetail.ledgerSummary.total_credits)
                    : '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{t('ledgerExpenses')}</span>
                <span className="font-mono font-semibold text-red-700 tabular-nums">
                  {propertyDetail.ledgerSummary
                    ? formatCurrency(propertyDetail.ledgerSummary.total_debits)
                    : '—'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('allUnitsTab')} ({propertyDetail.units.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الوحدة' : 'Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المواصفات' : 'Layout'}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'المساحة' : 'Sq Ft'}</th>
                  <th className="py-2.5 px-4 text-end">{t('monthlyRent')}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                  <th className="py-2.5 px-4 text-end">{t('action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {propertyDetail.units.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUnitId(u.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {u.unit_number}
                    </td>
                    <td className="py-3 px-4 text-slate-700 text-xs">
                      {lang === 'ar'
                        ? `${u.bedrooms} غرف / ${u.bathrooms} حمام · طابق ${u.floor}`
                        : `${u.bedrooms} BD / ${u.bathrooms} BA · Floor ${u.floor}`}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-slate-600">
                      {u.sqft}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums font-medium text-slate-900">
                      {formatCurrency(u.monthly_rent)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={u.status} />
                    </td>
                    <td className="py-3 px-4 text-end">
                      <span className="text-xs font-medium text-blue-600 hover:underline">
                        {lang === 'ar' ? 'عرض الوحدة' : 'Open Unit'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {showPropertyModal && editingProperty && (
          <PropertyFormModal
            user={user}
            staff={staff}
            property={editingProperty}
            onClose={() => {
              setShowPropertyModal(false);
              setEditingProperty(null);
            }}
            onSaved={async () => {
              setShowPropertyModal(false);
              setEditingProperty(null);
              const updated = await apiRequest(`/properties/${p.id}`);
              setPropertyDetail(updated);
              loadAll();
            }}
          />
        )}

        {showUnitModal && (
          <UnitFormModal
            propertyId={p.id}
            unit={editingUnit}
            onClose={() => {
              setShowUnitModal(false);
              setEditingUnit(null);
            }}
            onSaved={async () => {
              setShowUnitModal(false);
              setEditingUnit(null);
              const updated = await apiRequest(`/properties/${p.id}`);
              setPropertyDetail(updated);
              loadAll();
            }}
          />
        )}
      </div>
    );
  }

  // MAIN PROPERTIES & UNITS DIRECTORY
  const filteredProperties = properties.filter((p) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      p.name.toLowerCase().includes(q) ||
      trValue(p.name).toLowerCase().includes(q) ||
      p.city.toLowerCase().includes(q) ||
      trValue(p.city).toLowerCase().includes(q) ||
      p.address_line1.toLowerCase().includes(q) ||
      trValue(p.address_line1).toLowerCase().includes(q) ||
      trValue(p.description).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const filteredUnits = units.filter((u) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      u.unit_number.toLowerCase().includes(q) ||
      (u.property_name || '').toLowerCase().includes(q) ||
      trValue(u.property_name).toLowerCase().includes(q) ||
      trValue(u.description).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || u.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('propertiesTitle')}</h1>
          <p className="text-sm text-slate-500">{t('propertiesSub')}</p>
        </div>
        {canCreateProperty && (
          <button
            onClick={() => {
              setEditingProperty(null);
              setShowPropertyModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('newProperty')}
          </button>
        )}
      </div>

      {/* Tabs + Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            onClick={() => {
              setTab('properties');
              setStatusFilter('All');
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'properties'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('propertiesTab')} ({properties.length})
          </button>
          <button
            onClick={() => {
              setTab('units');
              setStatusFilter('All');
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'units'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('allUnitsTab')} ({units.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'properties' ? t('searchProperties') : t('searchUnits')}
              className="w-full ps-9 pe-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
          >
            <option value="All">{t('allStatuses')}</option>
            {tab === 'properties' ? (
              <>
                <option value="Active">{trValue('Active')}</option>
                <option value="Under Renovation">{trValue('Under Renovation')}</option>
                <option value="Inactive">{trValue('Inactive')}</option>
              </>
            ) : (
              <>
                <option value="Occupied">{trValue('Occupied')}</option>
                <option value="Vacant">{trValue('Vacant')}</option>
                <option value="Reserved">{trValue('Reserved')}</option>
                <option value="Maintenance">{trValue('Maintenance')}</option>
              </>
            )}
          </select>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : tab === 'properties' ? (
        filteredProperties.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
            {t('noData')}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredProperties.map((p) => (
              <div
                key={p.id}
                onClick={() => {
                  setSelectedPropertyId(p.id);
                  onSelectPropertyId?.(p.id);
                }}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden hover:border-blue-400 transition-colors cursor-pointer flex flex-col"
              >
                <SafeImage
                  src={p.cover_image_url}
                  alt={trValue(p.name)}
                  className="w-full h-44 object-cover"
                  fallbackTitle={trValue(p.name)}
                />
                <div className="p-4 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-slate-900">{trValue(p.name)}</h3>
                      <StatusText status={p.status} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      {trValue(p.address_line1)}، {trValue(p.city)}، {p.state}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                    <span className="font-mono tabular-nums">
                      {p.occupied_units ?? 0}/{p.actual_unit_count ?? p.total_units_count}{' '}
                      {lang === 'ar' ? 'مؤجرة' : 'occupied'}
                    </span>
                    <span>{trValue(p.property_type)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار' : 'Property'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الوحدة' : 'Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المواصفات' : 'Specs'}</th>
                  <th className="py-2.5 px-4 text-end">{t('monthlyRent')}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المستأجر' : 'Tenant'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredUnits.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUnitId(u.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-medium text-slate-900">{trValue(u.property_name)}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700">
                      {u.unit_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {lang === 'ar'
                        ? `${u.bedrooms} غرف / ${u.bathrooms} حمام`
                        : `${u.bedrooms} BD / ${u.bathrooms} BA`}{' '}
                      ·{' '}
                      <span className="font-mono tabular-nums">
                        {u.sqft} {lang === 'ar' ? 'قدم²' : 'sqft'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs font-medium tabular-nums text-slate-900">
                      {formatCurrency(u.monthly_rent)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {u.current_tenant_name || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={u.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showPropertyModal && (
        <PropertyFormModal
          user={user}
          staff={staff}
          property={editingProperty}
          onClose={() => {
            setShowPropertyModal(false);
            setEditingProperty(null);
          }}
          onSaved={() => {
            setShowPropertyModal(false);
            setEditingProperty(null);
            loadAll();
          }}
        />
      )}
    </div>
  );
}

function PropertyFormModal({
  user,
  staff,
  property,
  onClose,
  onSaved,
}: {
  user: AuthUser;
  staff: StaffLookupUser[];
  property: PropertyItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [name, setName] = useState(property?.name ?? '');
  const [address, setAddress] = useState(property?.address_line1 ?? '');
  const [city, setCity] = useState(property?.city ?? '');
  const [state, setState] = useState(property?.state ?? '');
  const [postalCode, setPostalCode] = useState(property?.postal_code ?? '');
  const [propertyType, setPropertyType] = useState(property?.property_type ?? 'Multifamily');
  const [ownerId, setOwnerId] = useState<string>(String(property?.owner_id ?? user.id));
  const [managerId, setManagerId] = useState<string>(property?.manager_id ? String(property.manager_id) : '');
  const [status, setStatus] = useState(property?.status ?? 'Active');
  const [yearBuilt, setYearBuilt] = useState(property?.year_built ? String(property.year_built) : '');
  const [description, setDescription] = useState(property?.description ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const owners = staff.filter((s) => s.role_name === 'Property Owner' || s.role_name === 'Admin');
  const managers = staff.filter((s) => s.role_name === 'Property Manager' || s.role_name === 'Admin');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const payload = {
        name,
        address_line1: address,
        city,
        state,
        postal_code: postalCode,
        property_type: propertyType,
        owner_id: Number(ownerId),
        manager_id: managerId ? Number(managerId) : null,
        status,
        year_built: yearBuilt ? Number(yearBuilt) : null,
        description,
      };
      if (property) {
        await apiRequest(`/properties/${property.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/properties', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to save property.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {property ? t('editProperty') : t('newProperty')}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'اسم العقار *' : 'Property Name *'}
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'العنوان *' : 'Street Address *'}
            </label>
            <input
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المدينة *' : 'City *'}
              </label>
              <input
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الولاية / المنطقة *' : 'State *'}
              </label>
              <input
                required
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الرمز البريدي *' : 'Postal Code *'}
              </label>
              <input
                required
                dir="ltr"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'النوع' : 'Type'}
              </label>
              <select
                value={propertyType}
                onChange={(e) => setPropertyType(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Multifamily">{trValue('Multifamily')}</option>
                <option value="Townhomes">{trValue('Townhomes')}</option>
                <option value="Mixed-Use">{trValue('Mixed-Use')}</option>
                <option value="Single Family">{trValue('Single Family')}</option>
                <option value="Commercial">{trValue('Commercial')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('status')}</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Active">{trValue('Active')}</option>
                <option value="Under Renovation">{trValue('Under Renovation')}</option>
                <option value="Inactive">{trValue('Inactive')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'سنة البناء' : 'Year Built'}
              </label>
              <input
                type="number"
                value={yearBuilt}
                onChange={(e) => setYearBuilt(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {user.role_name === 'Admin' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('propertyOwner')}
                </label>
                <select
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('propertyManager')}
              </label>
              <select
                value={managerId}
                onChange={(e) => setManagerId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">{lang === 'ar' ? 'غير معين' : 'Unassigned'}</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">{t('description')}</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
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

function UnitFormModal({
  propertyId,
  unit,
  onClose,
  onSaved,
}: {
  propertyId: number;
  unit: UnitItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [unitNumber, setUnitNumber] = useState(unit?.unit_number ?? '');
  const [floor, setFloor] = useState(String(unit?.floor ?? 1));
  const [bedrooms, setBedrooms] = useState(String(unit?.bedrooms ?? 1));
  const [bathrooms, setBathrooms] = useState(String(unit?.bathrooms ?? 1));
  const [sqft, setSqft] = useState(String(unit?.sqft ?? 750));
  const [monthlyRent, setMonthlyRent] = useState(String(unit?.monthly_rent ?? 2500));
  const [deposit, setDeposit] = useState(String(unit?.deposit_amount ?? 2500));
  const [status, setStatus] = useState<string>(unit?.status ?? 'Vacant');
  const [description, setDescription] = useState(unit?.description ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const payload = {
        property_id: propertyId,
        unit_number: unitNumber,
        floor: Number(floor),
        bedrooms: Number(bedrooms),
        bathrooms: Number(bathrooms),
        sqft: Number(sqft),
        monthly_rent: Number(monthlyRent),
        deposit_amount: Number(deposit),
        status,
        description,
      };
      if (unit) {
        await apiRequest(`/units/${unit.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/units', { method: 'POST', body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to save unit.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {unit ? `${t('editUnit')} ${unit.unit_number}` : t('addUnit')}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'رقم الوحدة *' : 'Unit Number *'}
              </label>
              <input
                required
                dir="ltr"
                value={unitNumber}
                onChange={(e) => setUnitNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('status')}</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Vacant">{trValue('Vacant')}</option>
                <option value="Occupied">{trValue('Occupied')}</option>
                <option value="Reserved">{trValue('Reserved')}</option>
                <option value="Maintenance">{trValue('Maintenance')}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الطابق' : 'Floor'}
              </label>
              <input
                type="number"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'غرف' : 'Beds'}
              </label>
              <input
                type="number"
                step="0.5"
                value={bedrooms}
                onChange={(e) => setBedrooms(e.target.value)}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'حمام' : 'Baths'}
              </label>
              <input
                type="number"
                step="0.5"
                value={bathrooms}
                onChange={(e) => setBathrooms(e.target.value)}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المساحة' : 'Sq Ft'}
              </label>
              <input
                type="number"
                value={sqft}
                onChange={(e) => setSqft(e.target.value)}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-md"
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
                {t('securityDeposit')} ($)
              </label>
              <input
                type="number"
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">{t('description')}</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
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

function AddMediaModal({
  unitId,
  onClose,
  onSaved,
}: {
  unitId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [title, setTitle] = useState('');
  const [mediaType, setMediaType] = useState<'image' | 'floorplan' | 'video'>('image');
  const [url, setUrl] = useState('/src/assets/images/unit_interior_living_1795561465455.jpg');
  const [isPrimary, setIsPrimary] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest(`/units/${unitId}/media`, {
        method: 'POST',
        body: JSON.stringify({ title, media_type: mediaType, url, is_primary: isPrimary }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to add media.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">{t('addMedia')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'عنوان الوسائط *' : 'Media Title *'}
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'ar' ? 'مثال: صالة المعيشة المشمسة' : 'e.g. Sunlit Corner Living Area'}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'النوع' : 'Type'}
            </label>
            <select
              value={mediaType}
              onChange={(e) => setMediaType(e.target.value as any)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="image">{trValue('image')}</option>
              <option value="floorplan">{trValue('floorplan')}</option>
              <option value="video">{trValue('video')}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'رابط الصورة / الملف *' : 'Asset URL *'}
            </label>
            <input
              required
              dir="ltr"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={isPrimary}
              onChange={(e) => setIsPrimary(e.target.checked)}
            />
            {lang === 'ar' ? 'تعيين كصورة رئيسية للوحدة' : 'Set as primary listing image'}
          </label>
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
