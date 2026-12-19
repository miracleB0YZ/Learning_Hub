"use client";

import { Play } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useId, useMemo, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Label, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { type ReviewData, useReviewData, useStartStudy } from "@/lib/hooks/use-review-data";
import { addDays, dayLabel, daysBetween } from "@/lib/review/day";
import { DEFAULT_CONFIG, MAX_SESSION, type Preset, PRESETS, selectCards, type StudyConfig, type StudyMode } from "@/lib/review/select";
import { formatDuration, isDue, isNew } from "@/lib/review/workload";
import { CardList } from "./card-list";
import { MultiFilter, scopeLabel, useNames } from "./filters";
import { ReviewShell } from "./review-shell";

const CHOICES: Preset[] = ["due", "overdue", "forgotten", "again", "difficult", "ahead", "new-preview", "all"];

const MODES: Record<StudyMode, { label: string; description: string }> = {
  review: { label: "Normal review", description: "Only cards that are due, and new cards within today's limit. Answers are scheduled." },
  practice: { label: "Practice", description: "Practice only — schedule unchanged. Due dates, FSRS values and statistics stay as they are." },
  early: { label: "Early review", description: "A real review before the due date. FSRS-6 reschedules the card and the answer is saved in its history." },
};

export function CustomStudy() {
  const data = useReviewData({ fails: true });
  const params = useSearchParams();
  const asked = params.get("preset") as Preset | null;
  const preset = asked && CHOICES.includes(asked) ? asked : "due";
  return (
    <ReviewShell title="Custom Study" description="Choose which cards to study and whether answers change their schedule." data={data}>
      {(d) => <Builder key={preset} data={d} initial={preset} />}
    </ReviewShell>
  );
}

function Builder({ data, initial }: { data: ReviewData; initial: Preset }) {
  const uid = useId();
  const names = useNames(data);
  const study = useStartStudy();
  const { today, time } = data;
  const [cfg, setCfg] = useState<StudyConfig>({ ...DEFAULT_CONFIG, preset: initial, mode: PRESETS[initial].modes[0] });
  const [limit, setLimit] = useState("50");
  const [range, setRange] = useState(false);
  const set = (change: Partial<StudyConfig>) => setCfg((c) => ({ ...c, ...change }));
  const config = useMemo(() => ({ ...cfg, limit: Math.min(MAX_SESSION, Math.max(1, Math.floor(Number(limit)) || MAX_SESSION)) }), [cfg, limit]);
  const sel = useMemo(() => selectCards(data.cards, config, data.context), [data, config]);
  const modes = PRESETS[cfg.preset].modes;
  const early = config.mode === "early" ? sel.cards.filter((c) => !isNew(c) && !isDue(c, today)).length : 0;
  const dateOf = (n: number) => addDays(today.key, n);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <div className="flex flex-col gap-6">
        <Section title="Which cards?">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Which cards?">
            {CHOICES.map((p) => (
              <Choice key={p} name={`${uid}-preset`} checked={cfg.preset === p} onChange={() => set({ preset: p, mode: PRESETS[p].modes.includes(cfg.mode) ? cfg.mode : PRESETS[p].modes[0] })} label={PRESETS[p].label} description={PRESETS[p].description} />
            ))}
          </div>

          {cfg.preset === "ahead" && (
            <div className="mt-4 flex flex-col gap-3">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Days ahead">
                {[1, 3, 7, 14].map((n) => (
                  <Pill key={n} on={!range && cfg.aheadFrom === 1 && cfg.aheadTo === n} onClick={() => { setRange(false); set({ aheadFrom: 1, aheadTo: n }); }}>Next {n} day{n === 1 ? "" : "s"}</Pill>
                ))}
                <Pill on={range} onClick={() => setRange(true)}>Custom dates</Pill>
              </div>
              {range && (
                <div className="grid max-w-md grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor={`${uid}-from`}>From</Label>
                    <TextInput id={`${uid}-from`} type="date" min={dateOf(1)} value={dateOf(cfg.aheadFrom)} onChange={(e) => { const n = daysBetween(today.key, e.target.value); if (n >= 1) set({ aheadFrom: n, aheadTo: Math.max(n, cfg.aheadTo) }); }} />
                  </div>
                  <div>
                    <Label htmlFor={`${uid}-to`}>To</Label>
                    <TextInput id={`${uid}-to`} type="date" min={dateOf(cfg.aheadFrom)} value={dateOf(cfg.aheadTo)} onChange={(e) => { const n = daysBetween(today.key, e.target.value); if (n >= cfg.aheadFrom) set({ aheadTo: n }); }} />
                  </div>
                </div>
              )}
              <p className="text-sm text-muted">
                Cards due {dayLabel(dateOf(cfg.aheadFrom))}{cfg.aheadTo > cfg.aheadFrom ? ` to ${dayLabel(dateOf(cfg.aheadTo))}` : ""}. Reviewing cards much earlier than their due date, again and again, adds little to long-term memory.
              </p>
            </div>
          )}

          {cfg.preset === "forgotten" && (
            <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Period">
              {[1, 7, 30].map((n) => <Pill key={n} on={cfg.sinceDays === n} onClick={() => set({ sinceDays: n })}>{n === 1 ? "Today" : `Last ${n} days`}</Pill>)}
            </div>
          )}

          {cfg.preset === "difficult" && (
            <div className="mt-4 flex flex-col gap-2 text-sm">
              <Sign on={cfg.minLapses !== null} value={cfg.minLapses ?? 3} max={99} onToggle={(v) => set({ minLapses: v ? 3 : null })} onValue={(n) => set({ minLapses: n })} before="Forgotten at least" after="times after learning it" />
              <Sign on={cfg.minFails !== null} value={cfg.minFails ?? 3} max={99} onToggle={(v) => set({ minFails: v ? 3 : null })} onValue={(n) => set({ minFails: n })} before="Answered Again at least" after="times in total" />
              <Sign on={cfg.maxRecall !== null} value={Math.round((cfg.maxRecall ?? 0.7) * 100)} max={99} onToggle={(v) => set({ maxRecall: v ? 0.7 : null })} onValue={(n) => set({ maxRecall: n / 100 })} before="FSRS estimates recall now below" after="%" />
              <p className="text-muted">A card matches if any ticked sign applies. New cards never count as difficult.</p>
            </div>
          )}
        </Section>

        <Section title="Subjects and decks">
          <MultiFilter data={data} value={cfg} onChange={(f) => set(f)} />
        </Section>

        <Section title="What should answers do?">
          <div className="grid gap-2" role="radiogroup" aria-label="What should answers do?">
            {modes.map((m) => <Choice key={m} name={`${uid}-mode`} checked={cfg.mode === m} onChange={() => set({ mode: m })} {...MODES[m]} />)}
          </div>
        </Section>
      </div>

      <Section title="Your session" className="lg:sticky lg:top-6">
        <div className="mb-4">
          <Label htmlFor={`${uid}-limit`}>Card limit</Label>
          <TextInput id={`${uid}-limit`} type="number" min={1} max={MAX_SESSION} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </div>
        <p className="text-sm">
          <strong className="text-navy">{sel.matched.length}</strong> card{sel.matched.length === 1 ? "" : "s"} match.
          {sel.eligible.length < sel.matched.length && ` ${sel.eligible.length} can be studied in this mode.`}
        </p>
        <p className="mt-1 text-sm text-muted">
          {sel.cards.length} in this session, about {formatDuration(sel.cards.length * time.secondsPerCard)} (estimate).
          {early > 0 && ` ${early} will be reviewed before ${early === 1 ? "its" : "their"} due date and rescheduled.`}
        </p>
        <Button className="my-4 w-full" disabled={study.busy || !sel.cards.length} onClick={() => void study.start(data, config, scopeLabel(cfg, names))}>
          <Play className="size-4" aria-hidden /> {config.mode === "practice" ? "Start practice" : config.mode === "early" ? "Start early review" : "Start review"} ({sel.cards.length})
        </Button>
        <InlineError message={study.error} />
        <CardList data={data} cards={sel.cards} />
      </Section>
    </div>
  );
}

function Choice({ name, checked, onChange, label, description }: { name: string; checked: boolean; onChange: () => void; label: string; description: string }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-control)] border p-3 ${checked ? "border-blue bg-blue-soft" : "border-line hover:bg-canvas"}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 size-4 accent-blue" />
      <span className="text-sm">
        <span className="block font-medium text-ink">{label}</span>
        <span className="text-muted">{description}</span>
      </span>
    </label>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`h-9 rounded-[var(--radius-control)] border px-3 text-sm pointer-coarse:h-11 ${on ? "border-blue bg-blue-soft font-medium text-navy" : "border-line bg-surface text-muted hover:text-ink"}`}>
      {children}
    </button>
  );
}

function Sign({ on, value, max, onToggle, onValue, before, after }: { on: boolean; value: number; max: number; onToggle: (on: boolean) => void; onValue: (n: number) => void; before: string; after: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="checkbox" aria-label={`${before} ${value} ${after}`} checked={on} onChange={(e) => onToggle(e.target.checked)} className="size-4 accent-blue" />
      <span>{before}</span>
      <TextInput type="number" min={1} max={max} aria-label={before} value={value} disabled={!on} onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 1 && n <= max) onValue(n); }} className="!w-20" />
      <span>{after}</span>
    </div>
  );
}
