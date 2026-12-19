"use client";

import { TrendingUp } from "lucide-react";
import { useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { useSubjectName } from "@/components/subjects/subject-select";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { reviewStats } from "@/lib/services/review";
import { activity, type ActivityDay, overview, subjectCounts } from "@/lib/services/stats";

export function ProgressView() {
  const db = useDb();
  const data = useAsync(async () => {
    if (!db) return null;
    const [o, a, r, s] = await Promise.all([overview(db), activity(db, 30), reviewStats(db), subjectCounts(db)]);
    return { o, a, r, s };
  }, [db]);
  const subjectName = useSubjectName();
  const [table, setTable] = useState(false);

  if (!db) return <CloudRequired feature="Learning Progress" />;
  const header = <PageHeader title="Learning Progress" description="Calculated only from what you actually did. Nothing is estimated." />;
  if (data.status === "error") return <div>{header}<ErrorBlock message={data.error} onRetry={data.reload} /></div>;
  if (!data.data) return <div>{header}<LoadingBlock rows={3} /></div>;
  const { o, a, r, s } = data.data;
  const anything = o.documents + o.notes + o.cards + o.reviews + o.pagesTracked > 0;

  return (
    <div className="flex flex-col gap-6">
      {header}
      {!anything ? (
        <EmptyState icon={TrendingUp} title="No activity recorded yet" description="Progress appears once you read, write notes, link ideas or review cards.">
          <LinkButton href="/library" size="sm">Go to My Library</LinkButton>
        </EmptyState>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Documents" value={o.documents} />
            <Tile label="Documents opened in the reader" value={o.pagesTracked} />
            <Tile label="Notes" value={o.notes} />
            <Tile label="Knowledge connections" value={o.connections} />
            <Tile label="Flashcards" value={o.cards} />
            <Tile label="Reviews completed" value={o.reviews} />
            <Tile label="Due now" value={o.dueNow} />
            <Tile label="Forgot rate, 30 days" value={r.againRate === null ? "–" : `${Math.round(r.againRate * 100)}%`} />
          </dl>

          <Section title="Last 30 days" description="Each bar is one day. Hover a bar for the exact count.">
            <div className="mb-3 flex justify-end">
              <button type="button" className="text-xs text-blue hover:underline" onClick={() => setTable(!table)}>{table ? "Show charts" : "Show as table"}</button>
            </div>
            {table ? (
              <ActivityTable days={a} />
            ) : (
              <div className="grid gap-6 md:grid-cols-3">
                <Bars title="Cards reviewed" days={a} pick={(d) => d.reviews} />
                <Bars title="Notes created or edited" days={a} pick={(d) => d.notes} />
                <Bars title="Documents read" days={a} pick={(d) => d.reading} />
              </div>
            )}
          </Section>

          <Section title="By subject">
            {s.size === 0 ? (
              <p className="text-sm text-muted">Assign subjects to documents, notes and cards to see them here.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="py-1.5 font-medium">Subject</th><th className="py-1.5 text-right font-medium">Documents</th><th className="py-1.5 text-right font-medium">Notes</th><th className="py-1.5 text-right font-medium">Cards</th></tr>
                </thead>
                <tbody>
                  {[...s.values()].map((x) => (
                    <tr key={x.subject_id} className="border-t border-line">
                      <td className="py-1.5">{subjectName(x.subject_id) ?? "Deleted subject"}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.documents}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.notes}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.cards}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <dd className="text-2xl font-semibold tabular-nums text-navy">{value}</dd>
      <dt className="text-xs text-muted">{label}</dt>
    </div>
  );
}

/** Single-series daily bars: one hue, thin marks, rounded data end, 2px gaps. */
function Bars({ title, days, pick }: { title: string; days: ActivityDay[]; pick: (d: ActivityDay) => number }) {
  const values = days.map(pick);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const [hover, setHover] = useState<number | null>(null);
  const h = 96;
  return (
    <figure>
      <figcaption className="mb-2 flex items-baseline justify-between text-sm">
        <span className="font-medium text-ink">{title}</span>
        <span className="text-muted tabular-nums">{hover === null ? `${total} total` : `${localDay(days[hover].day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${values[hover]}`}</span>
      </figcaption>
      <svg viewBox={`0 0 ${days.length * 10} ${h}`} className="h-24 w-full" preserveAspectRatio="none" role="img" aria-label={`${title}: ${total} in the last ${days.length} days`} onMouseLeave={() => setHover(null)}>
        <line x1={0} x2={days.length * 10} y1={h - 0.5} y2={h - 0.5} stroke="#E5E7EB" strokeWidth={1} />
        {values.map((v, i) => {
          const bh = v === 0 ? 0 : Math.max(3, (v / max) * (h - 6));
          return (
            <g key={days[i].day} onMouseEnter={() => setHover(i)}>
              <rect x={i * 10} y={0} width={10} height={h} fill="transparent" />
              {bh > 0 && <path d={roundedTop(i * 10 + 1, h - bh, 8, bh, 2)} fill={hover === i ? "#173253" : "#2563EB"} />}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{localDay(days[0].day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
        <span>Today</span>
      </div>
    </figure>
  );
}

function roundedTop(x: number, y: number, w: number, hgt: number, r: number) {
  const rr = Math.min(r, hgt, w / 2);
  return `M${x},${y + hgt}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + hgt}Z`;
}

function ActivityTable({ days }: { days: ActivityDay[] }) {
  return (
    <div className="max-h-80 overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface text-left text-xs uppercase tracking-wide text-muted">
          <tr><th className="py-1.5 font-medium">Day</th><th className="py-1.5 text-right font-medium">Reviews</th><th className="py-1.5 text-right font-medium">Notes</th><th className="py-1.5 text-right font-medium">Reading</th></tr>
        </thead>
        <tbody>
          {[...days].reverse().map((d) => (
            <tr key={d.day} className="border-t border-line">
              <td className="py-1">{localDay(d.day).toLocaleDateString()}</td>
              <td className="py-1 text-right tabular-nums">{d.reviews}</td>
              <td className="py-1 text-right tabular-nums">{d.notes}</td>
              <td className="py-1 text-right tabular-nums">{d.reading}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "YYYY-MM-DD" as local midnight (Date parses bare dates as UTC). */
function localDay(day: string) {
  return new Date(`${day}T00:00:00`);
}
