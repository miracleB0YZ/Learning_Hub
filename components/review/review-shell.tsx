"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { PageHeader } from "@/components/ui/page-header";
import { useDb } from "@/lib/hooks/use-db";

const TABS = [
  { href: "/review", label: "Today" },
  { href: "/review/forecast", label: "Forecast" },
  { href: "/review/backlog", label: "Backlog" },
  { href: "/review/custom", label: "Custom Study" },
  { href: "/review/statistics", label: "Statistics" },
  { href: "/review/settings", label: "Settings" },
];

const showTab = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest", inline: "center" });

/** Header, section tabs and loading states shared by the review pages. */
export function ReviewShell<T>({
  title,
  description,
  actions,
  data,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  data: { status: string; data?: T | null; error?: string; reload: () => Promise<void> };
  children: (data: NonNullable<T>) => ReactNode;
}) {
  const db = useDb();
  const pathname = usePathname();
  if (!db) return <CloudRequired feature="Review Center" />;
  return (
    <div>
      <PageHeader title={title} description={description} actions={actions} />
      <nav aria-label="Review Center" className="-mx-4 mb-6 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b border-line">
          {TABS.map((t) => (
            <li key={t.href}>
              <Link
                href={t.href}
                // On a phone the tabs scroll sideways; bring the open one into view.
                ref={pathname === t.href ? showTab : undefined}
                aria-current={pathname === t.href ? "page" : undefined}
                className={`-mb-px block border-b-2 px-3 py-2 text-sm pointer-coarse:py-3 ${pathname === t.href ? "border-blue font-medium text-navy" : "border-transparent text-muted hover:text-ink"}`}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {data.status === "error" && <div className="mb-6"><ErrorBlock message={data.error ?? "Something went wrong."} onRetry={() => void data.reload()} /></div>}
      {data.data ? children(data.data) : data.status === "loading" && <LoadingBlock rows={4} />}
    </div>
  );
}

export function Stat({ label, value, hint, tone = "navy" }: { label: string; value: number | string; hint?: string; tone?: "navy" | "blue" | "danger" }) {
  const color = { navy: "text-navy", blue: "text-blue", danger: "text-danger" }[tone];
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <p className={`text-2xl font-semibold ${color}`}>{value}</p>
      <p className="text-xs font-medium text-ink">{label}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Notice({ children, tone = "blue" }: { children: ReactNode; tone?: "blue" | "warn" }) {
  return (
    <div className={`flex flex-col gap-3 rounded-[var(--radius-card)] border p-4 text-sm sm:flex-row sm:items-center ${tone === "warn" ? "border-amber-300 bg-amber-50" : "border-blue/20 bg-blue-soft"}`}>
      {children}
    </div>
  );
}

/** A table that scrolls sideways on small screens instead of breaking the page. */
export function DataTable({ head, rows, caption }: { head: string[]; rows: (string | number | ReactNode)[][]; caption: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs text-muted">
          <tr>{head.map((h, i) => <th key={h} scope="col" className={`whitespace-nowrap py-1.5 pr-3 font-medium last:pr-0 ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line">
              {r.map((c, j) => <td key={j} className={`py-1.5 pr-3 last:pr-0 ${j ? "whitespace-nowrap text-right tabular-nums" : "min-w-20"}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
