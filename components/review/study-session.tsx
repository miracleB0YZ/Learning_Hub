"use client";

import { BookOpen, CheckCircle2, Eye } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { MarkdownView } from "@/components/notes/markdown-view";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useActiveTimer } from "@/lib/hooks/use-active-timer";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { dayKey, dayLabel, daysBetween, type Today, todayIn } from "@/lib/review/day";
import { formatInterval, type Grade, GRADES, previewIntervals } from "@/lib/review/scheduler";
import { advance, nextCard, remainingItems, type SessionQueue, splitQueue } from "@/lib/review/session";
import { type Deck, getReviewSettings, getSession, listDecks, loadItems, overdueCount, type QueueItem, saveSession, type StudySession as Session, submitReview } from "@/lib/services/review";
import type { Db } from "@/lib/services/db";
import { useNames } from "./filters";

const GRADE_STYLE: Record<Grade, string> = {
  1: "border-danger/30 text-danger hover:bg-danger-soft",
  2: "border-line text-ink hover:bg-canvas",
  3: "border-green/40 text-green hover:bg-green-soft",
  4: "border-blue/40 text-blue hover:bg-blue-soft",
};
const STATE_LABEL = ["New", "Learning", "Review", "Relearning"];
/** Ignores the second tap of a double tap when the buttons change under it. */
const TAP_GUARD_MS = 300;

interface Loaded {
  session: Session;
  today: Today;
  decks: Deck[];
  queue: SessionQueue<QueueItem>;
  first: QueueItem | null;
}

async function load(db: Db, id: string | null): Promise<Loaded | null> {
  if (!id) return null;
  const [session, settings, decks] = await Promise.all([getSession(db, id), getReviewSettings(db), listDecks(db)]);
  if (!session) return null;
  const now = new Date();
  const today = todayIn(settings.timezone, now);
  const items = session.status === "finished" ? [] : await loadItems(db, session.card_ids);
  const todo = remainingItems(items, session.mode, session.done_ids, { startedAt: session.started_at, endOfToday: today.end });
  const queue = session.mode === "practice" ? { main: todo, later: [] } : splitQueue(todo, now);
  return { session, today, decks, queue, first: nextCard(queue, now) };
}

/** /review/study?session=<id>. Keys: Space shows the answer, 1–4 rate it. */
export function StudySession() {
  const db = useDb();
  const id = useSearchParams().get("session");
  const data = useAsync(async () => (db ? load(db, id) : null), [db, id]);
  if (!db) return <CloudRequired feature="Review Center" />;
  if (data.data && data.data.session.id === id) return <Runner key={data.data.session.id} loaded={data.data} />;
  if (data.status === "error") return <ErrorBlock message={data.error} onRetry={() => void data.reload()} />;
  if (data.status === "loading") return <LoadingBlock rows={2} />;
  return (
    <EmptyState icon={BookOpen} title="Session not found" description="Start a new one from the Review Center.">
      <LinkButton href="/review" size="sm">Back to Review Center</LinkButton>
    </EmptyState>
  );
}

function Runner({ loaded }: { loaded: Loaded }) {
  const db = useDb()!;
  const names = useNames(loaded);
  const { session, today } = loaded;
  const practice = session.mode === "practice";
  const total = session.card_ids.length;

  const [queue, setQueue] = useState(loaded.queue);
  const [item, setItem] = useState<QueueItem | null>(loaded.first);
  /** Changes with every card shown, also when the same card returns. */
  const [turn, setTurn] = useState(0);
  const [shown, setShown] = useState(false);
  const [intervals, setIntervals] = useState<Record<Grade, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<Grade, number>>({ 1: 0, 2: 0, 3: 0, 4: 0 });
  const [viewed, setViewed] = useState(0);
  const [showTimer, setShowTimer] = useLocalValue("review.timer");

  const timer = useActiveTimer(turn, item !== null);
  const lock = useRef(false);
  const lastTap = useRef(0);
  const done = useRef(new Set(session.done_ids));
  const activeMs = useRef(session.active_ms);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  /** One answer keeps its id and time until it is stored, so a retry can't be recorded twice. */
  const attempt = useRef<{ turn: number; grade: Grade; id: string; now: Date; ms: number } | null>(null);

  const left = queue.main.length + queue.later.length;

  const persist = useCallback(
    (finished: boolean) => {
      const change = { done_ids: [...done.current], active_ms: Math.round(activeMs.current), ...(finished ? { status: "finished" as const } : {}) };
      // In order, so an older save never lands last. Reviews are already stored by now.
      saving.current = saving.current.then(() => saveSession(db, session.id, change)).catch(() => setMessage("Your place in this session couldn't be saved. Reviews you answered are safe."));
    },
    [db, session.id],
  );

  const goOn = useCallback(
    (next: SessionQueue<QueueItem>, finishedId: string | null) => {
      if (finishedId) done.current.add(finishedId);
      const card = nextCard(next, new Date());
      setQueue(next);
      setItem(card);
      setTurn((t) => t + 1);
      setShown(false);
      setIntervals(null);
      persist(!card);
    },
    [persist],
  );

  const reveal = useCallback(async () => {
    if (!item || shown || Date.now() - lastTap.current < TAP_GUARD_MS) return;
    lastTap.current = Date.now();
    setShown(true);
    if (practice) return;
    const now = new Date();
    const due = await previewIntervals(item.state.card, now);
    setIntervals(Object.fromEntries(Object.entries(due).map(([g, d]) => [g, formatInterval(now.toISOString(), d)])) as Record<Grade, string>);
  }, [item, shown, practice]);

  const grade = useCallback(
    async (g: Grade) => {
      if (!item || !shown || practice || lock.current || Date.now() - lastTap.current < TAP_GUARD_MS) return;
      lock.current = true;
      setBusy(true);
      setMessage(null);
      try {
        if (attempt.current?.turn !== turn || attempt.current.grade !== g) attempt.current = { turn, grade: g, id: crypto.randomUUID(), now: new Date(), ms: timer.read() };
        const a = attempt.current;
        const { recorded, item: updated } = await submitReview(db, item, g, { now: a.now, reviewId: a.id, durationMs: a.ms });
        lastTap.current = Date.now();
        if (recorded && updated) {
          activeMs.current += a.ms;
          setCounts((c) => ({ ...c, [g]: c[g] + 1 }));
          const when = formatInterval(a.now.toISOString(), updated.state.due);
          const day = dayKey(updated.state.due, today.tz);
          setMessage(`${GRADES.find((x) => x.grade === g)!.label}. Next review in ${when}${day === today.key ? "" : ` (${dayLabel(day)})`}.`);
        } else {
          setMessage("This card was already answered, here or on another device, so this answer was not recorded.");
        }
        const next = advance(queue, item.card.id, updated);
        goOn(next, next.later.some((i) => i.card.id === item.card.id) ? null : item.card.id);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "The review couldn't be saved. Check your connection and try again.");
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [db, item, shown, practice, turn, timer, queue, goOn, today],
  );

  /** Practice: nothing about the card is written, only the place in this session. */
  const practised = useCallback(
    (again: boolean) => {
      if (!item || !shown || Date.now() - lastTap.current < TAP_GUARD_MS) return;
      lastTap.current = Date.now();
      activeMs.current += timer.read();
      setViewed((n) => n + 1);
      const main = queue.main.filter((i) => i.card.id !== item.card.id);
      goOn({ main: again ? [...main, item] : main, later: [] }, again ? null : item.card.id);
    },
    [item, shown, timer, queue, goOn],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || el.closest("input, textarea, select, a, button:not([data-answer])")) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (!shown) void reveal();
        else if (practice) practised(false);
      } else if (!practice && ["1", "2", "3", "4"].includes(e.key)) {
        void grade(Number(e.key) as Grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, practice, reveal, grade, practised]);

  if (!item) return <Finished practice={practice} today={today} counts={counts} viewed={viewed} message={message} waiting={left} />;

  const dueDay = dayKey(item.state.due, today.tz);
  const ahead = item.state.fsrs_state === 0 ? 0 : daysBetween(today.key, dueDay);
  const finished = total - left;
  const elapsed = showTimer === "on" ? timer.seconds : null;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold text-navy">{session.title}</h1>
          <p className="truncate text-sm text-muted">{names.subject(item.card.subject_id ?? loaded.decks.find((d) => d.id === item.card.deck_id)?.subject_id ?? null)} · {names.deck(item.card.deck_id)}</p>
        </div>
        <Link href="/review" className="shrink-0 py-1 text-sm text-muted hover:text-ink">Stop for now</Link>
      </header>

      {practice && (
        <p className="flex items-center gap-2 rounded-[var(--radius-control)] border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-ink">
          <Eye className="size-4 shrink-0" aria-hidden /> Practice only — schedule unchanged.
        </p>
      )}
      {session.mode === "early" && (
        <p className="rounded-[var(--radius-control)] border border-blue/20 bg-blue-soft px-3 py-2 text-sm text-ink">Early review. Your answer gives the card a new due date.</p>
      )}

      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4 text-sm text-muted">
          <span>Card {Math.min(finished + 1, total)} of {total} · {left} remaining</span>
          <button type="button" className="hover:text-ink" aria-pressed={showTimer === "on"} onClick={() => setShowTimer(showTimer === "on" ? null : "on")}>
            {elapsed === null ? "Show timer" : `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`}
          </button>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-blue-soft" role="progressbar" aria-label="Session progress" aria-valuenow={finished} aria-valuemin={0} aria-valuemax={total}>
          <div className="h-full rounded-full bg-blue transition-[width]" style={{ width: `${(finished / total) * 100}%` }} />
        </div>
      </div>

      <article className="flex min-h-64 flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-[var(--shadow-card)]" aria-live="polite">
        <p className="text-xs text-muted">
          {STATE_LABEL[item.state.fsrs_state]}
          {item.state.fsrs_state !== 0 && (practice || session.mode === "early" || ahead < 0) && ` · due ${dayLabel(dueDay)}`}
          {ahead > 0 && ` (${ahead} day${ahead === 1 ? "" : "s"} ${practice ? "from now" : "early"})`}
          {ahead < 0 && ` (${-ahead} day${ahead === -1 ? "" : "s"} overdue)`}
        </p>
        <div className="text-lg"><MarkdownView content={item.card.front} titles={[]} /></div>
        {shown && (
          <>
            <hr className="border-line" />
            <div><MarkdownView content={item.card.back || "_No answer written._"} titles={[]} /></div>
            {item.card.source_document_id && (
              <Link href={`/reader/${item.card.source_document_id}${item.card.source_page ? `?page=${item.card.source_page}` : ""}`} className="inline-flex items-center gap-1.5 self-start text-sm text-blue hover:underline">
                <BookOpen className="size-4" aria-hidden /> Open source{item.card.source_page ? `, page ${item.card.source_page}` : ""}
              </Link>
            )}
          </>
        )}
      </article>

      {!shown ? (
        <Button data-answer onClick={() => void reveal()} className="h-14">Show answer <span className="hidden text-xs opacity-70 sm:inline">(Space)</span></Button>
      ) : practice ? (
        <div className="grid grid-cols-2 gap-2">
          <Button data-answer variant="secondary" className="h-14" onClick={() => practised(true)}>See again later</Button>
          <Button data-answer className="h-14" onClick={() => practised(false)}>Next card</Button>
        </div>
      ) : (
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="How well did you remember?">
          {GRADES.map((g) => (
            <button
              key={g.grade}
              type="button"
              data-answer
              disabled={busy}
              onClick={() => void grade(g.grade)}
              className={`flex h-14 flex-col items-center justify-center rounded-[var(--radius-control)] border bg-surface text-sm font-medium disabled:opacity-50 ${GRADE_STYLE[g.grade]}`}
            >
              {g.label}
              <span className="text-xs font-normal text-muted">{intervals ? intervals[g.grade] : "…"}<span className="hidden sm:inline"> · {g.grade}</span></span>
            </button>
          ))}
        </div>
      )}
      <p className="min-h-5 text-center text-sm text-muted" role="status">{message}</p>
    </div>
  );
}

function Finished({ practice, today, counts, viewed, message, waiting }: { practice: boolean; today: Today; counts: Record<Grade, number>; viewed: number; message: string | null; waiting: number }) {
  const db = useDb()!;
  const overdue = useAsync(() => overdueCount(db, today), [db, today]);
  const answers = counts[1] + counts[2] + counts[3] + counts[4];
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-8 text-center">
      <CheckCircle2 className="size-8 text-green" aria-hidden />
      <h1 className="text-lg font-semibold text-navy">{answers || viewed ? "Session complete" : "Nothing left in this session"}</h1>
      {practice ? (
        <p className="text-sm text-muted">{viewed} card{viewed === 1 ? "" : "s"} practised. Practice only — schedule unchanged.</p>
      ) : (
        answers > 0 && <p className="text-sm text-muted">{answers} answer{answers === 1 ? "" : "s"}: Again {counts[1]}, Hard {counts[2]}, Good {counts[3]}, Easy {counts[4]}</p>
      )}
      {message && <p className="text-sm text-muted">{message}</p>}
      {waiting > 0 && <p className="text-sm text-muted">{waiting} card{waiting === 1 ? "" : "s"} will come back later today.</p>}
      {overdue.data !== undefined && <p className="text-sm">{overdue.data ? `${overdue.data} overdue card${overdue.data === 1 ? "" : "s"} left in your backlog.` : "No overdue cards left."}</p>}
      <LinkButton href="/review">Back to Review Center</LinkButton>
    </div>
  );
}
