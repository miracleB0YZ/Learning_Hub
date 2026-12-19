"use client";

import { BookOpen, Library } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { useSubjectName } from "@/components/subjects/subject-select";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { readingPercent } from "@/lib/reader/position";
import { useOpenDocumentId } from "@/lib/reader/session";
import { type ContinueItem, recentReading } from "@/lib/services/reading";

/** The book read last, plus a short list of others. */
const BOOKS = 6;

/** Study Reader without an open book. Shows stored records only; no PDF is loaded here. */
export function ReaderHome() {
  const db = useDb();
  const books = useAsync(() => (db ? recentReading(db, BOOKS) : Promise.resolve([])), [db]);
  const { reload } = books;

  // Another device may have read on while this tab was in the background.
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [reload]);

  return (
    <div>
      <PageHeader title="Study Reader" description="Read your textbooks with highlights, bookmarks, and notes that follow you between devices." />
      {!db ? (
        <CloudRequired feature="Study Reader" />
      ) : books.data ? (
        <Books items={books.data} />
      ) : books.status === "error" ? (
        <ErrorBlock message={books.error} onRetry={reload} />
      ) : (
        <LoadingBlock rows={3} label="Loading your books" />
      )}
    </div>
  );
}

function Books({ items }: { items: ContinueItem[] }) {
  const subjectName = useSubjectName();
  const openHere = useOpenDocumentId();
  const [last, ...others] = items;

  if (!last)
    return (
      <EmptyState
        icon={BookOpen}
        title="You haven't opened a book yet"
        description="Open a book from My Library to read it here. Your last page, zoom, and position will be restored on every device."
      >
        <LinkButton href="/library" size="sm">Open My Library</LinkButton>
      </EmptyState>
    );

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <ContinueCard item={last} subject={subjectName(last.document.subject_id)} openHere={openHere === last.document.id} />
      {others.length > 0 && (
        <section aria-labelledby="recently-read">
          <h2 id="recently-read" className="mb-2 text-sm font-semibold text-ink">Recently Read</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {others.map((item) => (
              <RecentRow key={item.document.id} item={item} subject={subjectName(item.document.subject_id)} openHere={openHere === item.document.id} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ContinueCard({ item, subject, openHere }: { item: ContinueItem; subject: string | null; openHere: boolean }) {
  const { document: book, progress } = item;
  const percent = readingPercent(progress?.page, book.page_count);
  return (
    <section
      aria-labelledby="continue-reading"
      className="flex gap-4 rounded-[var(--radius-card)] border border-line border-t-2 border-t-blue bg-surface p-4 shadow-[var(--shadow-card)] sm:gap-6 sm:p-6"
    >
      <span className="flex h-28 w-20 shrink-0 flex-col items-center justify-center gap-2 rounded bg-navy text-white sm:h-40 sm:w-28" aria-hidden>
        <BookOpen className="size-6 sm:size-8" />
        <span className="text-[10px] font-semibold tracking-wider">PDF</span>
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="continue-reading" className="text-xs font-semibold uppercase tracking-wider text-blue">Continue Reading</h2>
        <p className="mt-1 line-clamp-2 text-lg font-semibold text-navy sm:text-xl">{book.title}</p>
        {(subject || openHere) && <p className="mt-0.5 text-sm text-muted">{[subject, openHere && "Open in this tab"].filter(Boolean).join(" · ")}</p>}

        {percent !== null && (
          <div className="mt-4 flex items-center gap-3">
            <span
              role="progressbar"
              aria-label="Reading progress"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"
            >
              <span className="block h-full rounded-full bg-blue" style={{ width: `${percent}%` }} />
            </span>
            <span className="text-sm font-medium tabular-nums text-ink">{percent}%</span>
          </div>
        )}
        <p className="mt-2 text-sm text-muted">
          {pageText(item)} · Last read <time dateTime={item.openedAt}>{new Date(item.openedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <LinkButton href={`/reader/${book.id}`}>
            <BookOpen className="size-4" aria-hidden /> Continue Reading
          </LinkButton>
          <LinkButton href="/library" variant="secondary">
            <Library className="size-4" aria-hidden /> Change Book
          </LinkButton>
        </div>
      </div>
    </section>
  );
}

function RecentRow({ item, subject, openHere }: { item: ContinueItem; subject: string | null; openHere: boolean }) {
  const { document: book, progress } = item;
  const percent = readingPercent(progress?.page, book.page_count);
  return (
    <li>
      <Link href={`/reader/${book.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-canvas">
        <BookOpen className="size-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{book.title}</span>
          <span className="block truncate text-xs text-muted">
            {[subject, pageText(item), new Date(item.openedAt).toLocaleDateString(), openHere && "Open in this tab"].filter(Boolean).join(" · ")}
          </span>
        </span>
        {percent !== null && <span className="shrink-0 text-xs tabular-nums text-muted">{percent}%</span>}
      </Link>
    </li>
  );
}

function pageText({ document: book, progress }: ContinueItem): string {
  if (!progress) return book.page_count ? `${book.page_count} pages, no page saved yet` : "No page saved yet";
  return `Page ${progress.page}${book.page_count ? ` of ${book.page_count}` : ""}`;
}
