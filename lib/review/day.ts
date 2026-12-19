/**
 * Calendar days in an explicit IANA time zone. Events are stored in UTC; every
 * "today", "overdue" and forecast date goes through this module, so results
 * don't depend on the time zone of the device. A day runs midnight to midnight.
 */

export const DEFAULT_TIME_ZONE = "Asia/Bangkok";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(tz, f);
  }
  return f;
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

function parts(t: number, tz: string) {
  const p: Record<string, string> = {};
  for (const x of formatter(tz).formatToParts(t)) p[x.type] = x.value;
  return p;
}

/** "YYYY-MM-DD" of an instant in the time zone. */
export function dayKey(at: Date | string | number, tz: string): string {
  const p = parts(new Date(at).getTime(), tz);
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(key: string, n: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Whole calendar days from a to b. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The instant a calendar day begins in the time zone (safe across clock changes). */
export function dayStart(key: string, tz: string): Date {
  const wall = Date.parse(`${key}T00:00:00Z`);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const p = parts(t, tz);
    const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    if (shown === wall) break;
    t += wall - shown;
  }
  // Midnight skipped by a clock change: the day starts at the next valid time.
  while (dayKey(t, tz) < key) t += 1_800_000;
  return new Date(t);
}

export interface Today {
  tz: string;
  key: string;
  start: Date;
  end: Date;
}

export function todayIn(tz: string, now: Date): Today {
  const key = dayKey(now, tz);
  return { tz, key, start: dayStart(key, tz), end: dayStart(addDays(key, 1), tz) };
}

/** "Sat 19 Dec" style label for a day key. */
export function dayLabel(key: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
}
