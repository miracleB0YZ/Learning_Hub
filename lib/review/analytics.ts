/** Statistics from the review log. */
import { addDays, dayKey, daysBetween, type Today } from "./day.ts";
import { REVIEW, type ReviewEvent } from "./workload.ts";

/** Answers count at most this much study time, so a card left open doesn't inflate it. */
export const MAX_COUNTED_MS = 300_000;
/** Anki's convention: an interval of three weeks or more is a mature card. */
export const MATURE_DAYS = 21;

export const studyMs = (events: readonly ReviewEvent[]) => events.reduce((n, e) => n + Math.min(e.durationMs ?? 0, MAX_COUNTED_MS), 0);

export interface DayActivity {
  day: string;
  answers: number;
  cards: number;
  ms: number;
}

export function dailyActivity(events: readonly ReviewEvent[], t: Today, days: number): DayActivity[] {
  const map = new Map<string, { answers: number; ids: Set<string>; ms: number }>();
  for (let i = days - 1; i >= 0; i--) map.set(addDays(t.key, -i), { answers: 0, ids: new Set(), ms: 0 });
  for (const e of events) {
    const d = map.get(dayKey(e.at, t.tz));
    if (!d) continue;
    d.answers++;
    d.ids.add(e.cardId ?? e.id);
    d.ms += Math.min(e.durationMs ?? 0, MAX_COUNTED_MS);
  }
  return [...map].map(([day, d]) => ({ day, answers: d.answers, cards: d.ids.size, ms: d.ms }));
}

/** Blocks of seven days ending today, oldest first. */
export function weeklyActivity(days: readonly DayActivity[]): { from: string; to: string; answers: number }[] {
  const out = [];
  for (let end = days.length; end >= 7; end -= 7) {
    const w = days.slice(end - 7, end);
    out.unshift({ from: w[0].day, to: w[6].day, answers: w.reduce((n, d) => n + d.answers, 0) });
  }
  return out;
}

export function ratingCounts(events: readonly ReviewEvent[]): Record<1 | 2 | 3 | 4, number> {
  const out = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const e of events) if (e.rating >= 1 && e.rating <= 4) out[e.rating as 1]++;
  return out;
}

/**
 * Answers that measure memory: a card in the Review state, on or after the day
 * it was due, first answer that day. Learning steps, early reviews and
 * practice (never logged) don't count.
 */
export function retentionEvents(events: readonly ReviewEvent[], tz: string): ReviewEvent[] {
  const seen = new Set<string>();
  return [...events]
    .sort((a, b) => a.at.localeCompare(b.at))
    .filter((e) => {
      const day = dayKey(e.at, tz);
      const k = `${e.cardId ?? e.id} ${day}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return e.prevState === REVIEW && (!e.prevDue || dayKey(e.prevDue, tz) <= day);
    });
}

export interface Retention {
  total: number;
  kept: number;
  rate: number | null;
}

export function retention(measured: readonly ReviewEvent[]): Retention {
  const kept = measured.filter((e) => e.rating > 1).length;
  return { total: measured.length, kept, rate: measured.length ? kept / measured.length : null };
}

/** Events of the last n calendar days, today included. */
export function lastDays(events: readonly ReviewEvent[], t: Today, n: number): ReviewEvent[] {
  return events.filter((e) => { const d = daysBetween(dayKey(e.at, t.tz), t.key); return d >= 0 && d < n; });
}

export function retentionBy(measured: readonly ReviewEvent[], key: (e: ReviewEvent) => string | null): (Retention & { id: string | null })[] {
  const groups = new Map<string | null, ReviewEvent[]>();
  for (const e of measured) {
    const k = key(e);
    const g = groups.get(k);
    if (g) g.push(e);
    else groups.set(k, [e]);
  }
  return [...groups].map(([id, g]) => ({ id, ...retention(g) })).sort((a, b) => b.total - a.total);
}

export const isMature = (e: ReviewEvent) => e.prevScheduledDays >= MATURE_DAYS;
