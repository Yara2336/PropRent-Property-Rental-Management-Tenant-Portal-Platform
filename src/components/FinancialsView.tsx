import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Download, Plus, Receipt, Search } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest, formatCurrency, formatDate } from '../api/client.ts';
import type {
  AuthUser,
  InvoiceItem,
  LeaseItem,
  LedgerEntryItem,
  PaymentTransactionItem,
  PropertyItem,
} from '../types.ts';
import { StatusText } from './StatusText.tsx';
import { useI18n } from '../i18n.tsx';

interface FinancialsViewProps {
  user: AuthUser;
}

export function FinancialsView({ user }: FinancialsViewProps) {
  const { lang, t, trValue } = useI18n();
  const isStaff =
    user.role_name === 'Admin' ||
    user.role_name === 'Property Owner' ||
    user.role_name === 'Property Manager';

  const [tab, setTab] = useState<'invoices' | 'payments' | 'ledger'>('invoices');
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [payments, setPayments] = useState<PaymentTransactionItem[]>([]);
  const [ledger, setLedger] = useState<LedgerEntryItem[]>([]);
  const [leases, setLeases] = useState<LeaseItem[]>([]);
  const [properties, setProperties] = useState<PropertyItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<number | null>(null);
  const [invoiceDetail, setInvoiceDetail] = useState<{
    invoice: InvoiceItem;
    payments: PaymentTransactionItem[];
    ledgerEntries: LedgerEntryItem[];
  } | null>(null);

  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [showRecordPayment, setShowRecordPayment] = useState<InvoiceItem | null>(null);
  const [showAddLedger, setShowAddLedger] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [invRes, payRes] = await Promise.all([
        apiRequest<{ invoices: InvoiceItem[] }>('/invoices'),
        apiRequest<{ payments: PaymentTransactionItem[] }>('/payments'),
      ]);
      setInvoices(invRes.invoices || []);
      setPayments(payRes.payments || []);

      if (isStaff) {
        const [ledRes, lRes, pRes] = await Promise.all([
          apiRequest<{ entries: LedgerEntryItem[] }>('/ledger'),
          apiRequest<{ leases: LeaseItem[] }>('/leases'),
          apiRequest<{ properties: PropertyItem[] }>('/properties'),
        ]);
        setLedger(ledRes.entries || []);
        setLeases(lRes.leases || []);
        setProperties(pRes.properties || []);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load financial records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const refreshInvoiceDetail = async (id: number) => {
    const res = await apiRequest(`/invoices/${id}`);
    setInvoiceDetail(res);
  };

  useEffect(() => {
    if (selectedInvoiceId) {
      refreshInvoiceDetail(selectedInvoiceId).catch((err) =>
        setError(err?.message || 'Unable to load invoice details.')
      );
    } else {
      setInvoiceDetail(null);
    }
  }, [selectedInvoiceId]);

  const totalBilled = invoices.reduce((s, i) => s + Number(i.amount), 0);
  const totalCollected = invoices.reduce((s, i) => s + Number(i.paid_amount), 0);
  const totalOutstanding = invoices
    .filter((i) => i.status !== 'Void')
    .reduce((s, i) => s + Math.max(0, Number(i.amount) - Number(i.paid_amount)), 0);

  const monthlySeries = useMemo(() => {
    const bucket = new Map<string, { revenue: number; expenses: number }>();

    if (isStaff) {
      for (const entry of ledger) {
        const key = (entry.entry_date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(key)) continue;
        const curr = bucket.get(key) || { revenue: 0, expenses: 0 };
        const amt = Number(entry.amount || 0);
        if (entry.entry_type === 'Credit') {
          curr.revenue += amt;
        } else if (entry.entry_type === 'Debit') {
          curr.expenses += amt;
        }
        bucket.set(key, curr);
      }
    } else {
      for (const pt of payments) {
        const key = (pt.payment_date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(key)) continue;
        const curr = bucket.get(key) || { revenue: 0, expenses: 0 };
        curr.revenue += Number(pt.amount || 0);
        bucket.set(key, curr);
      }
      for (const inv of invoices) {
        if (inv.status === 'Void') continue;
        const key = (inv.due_date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(key)) continue;
        const curr = bucket.get(key) || { revenue: 0, expenses: 0 };
        curr.expenses += Number(inv.amount || 0);
        bucket.set(key, curr);
      }
    }

    const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });

    return Array.from(bucket.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monthKey, vals]) => ({
        monthKey,
        monthLabel: fmt.format(new Date(`${monthKey}-01T00:00:00Z`)),
        revenue: Number(vals.revenue.toFixed(2)),
        expenses: Number(vals.expenses.toFixed(2)),
      }));
  }, [isStaff, ledger, payments, invoices, lang]);

  const seriesLabels = {
    revenue: isStaff
      ? lang === 'ar'
        ? 'الإيرادات'
        : 'Revenue'
      : lang === 'ar'
        ? 'المدفوعات المسددة'
        : 'Payments Made',
    expenses: isStaff
      ? lang === 'ar'
        ? 'المصاريف'
        : 'Expenses'
      : lang === 'ar'
        ? 'المستحقات المفوترة'
        : 'Billed Charges',
  };

  const chartTotals = useMemo(() => {
    const revenue = monthlySeries.reduce((s, r) => s + r.revenue, 0);
    const expenses = monthlySeries.reduce((s, r) => s + r.expenses, 0);
    return { revenue, expenses, net: revenue - expenses };
  }, [monthlySeries]);

  const exportFinancialCsv = () => {
    const headers = ['Invoice #', 'Property', 'Unit', 'Tenant', 'Due Date', 'Amount', 'Paid', 'Status'];
    const rows = invoices.map((i) =>
      [
        i.invoice_number,
        `"${i.property_name || ''}"`,
        i.unit_number || '',
        `"${i.tenant_name || ''}"`,
        i.due_date,
        i.amount,
        i.paid_amount,
        i.status,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proprent-invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (selectedInvoiceId && invoiceDetail) {
    const inv = invoiceDetail.invoice;
    const balance = Math.max(0, Number(inv.amount) - Number(inv.paid_amount));
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedInvoiceId(null)}
              className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900 font-mono">{inv.invoice_number}</h1>
                <StatusText status={inv.status} />
              </div>
              <p className="text-xs text-slate-500">
                {trValue(inv.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {inv.unit_number} ·{' '}
                {lang === 'ar' ? 'المستأجر:' : 'Tenant:'} {inv.tenant_name}
                {inv.description ? ` · ${trValue(inv.description)}` : ''}
              </p>
            </div>
          </div>

          {isStaff && inv.status !== 'Paid' && inv.status !== 'Void' && (
            <button
              onClick={() => setShowRecordPayment(inv)}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md whitespace-nowrap"
            >
              {t('recordManualPayment')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">
              {lang === 'ar' ? 'قيمة الفاتورة' : 'Invoice Amount'}
            </span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(inv.amount)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">
              {lang === 'ar' ? 'المبلغ المدفوع' : 'Amount Paid'}
            </span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
              {formatCurrency(inv.paid_amount)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">
              {lang === 'ar' ? 'الرصيد المتبقي' : 'Remaining Balance'}
            </span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700">
              {formatCurrency(balance)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <span className="text-xs text-slate-500">
              {lang === 'ar' ? 'تاريخ الاستحقاق' : 'Due Date'}
            </span>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatDate(inv.due_date)}
            </p>
          </div>
        </div>

        {!isStaff && balance > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
            {lang === 'ar' ? (
              <>
                الدفع الإلكتروني بالبطاقة غير مفعّل على هذه البوابة. يرجى تحويل الإيجار عبر التحويل البنكي أو الشيك مع ذكر مرجع الفاتورة{' '}
                <span className="font-mono font-semibold">{inv.invoice_number}</span>{' '}
                ليقوم مدير العقار بالتحقق وتسجيل السداد.
              </>
            ) : (
              <>
                Online card processing is not enabled on this portal. Submit rent via ACH/Bank Transfer
                or check referencing <span className="font-mono font-semibold">{inv.invoice_number}</span>{' '}
                for property manager verification.
              </>
            )}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              {lang === 'ar' ? 'عمليات الدفع' : 'Payment Transactions'} ({invoiceDetail.payments.length})
            </h2>
          </div>
          {invoiceDetail.payments.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">
              {lang === 'ar' ? 'لم تُسجّل أي دفعات لهذه الفاتورة بعد.' : 'No payments recorded for this invoice yet.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">{lang === 'ar' ? 'المرجع' : 'Reference'}</th>
                    <th className="py-2.5 px-4">{lang === 'ar' ? 'الطريقة' : 'Method'}</th>
                    <th className="py-2.5 px-4">{t('date')}</th>
                    <th className="py-2.5 px-4 text-end">{t('amount')}</th>
                    <th className="py-2.5 px-4">{lang === 'ar' ? 'سُجّل بواسطة' : 'Recorded By'}</th>
                    <th className="py-2.5 px-4">{t('status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {invoiceDetail.payments.map((pt) => (
                    <tr key={pt.id}>
                      <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900">
                        {pt.transaction_ref}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700">{trValue(pt.payment_method)}</td>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                        {formatDate(pt.payment_date)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs font-semibold tabular-nums text-emerald-700">
                        {formatCurrency(pt.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">{pt.recorded_by_name}</td>
                      <td className="py-2.5 px-4">
                        <StatusText status={pt.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {showRecordPayment && (
          <RecordPaymentModal
            invoice={showRecordPayment}
            onClose={() => setShowRecordPayment(null)}
            onSaved={async () => {
              setShowRecordPayment(null);
              await refreshInvoiceDetail(inv.id);
              loadData();
            }}
          />
        )}
      </div>
    );
  }

  const filteredInvoices = invoices.filter((i) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      i.invoice_number.toLowerCase().includes(q) ||
      (i.tenant_name || '').toLowerCase().includes(q) ||
      (i.property_name || '').toLowerCase().includes(q) ||
      trValue(i.property_name).toLowerCase().includes(q) ||
      trValue(i.description).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || i.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const filteredPayments = payments.filter((p) => {
    const q = search.toLowerCase();
    return (
      !q ||
      p.transaction_ref.toLowerCase().includes(q) ||
      (p.invoice_number || '').toLowerCase().includes(q) ||
      (p.tenant_name || '').toLowerCase().includes(q) ||
      trValue(p.property_name).toLowerCase().includes(q) ||
      trValue(p.payment_method).toLowerCase().includes(q)
    );
  });

  const filteredLedger = ledger.filter((le) => {
    const q = search.toLowerCase();
    return (
      !q ||
      le.description.toLowerCase().includes(q) ||
      trValue(le.description).toLowerCase().includes(q) ||
      le.category.toLowerCase().includes(q) ||
      trValue(le.category).toLowerCase().includes(q) ||
      (le.property_name || '').toLowerCase().includes(q) ||
      trValue(le.property_name).toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('financialsTitle')}</h1>
          <p className="text-sm text-slate-500">{t('financialsSub')}</p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={exportFinancialCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            {t('exportCsv')}
          </button>
          {isStaff && tab === 'ledger' && (
            <button
              onClick={() => setShowAddLedger(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
            >
              <Plus className="w-4 h-4" />
              {t('addLedgerEntry')}
            </button>
          )}
          {isStaff && tab !== 'ledger' && (
            <button
              onClick={() => setShowCreateInvoice(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
            >
              <Plus className="w-4 h-4" />
              {t('createInvoice')}
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <span className="text-xs text-slate-500">{t('totalBilled')}</span>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(totalBilled)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <span className="text-xs text-slate-500">{t('paymentsCollected')}</span>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {formatCurrency(totalCollected)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <span className="text-xs text-slate-500">{t('outstandingBalance')}</span>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700">
            {formatCurrency(totalOutstanding)}
          </p>
        </div>
      </div>

      {/* Monthly Revenue & Expenses Line Chart */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {isStaff
                ? lang === 'ar'
                  ? 'الإيرادات والمصاريف الشهرية'
                  : 'Monthly Revenue & Expenses'
                : lang === 'ar'
                  ? 'المدفوعات والمستحقات الشهرية'
                  : 'Monthly Payments & Billing'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isStaff
                ? lang === 'ar'
                  ? 'تحليل التدفقات المالية الشهرية استناداً إلى قيود دفتر الأستاذ المرتبطة بعقاراتك'
                  : 'Monthly cashflow trend aggregated from your property ledger entries'
                : lang === 'ar'
                  ? 'مقارنة شهرية بين المبالغ المفوترة والمدفوعات المسجلة على حسابك'
                  : 'Monthly comparison of billed charges and recorded payments'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="w-3 h-0.5 bg-emerald-600 inline-block rounded-xs" />
              <span>{seriesLabels.revenue}:</span>
              <span className="font-mono font-semibold tabular-nums text-emerald-700">
                {formatCurrency(chartTotals.revenue)}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="w-3 h-0.5 bg-red-600 inline-block rounded-xs" />
              <span>{seriesLabels.expenses}:</span>
              <span className="font-mono font-semibold tabular-nums text-red-700">
                {formatCurrency(chartTotals.expenses)}
              </span>
            </span>
            {isStaff && (
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span aria-hidden="true" className="text-slate-300">|</span>
                <span>{lang === 'ar' ? 'الصافي:' : 'Net:'}</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    chartTotals.net >= 0 ? 'text-slate-900' : 'text-red-700'
                  }`}
                >
                  {formatCurrency(chartTotals.net)}
                </span>
              </span>
            )}
          </div>
        </div>

        {loading ? (
          <div className="h-[260px] bg-slate-50 rounded-md animate-pulse" />
        ) : monthlySeries.length === 0 ? (
          <div className="h-[240px] flex items-center justify-center text-sm text-slate-500">
            {t('noData')}
          </div>
        ) : (
          <div className="h-[260px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlySeries} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="monthLabel"
                  tick={{ fontSize: 12, fill: '#64748b' }}
                  axisLine={{ stroke: '#e2e8f0' }}
                  tickLine={false}
                  dy={6}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  width={72}
                  tickFormatter={(value) => `$${Number(value).toLocaleString('en-US')}`}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0]?.payload as {
                      monthLabel: string;
                      revenue: number;
                      expenses: number;
                    };
                    const netVal = row.revenue - row.expenses;
                    return (
                      <div
                        dir={lang === 'ar' ? 'rtl' : 'ltr'}
                        className="bg-white border border-slate-200 rounded-md shadow-sm px-3.5 py-2.5 text-xs space-y-1.5 min-w-[180px]"
                      >
                        <div className="font-semibold text-slate-900 border-b border-slate-100 pb-1">
                          {label}
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <span className="w-2 h-2 rounded-xs bg-emerald-600 inline-block" />
                            {seriesLabels.revenue}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-emerald-700">
                            {formatCurrency(row.revenue)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <span className="w-2 h-2 rounded-xs bg-red-600 inline-block" />
                            {seriesLabels.expenses}
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-red-700">
                            {formatCurrency(row.expenses)}
                          </span>
                        </div>
                        {isStaff && (
                          <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100">
                            <span className="text-slate-600 font-medium">
                              {lang === 'ar' ? 'الصافي' : 'Net'}
                            </span>
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                netVal >= 0 ? 'text-slate-900' : 'text-red-700'
                              }`}
                            >
                              {formatCurrency(netVal)}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="revenue"
                  name={seriesLabels.revenue}
                  stroke="#16a34a"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#16a34a', stroke: '#ffffff', strokeWidth: 2 }}
                  activeDot={{ r: 6, fill: '#16a34a', stroke: '#ffffff', strokeWidth: 2 }}
                />
                <Line
                  type="monotone"
                  dataKey="expenses"
                  name={seriesLabels.expenses}
                  stroke="#dc2626"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#dc2626', stroke: '#ffffff', strokeWidth: 2 }}
                  activeDot={{ r: 6, fill: '#dc2626', stroke: '#ffffff', strokeWidth: 2 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            onClick={() => setTab('invoices')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'invoices'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('invoicesTab')} ({invoices.length})
          </button>
          <button
            onClick={() => setTab('payments')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'payments'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('paymentsTab')} ({payments.length})
          </button>
          {isStaff && (
            <button
              onClick={() => setTab('ledger')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('ledgerTab')} ({ledger.length})
            </button>
          )}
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
          {tab === 'invoices' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="All">{t('allStatuses')}</option>
              <option value="Pending">{trValue('Pending')}</option>
              <option value="Partially Paid">{trValue('Partially Paid')}</option>
              <option value="Overdue">{trValue('Overdue')}</option>
              <option value="Paid">{trValue('Paid')}</option>
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'invoices' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'رقم الفاتورة' : 'Invoice #'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والمستأجر' : 'Property & Tenant'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'تاريخ الاستحقاق' : 'Due Date'}</th>
                  <th className="py-2.5 px-4 text-end">{t('amount')}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'المدفوع' : 'Paid'}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'المتبقي' : 'Balance'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredInvoices.map((inv) => {
                  const bal = Math.max(0, Number(inv.amount) - Number(inv.paid_amount));
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => setSelectedInvoiceId(inv.id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700">
                        {inv.invoice_number}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {trValue(inv.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {inv.unit_number}
                        </div>
                        <div className="text-xs text-slate-500">
                          {inv.tenant_name}
                          {inv.description ? ` · ${trValue(inv.description)}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                        {formatDate(inv.due_date)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-slate-900">
                        {formatCurrency(inv.amount)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-emerald-700">
                        {formatCurrency(inv.paid_amount)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs tabular-nums font-semibold text-slate-900">
                        {formatCurrency(bal)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={inv.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'payments' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'مرجع العملية' : 'Transaction Ref'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الفاتورة' : 'Invoice'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'طريقة الدفع' : 'Method'}</th>
                  <th className="py-2.5 px-4">{t('date')}</th>
                  <th className="py-2.5 px-4 text-end">{t('amount')}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredPayments.map((pt) => (
                  <tr key={pt.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {pt.transaction_ref}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-blue-700">
                      {pt.invoice_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {trValue(pt.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {pt.unit_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{trValue(pt.payment_method)}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(pt.payment_date)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs font-semibold tabular-nums text-emerald-700">
                      {formatCurrency(pt.amount)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={pt.status} />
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
                  <th className="py-2.5 px-4">{t('date')}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار' : 'Property'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'التصنيف' : 'Category'}</th>
                  <th className="py-2.5 px-4">{t('description')}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'النوع' : 'Type'}</th>
                  <th className="py-2.5 px-4 text-end">{t('amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLedger.map((le) => (
                  <tr key={le.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(le.entry_date)}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{trValue(le.property_name)}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">{trValue(le.category)}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{trValue(le.description)}</td>
                    <td className="py-3 px-4">
                      <StatusText status={le.entry_type} />
                    </td>
                    <td
                      className={`py-3 px-4 text-end font-mono text-xs font-semibold tabular-nums ${
                        le.entry_type === 'Credit' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {le.entry_type === 'Credit' ? '+' : '-'}
                      {formatCurrency(le.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreateInvoice && (
        <CreateInvoiceModal
          leases={leases}
          onClose={() => setShowCreateInvoice(false)}
          onSaved={() => {
            setShowCreateInvoice(false);
            loadData();
          }}
        />
      )}

      {showAddLedger && (
        <AddLedgerModal
          properties={properties}
          onClose={() => setShowAddLedger(false)}
          onSaved={() => {
            setShowAddLedger(false);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function CreateInvoiceModal({
  leases,
  onClose,
  onSaved,
}: {
  leases: LeaseItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [leaseId, setLeaseId] = useState(leases[0] ? String(leases[0].id) : '');
  const [dueDate, setDueDate] = useState('2026-12-05');
  const [amount, setAmount] = useState(leases[0] ? String(leases[0].monthly_rent) : '3000');
  const [description, setDescription] = useState(
    lang === 'ar' ? 'إيجار شهر ديسمبر 2026' : 'December 2026 Monthly Rent'
  );
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/invoices', {
        method: 'POST',
        body: JSON.stringify({
          lease_id: Number(leaseId),
          due_date: dueDate,
          amount: Number(amount),
          description,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to create invoice.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <div className="flex items-center gap-2 text-blue-700 mb-1">
          <Receipt className="w-4 h-4" />
          <span className="text-xs font-medium">{lang === 'ar' ? 'الفوترة' : 'Billing'}</span>
        </div>
        <h3 className="text-lg font-semibold text-slate-900">{t('createInvoice')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'العقد *' : 'Lease *'}
            </label>
            <select
              required
              value={leaseId}
              onChange={(e) => {
                setLeaseId(e.target.value);
                const found = leases.find((l) => String(l.id) === e.target.value);
                if (found) setAmount(String(found.monthly_rent));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {leases.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lease_number} — {l.tenant_name} ({trValue(l.property_name)} {l.unit_number})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'تاريخ الاستحقاق *' : 'Due Date *'}
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المبلغ ($) *' : 'Amount ($) *'}
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('description')} *
            </label>
            <input
              required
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
              {saving ? t('saving') : lang === 'ar' ? 'إصدار الفاتورة' : 'Issue Invoice'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RecordPaymentModal({
  invoice,
  onClose,
  onSaved,
}: {
  invoice: InvoiceItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const remaining = Math.max(0, Number((invoice.amount - invoice.paid_amount).toFixed(2)));
  const [amount, setAmount] = useState(String(remaining));
  const [method, setMethod] = useState('ACH');
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: invoice.id,
          amount: Number(amount),
          payment_method: method,
          transaction_ref: ref,
          payment_date: date,
          notes,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to record payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'تسجيل دفعة مؤكدة' : 'Record Verified Payment'}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          {lang === 'ar'
            ? `تسجيل تحويل بنكي أو شيك خارجي للفاتورة ${invoice.invoice_number}.`
            : `Log an external ACH, bank transfer, wire, or check settlement for ${invoice.invoice_number}.`}
        </p>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المبلغ ($) *' : 'Amount ($) *'}
              </label>
              <input
                type="number"
                step="0.01"
                max={remaining}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الطريقة *' : 'Method *'}
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="ACH">{trValue('ACH')}</option>
                <option value="Bank Transfer">{trValue('Bank Transfer')}</option>
                <option value="Wire">{trValue('Wire')}</option>
                <option value="Check">{trValue('Check')}</option>
                <option value="Manual Adjustment">{trValue('Manual Adjustment')}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المرجع الخارجي *' : 'External Reference *'}
              </label>
              <input
                required
                dir="ltr"
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                placeholder="e.g. ACH-904512"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'تاريخ الدفع *' : 'Payment Date *'}
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'ملاحظات التحقق' : 'Verification Notes'}
            </label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={lang === 'ar' ? 'تفاصيل اختيارية للتسوية' : 'Optional settlement details'}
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
              {saving ? t('saving') : lang === 'ar' ? 'تسجيل الدفعة' : 'Record Payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddLedgerModal({
  properties,
  onClose,
  onSaved,
}: {
  properties: PropertyItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [propertyId, setPropertyId] = useState(properties[0] ? String(properties[0].id) : '');
  const [entryType, setEntryType] = useState<'Debit' | 'Credit'>('Debit');
  const [category, setCategory] = useState('Maintenance Expense');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/ledger', {
        method: 'POST',
        body: JSON.stringify({
          property_id: Number(propertyId),
          entry_type: entryType,
          category,
          amount: Number(amount),
          entry_date: date,
          description,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to add ledger entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'تسجيل قيد مالي' : 'Record Ledger Entry'}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'العقار *' : 'Property *'}
            </label>
            <select
              required
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {trValue(p.name)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'نوع القيد' : 'Entry Type'}
              </label>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as any)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Debit">{lang === 'ar' ? 'مدين (مصروف)' : 'Debit (Expense)'}</option>
                <option value="Credit">{lang === 'ar' ? 'دائن (إيراد)' : 'Credit (Income)'}</option>
              </select>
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
                <option value="Maintenance Expense">{trValue('Maintenance Expense')}</option>
                <option value="Owner Distribution">{trValue('Owner Distribution')}</option>
                <option value="Security Deposit">{trValue('Security Deposit')}</option>
                <option value="Late Fee">{trValue('Late Fee')}</option>
                <option value="Rent Payment">{trValue('Rent Payment')}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'المبلغ ($) *' : 'Amount ($) *'}
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('date')} *
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('description')} *
            </label>
            <input
              required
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
              {saving ? t('saving') : lang === 'ar' ? 'حفظ القيد' : 'Save Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
