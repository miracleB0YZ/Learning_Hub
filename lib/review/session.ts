/** Order of cards within one study session. Pure, so it can be tested with a fixed clock. */

/** When nothing else is left, learning cards due this soon are shown right away (Anki's default). */
export const LEARN_AHEAD_MS = 20 * 60_000;

export interface Queued {
  card: { id: string };
  state: { due: string; fsrs_state: number; last_review: string | null };
}

export interface SessionQueue<T extends Queued> {
  main: T[];
  /** Cards in learning steps that come back during this session. */
  later: T[];
}

/** The card to show next: learning cards whose wait is over, then the list, then learning cards due soon. */
export function nextCard<T extends Queued>(q: SessionQueue<T>, now: Date): T | null {
  const soonest = q.later[0];
  if (soonest && Date.parse(soonest.state.due) <= now.getTime()) return soonest;
  if (q.main.length) return q.main[0];
  return soonest && Date.parse(soonest.state.due) <= now.getTime() + LEARN_AHEAD_MS ? soonest : null;
}

/** Removes a shown card and, if its new state is a learning step, brings it back later. */
export function advance<T extends Queued>(q: SessionQueue<T>, shownId: string, updated: T | null): SessionQueue<T> {
  const main = q.main.filter((i) => i.card.id !== shownId);
  const later = q.later.filter((i) => i.card.id !== shownId);
  if (updated && (updated.state.fsrs_state === 1 || updated.state.fsrs_state === 3)) {
    later.push(updated);
    later.sort((a, b) => Date.parse(a.state.due) - Date.parse(b.state.due));
  }
  return { main, later };
}

/** Learning cards that are still waiting go back to the waiting list when a session is resumed. */
export function splitQueue<T extends Queued>(items: readonly T[], now: Date): SessionQueue<T> {
  const waiting = (i: T) => (i.state.fsrs_state === 1 || i.state.fsrs_state === 3) && Date.parse(i.state.due) > now.getTime();
  return { main: items.filter((i) => !waiting(i)), later: items.filter(waiting).sort((a, b) => Date.parse(a.state.due) - Date.parse(b.state.due)) };
}

/**
 * Which of a saved session's cards are still to do. Cards finished in this
 * session are skipped, and so are cards answered since it began (on another
 * device, or just before the connection dropped) unless they are in a
 * learning step. A normal review also needs the card to be due.
 */
export function remainingItems<T extends Queued>(
  items: readonly T[],
  mode: "review" | "early" | "practice",
  doneIds: readonly string[],
  at: { startedAt: string; endOfToday: Date },
): T[] {
  const done = new Set(doneIds);
  return items.filter((i) => {
    if (done.has(i.card.id)) return false;
    if (mode === "practice") return true;
    const s = i.state;
    if (s.fsrs_state === 2 && s.last_review && Date.parse(s.last_review) >= Date.parse(at.startedAt)) return false;
    return mode === "early" || s.fsrs_state === 0 || Date.parse(s.due) < at.endOfToday.getTime();
  });
}
