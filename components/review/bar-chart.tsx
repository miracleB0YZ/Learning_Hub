"use client";

import { useState } from "react";

export interface Bar {
  key: string;
  /** Full label for the read-out, e.g. "Sat 19 Dec". */
  label: string;
  value: number;
}

const H = 112;

/**
 * Bars for one measure over time. Hover, tap or arrow keys read out a bar;
 * with onSelect a bar can also be chosen. Pages pair it with a table.
 */
export function BarChart({ title, bars, format = String, summary, selected, onSelect }: { title: string; bars: Bar[]; format?: (v: number) => string; summary: string; selected?: string | null; onSelect?: (key: string) => void }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(...bars.map((b) => b.value), 0);
  const shown = bars.find((b) => b.key === active) ?? null;
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-ink">{title}</span>
        <span className="text-right text-muted" aria-live="polite">{shown ? `${shown.label}: ${format(shown.value)}` : summary}</span>
      </figcaption>
      <div className="relative border-b border-line" style={{ height: H }} onMouseLeave={() => setActive(null)}>
        {max > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-line">
            <span className="absolute left-0 top-0 bg-surface pr-1 text-[11px] leading-4 text-muted">{format(max)}</span>
          </div>
        )}
        <div className="flex h-full items-end">
          {bars.map((b) => {
            const on = b.key === active || b.key === selected;
            const height = b.value > 0 ? Math.max(3, (b.value / max) * (H - 18)) : 0;
            const body = <span className={`mx-auto block w-[calc(100%-2px)] max-w-6 rounded-t ${on ? "bg-navy" : "bg-blue"}`} style={{ height }} />;
            const cls = "flex h-full min-w-0 flex-1 items-end";
            return onSelect ? (
              <button key={b.key} type="button" aria-label={`${b.label}: ${format(b.value)}`} aria-pressed={b.key === selected} className={`${cls} hover:bg-canvas`} onMouseEnter={() => setActive(b.key)} onFocus={() => setActive(b.key)} onBlur={() => setActive(null)} onClick={() => onSelect(b.key)}>
                {body}
              </button>
            ) : (
              <span key={b.key} role="img" aria-label={`${b.label}: ${format(b.value)}`} className={`${cls} hover:bg-canvas`} onMouseEnter={() => setActive(b.key)} onClick={() => setActive(b.key)}>
                {body}
              </span>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{bars[0]?.label}</span>
        <span>{bars.at(-1)?.label}</span>
      </div>
    </figure>
  );
}

/** Share of each rating. Every row is labelled, so one hue is enough. */
export function RatingBars({ counts }: { counts: Record<1 | 2 | 3 | 4, number> }) {
  const total = counts[1] + counts[2] + counts[3] + counts[4];
  const rows = [["Again", counts[1]], ["Hard", counts[2]], ["Good", counts[3]], ["Easy", counts[4]]] as const;
  if (!total) return <p className="text-sm text-muted">No answers yet.</p>;
  return (
    <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-sm">
      {rows.map(([label, n]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="h-3 rounded-r bg-canvas" aria-hidden><span className="block h-full rounded-r bg-blue" style={{ width: `${(n / total) * 100}%` }} /></dd>
          <dd className="text-right tabular-nums text-muted">{n} · {Math.round((n / total) * 100)}%</dd>
        </div>
      ))}
    </dl>
  );
}
