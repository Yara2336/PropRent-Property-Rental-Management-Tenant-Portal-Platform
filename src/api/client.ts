// Session Bearer token held exclusively in memory (never localStorage/sessionStorage).
// Browser session persistence across refresh relies on HttpOnly cookie set by the backend.
let authToken: string | null = null;
let unauthorizedListener: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setOnUnauthorizedListener(listener: (() => void) | null): void {
  unauthorizedListener = listener;
}

export class ApiError extends Error {
  status: number;
  data?: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

const res = await fetch(`${API_BASE_URL}/api${path}`, {
    ...options,
    credentials: options.credentials ?? 'same-origin',
    headers,
  });

  const text = await res.text();
  let parsed: any = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    const looksLikeHtml = /^\s*</.test(text);
    parsed = {
      error: looksLikeHtml
        ? res.status === 403
          ? 'You do not have permission to perform this action.'
          : `Unexpected server response (${res.status}).`
        : text || 'Unexpected server response',
    };
  }

  if (!res.ok) {
    if (
      res.status === 401 &&
      unauthorizedListener &&
      !path.startsWith('/auth/')
    ) {
      unauthorizedListener();
    }
    throw new ApiError(
      parsed?.error || `Request failed (${res.status})`,
      res.status,
      parsed
    );
  }

  return parsed as T;
}

export function formatCurrency(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = dateStr.slice(0, 10);
  return clean;
}
