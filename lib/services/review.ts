import { type Today, todayIn } from "../review/day.ts";
import { ALGORITHM_VERSION, type Grade, newStoredCard, PARAMETER_SET_ID, reviewCard, type StoredCard } from "../review/scheduler.ts";
import type { StudyConfig, StudyMode } from "../review/select.ts";
import { parseSettings, type ReviewSettings } from "../review/settings.ts";
import type { ReviewCard, ReviewEvent } from "../review/workload.ts";
import { currentUserId, type Db, fetchAll, likePattern, must } from "./db.ts";

export interface Deck {
  id: string;
  name: string;
  description: string;
  subject_id: string | null;
  created_at: string;
}

export interface Flashcard {
  id: string;
  deck_id: string;
  subject_id: string | null;
  source_document_id: string | null;
  source_page: number | null;
  note_id: string | null;
  front: string;
  back: string;
  card_type: "basic" | "vocabulary" | "formula";
  created_at: string;
  updated_at: string;
  /** Only loaded by listCards(). */
  tags?: string[];
}

export interface ReviewState {
  card_id: string;
  card: StoredCard;
  due: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  fsrs_state: number;
  last_review: string | null;
  algorithm_version: string;
  parameter_set_id: string;
}

const CARD_COLS = "id, deck_id, subject_id, source_document_id, source_page, note_id, front, back, card_type, created_at, updated_at";

// --- Decks -----------------------------------------------------------------

export async function listDecks(db: Db): Promise<(Deck & { cards: number })[]> {
  const rows = must(await db.from("decks").select("id, name, description, subject_id, created_at, flashcards(count)").order("name")) as (Deck & {
    flashcards: { count: number }[];
  })[];
  return rows.map(({ flashcards, ...d }) => ({ ...d, cards: flashcards[0]?.count ?? 0 }));
}

export async function createDeck(db: Db, input: { name: string; description?: string; subject_id?: string | null }): Promise<Deck> {
  const name = input.name.normalize("NFC").trim();
  if (!name) throw new Error("Enter a deck name.");
  return must(
    await db.from("decks").insert({ name, description: input.description?.trim() ?? "", subject_id: input.subject_id ?? null }).select("id, name, description, subject_id, created_at").single(),
  ) as Deck;
}

export async function updateDeck(db: Db, id: string, input: { name: string; description?: string; subject_id?: string | null }): Promise<void> {
  const name = input.name.normalize("NFC").trim();
  if (!name) throw new Error("Enter a deck name.");
  must(await db.from("decks").update({ name, description: input.description?.trim() ?? "", subject_id: input.subject_id ?? null }).eq("id", id).select("id").single());
}

export async function deleteDeck(db: Db, id: string): Promise<void> {
  must(await db.from("decks").delete().eq("id", id).select("id"));
}

// --- Cards -----------------------------------------------------------------

export interface CardInput {
  deck_id: string;
  front: string;
  back: string;
  card_type?: Flashcard["card_type"];
  subject_id?: string | null;
  source_document_id?: string | null;
  source_page?: number | null;
  note_id?: string | null;
}

function validateCard(c: CardInput) {
  const front = c.front.normalize("NFC").trim();
  if (!front) throw new Error("The front of the card can't be empty.");
  return {
    deck_id: c.deck_id,
    front,
    back: c.back.normalize("NFC").trim(),
    card_type: c.card_type ?? "basic",
    subject_id: c.subject_id ?? null,
    source_document_id: c.source_document_id ?? null,
    source_page: c.source_document_id ? (c.source_page ?? null) : null,
    note_id: c.note_id ?? null,
  };
}

/** Most cards listCards() returns. */
export const CARD_LIST_LIMIT = 1000;

export async function listCards(db: Db, q: { deckId?: string; search?: string; tag?: string | null } = {}): Promise<(Flashcard & { review_states: Pick<ReviewState, "due" | "reps" | "fsrs_state"> | null })[]> {
  let query = db.from("flashcards").select(`${CARD_COLS}, tags, review_states(due, reps, fsrs_state)`);
  if (q.deckId) query = query.eq("deck_id", q.deckId);
  if (q.search?.trim()) {
    const p = likePattern(q.search.trim());
    query = query.or(`front.ilike.${p},back.ilike.${p}`);
  }
  if (q.tag) query = query.contains("tags", [q.tag]);
  return must(await query.order("created_at", { ascending: false }).limit(CARD_LIST_LIMIT)) as never;
}

/** The review_states row of a card that has never been studied: new and due now. */
export async function newCardState(cardId: string, now: Date) {
  const card = await newStoredCard(now, cardId);
  return {
    card_id: cardId,
    card,
    due: card.dueAt,
    stability: card.stability,
    difficulty: card.difficulty,
    reps: 0,
    lapses: 0,
    fsrs_state: card.state,
    last_review: null,
    algorithm_version: ALGORITHM_VERSION,
    parameter_set_id: PARAMETER_SET_ID,
  };
}

/** Creates the card and its initial (new, due now) FSRS-6 state. */
export async function createCard(db: Db, input: CardInput, now = new Date()): Promise<Flashcard> {
  const card = must(await db.from("flashcards").insert(validateCard(input)).select(CARD_COLS).single()) as Flashcard;
  must(await db.from("review_states").insert(await newCardState(card.id, now)).select("card_id"));
  return card;
}

export async function updateCard(db: Db, id: string, input: CardInput): Promise<void> {
  must(await db.from("flashcards").update(validateCard(input)).eq("id", id).select("id").single());
}

export async function deleteCard(db: Db, id: string): Promise<void> {
  must(await db.from("flashcards").delete().eq("id", id).select("id"));
}

export interface QueueItem {
  card: Flashcard;
  state: ReviewState;
}

/** Full content and schedule of the given cards, in the given order. Deleted cards are left out. */
export async function loadItems(db: Db, ids: readonly string[]): Promise<QueueItem[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
  const rows = (
    await Promise.all(chunks.map(async (c) => must(await db.from("flashcards").select(`${CARD_COLS}, review_states(*)`).in("id", c)) as (Flashcard & { review_states: ReviewState | null })[]))
  ).flat();
  const byId = new Map<string, QueueItem>();
  for (const { review_states, ...card } of rows) byId.set(card.id, { card, state: review_states ?? (await unscheduled(card)) });
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** A card whose first schedule was never saved starts as a new one; its first answer stores it. */
async function unscheduled(card: Flashcard): Promise<ReviewState> {
  const c = await newStoredCard(new Date(card.created_at), card.id);
  return { card_id: card.id, card: c, due: c.dueAt, stability: 0, difficulty: 0, reps: 0, lapses: 0, fsrs_state: 0, last_review: null, algorithm_version: ALGORITHM_VERSION, parameter_set_id: PARAMETER_SET_ID };
}

export interface SubmitResult {
  /** False when the card was answered elsewhere in the meantime; nothing was saved. */
  recorded: boolean;
  /** The card with its new schedule, when recorded. */
  item: QueueItem | null;
}

/**
 * Schedules the card with FSRS-6 and records the review atomically. Early
 * reviews use the same path: ts-fsrs works from the real time since the last
 * review. Pass the same reviewId when retrying, so a review that was saved
 * but whose reply got lost isn't recorded twice.
 */
export async function submitReview(
  db: Db,
  item: QueueItem,
  grade: Grade,
  opts: { now?: Date; reviewId?: string; durationMs?: number | null } = {},
): Promise<SubmitResult> {
  let now = opts.now ?? new Date();
  // A device whose clock runs slightly behind must not review "before" the last review.
  if (item.state.last_review && new Date(item.state.last_review) > now) now = new Date(item.state.last_review);
  const r = await reviewCard(item.state.card, grade, now);
  const res = await db.rpc("record_review", {
    p_card_id: item.card.id,
    p_rating: grade,
    p_reviewed_at: r.reviewedAt,
    p_expected_reps: item.state.reps,
    p_previous_state: r.previous,
    p_next_card: r.next,
    p_due: r.due,
    p_stability: r.next.stability,
    p_difficulty: r.next.difficulty,
    p_reps: r.next.reps,
    p_lapses: r.next.lapses,
    p_fsrs_state: r.next.state,
    p_scheduled_days: r.scheduledDays,
    p_elapsed_days: r.elapsedDays,
    p_elapsed_ms: r.elapsedMs,
    p_algorithm_version: r.algorithmVersion,
    p_parameter_set_id: r.parameterSetId,
    p_review_id: opts.reviewId ?? crypto.randomUUID(),
    p_duration_ms: opts.durationMs == null ? null : Math.min(Math.max(0, Math.round(opts.durationMs)), 3_600_000),
  });
  if (!(must(res) as boolean)) return { recorded: false, item: null };
  const state: ReviewState = {
    ...item.state,
    card: r.next,
    due: r.due,
    stability: r.next.stability,
    difficulty: r.next.difficulty,
    reps: r.next.reps,
    lapses: r.next.lapses,
    fsrs_state: r.next.state,
    last_review: r.reviewedAt,
  };
  return { recorded: true, item: { card: item.card, state } };
}

// --- Workload data ----------------------------------------------------------

type CardRow = { id: string; deck_id: string; subject_id: string | null; created_at: string; review_states: Pick<ReviewState, "due" | "stability" | "difficulty" | "reps" | "lapses" | "fsrs_state" | "last_review"> | null };

/** Every card's schedule, without its text. */
export async function listReviewCards(db: Db, decks: readonly Pick<Deck, "id" | "subject_id">[]): Promise<ReviewCard[]> {
  const rows = await fetchAll<CardRow>((from, to) =>
    db.from("flashcards").select("id, deck_id, subject_id, created_at, review_states(due, stability, difficulty, reps, lapses, fsrs_state, last_review)").order("id").range(from, to),
  );
  const deckSubject = new Map(decks.map((d) => [d.id, d.subject_id]));
  return rows.map(({ review_states: s, ...c }) => ({
    id: c.id,
    deckId: c.deck_id,
    subjectId: c.subject_id ?? deckSubject.get(c.deck_id) ?? null,
    createdAt: c.created_at,
    state: s?.fsrs_state ?? 0,
    due: s?.due ?? null,
    stability: s?.stability ?? 0,
    difficulty: s?.difficulty ?? 0,
    reps: s?.reps ?? 0,
    lapses: s?.lapses ?? 0,
    lastReview: s?.last_review ?? null,
  }));
}

const EVENT_COLS =
  "id, card_id, rating, reviewed_at, duration_ms, prev_state:previous_state->state, prev_due:previous_state->>dueAt, prev_days:previous_state->scheduledDays";

/** Review history since a date, or only the Again answers. */
export async function listEvents(db: Db, q: { since?: Date; failsOnly?: boolean }): Promise<ReviewEvent[]> {
  const rows = await fetchAll<{ id: string; card_id: string | null; rating: number; reviewed_at: string; duration_ms: number | null; prev_state: number; prev_due: string | null; prev_days: number }>((from, to) => {
    let query = db.from("review_logs").select(EVENT_COLS);
    if (q.since) query = query.gte("reviewed_at", q.since.toISOString());
    if (q.failsOnly) query = query.eq("rating", 1);
    return query.order("reviewed_at").order("id").range(from, to);
  });
  return rows.map((r) => ({ id: r.id, cardId: r.card_id, rating: r.rating, at: r.reviewed_at, prevState: r.prev_state, prevDue: r.prev_due, prevScheduledDays: r.prev_days, durationMs: r.duration_ms }));
}

/** Front text of a few cards, for lists. */
export async function cardFronts(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = must(await db.from("flashcards").select("id, front").in("id", ids.slice(0, 100))) as { id: string; front: string }[];
  return new Map(rows.map((r) => [r.id, r.front]));
}

/** Counts for the dashboards: cards due by the end of today, and new cards waiting. */
export async function dueCounts(db: Db, now = new Date()): Promise<{ due: number; fresh: number }> {
  const t = todayIn((await getReviewSettings(db)).timezone, now);
  const [due, all, started] = await Promise.all([
    db.from("review_states").select("card_id", { count: "exact", head: true }).neq("fsrs_state", 0).lt("due", t.end.toISOString()),
    db.from("flashcards").select("id", { count: "exact", head: true }),
    db.from("review_states").select("card_id", { count: "exact", head: true }).neq("fsrs_state", 0),
  ]);
  for (const r of [due, all, started]) if (r.error) throw r.error;
  return { due: due.count ?? 0, fresh: (all.count ?? 0) - (started.count ?? 0) };
}

/** Cards whose due date has passed. */
export async function overdueCount(db: Db, today: Today): Promise<number> {
  const { count, error } = await db.from("review_states").select("card_id", { count: "exact", head: true }).neq("fsrs_state", 0).lt("due", today.start.toISOString());
  if (error) throw error;
  return count ?? 0;
}

/** Every answer ever recorded, deleted cards included. */
export async function reviewTotal(db: Db): Promise<number> {
  const { count, error } = await db.from("review_logs").select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

/** Share of answers rated Again in the last 30 days, or null without answers. */
export async function againRate(db: Db, now = new Date()): Promise<number | null> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const logs = () => db.from("review_logs").select("id", { count: "exact", head: true }).gte("reviewed_at", since);
  const [all, again] = await Promise.all([logs(), logs().eq("rating", 1)]);
  for (const r of [all, again]) if (r.error) throw r.error;
  return all.count ? (again.count ?? 0) / all.count : null;
}

// --- Settings ---------------------------------------------------------------

async function readProfile(db: Db) {
  const id = await currentUserId(db);
  const row = must(await db.from("profiles").select("settings, timezone").eq("id", id).single()) as { settings: Record<string, unknown> | null; timezone: string };
  return { id, ...row };
}

export async function getReviewSettings(db: Db): Promise<ReviewSettings> {
  const p = await readProfile(db);
  return parseSettings(p.settings, p.timezone);
}

/** Changes only the given preferences; everything else in the profile is kept. */
export async function saveReviewSettings(db: Db, change: Partial<ReviewSettings>): Promise<ReviewSettings> {
  const p = await readProfile(db);
  const stored = (p.settings?.review ?? {}) as Record<string, unknown>;
  const settings = { ...p.settings, review: { ...stored, ...change } };
  must(
    await db
      .from("profiles")
      .update({ settings, ...(change.timezone ? { timezone: change.timezone } : {}) })
      .eq("id", p.id)
      .select("id")
      .single(),
  );
  return parseSettings(settings, change.timezone ?? p.timezone);
}

// --- Study sessions ---------------------------------------------------------

export interface StudySession {
  id: string;
  mode: StudyMode;
  title: string;
  config: StudyConfig;
  card_ids: string[];
  done_ids: string[];
  active_ms: number;
  status: "open" | "finished" | "ended";
  study_day: string;
  started_at: string;
}

const SESSION_COLS = "id, mode, title, config, card_ids, done_ids, active_ms, status, study_day, started_at";

/** Saves the chosen cards as a session and closes earlier unfinished ones. */
export async function startSession(db: Db, s: { mode: StudyMode; title: string; config: StudyConfig; cardIds: string[]; day: string }): Promise<StudySession> {
  if (!s.cardIds.length) throw new Error("There are no cards to study.");
  must(await db.from("study_sessions").update({ status: "ended" }).eq("status", "open").select("id"));
  return must(
    await db.from("study_sessions").insert({ mode: s.mode, title: s.title.slice(0, 200), config: s.config, card_ids: s.cardIds, study_day: s.day }).select(SESSION_COLS).single(),
  ) as StudySession;
}

export async function getSession(db: Db, id: string): Promise<StudySession | null> {
  return must(await db.from("study_sessions").select(SESSION_COLS).eq("id", id).maybeSingle()) as StudySession | null;
}

/** The session left unfinished today, on any device. */
export async function openSession(db: Db, day: string): Promise<StudySession | null> {
  const rows = must(await db.from("study_sessions").select(SESSION_COLS).eq("status", "open").eq("study_day", day).order("started_at", { ascending: false }).limit(1)) as StudySession[];
  return rows[0] ?? null;
}

export async function saveSession(db: Db, id: string, change: Partial<Pick<StudySession, "done_ids" | "active_ms" | "status">>): Promise<void> {
  must(await db.from("study_sessions").update(change).eq("id", id).select("id"));
}

export async function cardHistory(db: Db, cardId: string) {
  return must(
    await db.from("review_logs").select("id, rating, reviewed_at, scheduled_days, elapsed_days, algorithm_version").eq("card_id", cardId).order("reviewed_at", { ascending: false }),
  ) as { id: string; rating: number; reviewed_at: string; scheduled_days: number; elapsed_days: number; algorithm_version: string }[];
}
