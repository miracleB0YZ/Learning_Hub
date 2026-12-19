"use client";

import { Download, FolderPlus, Layers, Play, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { InlineError } from "@/components/data/states";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { type ReviewData, useReviewData, useStartStudy } from "@/lib/hooks/use-review-data";
import { ratingCounts, studyMs } from "@/lib/review/analytics";
import { addDays } from "@/lib/review/day";
import { type DeckNode, deckTree, flatten } from "@/lib/review/deck-tree";
import { DEFAULT_CONFIG, type Preset, selectCards } from "@/lib/review/select";
import { adjustmentsFor, type ReviewSettings } from "@/lib/review/settings";
import { cardsOnDay, countBy, eventsOn, type Filter, forecast, formatDuration, groupCounts, matchesFilter, NO_FILTER, planDay } from "@/lib/review/workload";
import { undoImport, unfinishedImports } from "@/lib/services/anki-import";
import { createDeck, type Deck, saveReviewSettings, saveSession } from "@/lib/services/review";
import { RatingBars } from "./bar-chart";
import { FilterBar, scopeLabel, useNames } from "./filters";
import { DataTable, Notice, ReviewShell, Stat } from "./review-shell";

export function ReviewCenter() {
  const data = useReviewData();
  const [newDeckOpen, setNewDeckOpen] = useState(false);
  return (
    <ReviewShell
      title="Review Center"
      description="Spaced repetition scheduled with FSRS-6, targeting 90% recall."
      data={data}
      actions={
        <>
          <LinkButton variant="secondary" href="/review/import"><Download className="size-4" aria-hidden /> Import Anki</LinkButton>
          <Button variant="secondary" onClick={() => setNewDeckOpen(true)}><FolderPlus className="size-4" aria-hidden /> New deck</Button>
          <LinkButton href="/review/cards/new"><Plus className="size-4" aria-hidden /> New card</LinkButton>
        </>
      }
    >
      {(d) => (
        <>
          <UnfinishedImports onChange={data.reload} />
          {d.cards.length === 0 ? (
            <EmptyState icon={Layers} title="No flashcards yet" description="Create a card, or make cards from highlights in the Study Reader. Your daily plan, forecast and statistics start from there.">
              <div className="flex flex-wrap justify-center gap-2">
                <LinkButton href="/review/cards/new" size="sm"><Plus className="size-4" aria-hidden /> Create a card</LinkButton>
                <LinkButton href="/review/import" size="sm" variant="secondary"><Download className="size-4" aria-hidden /> Import Anki</LinkButton>
              </div>
            </EmptyState>
          ) : (
            <Dashboard data={d} reload={data.reload} />
          )}
          <Decks data={d} />
          <NewDeckDialog open={newDeckOpen} onClose={() => setNewDeckOpen(false)} onCreated={() => void data.reload()} />
        </>
      )}
    </ReviewShell>
  );
}

function Dashboard({ data, reload }: { data: ReviewData; reload: () => Promise<void> }) {
  const db = useDb()!;
  const names = useNames(data);
  const study = useStartStudy();
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [error, setError] = useState<string | null>(null);
  const { settings, today, time, session } = data;

  const v = useMemo(() => {
    const cards = data.cards.filter((c) => matchesFilter(c, filter));
    const ids = new Set(cards.map((c) => c.id));
    const filtered = filter.subjectIds.length + filter.deckIds.length > 0;
    const answers = eventsOn(data.events, today).filter((e) => !filtered || (e.cardId !== null && ids.has(e.cardId)));
    const plan = planDay(data.cards, data.events, settings, today, filter);
    const days = forecast(cards, today, 2, plan, settings, time.secondsPerCard);
    const size = (preset: Preset) => selectCards(data.cards, { ...DEFAULT_CONFIG, ...filter, preset }, data.context).cards.length;
    return {
      plan,
      answers,
      tomorrow: days[1],
      tomorrowCards: cardsOnDay(cards, today, addDays(today.key, 1)),
      groups: groupCounts(cards, data.events, today, (c) => c.subjectId),
      sizes: { today: size("today"), due: size("due"), overdue: size("overdue"), new: size("new") },
    };
  }, [data, filter, settings, today, time]);

  const { plan } = v;
  const target = settings.dailyTarget ?? plan.completed + plan.remaining;
  const pct = target ? Math.min(100, Math.round((plan.completed / target) * 100)) : 100;
  const spent = studyMs(v.answers) / 1000;
  const adj = adjustmentsFor(settings, today.key);
  const left = session ? session.card_ids.length - session.done_ids.length : 0;
  const start = (preset: Preset) => void study.start(data, { ...DEFAULT_CONFIG, ...filter, preset }, scopeLabel(filter, names));

  const save = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
    }
  };
  const adjustToday = (change: Partial<NonNullable<ReviewSettings["today"]>>) => void save(() => saveReviewSettings(db, { today: { ...adj, ...change } }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <FilterBar data={data} value={filter} onChange={setFilter} />
        <InlineError message={error ?? study.error} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Due today" value={plan.dueToday} tone="blue" />
          <Stat label="Overdue" value={plan.overdue} tone={plan.overdue ? "danger" : "navy"} />
          <Stat label="New cards available" value={plan.newAvailable} hint={plan.newPaused ? "Paused" : `of ${plan.newTotal} new in total`} />
          <Stat label="Estimated time left" value={formatDuration(plan.remaining * time.secondsPerCard)} hint={time.source === "history" ? "From your recent answers" : `Assumes ${settings.fallbackSeconds} s per card`} />
          <Stat label="Learning" value={plan.learning} hint="First steps of new cards" />
          <Stat label="Relearning" value={plan.relearning} hint="Recently forgotten" />
          <Stat label="Completed today" value={plan.completed} hint={`cards, in ${plan.answers} answer${plan.answers === 1 ? "" : "s"}`} />
          <Stat label="Remaining today" value={plan.remaining} hint="cards, new ones included" />
        </div>
        <p className="mt-2 text-xs text-muted">
          Each card is counted once. Learning and relearning cards are also part of Due today or Overdue on the day they come back. Days follow {settings.timezone}.
        </p>
      </div>

      {session && left > 0 && (
        <Notice>
          <p className="flex-1">
            <strong className="text-navy">Unfinished session: {session.title}.</strong> {session.done_ids.length} of {session.card_ids.length} cards done{session.mode === "practice" ? ", practice only" : ""}.
          </p>
          <div className="flex gap-2">
            <LinkButton size="sm" href={`/review/study?session=${session.id}`}><RotateCcw className="size-3.5" aria-hidden /> Resume session</LinkButton>
            <Button size="sm" variant="ghost" onClick={() => void save(() => saveSession(db, session.id, { status: "ended" }))}>Discard</Button>
          </div>
        </Notice>
      )}

      {plan.hiddenByCap > 0 && (
        <Notice tone="warn">
          <p className="flex-1">
            <strong className="text-ink">{plan.hiddenByCap} due card{plan.hiddenByCap === 1 ? " is" : "s are"} held back</strong> by your limit of {(settings.maxReviewsPerDay ?? 0) + adj.extraReviews} reviews today. They stay due and are counted above.
          </p>
          <Button size="sm" variant="secondary" onClick={() => adjustToday({ extraReviews: adj.extraReviews + 20 })}>Allow 20 more today</Button>
        </Notice>
      )}

      {plan.pauseSuggested && (
        <Notice tone="warn">
          <p className="flex-1">
            <strong className="text-ink">Consider pausing new cards.</strong> {plan.overdueCount} cards are overdue, above your threshold of {settings.backlogThreshold}. Every new card adds more reviews in the next days.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => adjustToday({ pauseNew: true })}>Pause for today</Button>
            <LinkButton size="sm" variant="ghost" href="/review/backlog">Open backlog</LinkButton>
          </div>
        </Notice>
      )}
      {plan.newPaused && (
        <Notice>
          <p className="flex-1">
            {plan.newPaused === "today"
              ? "New cards are paused for today."
              : `New cards are paused automatically: ${plan.overdueCount} cards are overdue, above your threshold of ${settings.backlogThreshold}.`}{" "}
            Existing schedules are unchanged.
          </p>
          {plan.newPaused === "today" ? (
            <Button size="sm" variant="secondary" onClick={() => adjustToday({ pauseNew: false })}>Allow new cards again</Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void save(() => saveReviewSettings(db, { autoPauseNew: false }))}>Turn off automatic pausing</Button>
          )}
        </Notice>
      )}

      <Section title="Study" description="Answers are scheduled with FSRS-6.">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => start("today")} disabled={study.busy || !v.sizes.today}><Play className="size-4" aria-hidden /> Study today&apos;s plan ({v.sizes.today})</Button>
          <Button variant="secondary" onClick={() => start("due")} disabled={study.busy || !v.sizes.due}>Study due ({v.sizes.due})</Button>
          <Button variant="secondary" onClick={() => start("overdue")} disabled={study.busy || !v.sizes.overdue}>Study overdue ({v.sizes.overdue})</Button>
          <Button variant="secondary" onClick={() => start("new")} disabled={study.busy || !v.sizes.new}>Study new ({v.sizes.new})</Button>
          <LinkButton variant="secondary" href="/review/custom?preset=ahead">Study ahead</LinkButton>
          <LinkButton variant="secondary" href="/review/custom">Custom study</LinkButton>
        </div>
        {v.sizes.today === 0 && <p className="mt-3 text-sm text-muted">Nothing is left for today{plan.hiddenByCap ? " within your review limit" : ""}.</p>}
        {plan.newTotal > plan.newAvailable && !plan.newPaused && (
          <p className="mt-3 text-sm text-muted">
            {plan.newTotal - plan.newAvailable} more new cards wait behind your limit of {settings.newPerDay + adj.extraNew} a day.{" "}
            <button type="button" className="text-blue hover:underline" onClick={() => adjustToday({ extraNew: adj.extraNew + 5 })}>Allow 5 more today</button>
          </p>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Daily progress" description={settings.dailyTarget ? `Your target is ${settings.dailyTarget} cards a day.` : "Measured against today's plan. Set your own target in Settings."}>
          <div className="mb-1 flex justify-between text-sm">
            <span>{plan.completed} of {target} cards</span>
            <span className="text-muted">{pct}%</span>
          </div>
          <div className="mb-4 h-2 overflow-hidden rounded-full bg-blue-soft" role="progressbar" aria-label="Daily progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-blue" style={{ width: `${pct}%` }} />
          </div>
          <p className="mb-4 text-sm text-muted">
            Study time today: <span className="text-ink">{formatDuration(spent)}</span>
            {settings.dailyMinutes !== null && ` of ${settings.dailyMinutes} min`}
            {settings.dailyMinutes !== null && plan.remaining * time.secondsPerCard > Math.max(0, settings.dailyMinutes * 60 - spent) && ". The cards left will probably take longer than your time budget."}
          </p>
          <RatingBars counts={ratingCounts(v.answers)} />
        </Section>

        <Section
          title={`Tomorrow: ${v.tomorrow.due} review${v.tomorrow.due === 1 ? "" : "s"} estimated`}
          description={`About ${formatDuration(v.tomorrow.seconds)}${v.tomorrow.newPlanned ? `, with ${v.tomorrow.newPlanned} planned new cards` : ""}.`}
          action={{ href: "/review/forecast", label: "Forecast" }}
        >
          <p className="mb-3 text-sm">If you study nothing today, <strong className="text-navy">{v.tomorrow.backlog}</strong> cards will be waiting tomorrow.</p>
          {v.tomorrowCards.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <DataTable caption="Tomorrow by subject" head={["Subject", "Cards"]} rows={countBy(v.tomorrowCards, (c) => c.subjectId).slice(0, 6).map((g) => [names.subject(g.id), g.count])} />
              <DataTable caption="Tomorrow by deck" head={["Deck", "Cards"]} rows={countBy(v.tomorrowCards, (c) => c.deckId).slice(0, 6).map((g) => [names.deck(g.id), g.count])} />
            </div>
          )}
        </Section>
      </div>

      <Section title="By subject">
        <DataTable caption="Workload by subject" head={["Subject", "Due today", "Overdue", "New", "Done"]} rows={v.groups.map((g) => [names.subject(g.id), g.due, g.overdue, g.fresh, g.completed])} />
      </Section>
    </div>
  );
}

/** An import that was interrupted, so a half-filled deck is never taken for a finished one. */
function UnfinishedImports({ onChange }: { onChange: () => Promise<void> }) {
  const db = useDb()!;
  // Quiet when it fails: the rest of the Review Center doesn't depend on it.
  const list = useAsync(() => unfinishedImports(db).catch(() => []), [db]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!list.data?.length) return null;
  return (
    <div className="mb-6 flex flex-col gap-3">
      <InlineError message={error} />
      {list.data.map((i) => (
        <Notice key={i.id} tone="warn">
          <p className="flex-1">
            <strong className="text-ink">The import of {i.file_name} isn&apos;t finished.</strong> {i.saved} of {i.total_cards} cards are saved. Choose the same file again to add the rest, or undo it. Undoing keeps cards you have studied or edited.
          </p>
          <div className="flex flex-wrap gap-2">
            <LinkButton size="sm" href="/review/import">Continue</LinkButton>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await undoImport(db, i.id);
                  await Promise.all([list.reload(), onChange()]);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "The import could not be undone.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Undoing…" : "Undo import"}
            </Button>
          </div>
        </Notice>
      ))}
    </div>
  );
}

const cardCount = (n: number) => `${n.toLocaleString("en")} card${n === 1 ? "" : "s"}`;

function Decks({ data }: { data: ReviewData }) {
  const names = useNames(data);
  const study = useStartStudy();
  if (!data.decks.length) return null;
  // Studying a deck includes the decks under it.
  const studyButton = (node: DeckNode<Deck>, short = false) => {
    const config = { ...DEFAULT_CONFIG, deckIds: flatten(node).map((n) => n.deck.id) };
    const n = selectCards(data.cards, config, data.context).cards.length;
    return (
      <Button size="sm" variant="secondary" disabled={study.busy || n === 0} onClick={() => void study.start(data, config, node.deck.name)} aria-label={`Study ${node.deck.name} (${n})`}>
        <Play className="size-3.5" aria-hidden /> {short ? n : `Study (${n})`}
      </Button>
    );
  };
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-base font-semibold text-ink">Decks</h2>
      <InlineError message={study.error} />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {deckTree(data.decks).map((node) => {
          const d = node.deck;
          const below = flatten(node).slice(1);
          const cards = d.cards + below.reduce((n, b) => n + b.deck.cards, 0);
          return (
            <li key={d.id} className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4">
              <Link href={`/review/decks/${d.id}`} className="break-words font-medium text-navy hover:text-blue">{d.name}</Link>
              <p className="mt-0.5 text-xs text-muted">{cardCount(cards)}{below.length ? ` in ${below.length + 1} decks` : ""}{d.subject_id ? ` · ${names.subject(d.subject_id)}` : ""}</p>
              {d.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{d.description}</p>}
              <div className="mt-3 flex gap-2">
                {studyButton(node)}
                <LinkButton size="sm" variant="ghost" href={`/review/decks/${d.id}`}>Manage</LinkButton>
              </div>
              {below.length > 0 && (
                <ul className="mt-3 max-h-72 overflow-y-auto border-t border-line pt-2">
                  {below.map((b) => (
                    <li key={b.deck.id} className="flex items-center justify-between gap-2 py-1 text-sm" style={{ paddingLeft: `${Math.min(b.depth - 1, 4) * 0.9}rem` }}>
                      <span className="min-w-0">
                        <Link href={`/review/decks/${b.deck.id}`} className="block truncate text-navy hover:text-blue" title={b.deck.name}>{b.label}</Link>
                        <span className="text-xs text-muted">{cardCount(flatten(b).reduce((n, x) => n + x.deck.cards, 0))}</span>
                      </span>
                      {studyButton(b, true)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NewDeckDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const db = useDb()!;
  const [name, setName] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} title="New deck" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await createDeck(db, { name, subject_id: subjectId });
            setName("");
            onCreated();
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not create the deck.");
          }
        }}
      >
        <div>
          <Label htmlFor="deck-name">Name</Label>
          <TextInput id="deck-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="e.g. Circuit analysis, JLPT N4 vocabulary" />
        </div>
        <div>
          <Label htmlFor="deck-subject">Subject</Label>
          <SubjectSelect id="deck-subject" value={subjectId} onChange={setSubjectId} />
        </div>
        <InlineError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!name.trim()}>Create deck</Button>
        </div>
      </form>
    </Dialog>
  );
}
