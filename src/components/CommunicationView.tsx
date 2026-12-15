import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, MessageSquare, Plus, Send } from 'lucide-react';
import { apiRequest, formatDate } from '../api/client.ts';
import type {
  AuthUser,
  MessageItem,
  MessageThreadItem,
  NotificationItem,
  PropertyItem,
} from '../types.ts';
import { StatusText } from './StatusText.tsx';
import { useI18n } from '../i18n.tsx';

interface CommunicationViewProps {
  user: AuthUser;
  onNotificationsChanged: () => void;
}

export function CommunicationView({ user, onNotificationsChanged }: CommunicationViewProps) {
  const { lang, t, trValue } = useI18n();
  const [tab, setTab] = useState<'messages' | 'notifications'>('messages');
  const [threads, setThreads] = useState<MessageThreadItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [properties, setProperties] = useState<PropertyItem[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<number | null>(null);
  const [activeThread, setActiveThread] = useState<MessageThreadItem | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [replyText, setReplyText] = useState('');
  const [showNewThread, setShowNewThread] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [tRes, nRes, pRes] = await Promise.all([
        apiRequest<{ threads: MessageThreadItem[] }>('/threads'),
        apiRequest<{ notifications: NotificationItem[] }>('/notifications'),
        apiRequest<{ properties: PropertyItem[] }>('/properties'),
      ]);
      setThreads(tRes.threads || []);
      setNotifications(nRes.notifications || []);
      setProperties(pRes.properties || []);
      if (!selectedThreadId && tRes.threads && tRes.threads.length > 0) {
        setSelectedThreadId(tRes.threads[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load communications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const loadThreadMessages = async (id: number) => {
    const res = await apiRequest<{ thread: MessageThreadItem; messages: MessageItem[] }>(
      `/threads/${id}`
    );
    setActiveThread(res.thread);
    setMessages(res.messages || []);
  };

  useEffect(() => {
    if (selectedThreadId) {
      loadThreadMessages(selectedThreadId).catch((err) =>
        setError(err?.message || 'Failed to load thread.')
      );
    }
  }, [selectedThreadId]);

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThreadId || !replyText.trim()) return;
    try {
      await apiRequest(`/threads/${selectedThreadId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: replyText.trim() }),
      });
      setReplyText('');
      await loadThreadMessages(selectedThreadId);
      const tRes = await apiRequest<{ threads: MessageThreadItem[] }>('/threads');
      setThreads(tRes.threads || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to send message.');
    }
  };

  const toggleThreadStatus = async () => {
    if (!activeThread) return;
    const nextStatus = activeThread.status === 'Open' ? 'Resolved' : 'Open';
    await apiRequest(`/threads/${activeThread.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadThreadMessages(activeThread.id);
    const tRes = await apiRequest<{ threads: MessageThreadItem[] }>('/threads');
    setThreads(tRes.threads || []);
  };

  const markNotificationRead = async (id: number) => {
    await apiRequest(`/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    onNotificationsChanged();
  };

  const markAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    onNotificationsChanged();
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('commTitle')}</h1>
          <p className="text-sm text-slate-500">{t('commSub')}</p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {tab === 'notifications' && unreadCount > 0 && (
            <button
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              {t('markAllRead')}
            </button>
          )}
          <button
            onClick={() => setShowNewThread(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md"
          >
            <Plus className="w-4 h-4" />
            {t('newMessageThread')}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        <button
          onClick={() => setTab('messages')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'messages'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {t('messageThreadsTab')} ({threads.length})
        </button>
        <button
          onClick={() => setTab('notifications')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'notifications'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {t('notificationsTab')} ({unreadCount} {lang === 'ar' ? 'غير مقروء' : 'unread'})
        </button>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">{trValue(error)}</div>
      )}

      {loading ? (
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : tab === 'messages' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 bg-white border border-slate-200 rounded-lg overflow-hidden min-h-[460px]">
          {/* Threads Sidebar */}
          <div className="border-b lg:border-b-0 lg:border-e border-slate-200 divide-y divide-slate-100">
            {threads.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                {lang === 'ar' ? 'لا توجد محادثات بعد.' : 'No message threads yet.'}
              </div>
            ) : (
              threads.map((th) => (
                <button
                  key={th.id}
                  onClick={() => setSelectedThreadId(th.id)}
                  className={`w-full text-start p-4 transition-colors ${
                    selectedThreadId === th.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 line-clamp-1">{trValue(th.subject)}</p>
                    <StatusText status={th.status} />
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {trValue(th.property_name) || trValue('General')} · {lang === 'ar' ? 'بواسطة' : 'Started by'}{' '}
                    {th.creator_name}
                  </p>
                  {th.last_message && (
                    <p className="text-xs text-slate-600 mt-1.5 line-clamp-1">{trValue(th.last_message)}</p>
                  )}
                </button>
              ))
            )}
          </div>

          {/* Active Conversation */}
          <div className="lg:col-span-2 flex flex-col justify-between">
            {!activeThread ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-400">
                <MessageSquare className="w-8 h-8 mb-2" />
                <p className="text-sm">
                  {lang === 'ar' ? 'اختر محادثة لعرض الرسائل.' : 'Select a thread to view messages.'}
                </p>
              </div>
            ) : (
              <>
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{trValue(activeThread.subject)}</h2>
                    <p className="text-xs text-slate-500">
                      {trValue(activeThread.property_name) || trValue('General')}
                      {activeThread.related_entity_type
                        ? ` · ${lang === 'ar' ? 'مرجع:' : 'Ref:'} ${trValue(activeThread.related_entity_type)} #${activeThread.related_entity_id}`
                        : ''}
                    </p>
                  </div>
                  <button
                    onClick={toggleThreadStatus}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                  >
                    {activeThread.status === 'Open'
                      ? lang === 'ar'
                        ? 'تحديد كمحلول'
                        : 'Mark Resolved'
                      : lang === 'ar'
                        ? 'إعادة فتح المحادثة'
                        : 'Reopen Thread'}
                  </button>
                </div>

                <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[340px]">
                  {messages.map((m) => {
                    const isSelf = m.sender_id === user.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                      >
                        <div className="text-xs text-slate-500 mb-1">
                          <span className="font-medium text-slate-700">{m.sender_name}</span> ·{' '}
                          <span>{trValue(m.sender_role)}</span> ·{' '}
                          <span className="font-mono tabular-nums">{formatDate(m.created_at)}</span>
                        </div>
                        <div
                          className={`max-w-lg px-4 py-2.5 rounded-lg text-sm leading-relaxed ${
                            isSelf
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}
                        >
                          {trValue(m.body)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={sendReply}
                  className="p-4 border-t border-slate-200 bg-slate-50 flex items-center gap-2.5"
                >
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={lang === 'ar' ? 'اكتب رداً...' : 'Write a reply...'}
                    className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={!replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium rounded-md"
                  >
                    <Send className="w-3.5 h-3.5 rtl:rotate-180" />
                    {t('send')}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {notifications.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {lang === 'ar' ? 'لا توجد إشعارات حالياً.' : 'No notifications in your inbox.'}
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-4 flex items-start justify-between gap-4 ${
                  n.is_read ? 'bg-white' : 'bg-blue-50/40'
                }`}
              >
                <div className="flex items-start gap-3">
                  <Bell
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      n.is_read ? 'text-slate-400' : 'text-blue-600'
                    }`}
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">{trValue(n.title)}</p>
                      <span className="text-xs text-slate-500">· {trValue(n.category)}</span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{trValue(n.body)}</p>
                    <p className="text-xs text-slate-400 font-mono tabular-nums mt-1">
                      {formatDate(n.created_at)}
                    </p>
                  </div>
                </div>
                {!n.is_read && (
                  <button
                    onClick={() => markNotificationRead(n.id)}
                    className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-white border border-slate-200 hover:bg-slate-50 rounded shrink-0"
                  >
                    {t('markRead')}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {showNewThread && (
        <NewThreadModal
          properties={properties}
          onClose={() => setShowNewThread(false)}
          onSaved={async (newId) => {
            setShowNewThread(false);
            await loadAll();
            setSelectedThreadId(newId);
            setTab('messages');
          }}
        />
      )}
    </div>
  );
}

function NewThreadModal({
  properties,
  onClose,
  onSaved,
}: {
  properties: PropertyItem[];
  onClose: () => void;
  onSaved: (newId: number) => void;
}) {
  const { lang, t, trValue } = useI18n();
  const [propertyId, setPropertyId] = useState(properties[0] ? String(properties[0].id) : '');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const res = await apiRequest<{ id: number }>('/threads', {
        method: 'POST',
        body: JSON.stringify({
          property_id: propertyId ? Number(propertyId) : null,
          subject,
          body,
        }),
      });
      onSaved(res.id);
    } catch (e: any) {
      setErr(e?.message || 'Failed to create thread.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6">
        <h3 className="text-lg font-semibold text-slate-900">
          {lang === 'ar' ? 'بدء محادثة جديدة' : 'Start Message Thread'}
        </h3>
        {err && <div className="mt-3 p-2.5 bg-red-50 text-xs text-red-700 rounded">{trValue(err)}</div>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'العقار المرتبط' : 'Related Property'}
            </label>
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">{lang === 'ar' ? 'استفسار عام' : 'General Inquiry'}</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {trValue(p.name)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الموضوع *' : 'Subject *'}
            </label>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {lang === 'ar' ? 'الرسالة *' : 'Message *'}
            </label>
            <textarea
              rows={3}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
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
              {saving ? t('saving') : lang === 'ar' ? 'إرسال الرسالة' : 'Send Message'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
