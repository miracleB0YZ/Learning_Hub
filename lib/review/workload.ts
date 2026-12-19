/**
 * What there is to study, worked out from stored schedules and review history.
 * Pure functions: they read cards and never change them, and take the current
 * day explicitly so results are the same on every device.
 */
import { addDays, dayKey, daysBetween, type Today } from "./day.ts";
import { adjustmentsFor, type ReviewSettings } from "./settings.ts";

/** ts-fsrs card states. */
export const NEW = 0;
export const LEARNING = 1;
export const REVIEW = 2;
export const RELEARNING = 3;

export interface ReviewCard {
  id: string;
  deckId: string;
  /** The card's own subject, or its deck's. */
  subjectId: string | null;
  createdAt: string;
  state: number;
  /** Null for a card that was never scheduled; it counts as new. */
  due: string | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
}

/** One answer from the append-only review log. */
export interface ReviewEvent {
  id: string;
  /** Null once the card has been deleted. */
  cardId: string | null;
  rating: number;
  at: string;
  prevState: number;
  prevDue: string | null;
  prevScheduledDays: number;
  durationMs: number | null;
}

export interface Filter {
  subjectIds: readonly string[];
  deckIds: readonly string[];
}

export const NO_FILTER: Filter = { subjectIds: [], deckIds: [] };

export function matchesFilter(c: Pick<ReviewCard, "deckId" | "subjectId">, f: Filter): boolean {
  if (f.subjectIds.length && !(c.subjectId && f.subjectIds.includes(c.subjectId))) return false;
  return !f.deckIds.length || f.deckIds.includes(c.deckId);
}

export const isNew = (c: ReviewCard) => c.state === NEW || c.due === null;
/** Scheduled for today or earlier. New cards are never "due". */
export const isDue = (c: ReviewCard, t: Today) => !isNew(c) && Date.parse(c.due!) < t.end.getTime();
export const isOverdue = (c: ReviewCard, t: Today) => !isNew(c) && Date.parse(c.due!) < t.start.getTime();
/** Calendar days past due: 0 today, negative when still ahead. */
export const daysOverdue = (c: ReviewCard, t: Today) => daysBetween(dayKey(c.due!, t.tz), t.key);

// --- Today -----------------------------------------------------------------

export interface DayPlan {
  overdue: number;
  /** Overdue across all decks; decides whether the backlog is high. */
  overdueCount: number;
  dueToday: number;
  learning: number;
  relearning: number;
  newTotal: number;
  /** New cards today's limit still allows. */
  newAvailable: number;
  /** Why no new cards are offered, when that is a pause and not the limit. */
  newPaused: "today" | "backlog" | null;
  /** New-card allowance left today across all decks (before the filter). */
  newAllowance: number;
  /** Review allowance left today across all decks; null without a cap. */
  reviewAllowance: number | null;
  /** Due cards today's review limit holds back. Still owed. */
  hiddenByCap: number;
  /** Unique cards answered today that are not waiting to be seen again today. */
  completed: number;
  /** Unique cards left today within the limits, new ones included. */
  remaining: number;
  answers: number;
  /** Cards already answered today: limits never hold these back. */
  touched: Set<string>;
  pauseSuggested: boolean;
}

export function eventsOn(events: readonly ReviewEvent[], t: Today): ReviewEvent[] {
  const a = t.start.getTime(), b = t.end.getTime();
  return events.filter((e) => { const x = Date.parse(e.at); return x >= a && x < b; });
}

/** Limits are shared by all decks; counts are for the cards that match the filter. */
export function planDay(all: readonly ReviewCard[], events: readonly ReviewEvent[], settings: ReviewSettings, t: Today, filter: Filter = NO_FILTER): DayPlan {
  const adj = adjustmentsFor(settings, t.key);
  const today = eventsOn(events, t);
  const firstToday = new Map<string, ReviewEvent>();
  for (const e of [...today].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = e.cardId ?? e.id;
    if (!firstToday.has(k)) firstToday.set(k, e);
  }
  const introduced = [...firstToday.values()].filter((e) => e.prevState === NEW).length;
  const reviewed = firstToday.size - introduced;
  const touched = new Set(firstToday.keys());

  const allOverdue = all.filter((c) => isOverdue(c, t)).length;
  const high = allOverdue > settings.backlogThreshold;
  const newPaused = adj.pauseNew ? "today" : settings.autoPauseNew && high ? "backlog" : null;
  const newAllowance = newPaused ? 0 : Math.max(0, settings.newPerDay + adj.extraNew - introduced);
  const reviewAllowance = settings.maxReviewsPerDay === null ? null : Math.max(0, settings.maxReviewsPerDay + adj.extraReviews - reviewed);

  const cards = all.filter((c) => matchesFilter(c, filter));
  const due = cards.filter((c) => isDue(c, t));
  const overdue = due.filter((c) => isOverdue(c, t)).length;
  const fresh = due.filter((c) => !touched.has(c.id)).length;
  const hiddenByCap = reviewAllowance === null ? 0 : Math.max(0, fresh - reviewAllowance);
  const newTotal = cards.filter(isNew).length;
  const newAvailable = Math.min(newTotal, newAllowance);

  const byId = new Map(all.map((c) => [c.id, c]));
  let completed = 0;
  for (const id of touched) {
    const c = byId.get(id);
    // A deleted card can't be matched to a filter; count it only without one.
    if (!c) completed += filter.deckIds.length || filter.subjectIds.length ? 0 : 1;
    else if (matchesFilter(c, filter) && !isDue(c, t)) completed++;
  }
  const answers = today.filter((e) => {
    const c = e.cardId ? byId.get(e.cardId) : undefined;
    return c ? matchesFilter(c, filter) : !filter.deckIds.length && !filter.subjectIds.length;
  }).length;

  return {
    overdue,
    overdueCount: allOverdue,
    dueToday: due.length - overdue,
    learning: cards.filter((c) => c.state === LEARNING).length,
    relearning: cards.filter((c) => c.state === RELEARNING).length,
    newTotal,
    newAvailable,
    newPaused,
    newAllowance,
    reviewAllowance,
    hiddenByCap,
    completed,
    remaining: due.length - hiddenByCap + newAvailable,
    answers,
    touched,
    pauseSuggested: high && newPaused === null && settings.newPerDay + adj.extraNew > 0,
  };
}

// --- Breakdown by subject or deck -------------------------------------------

export interface GroupCount {
  id: string | null;
  due: number;
  overdue: number;
  fresh: number;
  completed: number;
}

export function groupCounts(cards: readonly ReviewCard[], events: readonly ReviewEvent[], t: Today, key: (c: ReviewCard) => string | null): GroupCount[] {
  const out = new Map<string | null, GroupCount>();
  const touched = new Set(eventsOn(events, t).map((e) => e.cardId));
  for (const c of cards) {
    const id = key(c);
    let g = out.get(id);
    if (!g) out.set(id, (g = { id, due: 0, overdue: 0, fresh: 0, completed: 0 }));
    if (isNew(c)) g.fresh++;
    else if (isOverdue(c, t)) g.overdue++;
    else if (isDue(c, t)) g.due++;
    if (touched.has(c.id) && !isDue(c, t)) g.completed++;
  }
  return [...out.values()].sort((a, b) => b.due + b.overdue - (a.due + a.overdue) || b.fresh - a.fresh);
}

export function countBy(cards: readonly ReviewCard[], key: (c: ReviewCard) => string | null): { id: string | null; count: number }[] {
  const m = new Map<string | null, number>();
  for (const c of cards) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
  return [...m].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
}

// --- Backlog ----------------------------------------------------------------

export const BUCKETS = [
  { id: "today", label: "Due today", min: 0, max: 0 },
  { id: "1-3", label: "1–3 days overdue", min: 1, max: 3 },
  { id: "4-7", label: "4–7 days overdue", min: 4, max: 7 },
  { id: "8-30", label: "8–30 days overdue", min: 8, max: 30 },
  { id: "30+", label: "More than 30 days overdue", min: 31, max: Infinity },
] as const;
export type BucketId = (typeof BUCKETS)[number]["id"];

export function backlogBuckets(cards: readonly ReviewCard[], t: Today): Record<BucketId, ReviewCard[]> {
  const out: Record<BucketId, ReviewCard[]> = { today: [], "1-3": [], "4-7": [], "8-30": [], "30+": [] };
  for (const c of cards) {
    if (!isDue(c, t)) continue;
    const d = Math.max(0, daysOverdue(c, t));
    out[BUCKETS.find((b) => d >= b.min && d <= b.max)!.id].push(c);
  }
  for (const b of BUCKETS) out[b.id].sort(byDue);
  return out;
}

/** Earliest due first; the id settles ties so the order never varies. */
export function byDue(a: ReviewCard, b: ReviewCard): number {
  return Date.parse(a.due ?? a.createdAt) - Date.parse(b.due ?? b.createdAt) || a.id.localeCompare(b.id);
}

// --- Time -------------------------------------------------------------------

/** Longer than this is an interruption, not a typical answer. */
export const MAX_TYPICAL_MS = 180_000;
export const MIN_SAMPLES = 10;

export interface TimeEstimate {
  secondsPerCard: number;
  source: "history" | "fallback";
  samples: number;
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Median time per answer, times the answers a card usually takes in a day
 * (forgotten and new cards come back). Uses the events it is given, normally
 * the last 30 days; falls back to the setting below 10 timed answers.
 */
export function estimateTime(events: readonly ReviewEvent[], settings: ReviewSettings): TimeEstimate {
  const timed = events.filter((e) => e.durationMs !== null && e.durationMs > 0 && e.durationMs <= MAX_TYPICAL_MS);
  if (timed.length < MIN_SAMPLES) return { secondsPerCard: settings.fallbackSeconds, source: "fallback", samples: timed.length };
  const cardDays = new Set(events.map((e) => `${e.cardId ?? e.id} ${dayKey(e.at, settings.timezone)}`)).size;
  return { secondsPerCard: (median(timed.map((e) => e.durationMs!))! / 1000) * (events.length / cardDays), source: "history", samples: timed.length };
}

/** "45 s", "12 min", "1 h 5 min". */
export function formatDuration(seconds: number): string {
  if (seconds < 1) return "0 min";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

// --- Forecast ---------------------------------------------------------------

export interface ForecastDay {
  day: string;
  /** Cards scheduled for exactly this day. */
  due: number;
  /** Overdue now; only on the first day. */
  overdue: number;
  /** New cards the daily limit would introduce. Planned, not scheduled. */
  newPlanned: number;
  /** Cards waiting by the end of this day if nothing is studied from now on. */
  backlog: number;
  /** Due, overdue and planned new cards. */
  seconds: number;
  backlogSeconds: number;
}

/** Reads stored due dates only. Future answers are unknown and not simulated. */
export function forecast(cards: readonly ReviewCard[], t: Today, days: number, plan: Pick<DayPlan, "newAvailable" | "newPaused">, settings: ReviewSettings, secondsPerCard: number): ForecastDay[] {
  const perDay = new Map<string, number>();
  let overdue = 0;
  for (const c of cards) {
    if (isNew(c)) continue;
    if (isOverdue(c, t)) overdue++;
    else { const k = dayKey(c.due!, t.tz); perDay.set(k, (perDay.get(k) ?? 0) + 1); }
  }
  let backlog = overdue;
  let newLeft = cards.filter(isNew).length;
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(t.key, i);
    const due = perDay.get(day) ?? 0;
    const late = i === 0 ? overdue : 0;
    const newPlanned = Math.min(newLeft, i === 0 ? plan.newAvailable : plan.newPaused === "backlog" ? 0 : settings.newPerDay);
    newLeft -= newPlanned;
    backlog += due;
    return { day, due, overdue: late, newPlanned, backlog, seconds: (due + late + newPlanned) * secondsPerCard, backlogSeconds: backlog * secondsPerCard };
  });
}

export interface SubjectForecast {
  /** Null for cards whose deck and card both have no subject. */
  subjectId: string | null;
  rows: ForecastDay[];
  /** Cards due in the period, overdue ones included. Each card counts once. */
  total: number;
  overdue: number;
  /** Not scheduled yet, so not part of the total. */
  newCards: number;
  /** This subject's own pace; null until it has enough timed answers. */
  time: TimeEstimate | null;
}

/**
 * One forecast per subject that has cards. A card belongs to exactly one
 * subject, so the totals add up to the forecast for all cards. Planned new
 * cards are left out: the daily limit is shared, not split between subjects.
 */
export function forecastBySubject(cards: readonly ReviewCard[], events: readonly ReviewEvent[], t: Today, days: number, settings: ReviewSettings): SubjectForecast[] {
  const groups = new Map<string | null, { cards: ReviewCard[]; events: ReviewEvent[] }>();
  const byCard = new Map<string, ReviewEvent[]>();
  for (const c of cards) {
    let g = groups.get(c.subjectId);
    if (!g) groups.set(c.subjectId, (g = { cards: [], events: [] }));
    g.cards.push(c);
    byCard.set(c.id, g.events);
  }
  for (const e of events) if (e.cardId) byCard.get(e.cardId)?.push(e);
  return [...groups].map(([subjectId, g]) => {
    const estimate = estimateTime(g.events, settings);
    const time = estimate.source === "history" ? estimate : null;
    const rows = forecast(g.cards, t, days, { newAvailable: 0, newPaused: "backlog" }, settings, time?.secondsPerCard ?? 0);
    return { subjectId, rows, total: rows.reduce((n, r) => n + r.due + r.overdue, 0), overdue: rows[0].overdue, newCards: g.cards.filter(isNew).length, time };
  });
}

/** The cards behind one forecast day (and, for today, the overdue ones). */
export function cardsOnDay(cards: readonly ReviewCard[], t: Today, day: string): ReviewCard[] {
  return cards.filter((c) => !isNew(c) && (dayKey(c.due!, t.tz) === day || (day === t.key && isOverdue(c, t))));
}
