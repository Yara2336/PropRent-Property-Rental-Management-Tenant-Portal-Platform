import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  ImageOff,
  MinusCircle,
  PlayCircle,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../i18n.tsx';

/* ============================================================
   StatusText
   ============================================================ */

type StatusTone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

function getStatusTone(status: string): StatusTone {
  switch (status) {
    case 'Active':
    case 'Occupied':
    case 'Paid':
    case 'Signed':
    case 'Completed':
    case 'Approved':
    case 'Recorded':
    case 'Resolved':
    case 'Credit':
      return 'success';

    case 'Expiring Soon':
    case 'Partially Paid':
    case 'Pending':
    case 'Pending Signature':
    case 'Pending Verification':
    case 'Under Review':
    case 'Under Renovation':
    case 'Reserved':
    case 'Assigned':
    case 'In Review':
    case 'Medium':
    case 'New':
      return 'warning';

    case 'In Progress':
    case 'Accepted':
    case 'Open':
    case 'Vacant':
      return 'info';

    case 'Overdue':
    case 'Urgent':
    case 'High':
    case 'Rejected':
    case 'Declined':
    case 'Failed':
    case 'Suspended':
    case 'Debit':
      return 'danger';

    case 'Maintenance':
      return 'warning';

    case 'Expired':
    case 'Terminated':
    case 'Cancelled':
    case 'Void':
    case 'Closed':
    case 'Inactive':
    case 'Low':
    default:
      return 'neutral';
  }
}

const STATUS_ICONS: Record<StatusTone, React.ReactNode> = {
  success: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  warning: <Clock className="w-3.5 h-3.5 shrink-0" />,
  info: <PlayCircle className="w-3.5 h-3.5 shrink-0" />,
  danger: <AlertCircle className="w-3.5 h-3.5 shrink-0" />,
  neutral: <MinusCircle className="w-3.5 h-3.5 shrink-0" />,
};

const STATUS_CLASSES: Record<StatusTone, string> = {
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  info: 'text-blue-700',
  danger: 'text-red-700',
  neutral: 'text-slate-500',
};

export function StatusText({ status }: { status: string }) {
  const { trValue, lang } = useI18n();
  const normalized = status || (lang === 'ar' ? 'غير معروف' : 'Unknown');
  const tone = getStatusTone(normalized);

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${STATUS_CLASSES[tone]}`}
    >
      {STATUS_ICONS[tone]}
      <span>{trValue(normalized)}</span>
    </span>
  );
}

/* ============================================================
   PriorityText
   ============================================================ */

type PriorityTone = 'urgent' | 'high' | 'medium' | 'low';

function getPriorityTone(priority: string): PriorityTone {
  switch (priority) {
    case 'Urgent':
      return 'urgent';
    case 'High':
      return 'high';
    case 'Medium':
      return 'medium';
    default:
      return 'low';
  }
}

const PRIORITY_CLASSES: Record<PriorityTone, string> = {
  urgent: 'text-red-700 font-semibold',
  high: 'text-amber-700 font-semibold',
  medium: 'text-blue-700 font-medium',
  low: 'text-slate-500 font-medium',
};

export function PriorityText({ priority }: { priority: string }) {
  const { trValue } = useI18n();
  const tone = getPriorityTone(priority);

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${PRIORITY_CLASSES[tone]}`}
    >
      {tone === 'urgent' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
      {tone === 'high' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
      <span>{trValue(priority)}</span>
    </span>
  );
}

/* ============================================================
   SafeImage — lazy + blur-up + fallback
   ============================================================ */

interface SafeImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  /** تفعيل lazy loading — افتراضي: true */
  lazy?: boolean;
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  lazy = true,
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Fallback: no src أو فشل التحميل
  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-400 ${className}`}
        role="img"
        aria-label={alt}
      >
        <ImageOff className="w-7 h-7 mb-1.5 opacity-60" />
        {fallbackTitle && (
          <span className="text-xs font-medium text-slate-500 px-3 text-center truncate max-w-full">
            {fallbackTitle}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* Placeholder يظهر لحد ما الصورة تحمّل */}
      {!loaded && (
        <div
          className="absolute inset-0 bg-gradient-to-br from-slate-100 to-slate-200 animate-pulse"
          aria-hidden="true"
        />
      )}

      <img
        src={src}
        alt={alt}
        loading={lazy ? 'lazy' : 'eager'}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        onLoad={() => setLoaded(true)}
        className={`w-full h-full object-cover transition-opacity duration-500 ease-out ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}