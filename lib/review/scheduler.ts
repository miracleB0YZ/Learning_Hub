/**
 * FSRS-6 scheduling adapter.
 *
 * The rest of the app never talks to ts-fsrs directly. This module pins the
 * model to FSRS-6 explicitly (ts-fsrs v6 defaults to FSRS-7), turns cards
 * into plain JSON for the database and back, and returns everything needed
 * to persist one review.
 */
import { DefaultScheduler, type Grade as FsrsGrade, Rating } from "ts-fsrs";

export const ALGORITHM_VERSION = "fsrs-6";
/** Identifies the weights and options below. Bump it if they ever change. */
export const PARAMETER_SET_ID = "fsrs-6-default-r90-v1";

export const SCHEDULER_OPTIONS = {
  version: "FSRS-6",
  desiredRetention: 0.9,
  enableFuzz: false,
  enableShortTerm: true,
  learningSteps: ["1m", "10m"],
  relearningSteps: ["10m"],
  maximumInterval: 36_500,
} as const;

/** FSRS-6 has 21 weights (FSRS-7 has 34); used as a guard against drift. */
export const FSRS6_WEIGHT_COUNT = 21;

export type Grade = 1 | 2 | 3 | 4;
export const GRADES: readonly { grade: Grade; label: string }[] = [
  { grade: Rating.Again as Grade, label: "Again" },
  { grade: Rating.Hard as Grade, label: "Hard" },
  { grade: Rating.Good as Grade, label: "Good" },
  { grade: Rating.Easy as Grade, label: "Easy" },
];

/** JSON-safe card state as stored in review_states.card. */
export interface StoredCard {
  stability: number;
  difficulty: number;
  state: number;
  scheduleStatus: string;
  dueAt: string;
  lastReviewAt: string | null;
  reps: number;
  lapses: number;
  scheduledDays: number;
  learningStep: number;
  cardId?: string;
  [key: string]: unknown;
}

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>;
// The scheduler validates cards at runtime; keep the static type loose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SchedulerCard = any;

let schedulerPromise: Promise<Scheduler> | null = null;

export function getScheduler(): Promise<Scheduler> {
  schedulerPromise ??= DefaultScheduler({ ...SCHEDULER_OPTIONS, learningSteps: [...SCHEDULER_OPTIONS.learningSteps], relearningSteps: [...SCHEDULER_OPTIONS.relearningSteps] }).then((s) => {
    const weights = (s.config as { weights?: unknown[] }).weights;
    if (!Array.isArray(weights) || weights.length !== FSRS6_WEIGHT_COUNT) {
      throw new Error(`Scheduler is not FSRS-6 (expected ${FSRS6_WEIGHT_COUNT} weights, got ${weights?.length}).`);
    }
    return s;
  });
  return schedulerPromise;
}

function toStored(card: SchedulerCard): StoredCard {
  return JSON.parse(JSON.stringify(card)) as StoredCard;
}

function fromStored(card: StoredCard): SchedulerCard {
  return {
    ...card,
    dueAt: new Date(card.dueAt),
    lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null,
  } as unknown as SchedulerCard;
}

export async function newStoredCard(now: Date, cardId?: string): Promise<StoredCard> {
  const s = await getScheduler();
  const card = toStored(s.newCard({ now }));
  if (cardId) card.cardId = cardId;
  return card;
}

export interface ReviewOutcome {
  previous: StoredCard;
  next: StoredCard;
  grade: Grade;
  reviewedAt: string;
  due: string;
  scheduledDays: number;
  /** Fractional days since the previous review (0 for a new card). */
  elapsedDays: number;
  elapsedMs: number;
  algorithmVersion: string;
  parameterSetId: string;
}

export async function reviewCard(previous: StoredCard, grade: Grade, now: Date): Promise<ReviewOutcome> {
  if (![1, 2, 3, 4].includes(grade)) throw new Error(`Invalid grade: ${grade}`);
  const s = await getScheduler();
  const result = s.review({ card: fromStored(previous), grade: grade as unknown as FsrsGrade, now });
  const next = toStored(result.card);
  const last = previous.lastReviewAt ? new Date(previous.lastReviewAt).getTime() : null;
  const elapsedMs = last === null ? 0 : Math.max(0, now.getTime() - last);
  return {
    previous,
    next,
    grade,
    reviewedAt: now.toISOString(),
    due: next.dueAt,
    scheduledDays: next.scheduledDays,
    elapsedDays: elapsedMs / 86_400_000,
    elapsedMs,
    algorithmVersion: ALGORITHM_VERSION,
    parameterSetId: PARAMETER_SET_ID,
  };
}

/** Next due time for each grade, for showing intervals on the buttons. */
export async function previewIntervals(card: StoredCard, now: Date): Promise<Record<Grade, string>> {
  const s = await getScheduler();
  const out = {} as Record<Grade, string>;
  for (const item of s.preview({ card: fromStored(card), now })) {
    out[item.grade as unknown as Grade] = new Date(item.card.dueAt).toISOString();
  }
  return out;
}

/** "1m", "10m", "2d", "3mo" style label for a time span. */
export function formatInterval(fromIso: string, toIso: string): string {
  const ms = Math.max(0, new Date(toIso).getTime() - new Date(fromIso).getTime());
  const min = ms / 60_000;
  if (min < 60) return `${Math.max(1, Math.round(min))}m`;
  const h = min / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${Math.round(d / 30)}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

/**
 * FSRS-6 estimated chance of recalling a card now, from the library's own
 * forgetting curve and day counting. Null for a card without a memory state.
 */
export async function recallEstimator(now: Date): Promise<(c: { state: number; stability: number; difficulty: number; lastReview: string | null }) => number | null> {
  // The library's type is for every model version; FSRS-6 needs only these two values.
  const s = await getScheduler();
  const model = s.model as unknown as { forgettingCurve(m: { stability: number; difficulty: number }, days: number): number };
  return (c) => {
    if (c.state === 0 || !c.lastReview || c.stability <= 0) return null;
    const last = new Date(c.lastReview);
    const days = last > now ? 0 : s.chrono.difference(last, now);
    return model.forgettingCurve({ stability: c.stability, difficulty: c.difficulty }, days);
  };
}
