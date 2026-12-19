"use client";

import { BookOpen, FileUp, Frame, NotebookPen, Play, Repeat2, Share2 } from "lucide-react";
import Link from "next/link";
import { ErrorBlock, LoadingBlock } from "@/components/data/states";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { readingPercent } from "@/lib/reader/position";
import { listBoards } from "@/lib/services/boards";
import { listDocuments } from "@/lib/services/documents";
import { listRelationships } from "@/lib/services/knowledge";
import { listNotes } from "@/lib/services/notes";
import { recentReading } from "@/lib/services/reading";
import { dueCounts } from "@/lib/services/review";
import { overview } from "@/lib/services/stats";
import { useSubjects } from "@/lib/subjects/subjects-store";

export function useDashboardData() {
  const db = useDb();
  return useAsync(async () => {
    if (!db) return null;
    const [reading, due, docs, notes, boards, relationships, stats] = await Promise.all([
      recentReading(db, 4),
      dueCounts(db),
      listDocuments(db, { sort: "created", limit: 5 }),
      listNotes(db, { limit: 5 }),
      listBoards(db),
      listRelationships(db),
      overview(db),
    ]);
    return { reading, due, docs, notes, boards: boards.slice(0, 3), relationships: relationships.length, stats };
  }, [db]);
}

type Data = NonNullable<ReturnType<typeof useDashboardData>["data"]>;

export function DashboardTop({ data }: { data: ReturnType<typeof useDashboardData> }) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Section title="Continue Reading" description="Where you left off, on any device" className="lg:col-span-2" action={{ href: "/library", label: "Open library" }}>
        {data.status === "error" ? <ErrorBlock message={data.error} onRetry={data.reload} /> : !data.data ? <LoadingBlock rows={2} /> : <ContinueReading d={data.data} />}
      </Section>
      <Section title="Due Reviews" description="Flashcards due by the end of today" action={{ href: "/review", label: "Review Center" }}>
        {!data.data ? (
          <LoadingBlock rows={1} />
        ) : data.data.due.due === 0 ? (
          <EmptyState icon={Repeat2} title="No cards due" description={data.data.due.fresh ? `${data.data.due.fresh} new card${data.data.due.fresh > 1 ? "s" : ""} waiting in the Review Center.` : data.data.stats.cards ? "You're caught up. Cards come back when they are due." : "Create flashcards from your notes or books and they will be scheduled here."} compact />
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-3xl font-semibold tabular-nums text-blue">{data.data.due.due}</p>
            <p className="text-sm text-muted">card{data.data.due.due > 1 ? "s" : ""} due today{data.data.due.fresh ? `, ${data.data.due.fresh} new waiting` : ""}</p>
            <LinkButton href="/review" size="sm"><Play className="size-3.5" aria-hidden /> Start review</LinkButton>
          </div>
        )}
      </Section>
    </div>
  );
}

function ContinueReading({ d }: { d: Data }) {
  if (d.reading.length === 0)
    return (
      <EmptyState icon={BookOpen} title="Nothing to continue yet" description="Books you open in the Study Reader appear here with your last page, so you can resume on any device." compact>
        <LinkButton href="/library" size="sm"><FileUp className="size-4" aria-hidden /> {d.stats.documents ? "Open a document" : "Upload your first PDF"}</LinkButton>
      </EmptyState>
    );
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {d.reading.map(({ document, progress, openedAt }) => {
        const pct = readingPercent(progress?.page, document.page_count);
        return (
          <li key={document.id}>
            <Link href={`/reader/${document.id}`} className="flex flex-col gap-1.5 rounded-[var(--radius-control)] border border-line p-3 hover:border-blue/40 hover:bg-canvas">
              <span className="line-clamp-1 text-sm font-medium text-ink">{document.title}</span>
              <span className="text-xs text-muted">
                {progress ? `Page ${progress.page}${document.page_count ? ` of ${document.page_count}` : ""}` : "No page saved yet"} · {new Date(openedAt).toLocaleDateString()}
              </span>
              {pct !== null && (
                <span className="h-1 overflow-hidden rounded-full bg-line" aria-label={`${pct}% through`}>
                  <span className="block h-full bg-blue" style={{ width: `${pct}%` }} />
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function DashboardBottom({ data }: { data: ReturnType<typeof useDashboardData> }) {
  const d = data.data;
  return (
    <div className="grid gap-6 md:grid-cols-3">
      <Section title="Recently Added" description="New materials in your library">
        {!d ? <LoadingBlock rows={1} /> : d.docs.length === 0 ? (
          <EmptyState icon={FileUp} title="No materials yet" description="Uploaded textbooks, slides, and lecture notes appear here." compact />
        ) : (
          <SimpleList items={d.docs.map((x) => ({ id: x.id, href: `/library/${x.id}`, title: x.title, meta: new Date(x.created_at).toLocaleDateString() }))} icon={BookOpen} />
        )}
      </Section>
      <Section title="Recent Notes" action={{ href: "/notes", label: "All notes" }}>
        {!d ? <LoadingBlock rows={1} /> : d.notes.length === 0 ? (
          <EmptyState icon={NotebookPen} title="No notes yet" description="Notes you create or edit appear here." compact />
        ) : (
          <SimpleList items={d.notes.map((x) => ({ id: x.id, href: `/notes/${x.id}`, title: x.title, meta: `edited ${new Date(x.updated_at).toLocaleDateString()}` }))} icon={NotebookPen} />
        )}
      </Section>
      <Section title="Knowledge Connections" action={{ href: "/knowledge", label: "Workspace" }}>
        {!d ? <LoadingBlock rows={1} /> : d.stats.connections === 0 && d.boards.length === 0 ? (
          <EmptyState icon={Share2} title="No connections yet" description="[[Links]] between notes, relationships you add and canvas boards appear here." compact />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              <span className="text-xl font-semibold tabular-nums text-navy">{d.stats.connections}</span> connections ({d.relationships} typed relationship{d.relationships === 1 ? "" : "s"})
            </p>
            {d.boards.length > 0 && (
              <SimpleList items={d.boards.map((b) => ({ id: b.id, href: `/knowledge/boards/${b.id}`, title: b.title, meta: `${b.nodes} items` }))} icon={Frame} />
            )}
          </div>
        )}
      </Section>
    </div>
  );
}

function SimpleList({ items, icon: Icon }: { items: { id: string; href: string; title: string; meta: string }[]; icon: typeof BookOpen }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((i) => (
        <li key={i.id}>
          <Link href={i.href} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-canvas">
            <Icon className="size-3.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-ink">{i.title}</span>
            <span className="shrink-0 text-xs text-muted">{i.meta}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Numbers backed by stored data only. */
export function OverviewStats({ data }: { data: ReturnType<typeof useDashboardData> }) {
  const subjects = useSubjects();
  const s = data.data?.stats;
  const stats = [
    { label: "Subjects", value: subjects.status === "ready" ? subjects.subjects.length : "…" },
    { label: "Documents", value: s?.documents ?? "…" },
    { label: "Notes", value: s?.notes ?? "…" },
    { label: "Reviews completed", value: s?.reviews ?? "…" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
      {stats.map((x) => (
        <div key={x.label} className="border-l-2 border-line pl-3">
          <dt className="text-xs font-medium uppercase tracking-wider text-muted">{x.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{x.value}</dd>
        </div>
      ))}
    </dl>
  );
}
