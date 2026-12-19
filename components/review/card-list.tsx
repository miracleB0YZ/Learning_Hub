"use client";

import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import type { ReviewData } from "@/lib/hooks/use-review-data";
import { dayKey, dayLabel } from "@/lib/review/day";
import { cardText } from "@/lib/review/card-text";
import { isNew, type ReviewCard } from "@/lib/review/workload";
import { cardFronts } from "@/lib/services/review";
import { useNames } from "./filters";

const SHOWN = 50;

/** The first cards of a selection with their due dates. */
export function CardList({ data, cards }: { data: ReviewData; cards: readonly ReviewCard[] }) {
  const db = useDb()!;
  const names = useNames(data);
  const shown = cards.slice(0, SHOWN);
  const ids = shown.map((c) => c.id);
  const fronts = useAsync(() => cardFronts(db, ids), [db, ids.join()]);
  if (!cards.length) return <p className="text-sm text-muted">No cards.</p>;
  return (
    <>
      <ul className="max-h-96 overflow-y-auto">
        {shown.map((c) => {
          const recall = data.context.recall(c);
          return (
            <li key={c.id} className="flex items-start justify-between gap-4 border-t border-line py-2 text-sm first:border-t-0">
              <span className="min-w-0">
                <span className="line-clamp-1 text-ink">{fronts.data ? cardText(fronts.data.get(c.id) ?? "…", 300) : "…"}</span>
                <span className="text-xs text-muted">
                  {names.deck(c.deckId)}
                  {c.lapses ? ` · forgotten ${c.lapses}×` : ""}
                  {recall !== null ? ` · recall about ${Math.round(recall * 100)}%` : ""}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted">{isNew(c) ? "New" : `due ${dayLabel(dayKey(c.due!, data.today.tz), { day: "numeric", month: "short", year: "numeric" })}`}</span>
            </li>
          );
        })}
      </ul>
      {cards.length > SHOWN && <p className="mt-2 text-xs text-muted">Showing {SHOWN} of {cards.length}.</p>}
    </>
  );
}
