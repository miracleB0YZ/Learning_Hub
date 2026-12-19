"use client";

import { useMemo } from "react";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { type ReviewData, useReviewData } from "@/lib/hooks/use-review-data";
import { dailyActivity, isMature, lastDays, MATURE_DAYS, ratingCounts, type Retention, retention, retentionBy, retentionEvents, weeklyActivity } from "@/lib/review/analytics";
import { dayLabel } from "@/lib/review/day";
import { SCHEDULER_OPTIONS } from "@/lib/review/scheduler";
import { formatDuration, isNew, median } from "@/lib/review/workload";
import { reviewTotal } from "@/lib/services/review";
import { BarChart, RatingBars } from "./bar-chart";
import { CardList } from "./card-list";
import { useNames } from "./filters";
import { DataTable, ReviewShell, Stat } from "./review-shell";

const DAYS = 91;
/** Fewer answers than this say little about memory. */
const ENOUGH = 20;

const percent = (r: Retention) => (r.rate === null ? "–" : `${Math.round(r.rate * 100)}%`);

export function StatisticsView() {
  const data = useReviewData({ days: DAYS });
  return (
    <ReviewShell title="Review Statistics" description="Calculated from your stored answers. Practice is never included." data={data}>
      {(d) => <Statistics data={d} />}
    </ReviewShell>
  );
}

function Statistics({ data }: { data: ReviewData }) {
  const db = useDb()!;
  const names = useNames(data);
  const total = useAsync(() => reviewTotal(db), [db, data]);
  const { today, settings, cards, events, context } = data;

  const v = useMemo(() => {
    const byId = new Map(cards.map((c) => [c.id, c]));
    const days = dailyActivity(events, today, DAYS);
    const month = days.slice(-30);
    const studied = month.filter((d) => d.answers > 0);
    const timed = studied.filter((d) => d.ms > 0);
    const measured = retentionEvents(events, today.tz);
    const last90 = lastDays(measured, today, 90);
    const started = cards.filter((c) => !isNew(c));
    const recalls = started.map(context.recall).filter((r): r is number => r !== null);
    return {
      month,
      weeks: weeklyActivity(days),
      studied: studied.length,
      onTarget: settings.dailyTarget === null ? null : month.filter((d) => d.cards >= settings.dailyTarget!).length,
      avgMs: timed.length ? timed.reduce((n, d) => n + d.ms, 0) / timed.length : null,
      ratings: ratingCounts(lastDays(events, today, 30)),
      windows: [7, 30, 90].map((n) => ({ n, r: retention(lastDays(measured, today, n)) })),
      bySubject: retentionBy(last90, (e) => (e.cardId ? (byId.get(e.cardId)?.subjectId ?? null) : null)),
      byDeck: retentionBy(last90, (e) => (e.cardId ? (byId.get(e.cardId)?.deckId ?? null) : null)),
      mature: retention(last90.filter(isMature)),
      young: retention(last90.filter((e) => !isMature(e))),
      forgotten: started.filter((c) => c.lapses >= 2).sort((a, b) => b.lapses - a.lapses || a.id.localeCompare(b.id)),
      started: started.length,
      stability: median(started.map((c) => c.stability)),
      difficulty: started.length ? started.reduce((n, c) => n + c.difficulty, 0) / started.length : null,
      recall: recalls.length ? recalls.reduce((a, b) => a + b, 0) / recalls.length : null,
    };
  }, [cards, events, today, settings, context]);

  const retentionRow = (label: string, r: Retention) => [label, percent(r), r.total < ENOUGH ? `${r.total} (too few)` : r.total];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Answers in total" value={total.data ?? "…"} hint="Every Again, Hard, Good, Easy" />
        <Stat label="Cards studied" value={v.started} hint="Unique cards you still have" />
        <Stat label="Average study time" value={v.avgMs === null ? "–" : formatDuration(v.avgMs / 1000)} hint={v.avgMs === null ? "No timed answers yet" : "Per day studied, last 30 days"} />
        <Stat label="Daily completion" value={v.onTarget === null ? `${v.studied} of 30` : `${Math.round((v.onTarget / 30) * 100)}%`} hint={v.onTarget === null ? "Days studied. Set a daily target to track it" : `Target met on ${v.onTarget} of the last 30 days`} />
      </div>

      <Section title="Activity">
        <div className="grid gap-6 lg:grid-cols-2">
          <BarChart title="Answers per day, last 30 days" bars={v.month.map((d) => ({ key: d.day, label: dayLabel(d.day), value: d.answers }))} summary={`${v.month.reduce((n, d) => n + d.answers, 0)} total`} />
          <BarChart title="Answers per week, last 13 weeks" bars={v.weeks.map((w) => ({ key: w.from, label: `${dayLabel(w.from, { day: "numeric", month: "short" })} – ${dayLabel(w.to, { day: "numeric", month: "short" })}`, value: w.answers }))} summary={`${v.weeks.reduce((n, w) => n + w.answers, 0)} total`} />
        </div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-blue">Show the days as a table</summary>
          <div className="mt-2 max-h-72 overflow-y-auto">
            <DataTable caption="Activity by day" head={["Day", "Answers", "Cards", "Study time"]} rows={[...v.month].reverse().map((d) => [dayLabel(d.day), d.answers, d.cards, formatDuration(d.ms / 1000)])} />
          </div>
        </details>
      </Section>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section title="Retention" description="How often you remembered a card when it was due. FSRS aims for 90%.">
          <DataTable caption="True retention" head={["Period", "Remembered", "Reviews"]} rows={v.windows.map((w) => retentionRow(`Last ${w.n} days`, w.r))} />
          <p className="mt-3 text-xs text-muted">First answer of the day on cards past the learning steps; Hard, Good and Easy count as remembered. Early reviews are left out because they are easier. Judge your memory by the longer periods: a single day or week varies by chance.</p>
        </Section>
        <Section title="Answers, last 30 days">
          <RatingBars counts={v.ratings} />
        </Section>
        <Section title="Retention by subject" description="Last 90 days">
          <DataTable caption="Retention by subject" head={["Subject", "Remembered", "Reviews"]} rows={v.bySubject.map((r) => retentionRow(names.subject(r.id), r))} />
        </Section>
        <Section title="Retention by deck" description="Last 90 days">
          <DataTable caption="Retention by deck" head={["Deck", "Remembered", "Reviews"]} rows={v.byDeck.map((r) => retentionRow(names.deck(r.id), r))} />
        </Section>
        <Section title="Young and mature cards" description={`Last 90 days. Mature means an interval of ${MATURE_DAYS} days or more.`}>
          <DataTable caption="Retention by maturity" head={["Cards", "Remembered", "Reviews"]} rows={[retentionRow("Young", v.young), retentionRow("Mature", v.mature)]} />
        </Section>
        <Section title="FSRS-6 values" description="Stored by the scheduler for the cards you have studied.">
          <DataTable
            caption="FSRS values"
            head={["Value", "Now"]}
            rows={[
              ["Median stability (days until recall falls to 90%)", v.stability === null ? "–" : v.stability.toFixed(1)],
              ["Average difficulty (1 easy to 10 hard)", v.difficulty === null ? "–" : v.difficulty.toFixed(1)],
              ["Average estimated recall today", v.recall === null ? "–" : `${Math.round(v.recall * 100)}%`],
              ["Desired retention (fixed)", `${SCHEDULER_OPTIONS.desiredRetention * 100}%`],
            ]}
          />
        </Section>
      </div>

      <Section title="Repeatedly forgotten" description="Cards forgotten at least twice after you had learned them. Rewriting or splitting a card often helps.">
        <CardList data={data} cards={v.forgotten} />
      </Section>
    </div>
  );
}
