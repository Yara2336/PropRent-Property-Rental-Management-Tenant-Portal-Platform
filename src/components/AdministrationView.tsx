import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  MessageCircle,
  Plus,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type { AuditEventItem } from '../types.ts';
import { StatusText } from './StatusText.tsx';
import { useI18n } from '../i18n.tsx';

export interface InviteResult {
  email: string;
  full_name: string;
  phone: string;
  inviteToken: string;
  inviteUrl: string;
  expiresAt: string;
}

function buildWhatsAppInviteHref(invite: InviteResult, lang: 'en' | 'ar'): string {
  const digits = (invite.phone || '').replace(/[^\d]/g, '');
  const message =
    lang === 'ar'
      ? `مرحباً ${invite.full_name}، تم إنشاء حسابك في منصة بروب رينت.\nافتح رابط الدعوة التالي (للاستخدام مرة واحدة) لتعيين كلمة المرور وتفعيل حسابك:\n${invite.inviteUrl}\n\nأو استخدم بيانات التفعيل:\nالبريد: ${invite.email}\nرمز الدعوة: ${invite.inviteToken}`
      : `Hello ${invite.full_name}, your PropRent account has been created.\nOpen this single-use invitation link to set your password and activate your account:\n${invite.inviteUrl}\n\nOr enter manually:\nEmail: ${invite.email}\nToken: ${invite.inviteToken}`;
  const encoded = encodeURIComponent(message);
  return digits.length >= 7 ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function AdministrationView() {
  const { lang, t, trValue } = useI18n();
  const [tab, setTab] = useState<'users' | 'roles' | 'audit'>('users');
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);
  const [issuingInviteId, setIssuingInviteId] = useState<number | null>(null);
  const [resetResult, setResetResult] = useState<{
    email: string;
    resetToken: string;
    expiresAt: string;
  } | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [uRes, rRes, aRes] = await Promise.all([
        apiRequest<{ users: any[] }>('/admin/users'),
        apiRequest<{ roles: any[] }>('/admin/roles'),
        apiRequest<{ events: AuditEventItem[] }>('/admin/audit-events'),
      ]);
      setUsers(uRes.users || []);
      setRoles(rRes.roles || []);
      setEvents(aRes.events || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load administration data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const issueInviteLink = async (userId: number) => {
    setIssuingInviteId(userId);
    setError(null);
    try {
      const res = await apiRequest<InviteResult>(`/admin/users/${userId}/invite`, {
        method: 'POST',
      });
      setInviteResult(res);
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to generate invitation link.');
    } finally {
      setIssuingInviteId(null);
    }
  };

  const issueResetToken = async (userId: number) => {
    setError(null);
    try {
      const res = await apiRequest<{ email: string; resetToken: string; expiresAt: string }>(
        `/admin/users/${userId}/reset-token`,
        { method: 'POST' }
      );
      setResetResult(res);
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to generate reset token.');
    }
  };

  const updateUserStatus = async (userId: number, status: string) => {
    setError(null);
    try {
      await apiRequest(`/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update user.');
    }
  };

  const updateUserRole = async (userId: number, roleId: number) => {
    setError(null);
    try {
      await apiRequest(`/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role_id: roleId }),
      });
      loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update role.');
    }
  };

  const filteredUsers = users.filter((u) => {
    const q = search.toLowerCase();
    return (
      !q ||
      u.full_name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role_name.toLowerCase().includes(q) ||
      trValue(u.role_name).toLowerCase().includes(q)
    );
  });

  const filteredEvents = events.filter((ev) => {
    const q = search.toLowerCase();
    return (
      !q ||
      ev.action.toLowerCase().includes(q) ||
      trValue(ev.action).toLowerCase().includes(q) ||
      ev.summary.toLowerCase().includes(q) ||
      trValue(ev.summary).toLowerCase().includes(q) ||
      (ev.actor_name || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('adminTitle')}</h1>
          <p className="text-sm text-slate-500">{t('adminSub')}</p>
        </div>
        <button
          onClick={() => setShowCreateUser(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {t('addUser')}
        </button>
      </div>

      {resetResult && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between gap-4">
          <div className="text-xs text-blue-900">
            <span className="font-semibold">
              {lang === 'ar' ? 'تم إصدار رمز إعادة تعيين لمرة واحدة' : 'One-Time Reset Code Generated'}
            </span>{' '}
            {lang === 'ar' ? 'لـ' : 'for'}{' '}
            <span className="font-medium" dir="ltr">{resetResult.email}</span>:{' '}
            <code className="px-2 py-0.5 bg-white border border-blue-200 rounded font-mono font-bold" dir="ltr">
              {resetResult.resetToken}
            </code>{' '}
            ({lang === 'ar' ? 'ينتهي في' : 'Expires'} {resetResult.expiresAt} UTC)
          </div>
          <button
            onClick={() => setResetResult(null)}
            className="text-xs font-medium text-blue-700 hover:underline shrink-0"
          >
            {t('dismiss')}
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            onClick={() => setTab('users')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'users'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('usersTab')} ({users.length})
          </button>
          <button
            onClick={() => setTab('roles')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'roles'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('rolesTab')} ({roles.length})
          </button>
          <button
            onClick={() => setTab('audit')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'audit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('auditTab')} ({events.length})
          </button>
        </div>

        {tab !== 'roles' && (
          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('search')}
              className="w-full ps-9 pe-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'users' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الاسم والبريد' : 'Name & Email'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الدور' : 'Role'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'حالة التفعيل' : 'Credentials'}</th>
                  <th className="py-2.5 px-4">{t('status')}</th>
                  <th className="py-2.5 px-4 text-end">{t('actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredUsers.map((u) => {
                  const toggleTargetStatus =
                    u.status === 'Suspended' ? (u.is_activated ? 'Active' : 'Invited') : 'Suspended';
                  return (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{u.full_name}</div>
                        <div className="text-xs text-slate-500 text-start" dir="ltr">{u.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.role_id}
                          onChange={(e) => updateUserRole(u.id, Number(e.target.value))}
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {trValue(r.name)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {u.is_activated
                          ? lang === 'ar'
                            ? 'كلمة المرور مفعّلة'
                            : 'Password Set'
                          : lang === 'ar'
                            ? 'بانتظار التفعيل'
                            : 'Awaiting Activation'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={u.status} />
                      </td>
                      <td className="py-3 px-4 text-end">
                        <div className="inline-flex items-center gap-2">
                          {!u.is_activated && u.status !== 'Suspended' ? (
                            <button
                              onClick={() => issueInviteLink(u.id)}
                              disabled={issuingInviteId === u.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded disabled:opacity-50"
                            >
                              <Link2 className="w-3 h-3" />
                              {issuingInviteId === u.id
                                ? lang === 'ar'
                                  ? 'جارٍ التوليد...'
                                  : 'Generating...'
                                : lang === 'ar'
                                  ? 'رابط الدعوة'
                                  : 'Invite Link'}
                            </button>
                          ) : u.is_activated ? (
                            <button
                              onClick={() => issueResetToken(u.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded"
                            >
                              <KeyRound className="w-3 h-3" />
                              {t('resetCodeBtn')}
                            </button>
                          ) : null}
                          <button
                            onClick={() => updateUserStatus(u.id, toggleTargetStatus)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded"
                          >
                            {u.status === 'Suspended' ? t('activateBtn') : t('suspendBtn')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'roles' ? (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {roles.map((r) => (
            <div key={r.id} className="p-5 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-600" />
                  <h3 className="text-sm font-semibold text-slate-900">{trValue(r.name)}</h3>
                </div>
                <p className="text-xs text-slate-600 mt-1 max-w-2xl">{trValue(r.description)}</p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                {r.user_count} {lang === 'ar' ? 'مستخدمين' : 'users'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'التاريخ والوقت' : 'Timestamp'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'المنفّذ' : 'Actor'}</th>
                  <th className="py-2.5 px-4">{t('action')}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'السجل' : 'Entity'}</th>
                  <th className="py-2.5 px-4">{lang === 'ar' ? 'الملخص' : 'Summary'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {ev.created_at}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700">
                      {ev.actor_name || (lang === 'ar' ? 'النظام' : 'System')}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-blue-700">
                      <span className={lang === 'ar' ? '' : 'font-mono'}>{trValue(ev.action)}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      {trValue(ev.entity_type)}
                      {ev.entity_id ? ` #${ev.entity_id}` : ''}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700">{trValue(ev.summary)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreateUser && (
        <CreateUserModal
          roles={roles}
          onClose={() => setShowCreateUser(false)}
          onSaved={(createdInvite) => {
            setShowCreateUser(false);
            if (createdInvite) {
              setInviteResult(createdInvite);
            }
            loadData();
          }}
        />
      )}

      {inviteResult && (
        <InviteLinkModal
          invite={inviteResult}
          onClose={() => setInviteResult(null)}
        />
      )}
    </div>
  );
}

export function InviteLinkModal({
  invite,
  onClose,
}: {
  invite: InviteResult;
  onClose: () => void;
}) {
  const { lang, t } = useI18n();
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(invite.inviteUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Clipboard API may be unavailable in restricted frames; input remains selectable
    }
  };

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(invite.inviteToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2500);
    } catch {
      // Clipboard API may be unavailable in restricted frames; input remains selectable
    }
  };

  const whatsappHref = buildWhatsAppInviteHref(invite, lang);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              {lang === 'ar' ? 'رابط دعوة وتفعيل الحساب' : 'Account Invitation Link'}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'ar'
                ? `شارك هذا الرابط لمرة واحدة مع ${invite.full_name} (${invite.email}) لتعيين كلمة المرور.`
                : `Share this single-use link with ${invite.full_name} (${invite.email}) so they can set their own password.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100"
            aria-label={t('dismiss')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'رابط التفعيل المباشر' : 'Direct Activation URL'}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={invite.inviteUrl}
                onFocus={(e) => e.target.select()}
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md text-slate-800"
              />
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md shrink-0"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? (lang === 'ar' ? 'تم النسخ' : 'Copied') : lang === 'ar' ? 'نسخ الرابط' : 'Copy Link'}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'رمز الدعوة فقط (للتفعيل اليدوي)' : 'Invitation Token (for manual activation)'}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={invite.inviteToken}
                onFocus={(e) => e.target.select()}
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md text-slate-800"
              />
              <button
                type="button"
                onClick={handleCopyToken}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-md shrink-0"
              >
                {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedToken ? (lang === 'ar' ? 'تم النسخ' : 'Copied') : lang === 'ar' ? 'نسخ الرمز' : 'Copy Token'}
              </button>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span>
              {lang === 'ar' ? 'صالح حتى:' : 'Expires:'}{' '}
              <span className="font-mono font-medium text-slate-800" dir="ltr">
                {invite.expiresAt} UTC
              </span>
            </span>
            {invite.phone && (
              <span dir="ltr" className="font-mono text-slate-700">
                {invite.phone}
              </span>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            {t('dismiss')}
          </button>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
          >
            <MessageCircle className="w-4 h-4" />
            {lang === 'ar' ? 'إرسال عبر واتساب' : 'Send via WhatsApp'}
          </a>
        </div>
      </div>
    </div>
  );
}

function CreateUserModal({
  roles,
  onClose,
  onSaved,
}: {
  roles: any[];
  onClose: () => void;
  onSaved: (invite: InviteResult | null) => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [roleId, setRoleId] = useState(roles[0] ? String(roles[0].id) : '4');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const created = await apiRequest<{ id: number; status: string }>('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          role_id: Number(roleId),
          full_name: fullName,
          email,
          phone,
          company_name: companyName,
          specialty,
        }),
      });
      let invite: InviteResult | null = null;
      if (created?.id && created.status !== 'Suspended') {
        invite = await apiRequest<InviteResult>(`/admin/users/${created.id}/invite`, {
          method: 'POST',
        });
      }
      onSaved(invite);
    } catch (e: any) {
      setErr(e?.message || 'Failed to create user.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'إضافة مستخدم جديد' : 'Add Directory User'}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          {lang === 'ar'
            ? 'بعد الإنشاء، سيظهر لك رابط الدعوة لمرة واحدة لإرساله للمستخدم عبر واتساب أو نسخه.'
            : 'Once created, a single-use invitation link will be generated to share via WhatsApp or copy.'}
        </p>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الدور *' : 'Role *'}
            </label>
            <select
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {trValue(r.name)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الاسم الكامل *' : 'Full Name *'}
            </label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('phone')}</label>
              <input
                dir="ltr"
                placeholder="+2010..."
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'ar' ? 'الشركة' : 'Company'}
              </label>
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'التخصص' : 'Specialty'}
            </label>
            <input
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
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
              {saving ? t('saving') : lang === 'ar' ? 'إنشاء وإصدار الدعوة' : 'Create & Generate Invite'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
