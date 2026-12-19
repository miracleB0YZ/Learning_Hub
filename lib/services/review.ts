import { ALGORITHM_VERSION, type Grade, newStoredCard, PARAMETER_SET_ID, reviewCard, type StoredCard } from "../review/scheduler.ts";
import { type Db, likePattern, must } from "./db.ts";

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

export async function listCards(db: Db, q: { deckId?: string; search?: string } = {}): Promise<(Flashcard & { review_states: Pick<ReviewState, "due" | "reps" | "fsrs_state"> | null })[]> {
  let query = db.from("flashcards").select(`${CARD_COLS}, review_states(due, reps, fsrs_state)`);
  if (q.deckId) query = query.eq("deck_id", q.deckId);
  if (q.search?.trim()) {
    const p = likePattern(q.search.trim());
    query = query.or(`front.ilike.${p},back.ilike.${p}`);
  }
  return must(await query.order("created_at", { ascending: false }).limit(1000)) as never;
}

/** Creates the card and its initial (new, due now) FSRS-6 state. */
export async function createCard(db: Db, input: CardInput, now = new Date()): Promise<Flashcard> {
  const card = must(await db.from("flashcards").insert(validateCard(input)).select(CARD_COLS).single()) as Flashcard;
  const s = await newStoredCard(now, card.id);
  must(
    await db
      .from("review_states")
      .insert({
        card_id: card.id,
        card: s,
        due: s.dueAt,
        stability: s.stability,
        difficulty: s.difficulty,
        reps: 0,
        lapses: 0,
        fsrs_state: s.state,
        last_review: null,
        algorithm_version: ALGORITHM_VERSION,
        parameter_set_id: PARAMETER_SET_ID,
      })
      .select("card_id"),
  );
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

export async function dueQueue(db: Db, opts: { deckId?: string; now?: Date; limit?: number } = {}): Promise<QueueItem[]> {
  const now = opts.now ?? new Date();
  let query = db
    .from("review_states")
    .select(`*, flashcards!inner(${CARD_COLS})`)
    .lte("due", now.toISOString())
    .order("due")
    .limit(opts.limit ?? 200);
  if (opts.deckId) query = query.eq("flashcards.deck_id", opts.deckId);
  const rows = must(await query) as (ReviewState & { flashcards: Flashcard })[];
  return rows.map(({ flashcards, ...state }) => ({ card: flashcards, state }));
}

export async function dueCount(db: Db, now = new Date()): Promise<number> {
  const { count, error } = await db.from("review_states").select("card_id", { count: "exact", head: true }).lte("due", now.toISOString());
  if (error) throw error;
  return count ?? 0;
}

/**
 * Schedules the card with FSRS-6 and records the review atomically. Returns
 * false if the card was reviewed on another device in the meantime.
 */
export async function submitReview(db: Db, item: QueueItem, grade: Grade, now = new Date()): Promise<boolean> {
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
  });
  return must(res) as boolean;
}

export interface ReviewStats {
  total: number;
  last30Days: number;
  againRate: number | null;
  today: number;
}

export async function reviewStats(db: Db, now = new Date()): Promise<ReviewStats> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { count: total } = await db.from("review_logs").select("id", { count: "exact", head: true });
  const rows = must(await db.from("review_logs").select("rating, reviewed_at").gte("reviewed_at", since).limit(10000)) as { rating: number; reviewed_at: string }[];
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  return {
    total: total ?? 0,
    last30Days: rows.length,
    againRate: rows.length ? rows.filter((r) => r.rating === 1).length / rows.length : null,
    today: rows.filter((r) => new Date(r.reviewed_at) >= startOfDay).length,
  };
}

export async function cardHistory(db: Db, cardId: string) {
  return must(
    await db.from("review_logs").select("id, rating, reviewed_at, scheduled_days, elapsed_days, algorithm_version").eq("card_id", cardId).order("reviewed_at", { ascending: false }),
  ) as { id: string; rating: number; reviewed_at: string; scheduled_days: number; elapsed_days: number; algorithm_version: string }[];
}
