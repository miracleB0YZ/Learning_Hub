"use client";

import { Bookmark as BookmarkIcon, BookOpenText, Highlighter, Layers, NotebookPen, Pencil, Search, StickyNote, Trash2, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { Outline } from "react-pdf";
import { Button } from "@/components/ui/button";
import { TextArea, TextInput } from "@/components/ui/fields";
import type { SearchHit } from "@/lib/reader/text-search";
import { type Annotation, type Bookmark, HIGHLIGHT_COLORS, type HighlightColor } from "@/lib/services/annotations";

export type PanelTab = "contents" | "bookmarks" | "highlights" | "stickies" | "search";

/** A comment that has been typed but not saved yet. */
export interface CommentDraft {
  annotation: Annotation;
  note: string;
}

const TABS: { id: PanelTab; label: string; icon: typeof Layers }[] = [
  { id: "contents", label: "Contents", icon: Layers },
  { id: "bookmarks", label: "Bookmarks", icon: BookmarkIcon },
  { id: "highlights", label: "Notes", icon: Highlighter },
  { id: "stickies", label: "Stickies", icon: StickyNote },
  { id: "search", label: "Search", icon: Search },
];

interface Props {
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  onClose: () => void;
  documentId: string;
  documentTitle: string;
  goTo: (page: number) => void;
  bookmarks: Bookmark[];
  onRenameBookmark: (b: Bookmark, title: string) => void;
  onDeleteBookmark: (b: Bookmark) => void;
  annotations: Annotation[];
  selectedId: string | null;
  onSelect: (a: Annotation | null) => void;
  onUpdateAnnotation: (a: Annotation, patch: { color?: HighlightColor; note?: string }) => Promise<void>;
  onDeleteAnnotation: (a: Annotation) => void;
  onCommentDraft: (d: CommentDraft | null) => void;
  searchSupported: "all" | "partial" | "none" | "unknown";
  query: string;
  onQuery: (q: string) => void;
  hits: SearchHit[];
  searching: { done: number; total: number } | null;
  stickies: ReactNode;
}

export function ReaderPanel(p: Props) {
  return (
    <aside className="flex h-full w-full flex-col bg-surface" aria-label="Reader panel">
      <div className="flex items-center border-b border-line">
        <div role="tablist" className="flex flex-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={p.tab === t.id}
              onClick={() => p.onTab(t.id)}
              className={`flex flex-1 flex-col items-center gap-0.5 border-b-2 py-2 text-[11px] ${
                p.tab === t.id ? "border-blue text-blue" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              <t.icon className="size-4" aria-hidden />
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" onClick={p.onClose} className="mx-1 flex size-9 items-center justify-center rounded text-muted hover:bg-canvas" aria-label="Close panel">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {p.tab === "contents" && <Contents goTo={p.goTo} />}
        {p.tab === "bookmarks" && <Bookmarks {...p} />}
        {p.tab === "highlights" && <Annotations {...p} />}
        {p.tab === "stickies" && p.stickies}
        {p.tab === "search" && <SearchTab {...p} />}
      </div>
    </aside>
  );
}

function Contents({ goTo }: { goTo: (page: number) => void }) {
  const [empty, setEmpty] = useState(false);
  return (
    <div className="reader-outline text-sm">
      {empty && <p className="text-muted">This PDF has no table of contents. Use bookmarks to mark chapters yourself.</p>}
      <Outline onItemClick={({ pageNumber }) => goTo(pageNumber)} onLoadSuccess={(o) => setEmpty(!o || o.length === 0)} />
    </div>
  );
}

function Bookmarks({ bookmarks, goTo, onRenameBookmark, onDeleteBookmark }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState("");
  if (bookmarks.length === 0) return <p className="text-sm text-muted">No bookmarks yet. Use the bookmark button in the toolbar to mark the page you are on.</p>;
  return (
    <ul className="flex flex-col gap-1">
      {bookmarks.map((b) => (
        <li key={b.id} className="group flex items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 hover:bg-canvas">
          {editing === b.id ? (
            <form
              className="flex flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (value.trim()) onRenameBookmark(b, value);
                setEditing(null);
              }}
            >
              <TextInput autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label="Bookmark name" className="h-8" />
              <Button type="submit" size="sm">Save</Button>
            </form>
          ) : (
            <>
              <button type="button" onClick={() => goTo(b.page)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
                <BookmarkIcon className="size-3.5 shrink-0 fill-blue text-blue" aria-hidden />
                <span className="truncate">{b.title}</span>
                <span className="ml-auto shrink-0 text-xs text-muted">p. {b.page}</span>
              </button>
              <button type="button" className="rounded p-1 text-muted hover:text-ink" onClick={() => { setEditing(b.id); setValue(b.title); }} aria-label={`Rename ${b.title}`}>
                <Pencil className="size-3.5" aria-hidden />
              </button>
              <button type="button" className="rounded p-1 text-muted hover:text-danger" onClick={() => onDeleteBookmark(b)} aria-label={`Delete ${b.title}`}>
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Annotations(p: Props) {
  const swatch = (c: HighlightColor) => HIGHLIGHT_COLORS.find((x) => x.id === c)!.swatch;
  if (p.annotations.length === 0)
    return (
      <div className="flex flex-col gap-2 text-sm text-muted">
        <p>No highlights or page notes yet.</p>
        <p>Select text on a page to highlight it, use the area tool for diagrams and image-only pages, or add a page note from the toolbar.</p>
      </div>
    );
  return (
    <ul className="flex flex-col gap-2">
      {p.annotations.map((a) => {
        const open = p.selectedId === a.id;
        return (
          <li key={a.id} className={`rounded-[var(--radius-control)] border ${open ? "border-blue" : "border-line"} bg-surface`}>
            <button
              type="button"
              onClick={() => {
                p.goTo(a.page);
                p.onSelect(open ? null : a);
              }}
              className="flex w-full items-start gap-2 p-2 text-left"
              aria-expanded={open}
            >
              <span className="mt-1 size-3 shrink-0 rounded-sm" style={{ background: swatch(a.color) }} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted">
                  Page {a.page} · {a.kind === "highlight" ? HIGHLIGHT_COLORS.find((c) => c.id === a.color)!.label : a.kind === "area" ? "Area" : "Page note"}
                </span>
                {a.selected_text && <span className="line-clamp-3 block text-sm text-ink">“{a.selected_text}”</span>}
                {a.note && <span className="mt-1 line-clamp-2 block text-sm text-muted">{a.note}</span>}
              </span>
            </button>
            {open && <AnnotationEditor key={a.id} a={a} {...p} />}
          </li>
        );
      })}
    </ul>
  );
}

function AnnotationEditor({ a, documentId, documentTitle, onUpdateAnnotation, onDeleteAnnotation, onCommentDraft }: Props & { a: Annotation }) {
  const [note, setNote] = useState(a.note);
  const [saving, setSaving] = useState(false);
  // Tell the reader about unsaved text, so leaving the book can save it.
  useEffect(() => {
    onCommentDraft(note === a.note ? null : { annotation: a, note });
    return () => onCommentDraft(null);
  }, [a, note, onCommentDraft]);
  const quote = a.selected_text ?? "";
  const noteHref = `/notes/new?${new URLSearchParams({
    title: quote ? quote.slice(0, 60) : `${documentTitle} p. ${a.page}`,
    document: documentId,
    page: String(a.page),
    annotation: a.id,
    ...(quote ? { quote: quote.slice(0, 1000) } : {}),
  })}`;
  const cardHref = `/review/cards/new?${new URLSearchParams({
    document: documentId,
    page: String(a.page),
    annotation: a.id,
    ...(quote ? { back: quote.slice(0, 1000) } : {}),
  })}`;
  return (
    <div className="flex flex-col gap-2 border-t border-line p-2">
      <div className="flex gap-1.5" role="group" aria-label="Colour">
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            title={c.label}
            aria-label={c.label}
            aria-pressed={a.color === c.id}
            onClick={() => void onUpdateAnnotation(a, { color: c.id })}
            className={`size-6 rounded-full border-2 ${a.color === c.id ? "border-navy" : "border-transparent"}`}
            style={{ background: c.swatch }}
          />
        ))}
      </div>
      <TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a comment…" aria-label="Comment" />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={saving || note === a.note}
          onClick={async () => {
            setSaving(true);
            try {
              await onUpdateAnnotation(a, { note });
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving…" : "Save comment"}
        </Button>
        <Link href={noteHref} className="inline-flex items-center gap-1 text-xs text-blue hover:underline">
          <NotebookPen className="size-3.5" aria-hidden /> Linked note
        </Link>
        <Link href={cardHref} className="inline-flex items-center gap-1 text-xs text-blue hover:underline">
          <BookOpenText className="size-3.5" aria-hidden /> Flashcard
        </Link>
        <button type="button" onClick={() => onDeleteAnnotation(a)} className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-danger">
          <Trash2 className="size-3.5" aria-hidden /> Delete
        </button>
      </div>
    </div>
  );
}

function SearchTab({ searchSupported, query, onQuery, hits, searching, goTo }: Props) {
  if (searchSupported === "none")
    return (
      <p className="text-sm text-muted">
        This PDF is made of scanned images, so its text can&apos;t be searched. Bookmarks, page notes and area highlights still work.
      </p>
    );
  return (
    <div className="flex flex-col gap-3">
      <TextInput type="search" autoFocus value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search in this document" aria-label="Search in this document" />
      {searchSupported === "partial" && <p className="text-xs text-muted">Some pages are images and are not included in search.</p>}
      {searching && (
        <p className="text-xs text-muted" role="status">
          Searching… {searching.done} of {searching.total} pages
        </p>
      )}
      {query.trim() && !searching && <p className="text-xs text-muted" role="status">{hits.length === 0 ? "No matches." : `${hits.length}${hits.length >= 500 ? "+" : ""} matches`}</p>}
      <ul className="flex flex-col gap-1">
        {hits.map((h) => (
          <li key={`${h.page}-${h.index}`}>
            <button type="button" onClick={() => goTo(h.page)} className="w-full rounded-[var(--radius-control)] px-2 py-1.5 text-left text-sm hover:bg-canvas">
              <span className="block text-xs text-muted">Page {h.page}</span>
              <span className="line-clamp-2">
                {h.before}
                <mark className="rounded-sm bg-yellow-200 px-0.5">{h.match}</mark>
                {h.after}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
