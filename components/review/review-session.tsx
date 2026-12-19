"use client";

import { BookOpen, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ErrorBlock, LoadingBlock } from "@/components/data/states";
import { MarkdownView } from "@/components/notes/markdown-view";
import { Button } from "@/components/ui/button";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { formatInterval, GRADES, type Grade, previewIntervals } from "@/lib/review/scheduler";
import { dueQueue, type QueueItem, submitReview } from "@/lib/services/review";

const GRADE_STYLE: Record<Grade, string> = {
  1: "border-danger/30 text-danger hover:bg-danger-soft",
  2: "border-line text-ink hover:bg-canvas",
  3: "border-green/40 text-green hover:bg-green-soft",
  4: "border-blue/40 text-blue hover:bg-blue-soft",
};

/** One pass through the cards that are due now. Keys: Space shows the answer, 1–4 grade. */
export function ReviewSession({ deckId, onDone }: { deckId: string | null; onDone: () => void }) {
  const db = useDb()!;
  const queue = useAsync(() => dueQueue(db, { deckId: deckId ?? undefined }), [db, deckId]);
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(false);
  const [intervals, setIntervals] = useState<Record<Grade, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<Grade, number>>({ 1: 0, 2: 0, 3: 0, 4: 0 });

  const items = queue.data ?? [];
  const item: QueueItem | undefined = items[index];

  const reveal = useCallback(async () => {
    if (!item) return;
    setShown(true);
    const now = new Date();
    const due = await previewIntervals(item.state.card, now);
    setIntervals(Object.fromEntries(Object.entries(due).map(([g, d]) => [g, formatInterval(now.toISOString(), d)])) as Record<Grade, string>);
  }, [item]);

  const grade = useCallback(
    async (g: Grade) => {
      if (!item || busy) return;
      setBusy(true);
      setMessage(null);
      try {
        const ok = await submitReview(db, item, g);
        if (!ok) setMessage("This card was already reviewed on another device, so this answer was not recorded.");
        else setCounts((c) => ({ ...c, [g]: c[g] + 1 }));
        setIndex((i) => i + 1);
        setShown(false);
        setIntervals(null);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "The review couldn't be saved. Check your connection and try again.");
      } finally {
        setBusy(false);
      }
    },
    [db, item, busy],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        void reveal();
      } else if (shown && ["1", "2", "3", "4"].includes(e.key)) {
        void grade(Number(e.key) as Grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, reveal, grade]);

  if (queue.status === "error") return <ErrorBlock message={queue.error} onRetry={queue.reload} />;
  if (queue.status === "loading") return <LoadingBlock rows={2} />;

  if (!item) {
    const done = counts[1] + counts[2] + counts[3] + counts[4];
    return (
      <div className="flex flex-col items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-8 text-center">
        <CheckCircle2 className="size-8 text-green" aria-hidden />
        <h2 className="text-lg font-semibold text-navy">{done ? "Session complete" : "Nothing is due right now"}</h2>
        {done > 0 && (
          <p className="text-sm text-muted">
            {done} card{done > 1 ? "s" : ""} reviewed · Again {counts[1]} · Hard {counts[2]} · Good {counts[3]} · Easy {counts[4]}
          </p>
        )}
        {message && <p className="text-sm text-muted">{message}</p>}
        <Button onClick={onDone}>Back to Review Center</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div className="flex items-center justify-between text-sm text-muted">
        <span>
          Card {index + 1} of {items.length}
        </span>
        <button type="button" onClick={onDone} className="hover:text-ink">End session</button>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <div className="h-full bg-blue transition-[width]" style={{ width: `${(index / items.length) * 100}%` }} />
      </div>

      <article className="flex min-h-64 flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-[var(--shadow-card)]" aria-live="polite">
        <div className="text-lg">
          <MarkdownView content={item.card.front} titles={[]} />
        </div>
        {shown && (
          <>
            <hr className="border-line" />
            <div>
              <MarkdownView content={item.card.back || "_No answer written._"} titles={[]} />
            </div>
            {item.card.source_document_id && (
              <Link
                href={`/reader/${item.card.source_document_id}${item.card.source_page ? `?page=${item.card.source_page}` : ""}`}
                className="inline-flex items-center gap-1.5 self-start text-sm text-blue hover:underline"
              >
                <BookOpen className="size-4" aria-hidden /> Open source{item.card.source_page ? `, page ${item.card.source_page}` : ""}
              </Link>
            )}
          </>
        )}
      </article>

      {message && <p className="text-sm text-muted" role="status">{message}</p>}

      {!shown ? (
        <Button onClick={() => void reveal()} className="h-12">Show answer <span className="text-xs opacity-70">(Space)</span></Button>
      ) : (
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="How well did you remember?">
          {GRADES.map((g) => (
            <button
              key={g.grade}
              type="button"
              disabled={busy}
              onClick={() => void grade(g.grade)}
              className={`flex h-14 flex-col items-center justify-center rounded-[var(--radius-control)] border bg-surface text-sm font-medium disabled:opacity-50 ${GRADE_STYLE[g.grade]}`}
            >
              {g.label}
              <span className="text-xs font-normal text-muted">{intervals ? intervals[g.grade] : "…"} · {g.grade}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
