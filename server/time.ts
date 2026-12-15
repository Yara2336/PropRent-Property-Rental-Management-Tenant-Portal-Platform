/**
 * Canonical timezone, calendar arithmetic, and month-end billing date utilities.
 * All scheduled automation checks and date comparisons use APP_TIMEZONE (default UTC).
 */

let warnedInvalidTimeZone = false;

export function getAppTimeZone(): string {
  const configured = process.env.APP_TIMEZONE?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: configured }).format(new Date(0));
    return configured;
  } catch {
    if (!warnedInvalidTimeZone) {
      warnedInvalidTimeZone = true;
      console.warn(
        `[PropRent Time] Invalid APP_TIMEZONE "${configured}". Falling back to "UTC".`
      );
    }
    return 'UTC';
  }
}

export function formatYMDInTimeZone(
  date: Date = new Date(),
  timeZone: string = getAppTimeZone()
): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function todayYMD(
  now: Date = new Date(),
  timeZone: string = getAppTimeZone()
): string {
  return formatYMDInTimeZone(now, timeZone);
}

/**
 * Formats a Date as SQLite's `datetime('now')` UTC format: `YYYY-MM-DD HH:MM:SS`.
 */
export function nowUtcSql(now: Date = new Date()): string {
  return now.toISOString().replace('T', ' ').slice(0, 19);
}

export function nowUtcIso(now: Date = new Date()): string {
  return now.toISOString();
}

export function parseYMD(
  ymd: string
): { year: number; month: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return null;
  }
  const [yStr, mStr, dStr] = ymd.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1) {
    return null;
  }
  const maxDays = daysInMonth(year, month);
  if (day > maxDays) {
    return null;
  }
  return { year, month, day };
}

export function formatYMDParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function clampDayOfMonth(
  year: number,
  month: number,
  desiredDay: number
): number {
  const normalized = Number.isFinite(desiredDay) ? Math.trunc(desiredDay) : 1;
  const maxDay = daysInMonth(year, month);
  return Math.min(Math.max(1, normalized), maxDay);
}

export function billingDueDateForMonth(
  year: number,
  month: number,
  paymentDueDay: number
): string {
  const clamped = clampDayOfMonth(year, month, paymentDueDay);
  return formatYMDParts(year, month, clamped);
}

export function addDaysYMD(ymd: string, deltaDays: number): string {
  const parsed = parseYMD(ymd);
  if (!parsed) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${ymd}"`);
  }
  const utcMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays);
  const d = new Date(utcMs);
  return formatYMDParts(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate()
  );
}

export function daysBetweenYMD(fromYMD: string, toYMD: string): number {
  const a = parseYMD(fromYMD);
  const b = parseYMD(toYMD);
  if (!a || !b) {
    throw new Error(`Invalid YYYY-MM-DD range: "${fromYMD}" -> "${toYMD}"`);
  }
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

export function getYearMonth(ymd: string): string {
  const parsed = parseYMD(ymd);
  if (!parsed) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${ymd}"`);
  }
  return `${String(parsed.year).padStart(4, '0')}-${String(parsed.month).padStart(2, '0')}`;
}

export function getNextYearMonth(
  year: number,
  month: number
): { year: number; month: number; ym: string } {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    year: nextYear,
    month: nextMonth,
    ym: `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`,
  };
}

export function getPreviousYearMonth(ymd: string): {
  year: number;
  month: number;
  ym: string;
  startDate: string;
  endDate: string;
} {
  const parsed = parseYMD(ymd);
  if (!parsed) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${ymd}"`);
  }
  const prevMonth = parsed.month === 1 ? 12 : parsed.month - 1;
  const prevYear = parsed.month === 1 ? parsed.year - 1 : parsed.year;
  const endDay = daysInMonth(prevYear, prevMonth);
  return {
    year: prevYear,
    month: prevMonth,
    ym: `${String(prevYear).padStart(4, '0')}-${String(prevMonth).padStart(2, '0')}`,
    startDate: formatYMDParts(prevYear, prevMonth, 1),
    endDate: formatYMDParts(prevYear, prevMonth, endDay),
  };
}

/**
 * Parses either SQLite `YYYY-MM-DD HH:MM:SS` (UTC) or ISO-8601 strings to epoch milliseconds.
 */
export function parseUtcTimestampMs(ts: string): number | null {
  const trimmed = (ts || '').trim();
  if (!trimmed) return null;
  let normalized = trimmed;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    normalized = `${trimmed.replace(' ', 'T')}Z`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    normalized = `${trimmed}Z`;
  }
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function hoursElapsedSinceUtc(
  ts: string,
  now: Date = new Date()
): number | null {
  const ms = parseUtcTimestampMs(ts);
  if (ms === null) return null;
  return (now.getTime() - ms) / 3_600_000;
}
