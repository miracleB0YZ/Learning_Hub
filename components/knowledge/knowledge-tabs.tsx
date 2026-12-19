"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

const TABS = [
  { href: "/knowledge", label: "Graph" },
  { href: "/knowledge/boards", label: "Canvas boards" },
  { href: "/knowledge/formulas", label: "Formulas" },
  { href: "/knowledge/vocabulary", label: "Vocabulary" },
];

export function KnowledgeTabs() {
  return (
    <Suspense fallback={<TabList active={null} />}>
      <CurrentTabs />
    </Suspense>
  );
}

function CurrentTabs() {
  const path = usePathname();
  const active = TABS.slice().reverse().find((t) => path === t.href || path.startsWith(`${t.href}/`))?.href ?? null;
  return <TabList active={active} />;
}

function TabList({ active }: { active: string | null }) {
  return (
    <nav aria-label="Knowledge Workspace" className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={active === t.href ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active === t.href ? "border-blue text-blue" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
