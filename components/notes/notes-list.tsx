"use client";

import { FileText, NotebookPen, Plus, Search, Star, StickyNote } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { SubjectSelect, useSubjectName } from "@/components/subjects/subject-select";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Chip, TextInput } from "@/components/ui/fields";
import { PageHeader } from "@/components/ui/page-header";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { stickyColor, type StickyColor } from "@/lib/reader/sticky";
import { allNoteTags, listNotes, type NoteSummary } from "@/lib/services/notes";

export function NotesList() {
  const db = useDb();
  const [search, setSearch] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [starred, setStarred] = useState(false);
  const [stickyOnly, setStickyOnly] = useState(false);
  const q = useDebouncedValue(search, 250);
  const notes = useAsync(() => (db ? listNotes(db, { search: q, subjectId, tag, bookmarkedOnly: starred }) : Promise.resolve([])), [db, q, subjectId, tag, starred]);
  const tags = useAsync(() => (db ? allNoteTags(db) : Promise.resolve([])), [db]);
  const subjectName = useSubjectName();

  if (!db) return <CloudRequired feature="My Notes" />;
  const filtered = Boolean(q || subjectId || tag || starred || stickyOnly);
  const isSticky = (n: NoteSummary) => n.annotations?.kind === "sticky_note";
  const list = stickyOnly ? notes.data?.filter(isSticky) : notes.data;

  return (
    <div>
      <PageHeader
        title="My Notes"
        description="Personal notes with formulas, multilingual text, and [[links]] between ideas."
        actions={
          <LinkButton href="/notes/new">
            <Plus className="size-4" aria-hidden /> New note
          </LinkButton>
        }
      />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <TextInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles and text" aria-label="Search notes" className="pl-9" />
        </div>
        <SubjectSelect id="notes-subject" value={subjectId} onChange={setSubjectId} emptyLabel="All subjects" className="sm:w-56" />
        <button
          type="button"
          onClick={() => setStarred(!starred)}
          aria-pressed={starred}
          className={`inline-flex h-10 items-center gap-2 rounded-[var(--radius-control)] border px-3 text-sm ${starred ? "border-blue bg-blue-soft text-blue" : "border-line bg-surface text-ink"}`}
        >
          <Star className={`size-4 ${starred ? "fill-blue" : ""}`} aria-hidden /> Starred
        </button>
        <button
          type="button"
          onClick={() => setStickyOnly(!stickyOnly)}
          aria-pressed={stickyOnly}
          className={`inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] border px-3 text-sm ${stickyOnly ? "border-blue bg-blue-soft text-blue" : "border-line bg-surface text-ink"}`}
        >
          <StickyNote className="size-4" aria-hidden /> Sticky notes
        </button>
      </div>
      {(tags.data?.length ?? 0) > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5" aria-label="Filter by tag">
          {tags.data!.map((t) => (
            <button key={t} type="button" onClick={() => setTag(tag === t ? null : t)} aria-pressed={tag === t}>
              <Chip tone={tag === t ? "blue" : "neutral"}>#{t}</Chip>
            </button>
          ))}
        </div>
      )}

      {notes.status === "error" && <ErrorBlock message={notes.error} onRetry={notes.reload} />}
      {notes.status === "loading" && !notes.data && <LoadingBlock />}
      {list && list.length === 0 && (
        <EmptyState
          icon={NotebookPen}
          title={filtered ? "No notes match" : "Create your first note"}
          description={
            filtered
              ? "Try a different search or clear the filters."
              : "Write in Markdown with formulas like $V = IR$, and link notes with [[Note title]]. Notes can also be started from a page or a highlight in the Study Reader."
          }
        >
          {!filtered && (
            <LinkButton href="/notes/new" size="sm">
              <Plus className="size-4" aria-hidden /> New note
            </LinkButton>
          )}
        </EmptyState>
      )}
      {list && list.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          {list.map((n) => (
            <li key={n.id}>
              <Link href={`/notes/${n.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-canvas">
                {isSticky(n) ? (
                  <StickyNote className="mt-0.5 size-4 shrink-0 text-ink/60" style={{ fill: stickyColor(n.annotations!.color as StickyColor).paper }} aria-label="Sticky note" />
                ) : (
                  <NotebookPen className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-ink">{n.title}</span>
                    {n.is_bookmarked && <Star className="size-3.5 shrink-0 fill-blue text-blue" aria-label="Starred" />}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    {n.subject_id && <span>{subjectName(n.subject_id)}</span>}
                    {n.document_id && (
                      <span className="inline-flex items-center gap-1">
                        <FileText className="size-3" aria-hidden /> from a document{n.page ? `, p. ${n.page}` : ""}
                      </span>
                    )}
                    {n.tags.map((t) => (
                      <span key={t}>#{t}</span>
                    ))}
                    <span>edited {new Date(n.updated_at).toLocaleDateString()}</span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
