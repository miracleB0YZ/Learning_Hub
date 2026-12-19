"use client";

import { ArrowLeft, BookOpen, Eye, Link2, PencilLine, Star, StickyNote, Trash2, Unlink } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Chip, Label, Select, TextArea, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { linkQueryAt, linkTargets, normalizeTitle } from "@/lib/notes/wiki-links";
import { listDocuments } from "@/lib/services/documents";
import { backlinks, createNote, deleteNote, getNote, type Note, type NoteInput, noteTitles, updateNote } from "@/lib/services/notes";
import { isStickyPlace, stickyHref } from "@/lib/services/stickies";
import { MarkdownView } from "./markdown-view";

export interface NewNoteDefaults {
  title?: string;
  documentId?: string | null;
  page?: number | null;
  annotationId?: string | null;
  quote?: string;
  subjectId?: string | null;
}

/** Loads a note (or starts a new one) and renders the editor. */
export function NoteEditorPage({ noteId, defaults }: { noteId?: string; defaults?: NewNoteDefaults }) {
  const db = useDb();
  const note = useAsync(() => (db && noteId ? getNote(db, noteId) : Promise.resolve(null)), [db, noteId]);
  if (!db) return <CloudRequired feature="My Notes" />;
  if (noteId) {
    if (note.status === "error") return <ErrorBlock message={note.error} onRetry={note.reload} />;
    if (note.status === "loading") return <LoadingBlock rows={4} />;
    if (!note.data)
      return (
        <EmptyState icon={PencilLine} title="Note not found" description="It may have been deleted.">
          <Link href="/notes" className="text-sm text-blue hover:underline">Back to My Notes</Link>
        </EmptyState>
      );
    // Remount on a newer version (e.g. a link rewritten by a rename, or an edit on another device).
    return <NoteEditor key={`${note.data.id}:${note.data.updated_at}`} initial={note.data} />;
  }
  return <NoteEditor initial={null} defaults={defaults} />;
}

function NoteEditor({ initial, defaults }: { initial: Note | null; defaults?: NewNoteDefaults }) {
  const db = useDb()!;
  const router = useRouter();
  const uid = useId();
  const [saved, setSaved] = useState<Note | null>(initial);
  const [title, setTitle] = useState(initial?.title ?? defaults?.title ?? "");
  const [content, setContent] = useState(initial?.content ?? (defaults?.quote ? `> ${defaults.quote.replace(/\n/g, "\n> ")}\n\n` : ""));
  const [subjectId, setSubjectId] = useState<string | null>(initial?.subject_id ?? defaults?.subjectId ?? null);
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [tagInput, setTagInput] = useState("");
  const [starred, setStarred] = useState(initial?.is_bookmarked ?? false);
  const [documentId, setDocumentId] = useState<string | null>(initial?.document_id ?? defaults?.documentId ?? null);
  const [page, setPage] = useState<string>(String(initial?.page ?? defaults?.page ?? ""));
  const annotationId = initial?.annotation_id ?? defaults?.annotationId ?? null;
  const [mode, setMode] = useState<"write" | "preview">(initial?.content ? "preview" : "write");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [suggest, setSuggest] = useState<{ query: string; start: number; index: number } | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const titles = useAsync(() => noteTitles(db), [db, saved?.updated_at]);
  const docs = useAsync(() => listDocuments(db, { sort: "title" }), [db]);
  // A sticky note's book and page follow its place in the Reader, so they aren't edited here.
  const sticky = useAsync(() => (annotationId ? isStickyPlace(db, annotationId) : Promise.resolve(false)), [db, annotationId]).data;
  const links = useAsync(() => (saved ? backlinks(db, saved.id) : Promise.resolve([])), [db, saved?.id, saved?.updated_at]);

  const input: NoteInput = {
    title,
    content,
    subject_id: subjectId,
    tags: tagInput.trim() ? [...tags, tagInput] : tags,
    is_bookmarked: starred,
    document_id: documentId,
    page: documentId && page ? Number(page) : null,
    annotation_id: annotationId,
  };
  const dirty =
    !saved ||
    saved.title !== title ||
    saved.content !== content ||
    saved.subject_id !== subjectId ||
    saved.is_bookmarked !== starred ||
    saved.document_id !== documentId ||
    String(saved.page ?? "") !== (documentId ? page : "") ||
    saved.tags.join("\u0000") !== input.tags!.join("\u0000");

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty || (!saved && !title && !content)) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, saved, title, content]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      if (saved) {
        const next = await updateNote(db, saved.id, input, saved.updated_at);
        setSaved(next);
        setTags(next.tags);
        setTagInput("");
      } else {
        const created = await createNote(db, input);
        router.replace(`/notes/${created.id}`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not save.";
      setError(/notes_user_id_lower_title|duplicate key/i.test(msg) ? "You already have a note with this title. Titles must be unique so links can find them." : msg);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!saving) formRef.current?.requestSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving]);

  // ----- [[ autocomplete -----
  const options = useMemo(() => {
    if (!suggest) return [];
    const q = normalizeTitle(suggest.query);
    const own = saved ? normalizeTitle(saved.title) : null;
    return (titles.data ?? [])
      .filter((t) => normalizeTitle(t.title) !== own && normalizeTitle(t.title).includes(q))
      .slice(0, 8);
  }, [suggest, titles.data, saved]);

  function updateSuggest(text: string, cursor: number) {
    const q = linkQueryAt(text, cursor);
    setSuggest(q ? { ...q, index: 0 } : null);
  }

  function insertLink(target: string) {
    const el = areaRef.current;
    if (!el || !suggest) return;
    const cursor = el.selectionStart;
    const after = content.slice(cursor);
    const closing = after.startsWith("]]") ? 2 : 0;
    const next = `${content.slice(0, suggest.start)}[[${target}]]${after.slice(closing)}`;
    setContent(next);
    setSuggest(null);
    const pos = suggest.start + target.length + 4;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  const known = new Set((titles.data ?? []).map((t) => normalizeTitle(t.title)));
  const outgoing = linkTargets(content);
  const broken = outgoing.filter((t) => !known.has(normalizeTitle(t)));
  const linkedDoc = docs.data?.find((d) => d.id === documentId);

  return (
    <div>
      <Link href="/notes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> My Notes
      </Link>
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="grid gap-6 lg:grid-cols-[1fr_18rem]"
      >
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor={`${uid}-title`} className="sr-only">Title</label>
            <input
              id={`${uid}-title`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Note title"
              required
              maxLength={200}
              className="min-w-0 flex-1 border-0 bg-transparent text-2xl font-semibold text-navy placeholder:text-muted/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setStarred(!starred)}
              aria-pressed={starred}
              aria-label={starred ? "Unstar note" : "Star note"}
              title={starred ? "Starred" : "Star"}
              className="flex size-9 items-center justify-center rounded text-muted hover:bg-canvas"
            >
              <Star className={`size-5 ${starred ? "fill-blue text-blue" : ""}`} aria-hidden />
            </button>
          </div>

          <div className="flex items-center gap-1 border-b border-line" role="tablist">
            {(["write", "preview"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${mode === m ? "border-blue text-blue" : "border-transparent text-muted hover:text-ink"}`}
              >
                {m === "write" ? <PencilLine className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                {m === "write" ? "Write" : "Preview"}
              </button>
            ))}
            <span className="ml-auto hidden text-xs text-muted sm:inline">Markdown · $math$ · [[links]] · Ctrl+S saves</span>
          </div>

          {mode === "write" ? (
            <div className="relative">
              <TextArea
                ref={areaRef}
                id={`${uid}-content`}
                aria-label="Note content"
                value={content}
                rows={18}
                className="min-h-[50vh] font-[family-name:var(--font-sans)] leading-relaxed"
                placeholder={"Write here. Examples:\n\n## Ohm's law\n$V = IR$\n\nSee also [[Kirchhoff's laws]]."}
                onChange={(e) => {
                  setContent(e.target.value);
                  updateSuggest(e.target.value, e.target.selectionStart);
                }}
                onClick={(e) => updateSuggest(content, e.currentTarget.selectionStart)}
                onBlur={() => setTimeout(() => setSuggest(null), 150)}
                onKeyDown={(e) => {
                  if (!suggest) return;
                  const choices = [...options.map((o) => o.title), ...(suggest.query.trim() && !options.some((o) => normalizeTitle(o.title) === normalizeTitle(suggest.query)) ? [suggest.query.trim()] : [])];
                  if (choices.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSuggest({ ...suggest, index: (suggest.index + 1) % choices.length });
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSuggest({ ...suggest, index: (suggest.index - 1 + choices.length) % choices.length });
                  } else if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    insertLink(choices[suggest.index] ?? choices[0]);
                  } else if (e.key === "Escape") {
                    setSuggest(null);
                  }
                }}
              />
              {suggest && (
                <ul className="absolute inset-x-2 bottom-2 z-10 max-h-56 overflow-y-auto rounded-[var(--radius-control)] border border-line bg-surface p-1 shadow-[var(--shadow-pop)]" role="listbox" aria-label="Link to note">
                  {options.map((o, i) => (
                    <li key={o.id} role="option" aria-selected={suggest.index === i}>
                      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insertLink(o.title)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${suggest.index === i ? "bg-blue-soft text-blue" : "hover:bg-canvas"}`}>
                        <Link2 className="size-3.5" aria-hidden /> {o.title}
                      </button>
                    </li>
                  ))}
                  {suggest.query.trim() && !options.some((o) => normalizeTitle(o.title) === normalizeTitle(suggest.query)) && (
                    <li role="option" aria-selected={suggest.index === options.length}>
                      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insertLink(suggest.query.trim())} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${suggest.index === options.length ? "bg-blue-soft text-blue" : "hover:bg-canvas"}`}>
                        <Unlink className="size-3.5" aria-hidden /> Link to new note “{suggest.query.trim()}”
                      </button>
                    </li>
                  )}
                  {options.length === 0 && !suggest.query.trim() && <li className="px-2 py-1.5 text-sm text-muted">Type a note title…</li>}
                </ul>
              )}
            </div>
          ) : (
            <div className="min-h-[50vh] rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6">
              <MarkdownView content={content} titles={titles.data ?? []} />
            </div>
          )}

          <InlineError message={error} />
          <div className="flex items-center justify-end gap-3">
            {saved && !dirty && <span className="text-sm text-muted" role="status">All changes saved</span>}
            {saved && dirty && <span className="text-sm text-muted" role="status">Unsaved changes</span>}
            <Button type="submit" disabled={saving || !title.trim() || (Boolean(saved) && !dirty)}>
              {saving ? "Saving…" : saved ? "Save" : "Create note"}
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <Section title="Details">
            <div className="flex flex-col gap-3">
              <div>
                <Label htmlFor={`${uid}-subject`}>Subject</Label>
                <SubjectSelect id={`${uid}-subject`} value={subjectId} onChange={setSubjectId} />
              </div>
              <div>
                <Label htmlFor={`${uid}-tags`} hint="Enter to add">Tags</Label>
                {tags.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {tags.map((t) => (
                      <Chip key={t} onRemove={() => setTags(tags.filter((x) => x !== t))}>#{t}</Chip>
                    ))}
                  </div>
                )}
                <TextInput
                  id={`${uid}-tags`}
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      if (tagInput.trim() && !tags.includes(tagInput.trim())) setTags([...tags, tagInput.trim()]);
                      setTagInput("");
                    }
                  }}
                  placeholder="e.g. exam, chapter-3"
                />
              </div>
              {sticky && documentId && saved ? (
                <div className="text-sm">
                  <p className="flex items-center gap-1.5 text-muted"><StickyNote className="size-4 shrink-0" aria-hidden /> Sticky note in {linkedDoc?.title ?? "a document"}, page {page}</p>
                  <Link href={stickyHref(documentId, Number(page), saved.id)} className="mt-1 inline-flex items-center gap-1.5 text-blue hover:underline">
                    <BookOpen className="size-4" aria-hidden /> Show it on the page
                  </Link>
                </div>
              ) : (
              <>
              <div>
                <Label htmlFor={`${uid}-doc`} hint="optional">Source document</Label>
                <Select id={`${uid}-doc`} value={documentId ?? ""} onChange={(e) => setDocumentId(e.target.value || null)}>
                  <option value="">None</option>
                  {(docs.data ?? []).map((d) => (
                    <option key={d.id} value={d.id}>{d.title}</option>
                  ))}
                </Select>
              </div>
              {documentId && (
                <div>
                  <Label htmlFor={`${uid}-page`} hint="optional">Page</Label>
                  <TextInput id={`${uid}-page`} inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} />
                </div>
              )}
              {linkedDoc && (
                <Link href={`/reader/${linkedDoc.id}${page ? `?page=${page}` : ""}`} className="inline-flex items-center gap-1.5 text-sm text-blue hover:underline">
                  <BookOpen className="size-4" aria-hidden /> Open {page ? `page ${page}` : "document"} in Study Reader
                </Link>
              )}
              </>
              )}
            </div>
          </Section>

          <Section title="Links">
            {outgoing.length === 0 ? (
              <p className="text-sm text-muted">Type [[ to link another note.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {outgoing.map((t) => {
                  const target = titles.data?.find((x) => normalizeTitle(x.title) === normalizeTitle(t));
                  return (
                    <li key={t}>
                      {target ? (
                        <Link href={`/notes/${target.id}`} className="text-blue hover:underline">{target.title}</Link>
                      ) : (
                        <Link href={`/notes/new?title=${encodeURIComponent(t)}`} className="text-danger underline decoration-dashed" title="No note with this title yet">
                          {t} <span className="text-xs">(create)</span>
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {broken.length > 0 && <p className="mt-2 text-xs text-muted">{broken.length} link{broken.length > 1 ? "s" : ""} point to notes that don&apos;t exist yet.</p>}
          </Section>

          <Section title="Backlinks">
            {!saved ? (
              <p className="text-sm text-muted">Notes that link here will be listed after you create this note.</p>
            ) : links.data && links.data.length === 0 ? (
              <p className="text-sm text-muted">No other note links to this one yet.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {(links.data ?? []).map((b) => (
                  <li key={b.id}>
                    <Link href={`/notes/${b.id}`} className="text-blue hover:underline">{b.title}</Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {saved && (
            <Button variant="secondary" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" aria-hidden /> Delete note
            </Button>
          )}
        </div>
      </form>

      {saved && (
        <Dialog open={confirmDelete} title="Delete this note?" onClose={() => setConfirmDelete(false)}>
          <p className="mb-4 text-sm text-muted">
            <strong className="text-ink">{saved.title}</strong> will be permanently deleted{sticky ? ", also from its page in the book" : ""}. Links to it from other notes will show as missing. This can&apos;t be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await deleteNote(db, saved.id);
                  router.replace("/notes");
                } catch (e) {
                  setConfirmDelete(false);
                  setError(e instanceof Error ? e.message : "Could not delete.");
                }
              }}
            >
              Delete permanently
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
