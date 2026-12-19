"use client";

import { Cpu, Languages, Layers } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { dayLabel } from "@/lib/review/day";
import { type ForecastDay, formatDuration, type SubjectForecast } from "@/lib/review/workload";
import { useSubjects } from "@/lib/subjects/subjects-store";
import { useNames } from "./filters";

type Scenario = "scheduled" | "backlog";

interface Shared {
  days: number;
  scenario: Scenario;
  dayName: (day: string) => string;
  selected: string;
  onSelect: (day: string) => void;
}

const ICONS = { engineering: Cpu, languages: Languages } as const;
/** Plot height, and the room kept above the bars for their numbers. */
const H = 132;
const TOP = 16;
const cardCount = (n: number) => `${n} card${n === 1 ? "" : "s"}`;

/** One chart per subject, in the user's own subject order. */
export function SubjectForecastCharts({ forecasts, ...shared }: Shared & { forecasts: readonly SubjectForecast[] }) {
  const state = useSubjects();
  const names = useNames({ decks: [] });
  const list = state.status === "ready" ? state.subjects : [];
  const rank = (id: string | null) => {
    const i = list.findIndex((s) => s.id === id);
    return i >= 0 ? i : id === null ? Infinity : list.length;
  };
  const sorted = [...forecasts].sort((a, b) => (rank(a.subjectId) === rank(b.subjectId) ? 0 : rank(a.subjectId) - rank(b.subjectId)));
  if (!sorted.length) return <p className="text-sm text-muted">No cards here yet. A subject gets its own chart once it has cards.</p>;
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {sorted.map((f) => {
          const area = list.find((s) => s.id === f.subjectId)?.learningArea;
          return <SubjectChart key={f.subjectId ?? "none"} name={names.subject(f.subjectId)} area={area} forecast={f} {...shared} />;
        })}
      </div>
      {sorted.length > 1 && <p className="mt-4 text-sm text-muted">Each chart has its own scale, so compare subjects by their numbers, not by bar height.</p>}
    </>
  );
}

/** Half of the axis: a round number, so that both gridlines are whole cards. */
function axisStep(max: number) {
  for (let unit = 1; ; unit *= 10) for (const n of [1, 2, 5]) if (n * unit * 2 >= max) return n * unit;
}

function SubjectChart({ name, area, forecast: f, days, scenario, dayName, selected, onSelect }: Shared & { name: string; area?: keyof typeof ICONS; forecast: SubjectForecast }) {
  const [active, setActive] = useState<string | null>(null);
  const scheduled = scenario === "scheduled";
  const value = (r: ForecastDay) => (scheduled ? r.due + r.overdue : r.backlog);
  const seconds = (r: ForecastDay) => (scheduled ? r.seconds : r.backlogSeconds);
  const step = axisStep(Math.max(...f.rows.map(value)));
  const shown = f.rows.find((r) => r.day === active);
  // Every date fits for a week; longer periods label some of them.
  const every = days <= 7 ? 1 : days <= 14 ? 3 : 7;
  const Icon = area ? ICONS[area] : Layers;
  const read = (r: ForecastDay) => `${dayName(r.day)}: ${cardCount(value(r))}${scheduled ? "" : " waiting"}${f.time && value(r) ? `, about ${formatDuration(seconds(r))}` : ""}`;

  // One tab stop per chart; arrow keys move between its days.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const all = [...e.currentTarget.parentElement!.children] as HTMLElement[];
    const i = all.indexOf(e.currentTarget);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to]?.focus();
  };

  return (
    <section aria-label={`${name} forecast`} className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-line p-4">
      <header className="mb-3 flex items-start gap-3">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${area === "languages" ? "bg-green-soft text-green" : "bg-blue-soft text-blue"}`}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold leading-snug text-ink">{name}</h3>
          <p className="text-xs text-muted">
            {f.total === 0 ? "Nothing scheduled" : f.time ? `About ${formatDuration(f.total * f.time.secondsPerCard)} of study` : "No time estimate yet"}
            {f.overdue > 0 && ` · includes ${f.overdue} overdue`}
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-xl font-semibold leading-tight text-navy tabular-nums">{f.total}</span>
          <span className="block text-xs text-muted">{f.total === 1 ? "review" : "reviews"}, {days} days</span>
        </p>
      </header>

      {f.total === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-[var(--radius-control)] bg-canvas px-4 text-center text-sm text-muted" style={{ minHeight: H }}>
          <p>No reviews due in the next {days} days.</p>
          {f.newCards > 0 && <p>{f.newCards} new {f.newCards === 1 ? "card is" : "cards are"} not scheduled yet.</p>}
        </div>
      ) : (
        <>
          <p className="mb-1 text-xs text-muted" aria-live="polite">{shown ? read(shown) : scheduled ? "Cards due per day" : "Cards waiting (hypothetical)"}</p>
          <div className="flex gap-2">
            <div className="relative w-7 shrink-0 text-right text-[11px] leading-none tabular-nums text-muted" style={{ height: H }} aria-hidden>
              {[0, 1, 2].map((n) => <span key={n} className="absolute right-0 translate-y-1/2" style={{ bottom: (n / 2) * (H - TOP) }}>{n * step}</span>)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="relative border-b border-line" style={{ height: H }} onMouseLeave={() => setActive(null)}>
                {[1, 2].map((n) => <div key={n} className="pointer-events-none absolute inset-x-0 border-t border-line/70" style={{ bottom: (n / 2) * (H - TOP) }} />)}
                <div className="relative flex h-full" role="group" aria-label={`${name}: cards per day`}>
                  {f.rows.map((r) => {
                    const v = value(r);
                    const on = r.day === active || r.day === selected;
                    return (
                      <button
                        key={r.day}
                        type="button"
                        tabIndex={r.day === selected ? 0 : -1}
                        aria-label={read(r)}
                        aria-pressed={r.day === selected}
                        className="flex h-full min-w-0 flex-1 flex-col items-center justify-end hover:bg-navy/5"
                        onKeyDown={onKeyDown}
                        onMouseEnter={() => setActive(r.day)}
                        onFocus={() => setActive(r.day)}
                        onBlur={() => setActive(null)}
                        onClick={() => onSelect(r.day)}
                      >
                        {days <= 14 && v > 0 && <span className="text-[11px] leading-4 tabular-nums text-ink">{v}</span>}
                        <span className={`block w-[calc(100%-2px)] max-w-6 shrink-0 rounded-t ${on ? "bg-navy" : "bg-blue"}`} style={{ height: v ? Math.max(3, (v / (2 * step)) * (H - TOP)) : 0 }} />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="mt-1 flex text-[11px] leading-tight text-muted" aria-hidden>
                {f.rows.map((r, i) => (
                  <span key={r.day} className="relative h-7 min-w-0 flex-1">
                    {i % every === 0 && (
                      <span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-center ${r.day === selected ? "font-semibold text-navy" : ""}`}>
                        {dayLabel(r.day, { weekday: "short" })}<br />{dayLabel(r.day, { day: "numeric", month: "short" })}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
