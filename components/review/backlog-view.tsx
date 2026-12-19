"use client";

import { Play } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { useDb } from "@/lib/hooks/use-db";
import { type ReviewData, useReviewData, useStartStudy } from "@/lib/hooks/use-review-data";
import { type BacklogOrder, DEFAULT_CONFIG, selectCards, type StudyConfig } from "@/lib/review/select";
import { adjustmentsFor, type ReviewSettings } from "@/lib/review/settings";
import { backlogBuckets, type BucketId, BUCKETS, type Filter, formatDuration, matchesFilter, NO_FILTER, planDay } from "@/lib/review/workload";
import { saveReviewSettings } from "@/lib/services/review";
import { CardList } from "./card-list";
import { FilterBar, scopeLabel, useNames } from "./filters";
import { ReviewShell } from "./review-shell";

export function BacklogView() {
  const data = useReviewData();
  return (
    <ReviewShell title="Backlog" description="Overdue cards keep their history and schedule. Catch up a little at a time." data={data}>
      {(d) => <Backlog data={d} reload={data.reload} />}
    </ReviewShell>
  );
}

function Backlog({ data, reload }: { data: ReviewData; reload: () => Promise<void> }) {
  const db = useDb()!;
  const uid = useId();
  const names = useNames(data);
  const study = useStartStudy();
  const { settings, today, time } = data;
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [open, setOpen] = useState<BucketId | null>(null);
  const [count, setCount] = useState(String(settings.backlogPerDay ?? DEFAULT_CONFIG.backlogCount));
  const [order, setOrder] = useState<BacklogOrder>("at-risk");
  const [error, setError] = useState<string | null>(null);

  const { buckets, plan } = useMemo(
    () => ({
      buckets: backlogBuckets(data.cards.filter((c) => matchesFilter(c, filter)), today),
      plan: planDay(data.cards, data.events, settings, today, filter),
    }),
    [data, filter, today, settings],
  );
  const wanted = Math.min(500, Math.max(0, Math.floor(Number(count)) || 0));
  const added = Math.min(wanted, plan.overdue);
  const config: StudyConfig = { ...DEFAULT_CONFIG, ...filter, preset: "catchup", backlogCount: wanted, backlogOrder: order };
  const { cards } = selectCards(data.cards, config, data.context);
  const high = plan.overdueCount > settings.backlogThreshold;
  const adj = adjustmentsFor(settings, today.key);
  const bucket = BUCKETS.find((b) => b.id === open);

  const save = async (change: Partial<ReviewSettings>) => {
    setError(null);
    try {
      await saveReviewSettings(db, change);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <FilterBar data={data} value={filter} onChange={setFilter} />
        <InlineError message={error ?? study.error} />
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {BUCKETS.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                aria-pressed={open === b.id}
                onClick={() => setOpen(open === b.id ? null : b.id)}
                className={`size-full rounded-[var(--radius-card)] border bg-surface p-4 text-left hover:border-blue/40 ${open === b.id ? "border-blue" : "border-line"}`}
              >
                <span className="block text-2xl font-semibold text-navy">{buckets[b.id].length}</span>
                <span className="block text-xs text-muted">{b.label}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-muted">
          {plan.overdue ? `${plan.overdue} overdue. Clearing them would take about ${formatDuration(plan.overdue * time.secondsPerCard)} (estimate).` : "Nothing is overdue."} Choose a group to see its cards.
        </p>
      </div>

      {bucket && (
        <Section title={bucket.label}>
          <CardList data={data} cards={buckets[bucket.id]} />
          {buckets[bucket.id].length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              className="mt-3"
              disabled={study.busy}
              onClick={() => void study.start(data, { ...DEFAULT_CONFIG, ...filter, preset: "overdue", bucket: bucket.id }, bucket.label)}
            >
              <Play className="size-3.5" aria-hidden /> Study these ({Math.min(500, buckets[bucket.id].length)})
            </Button>
          )}
        </Section>
      )}

      <Section title="Catch-Up Mode" description="Today's due cards first, then as many overdue cards as you choose.">
        <div className="grid gap-4 sm:max-w-xl sm:grid-cols-2">
          <div>
            <Label htmlFor={`${uid}-n`}>Overdue cards to add</Label>
            <TextInput id={`${uid}-n`} type="number" min={0} max={500} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
          </div>
          <div>
            <Label htmlFor={`${uid}-o`}>Overdue order</Label>
            <Select id={`${uid}-o`} value={order} onChange={(e) => setOrder(e.target.value as BacklogOrder)}>
              <option value="at-risk">Most likely forgotten first</option>
              <option value="best-known">Best remembered first</option>
              <option value="oldest">Oldest due date first</option>
            </Select>
          </div>
        </div>
        <p className="my-4 text-sm text-muted">
          {plan.dueToday} due today and {added} overdue, about {formatDuration(cards.length * time.secondsPerCard)} (estimate). {plan.overdue - added} overdue would remain. Your daily review limit doesn&apos;t apply here. The first two orders use the recall FSRS-6 estimates for each card.
        </p>
        <Button disabled={study.busy || !cards.length} onClick={() => void study.start(data, config, scopeLabel(filter, names))}><Play className="size-4" aria-hidden /> Start catch-up ({cards.length})</Button>
      </Section>

      <Section
        title="New cards while you catch up"
        description={
          high
            ? `Pausing is recommended: ${plan.overdueCount} cards are overdue, above your threshold of ${settings.backlogThreshold}, and every new card adds reviews.`
            : `Pausing isn't needed: ${plan.overdueCount} overdue, and your threshold is ${settings.backlogThreshold}.`
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-blue" checked={adj.pauseNew} onChange={(e) => void save({ today: { ...adj, pauseNew: e.target.checked } })} />
            Pause new cards today
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-blue" checked={settings.autoPauseNew} onChange={(e) => void save({ autoPauseNew: e.target.checked })} />
            Pause new cards automatically whenever more than {settings.backlogThreshold} are overdue
          </label>
          <p className="text-muted">Pausing only stops new cards from being offered. It changes no schedule.</p>
        </div>
      </Section>
    </div>
  );
}
