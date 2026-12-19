"use client";

import { useMemo, useState } from "react";
import { Section } from "@/components/ui/section";
import { type ReviewData, useReviewData } from "@/lib/hooks/use-review-data";
import { addDays, dayLabel } from "@/lib/review/day";
import { cardsOnDay, countBy, type Filter, forecast, formatDuration, matchesFilter, NO_FILTER, planDay } from "@/lib/review/workload";
import { BarChart } from "./bar-chart";
import { FilterBar, useNames } from "./filters";
import { DataTable, ReviewShell, Stat } from "./review-shell";

export function ForecastView() {
  const data = useReviewData();
  return (
    <ReviewShell title="Review Forecast" description="Built from the due dates stored now. Looking at it never changes a card." data={data}>
      {(d) => <Forecast data={d} />}
    </ReviewShell>
  );
}

function Forecast({ data }: { data: ReviewData }) {
  const { today, settings, time } = data;
  const names = useNames(data);
  const [days, setDays] = useState(7);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [scenario, setScenario] = useState<"scheduled" | "backlog">("scheduled");
  const [picked, setPicked] = useState<string | null>(null);
  const { rows, cards } = useMemo(() => {
    const cards = data.cards.filter((c) => matchesFilter(c, filter));
    const plan = planDay(data.cards, data.events, settings, today, filter);
    return { cards, rows: forecast(cards, today, days, plan, settings, time.secondsPerCard) };
  }, [data, filter, days, settings, today, time]);

  const name = (day: string) => (day === today.key ? "Today" : day === addDays(today.key, 1) ? "Tomorrow" : dayLabel(day));
  const bars = (pick: (r: (typeof rows)[number]) => number) => rows.map((r) => ({ key: r.day, label: name(r.day), value: pick(r) }));
  const tomorrow = rows[1];
  const day = rows.find((r) => r.day === picked) ?? tomorrow;
  const dayCards = cardsOnDay(cards, today, day.day);
  const scheduled = scenario === "scheduled";
  const last = rows[rows.length - 1];
  const total = rows.reduce((n, r) => n + r.due + r.overdue, 0);
  const tab = (on: boolean) =>
    `h-9 rounded-[var(--radius-control)] border px-3 text-sm pointer-coarse:h-11 ${on ? "border-blue bg-blue-soft font-medium text-navy" : "border-line bg-surface text-muted hover:text-ink"}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <FilterBar data={data} value={filter} onChange={setFilter} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Reviews estimated tomorrow" value={tomorrow.due} tone="blue" hint={`About ${formatDuration(tomorrow.seconds)} with new cards`} />
          <Stat label="Waiting tomorrow if you skip today" value={tomorrow.backlog} hint="Overdue, today's and tomorrow's cards" />
          <Stat label="Overdue now" value={rows[0].overdue} tone={rows[0].overdue ? "danger" : "navy"} />
          <Stat label={`Scheduled in ${days} days`} value={total} hint="Overdue cards included" />
        </div>
      </div>

      <Section title="Upcoming workload">
        <div className="mb-5 flex flex-wrap justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Scenario">
            <button type="button" aria-pressed={scheduled} className={tab(scheduled)} onClick={() => setScenario("scheduled")}>Scheduled each day</button>
            <button type="button" aria-pressed={!scheduled} className={tab(!scheduled)} onClick={() => setScenario("backlog")}>If you don&apos;t study</button>
          </div>
          <div className="flex gap-2" role="group" aria-label="Period">
            {[7, 14, 30].map((n) => (
              <button key={n} type="button" aria-pressed={days === n} className={tab(days === n)} onClick={() => setDays(n)}>{n} days</button>
            ))}
          </div>
        </div>
        <p className="mb-5 text-sm text-muted">
          {scheduled
            ? "Cards that become due on each day, assuming you finish every day's cards. Reviews created by those answers are not included."
            : "Hypothetical: how many cards would be waiting by each day if you studied nothing from now on. Starts with the cards already overdue."}
        </p>
        <div className="grid gap-6 lg:grid-cols-2">
          {scheduled ? (
            <BarChart title="Due cards per day" bars={bars((r) => r.due + r.overdue)} summary={`${total} in ${days} days`} selected={day.day} onSelect={setPicked} />
          ) : (
            <BarChart title="Cards waiting (hypothetical)" bars={bars((r) => r.backlog)} summary={`${last.backlog} by ${name(last.day)}`} selected={day.day} onSelect={setPicked} />
          )}
          <BarChart
            title={scheduled ? "Estimated study time per day" : "Estimated time to clear it"}
            bars={bars((r) => (scheduled ? r.seconds : r.backlogSeconds))}
            format={formatDuration}
            summary={scheduled ? "Due and planned new cards" : "All waiting cards"}
            selected={day.day}
            onSelect={setPicked}
          />
        </div>
      </Section>

      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <Section title="Day by day" description="Choose a date to see what it is made of.">
          <DataTable
            caption="Forecast by day"
            head={["Date", "Due", "New (planned)", "Est. time", "Waiting if skipped"]}
            rows={rows.map((r) => [
              <button key={r.day} type="button" onClick={() => setPicked(r.day)} aria-pressed={r.day === day.day} className={`whitespace-nowrap text-left hover:text-blue hover:underline ${r.day === day.day ? "font-semibold text-navy" : ""}`}>
                {name(r.day)}
              </button>,
              r.overdue ? `${r.due} + ${r.overdue} overdue` : r.due,
              r.newPlanned,
              formatDuration(r.seconds),
              r.backlog,
            ])}
          />
        </Section>
        <Section title={name(day.day)} description={`${dayCards.length} scheduled card${dayCards.length === 1 ? "" : "s"}${day.overdue ? `, ${day.overdue} of them overdue` : ""}.`}>
          {dayCards.length === 0 ? (
            <p className="text-sm text-muted">No cards are scheduled for this day.</p>
          ) : (
            <div className="flex flex-col gap-5">
              <DataTable caption="By subject" head={["Subject", "Cards"]} rows={countBy(dayCards, (c) => c.subjectId).map((g) => [names.subject(g.id), g.count])} />
              <DataTable caption="By deck" head={["Deck", "Cards"]} rows={countBy(dayCards, (c) => c.deckId).map((g) => [names.deck(g.id), g.count])} />
            </div>
          )}
        </Section>
      </div>

      <p className="text-sm text-muted">
        Real numbers will differ. Every Again, Hard, Good or Easy answer sets a new date, new cards return within days, and missed reviews pile up. New cards are planned from your daily limit, not scheduled. Times are estimates
        {time.source === "history"
          ? ` from ${time.samples} timed answers in the last 30 days (median, long pauses left out).`
          : ` using ${settings.fallbackSeconds} seconds per card until 10 answers have been timed.`}
      </p>
    </div>
  );
}
