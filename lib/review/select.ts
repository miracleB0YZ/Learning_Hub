/** Chooses the cards for a study session. Reads only; choosing never changes a schedule. */
import { addDays, dayStart, type Today } from "./day.ts";
import { BUCKETS, type BucketId, byDue, daysOverdue, type DayPlan, type Filter, isDue, isNew, isOverdue, matchesFilter, REVIEW, type ReviewCard, type ReviewEvent } from "./workload.ts";

/**
 * review:   answers cards that are due (or new) and schedules them.
 * early:    answers cards before they are due; FSRS reschedules them.
 * practice: shows cards only. Nothing about the card is saved.
 */
export type StudyMode = "review" | "early" | "practice";

export type Preset = "today" | "due" | "overdue" | "new" | "catchup" | "ahead" | "forgotten" | "again" | "difficult" | "new-preview" | "all";

export const PRESETS: Record<Preset, { label: string; description: string; modes: readonly StudyMode[] }> = {
  today: { label: "Today's plan", description: "Everything due, then new cards, within your daily limits.", modes: ["review"] },
  due: { label: "Due", description: "Cards due today, overdue ones included, within your review limit.", modes: ["review", "practice"] },
  overdue: { label: "Overdue only", description: "Cards whose due date has passed. Your daily review limit doesn't apply.", modes: ["review", "practice"] },
  new: { label: "New cards", description: "Cards you haven't studied, within today's new-card limit.", modes: ["review"] },
  catchup: { label: "Catch-up", description: "Today's due cards first, then some overdue ones.", modes: ["review"] },
  ahead: { label: "Study ahead", description: "Cards that become due in the coming days.", modes: ["practice", "early"] },
  forgotten: { label: "Forgotten recently", description: "Cards you knew, then answered Again in the chosen period.", modes: ["review", "practice", "early"] },
  again: { label: "Again cards", description: "Cards you have ever answered Again.", modes: ["review", "practice", "early"] },
  difficult: { label: "Difficult cards", description: "Studied cards that match any of the signs below.", modes: ["review", "practice", "early"] },
  "new-preview": { label: "New card preview", description: "Look at new cards without starting them.", modes: ["practice"] },
  all: { label: "By subject or deck", description: "Any card in the subjects and decks you choose.", modes: ["review", "practice", "early"] },
};

export type BacklogOrder = "at-risk" | "best-known" | "oldest";

export interface StudyConfig extends Filter {
  preset: Preset;
  mode: StudyMode;
  limit: number | null;
  /** Study ahead: first and last day, counted from today (1 is tomorrow). */
  aheadFrom: number;
  aheadTo: number;
  /** Forgotten recently: how many days back. */
  sinceDays: number;
  /** Catch-up: how many overdue cards to add. */
  backlogCount: number;
  backlogOrder: BacklogOrder;
  bucket: BucketId | null;
  /** Difficult: any of these; null turns a sign off. */
  minLapses: number | null;
  minFails: number | null;
  maxRecall: number | null;
}

export const DEFAULT_CONFIG: StudyConfig = {
  preset: "today",
  mode: "review",
  subjectIds: [],
  deckIds: [],
  limit: null,
  aheadFrom: 1,
  aheadTo: 3,
  sinceDays: 7,
  backlogCount: 10,
  backlogOrder: "at-risk",
  bucket: null,
  minLapses: 3,
  minFails: 3,
  maxRecall: 0.7,
};

/** Largest session; also a database limit. */
export const MAX_SESSION = 500;

export interface SelectContext {
  today: Today;
  now: Date;
  plan: DayPlan;
  /** Every stored Again answer (any date). */
  fails: readonly ReviewEvent[];
  /** FSRS estimated recall now, or null when unknown. */
  recall: (c: ReviewCard) => number | null;
}

/** Orders overdue cards by FSRS recall; unknown recall and ties fall back to the oldest due date. */
export function backlogSort(order: BacklogOrder, recall: SelectContext["recall"]) {
  return (a: ReviewCard, b: ReviewCard) => {
    if (order !== "oldest") {
      const ra = recall(a), rb = recall(b);
      if (ra !== null && rb !== null && ra !== rb) return order === "at-risk" ? ra - rb : rb - ra;
      if ((ra === null) !== (rb === null)) return ra === null ? 1 : -1;
    }
    return byDue(a, b);
  };
}

export interface Selection {
  /** Cards that fit the preset and filters. */
  matched: ReviewCard[];
  /** Those the chosen mode can study, in order, before the card limit. */
  eligible: ReviewCard[];
  /** The session. */
  cards: ReviewCard[];
}

export function selectCards(all: readonly ReviewCard[], cfg: StudyConfig, ctx: SelectContext): Selection {
  const { today: t, plan } = ctx;
  const cards = all.filter((c) => matchesFilter(c, cfg));
  const due = cards.filter((c) => isDue(c, t)).sort(byDue);
  const fresh = cards.filter(isNew).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const newToday = fresh.slice(0, plan.newAllowance);

  const withinCap = () => {
    if (plan.reviewAllowance === null) return due;
    let left = plan.reviewAllowance;
    return due.filter((c) => plan.touched.has(c.id) || left-- > 0);
  };

  let matched: ReviewCard[];
  switch (cfg.preset) {
    case "today":
      matched = [...withinCap(), ...newToday];
      break;
    case "due":
      matched = withinCap();
      break;
    case "overdue": {
      const b = BUCKETS.find((x) => x.id === cfg.bucket);
      matched = due.filter((c) => (b ? Math.max(0, daysOverdue(c, t)) >= b.min && daysOverdue(c, t) <= b.max : isOverdue(c, t)));
      break;
    }
    case "new":
      matched = newToday;
      break;
    case "catchup": {
      const late = due.filter((c) => isOverdue(c, t)).sort(backlogSort(cfg.backlogOrder, ctx.recall));
      matched = [...due.filter((c) => !isOverdue(c, t)), ...late.slice(0, cfg.backlogCount)];
      break;
    }
    case "ahead": {
      const from = dayStart(addDays(t.key, Math.max(1, cfg.aheadFrom)), t.tz).getTime();
      const to = dayStart(addDays(t.key, cfg.aheadTo + 1), t.tz).getTime();
      matched = cards.filter((c) => !isNew(c) && Date.parse(c.due!) >= from && Date.parse(c.due!) < to).sort(byDue);
      break;
    }
    case "forgotten": {
      const since = dayStart(addDays(t.key, 1 - cfg.sinceDays), t.tz).getTime();
      const ids = new Set(ctx.fails.filter((e) => e.prevState === REVIEW && Date.parse(e.at) >= since).map((e) => e.cardId));
      matched = cards.filter((c) => ids.has(c.id)).sort(byDue);
      break;
    }
    case "again": {
      const ids = new Set(ctx.fails.map((e) => e.cardId));
      matched = cards.filter((c) => ids.has(c.id)).sort(byDue);
      break;
    }
    case "difficult": {
      const fails = new Map<string | null, number>();
      for (const e of ctx.fails) fails.set(e.cardId, (fails.get(e.cardId) ?? 0) + 1);
      matched = cards
        .filter((c) => {
          if (isNew(c)) return false;
          if (cfg.minLapses !== null && c.lapses >= cfg.minLapses) return true;
          if (cfg.minFails !== null && (fails.get(c.id) ?? 0) >= cfg.minFails) return true;
          const r = cfg.maxRecall === null ? null : ctx.recall(c);
          return r !== null && r < cfg.maxRecall!;
        })
        .sort((a, b) => b.lapses - a.lapses || byDue(a, b));
      break;
    }
    case "new-preview":
      matched = fresh;
      break;
    case "all":
      matched = [...cards.filter((c) => !isNew(c)).sort(byDue), ...fresh];
      break;
  }

  const allowedNew = new Set(newToday.map((c) => c.id));
  const eligible =
    cfg.mode === "practice" ? matched
    : cfg.mode === "early" ? matched.filter((c) => !isNew(c))
    : matched.filter((c) => isDue(c, t) || allowedNew.has(c.id));
  return { matched, eligible, cards: eligible.slice(0, Math.min(cfg.limit ?? MAX_SESSION, MAX_SESSION)) };
}
