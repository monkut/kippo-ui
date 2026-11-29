// Shared date helpers. Two families live here:
//  - display formatting for the user (ja-JP locale strings)
//  - date-key formatting for API params / lexical comparison (LOCAL YYYY-MM-DD)
// plus the month-window helpers used by the assignments UIs.

const DEFAULT_DISPLAY_TIME_ZONE = "Asia/Tokyo";
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const buildDateTimeFormat = (timeZone: string) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

// The timezone instants are displayed in: the signed-in user's profile timezone
// (`effective_timezone_name`, set by AuthProvider), JST until it is known. Module state, read at
// render time: AuthProvider sets it before it publishes the user, so gated routes never render
// with the previous value.
let displayTimeZone = DEFAULT_DISPLAY_TIME_ZONE;
let dateTimeFormat = buildDateTimeFormat(displayTimeZone);

/** Display instants in `timeZone` (IANA name). Empty or unknown to this browser → Asia/Tokyo. */
export function setDisplayTimeZone(timeZone: string | null | undefined): void {
  try {
    dateTimeFormat = buildDateTimeFormat(timeZone || DEFAULT_DISPLAY_TIME_ZONE);
    displayTimeZone = timeZone || DEFAULT_DISPLAY_TIME_ZONE;
  } catch {
    // RangeError: not a timezone name
    displayTimeZone = DEFAULT_DISPLAY_TIME_ZONE;
    dateTimeFormat = buildDateTimeFormat(DEFAULT_DISPLAY_TIME_ZONE);
  }
}

/** Format a date or datetime as a ja-JP date for display, or "-" when empty. */
export function formatDisplayDate(value: string | null | undefined): string {
  if (!value) return "-";
  // A date without a time ("2026-04-01") is a calendar day, the same everywhere. `Date` reads it
  // as UTC midnight, so it is formatted in UTC; an instant shows the date in the display timezone.
  const timeZone = DATE_ONLY_PATTERN.test(value) ? "UTC" : displayTimeZone;
  return new Date(value).toLocaleDateString("ja-JP", { timeZone });
}

/** Format a datetime as "YYYY/MM/DD HH:mm" in the display timezone, or "-" when empty or
 * unparseable. */
export function formatDisplayDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  // Assembled from parts: the locale's own separators and midnight hour vary between engines.
  const parts = Object.fromEntries(
    dateTimeFormat.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

// Format a Date as YYYY-MM-DD using local-time components.
// `toISOString()` would return the UTC date, which is one day earlier than
// the local date for any time before 09:00 in JST (UTC+9) — see issue #52.
export function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "2026-04-01" → "2026-04". */
export function formatMonth(month: string): string {
  return month.slice(0, 7);
}

const MONTH_PARAM_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `?month=` value "YYYY-MM" → first-of-month ISO date "YYYY-MM-01"; null when absent or malformed. */
export function monthFromParam(value: string | null): string | null {
  return value && MONTH_PARAM_PATTERN.test(value) ? `${value}-01` : null;
}

export function firstOfMonth(reference: Date): string {
  const year = reference.getFullYear();
  const month = (reference.getMonth() + 1).toString().padStart(2, "0");
  return `${year}-${month}-01`;
}

export function addMonths(monthStart: string, delta: number): string {
  const [yearStr, monthStr] = monthStart.split("-");
  const totalMonths = Number(yearStr) * 12 + (Number(monthStr) - 1) + delta;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 1).toString().padStart(2, "0");
  return `${year}-${month}-01`;
}

export function firstOfNextMonth(reference: Date): string {
  return addMonths(firstOfMonth(reference), 1);
}

/** Last calendar day of the month containing `monthStart` ("YYYY-MM-01"), as
 * an ISO date string "YYYY-MM-DD". `new Date(year, month+1, 0)` gives the
 * last day of `month` (0-th day of the next month). */
export function lastOfMonth(monthStart: string): string {
  const [yearStr, monthStr] = monthStart.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr); // 1-indexed
  const last = new Date(year, month, 0);
  const dayStr = last.getDate().toString().padStart(2, "0");
  return `${year}-${monthStr}-${dayStr}`;
}

/** Remaining project period (kiconiaworks/kippo#75 R1): from the later of `currentMonth` and the
 * `startDate` month, through the `targetDate` month — the months 参加者を追加 creates rows for.
 * Months are "YYYY-MM-01". Returns null when a date is missing or the period has ended. */
export function remainingPeriod(
  startDate: string | null | undefined,
  targetDate: string | null | undefined,
  currentMonth: string,
): { from: string; to: string } | null {
  if (!startDate || !targetDate) return null;
  const startMonth = `${formatMonth(startDate)}-01`;
  const from = startMonth > currentMonth ? startMonth : currentMonth;
  const to = `${formatMonth(targetDate)}-01`;
  return from <= to ? { from, to } : null;
}
