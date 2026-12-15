import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CreditCard,
  Download,
  FileText,
  Home,
  Receipt,
  Users,
  Wrench,
  TrendingUp,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { apiRequest, formatCurrency, formatDate } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type { AuthUser, NavSection } from '../types.ts';
import { PriorityText, StatusText } from './StatusText.tsx';

interface DashboardViewProps {
  user: AuthUser;
  onNavigate: (section: NavSection, entityId?: number) => void;
}

export function DashboardView({ user, onNavigate }: DashboardViewProps) {
  const { lang, t, trValue } = useI18n();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest('/dashboard/summary')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err?.message || 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-8 animate-pulse">
        <div className="h-10 w-64 bg-slate-200 rounded-lg" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 bg-slate-200 rounded-2xl" />
          ))}
        </div>
        <div className="h-80 bg-slate-200 rounded-2xl" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-red-50 border border-red-200 rounded-2xl text-sm text-red-700 flex items-center gap-3">
        <AlertCircle className="w-5 h-5" />
        {error || 'Unable to load dashboard summary.'}
      </div>
    );
  }

  const exportPortfolioCsv = () => {
    if (!data.propertyPerformance || data.propertyPerformance.length === 0) return;
    const headers = [
      'Property', 'City', 'State', 'Type', 'Total Units', 'Occupied Units',
      'Occupancy %', 'Total Credits (USD)', 'Total Debits (USD)', 'Net Cashflow (USD)', 'Open Tickets',
    ];
    const rows = data.propertyPerformance.map((p: any) => {
      const occPct = p.unit_count > 0 ? Math.round((p.occupied_count / p.unit_count) * 100) : 0;
      const net = Number(p.total_credits || 0) - Number(p.total_debits || 0);
      return [
        `"${p.name}"`, `"${p.city}"`, p.state, p.property_type, p.unit_count, p.occupied_count,
        `${occPct}%`, p.total_credits, p.total_debits, net, p.open_tickets,
      ].join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `proprent-portfolio-report-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // ============================================================
  // TENANT DASHBOARD
  // ============================================================
  if (user.role_name === 'Tenant') {
    const k = data.kpis;
    return (
      <div className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#0B162C]">{t('residentOverview')}</h1>
            <p className="text-sm text-slate-500 mt-1">{t('residentSub')}</p>
          </div>
          <button
            onClick={() => onNavigate('maintenance')}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-full transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            {t('submitMaintBtn')}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <StatCard label={t('activeLeases')} value={String(k.activeLeases)} icon={<FileText />} color="blue" />
          <StatCard label={t('pendingInvoices')} value={String(k.pendingInvoices)} icon={<Receipt />} color="amber" />
          <StatCard label={t('balanceDue')} value={formatCurrency(k.balanceDue)} icon={<CreditCard />} color="red" />
          <StatCard label={t('openTickets')} value={String(k.openTickets)} icon={<Wrench />} color="slate" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <DashboardPanel
            title={t('recentInvoices')}
            onViewAll={() => onNavigate('financials')}
            viewAllText={t('viewAll')}
          >
            {data.recentInvoices.length === 0 ? (
              <EmptyState text={t('noData')} />
            ) : (
              data.recentInvoices.map((inv: any) => (
                <div key={inv.id} className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B162C] truncate">{trValue(inv.description)}</p>
                    <p className="text-xs text-slate-500 font-mono mt-1">
                      {inv.invoice_number} • {formatDate(inv.due_date)}
                    </p>
                  </div>
                  <div className="text-end shrink-0">
                    <p className="text-sm font-bold text-[#0B162C] font-mono">
                      {formatCurrency(inv.amount)}
                    </p>
                    <div className="mt-1"><StatusText status={inv.status} /></div>
                  </div>
                </div>
              ))
            )}
          </DashboardPanel>

          <DashboardPanel
            title={t('myMaintRequests')}
            onViewAll={() => onNavigate('maintenance')}
            viewAllText={t('viewAll')}
          >
            {data.recentTickets.length === 0 ? (
              <EmptyState text={t('noData')} />
            ) : (
              data.recentTickets.map((tk: any) => (
                <div key={tk.id} className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B162C] truncate">{trValue(tk.title)}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className="font-mono">{tk.ticket_number}</span> • {trValue(tk.property_name)} • {lang === 'ar' ? `وحدة ${tk.unit_number}` : `Unit ${tk.unit_number}`}
                    </p>
                  </div>
                  <div className="shrink-0"><StatusText status={tk.status} /></div>
                </div>
              ))
            )}
          </DashboardPanel>
        </div>
      </div>
    );
  }

  // ============================================================
  // CONTRACTOR DASHBOARD
  // ============================================================
  if (user.role_name === 'Contractor') {
    const k = data.kpis;
    return (
      <div className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#0B162C]">{t('contractorOverview')}</h1>
            <p className="text-sm text-slate-500 mt-1">{trValue(user.company_name) || user.full_name}</p>
          </div>
          <button
            onClick={() => onNavigate('maintenance')}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-full transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            {t('manageWorkOrdersBtn')}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <StatCard label={t('assignedQueue')} value={String(k.assignedWorkOrders)} icon={<Wrench />} color="amber" />
          <StatCard label={t('inProgress')} value={String(k.inProgressWorkOrders)} icon={<Clock />} color="blue" />
          <StatCard label={t('completedJobs')} value={String(k.completedWorkOrders)} icon={<CheckCircle2 />} color="emerald" />
          <StatCard label={t('completedValue')} value={formatCurrency(k.totalCompletedCost)} icon={<CreditCard />} color="slate" />
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-6 py-5 border-b border-slate-100">
            <h2 className="text-base font-bold text-[#0B162C]">{t('assignedWorkOrders')}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-6 text-start">{lang === 'ar' ? 'أمر العمل' : 'Work Order'}</th>
                  <th className="py-3 px-6 text-start">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-3 px-6 text-start">{lang === 'ar' ? 'نطاق العمل' : 'Scope of Work'}</th>
                  <th className="py-3 px-6 text-start">{lang === 'ar' ? 'الأولوية' : 'Priority'}</th>
                  <th className="py-3 px-6 text-start">{lang === 'ar' ? 'الموعد' : 'Scheduled'}</th>
                  <th className="py-3 px-6 text-start">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {data.workOrders.map((wo: any) => (
                  <tr key={wo.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-4 px-6 font-mono text-xs font-semibold text-blue-600">{wo.work_order_number}</td>
                    <td className="py-4 px-6 text-[#0B162C] font-medium">
                      {trValue(wo.property_name)} <span className="text-slate-400">•</span> {lang === 'ar' ? `وحدة ${wo.unit_number}` : `Unit ${wo.unit_number}`}
                    </td>
                    <td className="py-4 px-6 text-slate-600 max-w-xs truncate">{trValue(wo.scope_of_work)}</td>
                    <td className="py-4 px-6"><PriorityText priority={wo.priority} /></td>
                    <td className="py-4 px-6 font-mono text-xs text-slate-600">{formatDate(wo.scheduled_date)}</td>
                    <td className="py-4 px-6"><StatusText status={wo.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================
  // ADMIN / PROPERTY OWNER / PROPERTY MANAGER DASHBOARD
  // ============================================================
  const k = data.kpis;
  const occupancyPct = k.totalUnits > 0 ? Math.round((k.occupiedUnits / k.totalUnits) * 100) : 0;
  const maxCashflowVal = Math.max(
    1,
    ...(data.monthlyCashflow || []).flatMap((m: any) => [Number(m.income || 0), Number(m.expenses || 0)])
  );

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B162C]">
            {user.role_name === 'Admin' ? t('adminDashTitle') : user.role_name === 'Property Owner' ? t('ownerDashTitle') : t('managerDashTitle')}
          </h1>
          <p className="text-sm text-slate-500 mt-1">{t('dashSubtitle')}</p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={exportPortfolioCsv}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-full transition-colors shadow-sm"
          >
            <Download className="w-4 h-4" />
            {t('exportPortfolioCsv')}
          </button>
          <button
            onClick={() => onNavigate('properties')}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-full transition-colors shadow-sm"
          >
            {t('viewProperties')}
          </button>
        </div>
      </div>

      {/* KPIs Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          label={t('totalProperties')}
          value={String(k.totalProperties)}
          subtext={lang === 'ar' ? `${k.totalUnits} وحدة إجمالاً` : `${k.totalUnits} total units`}
          icon={<Building2 />}
          color="blue"
        />
        <StatCard
          label={t('occupancyRate')}
          value={`${occupancyPct}%`}
          subtext={lang === 'ar' ? `${k.occupiedUnits} مؤجرة · ${k.vacantUnits} شاغرة` : `${k.occupiedUnits} occupied · ${k.vacantUnits} vacant`}
          icon={<Home />}
          color="emerald"
        />
        <StatCard
          label={t('activeLeasesTenants')}
          value={String(k.activeLeases)}
          subtext={lang === 'ar' ? `${k.totalTenants} مستأجرين نشطين` : `${k.totalTenants} active tenants`}
          icon={<Users />}
          color="indigo"
        />
        <StatCard
          label={t('monthlyRentRoll')}
          value={formatCurrency(k.monthlyRentRoll)}
          subtext={lang === 'ar' ? 'إجمالي إيجار الوحدات المؤجرة' : 'Occupied unit baseline'}
          icon={<FileText />}
          color="slate"
        />
        <StatCard
          label={t('paymentsReceived')}
          value={formatCurrency(k.paymentsReceived)}
          subtext={lang === 'ar' ? 'التحصيلات المسجلة' : 'Recorded invoice collections'}
          icon={<CreditCard />}
          color="emerald"
        />
        <StatCard
          label={t('pendingInvoices')}
          value={String(k.pendingInvoices)}
          subtext={lang === 'ar' ? `${formatCurrency(k.outstandingAmount)} متبقي` : `${formatCurrency(k.outstandingAmount)} outstanding`}
          icon={<Receipt />}
          color="amber"
        />
        <StatCard
          label={t('openMaintenance')}
          value={String(k.openTickets)}
          subtext={lang === 'ar' ? 'تذاكر صيانة مفتوحة' : 'Active service tickets'}
          icon={<Wrench />}
          color="amber"
        />
        <StatCard
          label={t('vacantHoldUnits')}
          value={`${k.vacantUnits} / ${k.otherUnits}`}
          subtext={lang === 'ar' ? 'شاغرة مقابل محجوزة' : 'Available vs reserved'}
          icon={<Building2 />}
          color="slate"
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-base font-bold text-[#0B162C]">{t('monthlyRevVsExp')}</h2>
              <p className="text-xs text-slate-500 mt-1">{t('ledgerAggregation')}</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-blue-600" /> {t('creditsIncome')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-slate-300" /> {t('debitsExpense')}
              </span>
            </div>
          </div>

          {(!data.monthlyCashflow || data.monthlyCashflow.length === 0) ? (
            <EmptyState text={t('noData')} />
          ) : (
            <div className="space-y-4">
              {data.monthlyCashflow.map((row: any) => {
                const incPct = Math.max(2, Math.round((Number(row.income) / maxCashflowVal) * 100));
                const expPct = row.expenses > 0 ? Math.max(2, Math.round((Number(row.expenses) / maxCashflowVal) * 100)) : 0;
                return (
                  <div key={row.month} className="grid grid-cols-12 items-center gap-4">
                    <div className="col-span-2 font-mono text-xs font-medium text-slate-600">
                      {row.month}
                    </div>
                    <div className="col-span-7 space-y-2">
                      <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-blue-600 rounded-full" style={{ width: `${incPct}%` }} />
                      </div>
                      <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-slate-300 rounded-full" style={{ width: `${expPct}%` }} />
                      </div>
                    </div>
                    <div className="col-span-3 text-end font-mono text-xs">
                      <div className="font-bold text-[#0B162C]">{formatCurrency(row.income)}</div>
                      <div className="text-slate-500 mt-0.5">-{formatCurrency(row.expenses)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B162C]">{t('unitStatusDist')}</h2>
            <p className="text-xs text-slate-500 mt-1 mb-6">
              {lang === 'ar' ? `من إجمالي ${k.totalUnits} وحدة` : `Across ${k.totalUnits} portfolio units`}
            </p>

            <div className="space-y-5">
              <OccupancyBar
                label={lang === 'ar' ? 'مؤجرة' : 'Occupied'}
                count={k.occupiedUnits}
                total={k.totalUnits}
                barColor="bg-emerald-500"
              />
              <OccupancyBar
                label={lang === 'ar' ? 'شاغرة' : 'Vacant'}
                count={k.vacantUnits}
                total={k.totalUnits}
                barColor="bg-blue-500"
              />
              <OccupancyBar
                label={lang === 'ar' ? 'صيانة / محجوزة' : 'Maintenance / Reserved'}
                count={k.otherUnits}
                total={k.totalUnits}
                barColor="bg-amber-400"
              />
            </div>
          </div>

          <div className="mt-8 pt-5 border-t border-slate-100 flex items-center justify-between text-sm">
            <span className="text-slate-500 font-medium">{t('collectionEfficiency')}</span>
            <span className="font-bold text-[#0B162C]">
              {k.paymentsReceived + k.outstandingAmount > 0
                ? `${Math.round((k.paymentsReceived / (k.paymentsReceived + k.outstandingAmount)) * 100)}%`
                : '100%'}
            </span>
          </div>
        </div>
      </div>

      {/* Property Performance Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B162C]">{t('portfolioPerfByProp')}</h2>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'ar' ? 'نسب الإشغال والتدفقات النقدية وتذاكر الصيانة المفتوحة' : 'Live occupancy, cashflow ledger, and open maintenance load'}
            </p>
          </div>
          <button
            onClick={() => onNavigate('financials')}
            className="text-sm font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
          >
            {t('ledgerTab')} <ArrowRight className="w-4 h-4 rtl:rotate-180" />
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-6 text-start">{lang === 'ar' ? 'العقار' : 'Property'}</th>
                <th className="py-3 px-6 text-start">{lang === 'ar' ? 'الموقع' : 'Location'}</th>
                <th className="py-3 px-6 text-end">{lang === 'ar' ? 'الوحدات' : 'Units'}</th>
                <th className="py-3 px-6 text-end">{lang === 'ar' ? 'الإشغال' : 'Occupancy'}</th>
                <th className="py-3 px-6 text-end">{lang === 'ar' ? 'دائن' : 'Credits'}</th>
                <th className="py-3 px-6 text-end">{lang === 'ar' ? 'مدين' : 'Debits'}</th>
                <th className="py-3 px-6 text-end">{lang === 'ar' ? 'صافي التدفق' : 'Net'}</th>
                <th className="py-3 px-6 text-end">{t('openTickets')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {data.propertyPerformance.map((p: any) => {
                const occPct = p.unit_count > 0 ? Math.round((p.occupied_count / p.unit_count) * 100) : 0;
                const net = Number(p.total_credits || 0) - Number(p.total_debits || 0);
                return (
                  <tr
                    key={p.id}
                    onClick={() => onNavigate('properties', p.id)}
                    className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                  >
                    <td className="py-4 px-6 font-semibold text-[#0B162C]">{trValue(p.name)}</td>
                    <td className="py-4 px-6 text-slate-600 text-xs">
                      {trValue(p.city)}، {p.state} <span className="text-slate-300 mx-1">•</span> {trValue(p.property_type)}
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs text-slate-700">
                      {p.occupied_count}/{p.unit_count}
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs font-bold text-[#0B162C]">
                      {occPct}%
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs text-emerald-600">
                      {formatCurrency(p.total_credits)}
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs text-red-600">
                      {formatCurrency(p.total_debits)}
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs font-bold text-[#0B162C]">
                      {formatCurrency(net)}
                    </td>
                    <td className="py-4 px-6 text-end font-mono text-xs text-slate-700">
                      {p.open_tickets}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DashboardPanel
          title={t('recentInvoices')}
          onViewAll={() => onNavigate('financials')}
          viewAllText={t('manageInvoices')}
        >
          {(data.recentInvoices || []).map((inv: any) => (
            <div key={inv.id} className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#0B162C] truncate">
                  {inv.tenant_name} <span className="text-slate-400">•</span> {trValue(inv.property_name)} <span className="text-slate-400">•</span> {inv.unit_number}
                </p>
                <p className="text-xs text-slate-500 font-mono mt-1">
                  {inv.invoice_number} • {formatDate(inv.due_date)}
                </p>
              </div>
              <div className="text-end shrink-0">
                <p className="text-sm font-bold text-[#0B162C] font-mono">
                  {formatCurrency(inv.amount)}
                </p>
                <div className="mt-1"><StatusText status={inv.status} /></div>
              </div>
            </div>
          ))}
        </DashboardPanel>

        <DashboardPanel
          title={user.role_name === 'Admin' ? t('recentSysActivity') : t('recentMaintActivity')}
          onViewAll={() => onNavigate(user.role_name === 'Admin' ? 'administration' : 'maintenance')}
          viewAllText={user.role_name === 'Admin' ? t('viewFullLog') : t('viewAll')}
        >
          {(data.recentActivity || []).length === 0 ? (
            <EmptyState text={t('noData')} />
          ) : (
            data.recentActivity.map((act: any) => (
              <div key={act.id} className="px-6 py-4 flex items-start justify-between gap-4 hover:bg-slate-50 transition-colors">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0B162C] truncate">
                    {trValue(act.summary)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {user.role_name === 'Admin' ? (
                      <>
                        <span className="font-mono">{act.action}</span>
                        {act.actor_name ? ` • ${act.actor_name}` : ''}
                      </>
                    ) : (
                      <>
                        <span className="font-mono">{act.ref}</span> • {trValue(act.property_name)} • {lang === 'ar' ? `وحدة ${act.unit_number}` : `Unit ${act.unit_number}`}
                      </>
                    )}
                  </p>
                </div>
                <div className="text-end shrink-0 mt-0.5">
                  {act.status ? (
                    <StatusText status={act.status} />
                  ) : (
                    <span className="text-xs text-slate-400 font-mono">
                      {formatDate(act.created_at)}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </DashboardPanel>
      </div>
    </div>
  );
}

// ============================================================
// REUSABLE COMPONENTS
// ============================================================

function StatCard({ label, value, subtext, icon, color }: { label: string; value: string; subtext?: string; icon: React.ReactNode; color: 'blue' | 'emerald' | 'amber' | 'red' | 'slate' | 'indigo' }) {
  const colorMap = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-red-50 text-red-600',
    slate: 'bg-slate-100 text-slate-600',
    indigo: 'bg-indigo-50 text-indigo-600',
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex items-center justify-between mb-4">
        <span className="text-sm font-medium text-slate-500">{label}</span>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${colorMap[color]}`}>
          {React.cloneElement(icon as React.ReactElement<{ className?: string }>, { className: 'w-5 h-5' })}
        </div>
      </div>
      <div>
        <div className="text-2xl font-bold text-[#0B162C] font-mono tabular-nums">{value}</div>
        {subtext && <p className="text-xs text-slate-500 mt-1.5 truncate">{subtext}</p>}
      </div>
    </div>
  );
}

function OccupancyBar({ label, count, total, barColor }: { label: string; count: number; total: number; barColor: string }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-sm mb-2">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="font-mono text-slate-500 text-xs">
          {count} ({pct}%)
        </span>
      </div>
      <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full ${barColor} rounded-full`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function DashboardPanel({ title, onViewAll, viewAllText, children }: { title: string; onViewAll: () => void; viewAllText: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm flex flex-col">
      <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
        <h2 className="text-base font-bold text-[#0B162C]">{title}</h2>
        <button
          onClick={onViewAll}
          className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
        >
          {viewAllText} <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
        </button>
      </div>
      <div className="divide-y divide-slate-100 flex-1">
        {children}
      </div>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="p-8 text-center flex flex-col items-center justify-center text-slate-400">
      <FileText className="w-8 h-8 mb-2 opacity-50" />
      <p className="text-sm">{text}</p>
    </div>
  );
}