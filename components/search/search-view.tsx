"use client";

import { BookMarked, BookOpen, Box, Frame, Languages, Layers, NotebookPen, Search, Sigma } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { TextInput } from "@/components/ui/fields";
import { PageHeader } from "@/components/ui/page-header";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { globalSearch, type SearchKind } from "@/lib/services/search";

const KIND: Record<SearchKind, { label: string; icon: typeof Search }> = {
  document: { label: "Documents", icon: BookOpen },
  note: { label: "Notes", icon: NotebookPen },
  subject: { label: "Subjects", icon: Box },
  bookmark: { label: "Bookmarks", icon: BookMarked },
  flashcard: { label: "Flashcards", icon: Layers },
  formula: { label: "Formulas", icon: Sigma },
  vocabulary: { label: "Vocabulary", icon: Languages },
  board: { label: "Canvas boards", icon: Frame },
};

export function SearchView() {
  const db = useDb();
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const query = useDebouncedValue(q, 250);
  const results = useAsync(() => (db && query.trim() ? globalSearch(db, query) : Promise.resolve([])), [db, query]);

  if (!db) return <CloudRequired feature="Search" />;
  const groups = (Object.keys(KIND) as SearchKind[]).map((k) => ({ kind: k, items: (results.data ?? []).filter((r) => r.kind === k) })).filter((g) => g.items.length);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Search" description="Titles, notes, flashcards, formulas, vocabulary, bookmarks and boards. Text inside a PDF is searched from the Study Reader." />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          router.replace(`/search?q=${encodeURIComponent(q)}`);
        }}
        className="relative mb-6"
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <TextInput type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything" aria-label="Search everything" className="h-12 pl-9 text-base" />
      </form>
      {results.status === "error" && <ErrorBlock message={results.error} onRetry={results.reload} />}
      {results.status === "loading" && query.trim() && <LoadingBlock rows={2} />}
      {results.status === "ready" && query.trim() && groups.length === 0 && <p className="text-sm text-muted">No results for “{query}”.</p>}
      <div className="flex flex-col gap-6">
        {groups.map((g) => {
          const Icon = KIND[g.kind].icon;
          return (
            <section key={g.kind}>
              <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
                <Icon className="size-3.5" aria-hidden /> {KIND[g.kind].label}
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                {g.items.map((r) => (
                  <li key={`${r.kind}-${r.id}`}>
                    <Link href={r.href} className="block px-4 py-2.5 hover:bg-canvas">
                      <span className="block text-sm font-medium text-ink">{r.title}</span>
                      {r.snippet && <span className="line-clamp-1 block text-xs text-muted">{r.snippet}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
