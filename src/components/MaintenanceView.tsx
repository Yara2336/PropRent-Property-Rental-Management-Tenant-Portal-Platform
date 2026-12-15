import React, { useEffect, useState } from 'react';
import { ArrowLeft, Paperclip, Plus, Search, Wrench } from 'lucide-react';
import { apiRequest, formatCurrency, formatDate } from '../api/client.ts';
import type {
  AuthUser,
  MaintenanceTicketItem,
  StaffLookupUser,
  TicketAttachmentItem,
  TicketStatusHistoryItem,
  UnitItem,
  WorkOrderItem,
} from '../types.ts';
import { PriorityText, SafeImage, StatusText } from './StatusText.tsx';
import { useI18n } from '../i18n.tsx';

interface MaintenanceViewProps {
  user: AuthUser;
}

export function MaintenanceView({ user }: MaintenanceViewProps) {
  const { lang, t, trValue } = useI18n();
  const isContractor = user.role_name === 'Contractor';
  const isTenant = user.role_name === 'Tenant';
  const canAssignWorkOrder =
    user.role_name === 'Admin' ||
    user.role_name === 'Property Owner' ||
    user.role_name === 'Property Manager';

  const [tab, setTab] = useState<'tickets' | 'workorders'>(
    isContractor ? 'workorders' : 'tickets'
  );
  const [tickets, setTickets] = useState<MaintenanceTicketItem[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrderItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [contractors, setContractors] = useState<StaffLookupUser[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [ticketDetail, setTicketDetail] = useState<{
    ticket: MaintenanceTicketItem;
    attachments: TicketAttachmentItem[];
    workOrders: WorkOrderItem[];
    statusHistory: TicketStatusHistoryItem[];
  } | null>(null);

  const [showCreateTicket, setShowCreateTicket] = useState(false);
  const [showAssignWO, setShowAssignWO] = useState(false);
  const [editingWO, setEditingWO] = useState<WorkOrderItem | null>(null);
  const [showAddAttachment, setShowAddAttachment] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const tRes = await apiRequest<{ tickets: MaintenanceTicketItem[] }>('/tickets');
      setTickets(tRes.tickets || []);

      if (!isTenant) {
        const woRes = await apiRequest<{ workOrders: WorkOrderItem[] }>('/work-orders');
        setWorkOrders(woRes.workOrders || []);
      }

      if (!isContractor) {
        const uRes = await apiRequest<{ units: UnitItem[] }>('/units');
        setUnits(uRes.units || []);
      }

      if (canAssignWorkOrder) {
        const sRes = await apiRequest<{ users: StaffLookupUser[] }>('/lookups/staff');
        setContractors((sRes.users || []).filter((s) => s.role_name === 'Contractor'));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load maintenance records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const refreshTicketDetail = async (id: number) => {
    const res = await apiRequest(`/tickets/${id}`);
    setTicketDetail(res);
  };

  useEffect(() => {
    if (selectedTicketId) {
      refreshTicketDetail(selectedTicketId).catch((err) =>
        setError(err?.message || 'Unable to load ticket details.')
      );
    } else {
      setTicketDetail(null);
    }
  }, [selectedTicketId]);

  if (selectedTicketId && ticketDetail) {
    const ticket = ticketDetail.ticket;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedTicketId(null)}
              className="p-2 bg-white border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono text-xs font-semibold text-slate-500">
                  {ticket.ticket_number}
                </span>
                <h1 className="text-xl font-bold text-slate-900">{trValue(ticket.title)}</h1>
                <StatusText status={ticket.status} />
                <PriorityText priority={ticket.priority} />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {trValue(ticket.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {ticket.unit_number} ·{' '}
                {lang === 'ar' ? 'التصنيف:' : 'Category:'} {trValue(ticket.category)} ·{' '}
                {lang === 'ar' ? 'أُبلغ بواسطة' : 'Reported by'} {ticket.tenant_name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowAddAttachment(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
            >
              <Paperclip className="w-3.5 h-3.5" />
              {t('addAttachment')}
            </button>
            {canAssignWorkOrder && (
              <button
                onClick={() => setShowAssignWO(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
              >
                <Wrench className="w-3.5 h-3.5" />
                {t('assignWorkOrder')}
              </button>
            )}
          </div>
        </div>

        {/* Description & Status Controls */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-xs font-semibold text-slate-500 mb-1.5">
              {lang === 'ar' ? 'وصف المشكلة' : 'Issue Description'}
            </h2>
            <p className="text-sm text-slate-800 leading-relaxed">{trValue(ticket.description)}</p>
          </div>
          {canAssignWorkOrder && (
            <div className="shrink-0">
              <label className="block text-xs font-medium text-slate-500 mb-1">
                {lang === 'ar' ? 'حالة التذكرة' : 'Ticket Status'}
              </label>
              <select
                value={ticket.status}
                onChange={async (e) => {
                  await apiRequest(`/tickets/${ticket.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status: e.target.value }),
                  });
                  await refreshTicketDetail(ticket.id);
                  loadData();
                }}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="Open">{trValue('Open')}</option>
                <option value="In Review">{trValue('In Review')}</option>
                <option value="Assigned">{trValue('Assigned')}</option>
                <option value="In Progress">{trValue('In Progress')}</option>
                <option value="Completed">{trValue('Completed')}</option>
                <option value="Closed">{trValue('Closed')}</option>
              </select>
            </div>
          )}
        </div>

        {/* Work Orders + Attachments */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {lang === 'ar' ? 'أوامر العمل' : 'Work Orders'} ({ticketDetail.workOrders.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {ticketDetail.workOrders.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">
                  {lang === 'ar' ? 'لم يتم إسناد أي أمر عمل لمقاول بعد.' : 'No contractor work orders dispatched yet.'}
                </p>
              ) : (
                ticketDetail.workOrders.map((wo) => (
                  <div key={wo.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {wo.work_order_number}
                        </span>
                        <span className="text-xs text-slate-500 ms-2">
                          {wo.contractor_name}
                          {wo.company_name ? ` (${trValue(wo.company_name)})` : ''}
                        </span>
                      </div>
                      <StatusText status={wo.status} />
                    </div>
                    <p className="text-xs text-slate-700">{trValue(wo.scope_of_work)}</p>
                    <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                      <span className="font-mono tabular-nums">
                        {lang === 'ar' ? 'الموعد:' : 'Scheduled:'} {formatDate(wo.scheduled_date)} ·{' '}
                        {lang === 'ar' ? 'المقدّر:' : 'Est:'} {formatCurrency(wo.estimated_cost)}
                        {wo.actual_cost > 0
                          ? ` · ${lang === 'ar' ? 'الفعلي:' : 'Actual:'} ${formatCurrency(wo.actual_cost)}`
                          : ''}
                      </span>
                      {(isContractor || canAssignWorkOrder) && (
                        <button
                          onClick={() => setEditingWO(wo)}
                          className="text-blue-600 font-medium hover:underline"
                        >
                          {t('updateProgress')}
                        </button>
                      )}
                    </div>
                    {wo.completion_notes && (
                      <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-100">
                        {lang === 'ar' ? 'ملاحظات:' : 'Notes:'} {trValue(wo.completion_notes)}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {lang === 'ar' ? 'المرفقات' : 'Attachments'} ({ticketDetail.attachments.length})
              </h2>
            </div>
            <div className="p-4">
              {ticketDetail.attachments.length === 0 ? (
                <p className="text-sm text-slate-500">
                  {lang === 'ar' ? 'لا توجد صور أو ملفات مرفقة.' : 'No photos or files attached.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ticketDetail.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="border border-slate-200 rounded-md overflow-hidden bg-slate-50"
                    >
                      <SafeImage
                        src={att.file_url}
                        alt={att.file_name}
                        className="w-full h-32 object-cover"
                        fallbackTitle={att.file_name}
                      />
                      <div className="p-2 bg-white text-xs">
                        <p className="font-medium text-slate-800 truncate">{att.file_name}</p>
                        <p className="text-slate-500">
                          {lang === 'ar' ? 'بواسطة' : 'By'} {att.uploaded_by_name}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Status History Timeline */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('ticketStatusHistory')}
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {ticketDetail.statusHistory.map((h) => (
              <div key={h.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    {h.from_status && (
                      <>
                        <span className="text-slate-500">{trValue(h.from_status)}</span>
                        <span className="text-slate-400 rtl:rotate-180">→</span>
                      </>
                    )}
                    <StatusText status={h.to_status} />
                    <span className="text-slate-500">
                      {lang === 'ar' ? 'بواسطة' : 'by'} {h.changed_by_name}
                    </span>
                  </div>
                  {h.note && <p className="text-xs text-slate-600 mt-1">{trValue(h.note)}</p>}
                </div>
                <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                  {formatDate(h.changed_at)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {showAssignWO && (
          <AssignWorkOrderModal
            ticketId={ticket.id}
            contractors={contractors}
            onClose={() => setShowAssignWO(false)}
            onSaved={async () => {
              setShowAssignWO(false);
              await refreshTicketDetail(ticket.id);
              loadData();
            }}
          />
        )}

        {editingWO && (
          <UpdateWorkOrderModal
            workOrder={editingWO}
            onClose={() => setEditingWO(null)}
            onSaved={async () => {
              setEditingWO(null);
              await refreshTicketDetail(ticket.id);
              loadData();
            }}
          />
        )}

        {showAddAttachment && (
          <AddAttachmentModal
            ticketId={ticket.id}
            onClose={() => setShowAddAttachment(false)}
            onSaved={async () => {
              setShowAddAttachment(false);
              await refreshTicketDetail(ticket.id);
            }}
          />
        )}
      </div>
    );
  }

  const filteredTickets = tickets.filter((t) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      t.ticket_number.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      trValue(t.title).toLowerCase().includes(q) ||
      trValue(t.description).toLowerCase().includes(q) ||
      (t.property_name || '').toLowerCase().includes(q) ||
      trValue(t.property_name).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || t.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const filteredWorkOrders = workOrders.filter((w) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      w.work_order_number.toLowerCase().includes(q) ||
      (w.ticket_title || '').toLowerCase().includes(q) ||
      trValue(w.ticket_title).toLowerCase().includes(q) ||
      trValue(w.scope_of_work).toLowerCase().includes(q) ||
      (w.property_name || '').toLowerCase().includes(q) ||
      trValue(w.property_name).toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'All' || w.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {isContractor ? t('assignedWorkOrdersTitle') : t('maintenanceTitle')}
          </h1>
          <p className="text-sm text-slate-500">
            {isContractor ? t('contractorMaintSub') : t('maintenanceSub')}
          </p>
        </div>
        {!isContractor && (
          <button
            onClick={() => setShowCreateTicket(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('submitMaintReq')}
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {!isContractor && (
            <button
              onClick={() => {
                setTab('tickets');
                setStatusFilter('All');
              }}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'tickets'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('ticketsTab')} ({tickets.length})
            </button>
          )}
          {!isTenant && (
            <button
              onClick={() => {
                setTab('workorders');
                setStatusFilter('All');
              }}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'workorders'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('workOrdersTab')} ({workOrders.length})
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
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
          >
            <option value="All">{t('allStatuses')}</option>
            {tab === 'tickets' ? (
              <>
                <option value="Open">{trValue('Open')}</option>
                <option value="Assigned">{trValue('Assigned')}</option>
                <option value="In Progress">{trValue('In Progress')}</option>
                <option value="Completed">{trValue('Completed')}</option>
                <option value="Closed">{trValue('Closed')}</option>
              </>
            ) : (
              <>
                <option value="Assigned">{trValue('Assigned')}</option>
                <option value="Accepted">{trValue('Accepted')}</option>
                <option value="In Progress">{trValue('In Progress')}</option>
                <option value="Completed">{trValue('Completed')}</option>
              </>
            )}
          </select>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'tickets' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'رقم التذكرة' : 'Ticket #'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المشكلة' : 'Issue'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'التصنيف' : 'Category'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الأولوية' : 'Priority'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                  <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'التحديث' : 'Updated'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredTickets.map((tk) => (
                  <tr
                    key={tk.id}
                    onClick={() => setSelectedTicketId(tk.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700">
                      {tk.ticket_number}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 max-w-xs truncate">
                      {trValue(tk.title)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {trValue(tk.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {tk.unit_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{trValue(tk.category)}</td>
                    <td className="py-3 px-4">
                      <PriorityText priority={tk.priority} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={tk.status} />
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs tabular-nums text-slate-500">
                      {formatDate(tk.updated_at)}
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
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'أمر العمل' : 'Work Order'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'العقار والوحدة' : 'Property & Unit'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المقاول' : 'Contractor'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'نطاق العمل' : 'Scope of Work'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الموعد' : 'Scheduled'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                  <th className="py-2.5 px-4 text-end">{t('action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredWorkOrders.map((wo) => (
                  <tr key={wo.id} className="hover:bg-slate-50">
                    <td
                      onClick={() => setSelectedTicketId(wo.ticket_id)}
                      className="py-3 px-4 font-mono text-xs font-semibold text-blue-700 cursor-pointer hover:underline"
                    >
                      {wo.work_order_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {trValue(wo.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {wo.unit_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{wo.contractor_name}</td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-xs truncate">
                      {trValue(wo.scope_of_work)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDate(wo.scheduled_date)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={wo.status} />
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        onClick={() => setEditingWO(wo)}
                        className="text-xs font-medium text-blue-600 hover:underline"
                      >
                        {t('update')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreateTicket && (
        <CreateTicketModal
          units={units}
          onClose={() => setShowCreateTicket(false)}
          onSaved={() => {
            setShowCreateTicket(false);
            loadData();
          }}
        />
      )}

      {editingWO && !selectedTicketId && (
        <UpdateWorkOrderModal
          workOrder={editingWO}
          onClose={() => setEditingWO(null)}
          onSaved={() => {
            setEditingWO(null);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function CreateTicketModal({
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
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Plumbing');
  const [priority, setPriority] = useState('Medium');
  const [description, setDescription] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/tickets', {
        method: 'POST',
        body: JSON.stringify({
          unit_id: Number(unitId),
          title,
          category,
          priority,
          description,
          attachment_url: attachmentUrl || undefined,
          attachment_name: attachmentUrl ? 'submitted-photo.jpg' : undefined,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to submit ticket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">{t('submitMaintReq')}</h3>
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
                  {trValue(u.property_name)} · {lang === 'ar' ? 'وحدة' : 'Unit'} {u.unit_number}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'عنوان المشكلة *' : 'Issue Title *'}
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'ar' ? 'مثال: صوت في مروحة الحمام' : 'e.g. Bathroom exhaust fan noisy'}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'التصنيف' : 'Category'}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Plumbing">{trValue('Plumbing')}</option>
                <option value="Electrical">{trValue('Electrical')}</option>
                <option value="HVAC">{trValue('HVAC')}</option>
                <option value="Appliance">{trValue('Appliance')}</option>
                <option value="Structural">{trValue('Structural')}</option>
                <option value="General">{trValue('General')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الأولوية' : 'Priority'}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Low">{trValue('Low')}</option>
                <option value="Medium">{trValue('Medium')}</option>
                <option value="High">{trValue('High')}</option>
                <option value="Urgent">{trValue('Urgent')}</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('description')} *
            </label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'رابط المرفق (اختياري)' : 'Attachment URL (optional)'}
            </label>
            <input
              dir="ltr"
              value={attachmentUrl}
              onChange={(e) => setAttachmentUrl(e.target.value)}
              placeholder="/src/assets/images/..."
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
              {saving ? t('saving') : lang === 'ar' ? 'إرسال الطلب' : 'Submit Ticket'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssignWorkOrderModal({
  ticketId,
  contractors,
  onClose,
  onSaved,
}: {
  ticketId: number;
  contractors: StaffLookupUser[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [contractorId, setContractorId] = useState(
    contractors[0] ? String(contractors[0].id) : ''
  );
  const [scope, setScope] = useState('');
  const [scheduledDate, setScheduledDate] = useState('2026-11-26');
  const [estimatedCost, setEstimatedCost] = useState('250');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest('/work-orders', {
        method: 'POST',
        body: JSON.stringify({
          ticket_id: ticketId,
          contractor_id: Number(contractorId),
          scope_of_work: scope,
          scheduled_date: scheduledDate,
          estimated_cost: Number(estimatedCost),
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to assign work order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">{t('assignWorkOrder')}</h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'المقاول *' : 'Contractor *'}
            </label>
            <select
              required
              value={contractorId}
              onChange={(e) => setContractorId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {contractors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} — {trValue(c.company_name)} ({trValue(c.specialty)})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الموعد المجدول *' : 'Scheduled Date *'}
              </label>
              <input
                type="date"
                required
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'التكلفة التقديرية ($)' : 'Est. Cost ($)'}
              </label>
              <input
                type="number"
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'نطاق العمل *' : 'Scope of Work *'}
            </label>
            <textarea
              rows={3}
              required
              value={scope}
              onChange={(e) => setScope(e.target.value)}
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
              {saving ? t('saving') : lang === 'ar' ? 'إسناد أمر العمل' : 'Dispatch Work Order'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UpdateWorkOrderModal({
  workOrder,
  onClose,
  onSaved,
}: {
  workOrder: WorkOrderItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [status, setStatus] = useState<string>(workOrder.status);
  const [actualCost, setActualCost] = useState(String(workOrder.actual_cost || 0));
  const [notes, setNotes] = useState(workOrder.completion_notes || '');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest(`/work-orders/${workOrder.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          actual_cost: Number(actualCost),
          completion_notes: notes,
        }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to update work order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? `تحديث ${workOrder.work_order_number}` : `Update ${workOrder.work_order_number}`}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('status')}</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Assigned">{trValue('Assigned')}</option>
                <option value="Accepted">{trValue('Accepted')}</option>
                <option value="In Progress">{trValue('In Progress')}</option>
                <option value="Completed">{trValue('Completed')}</option>
                <option value="Cancelled">{trValue('Cancelled')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'التكلفة الفعلية ($)' : 'Actual Cost ($)'}
              </label>
              <input
                type="number"
                step="0.01"
                value={actualCost}
                onChange={(e) => setActualCost(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'ملاحظات التقدم والإنجاز' : 'Progress / Completion Notes'}
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                lang === 'ar'
                  ? 'وثّق قطع الغيار المستخدمة وملخص الإنجاز...'
                  : 'Document parts used, findings, or completion summary...'
              }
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
              {saving ? t('saving') : lang === 'ar' ? 'حفظ التحديث' : 'Save Update'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddAttachmentModal({
  ticketId,
  onClose,
  onSaved,
}: {
  ticketId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [fileName, setFileName] = useState('inspection-photo.jpg');
  const [fileUrl, setFileUrl] = useState('/src/assets/images/unit_interior_living_1795561465455.jpg');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await apiRequest(`/tickets/${ticketId}/attachments`, {
        method: 'POST',
        body: JSON.stringify({ file_name: fileName, file_url: fileUrl }),
      });
      onSaved();
    } catch (e: any) {
      setErr(e?.message || 'Failed to add attachment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'إضافة مرفق للتذكرة' : 'Add Ticket Attachment'}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'اسم الملف *' : 'File Name *'}
            </label>
            <input
              required
              dir="ltr"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'رابط الملف *' : 'File URL *'}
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
              {saving ? t('saving') : lang === 'ar' ? 'حفظ المرفق' : 'Save Attachment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
