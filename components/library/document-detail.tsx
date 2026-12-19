"use client";

import { ArrowLeft, BookOpen, NotebookPen, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Chip, Label, TextArea, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { formatBytes } from "@/lib/library/pdf-validate";
import { describeCapabilities } from "@/lib/pdf/capabilities";
import { endReaderSession } from "@/lib/reader/session";
import {
  deleteDocument,
  documentCollectionIds,
  getDocument,
  listCollections,
  setDocumentCollections,
  updateDocument,
} from "@/lib/services/documents";
import { listNotes } from "@/lib/services/notes";
import { StatusBadge } from "./status-badge";

export function DocumentDetail({ documentId }: { documentId: string }) {
  const db = useDb();
  const router = useRouter();
  const uid = useId();
  const doc = useAsync(() => (db ? getDocument(db, documentId) : Promise.resolve(null)), [db, documentId]);
  const collections = useAsync(() => (db ? listCollections(db) : Promise.resolve([])), [db]);
  const memberOf = useAsync(() => (db ? documentCollectionIds(db, documentId) : Promise.resolve([])), [db, documentId]);
  const notes = useAsync(() => (db ? listNotes(db, { documentId }) : Promise.resolve([])), [db, documentId]);

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [selectedCollections, setSelectedCollections] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Copy loaded values into the form whenever a new version arrives (render-time sync, no effect).
  const loadedKey = doc.data ? `${doc.data.id}:${doc.data.updated_at}` : null;
  const [syncedKey, setSyncedKey] = useState<string | null>(null);
  if (doc.data && loadedKey !== syncedKey) {
    const d = doc.data;
    setSyncedKey(loadedKey);
    setTitle(d.title);
    setAuthor(d.author ?? "");
    setDescription(d.description);
    setSubjectId(d.subject_id);
    setTags(d.tags);
  }
  const [syncedMembers, setSyncedMembers] = useState<string[] | undefined>(undefined);
  if (memberOf.data && memberOf.data !== syncedMembers) {
    setSyncedMembers(memberOf.data);
    setSelectedCollections(memberOf.data);
  }

  if (!db) return <CloudRequired feature="My Library" />;
  if (doc.status === "error") return <ErrorBlock message={doc.error} onRetry={doc.reload} />;
  if (doc.status === "loading" && !doc.data) return <LoadingBlock rows={3} />;
  const d = doc.data;
  if (!d)
    return (
      <EmptyState icon={BookOpen} title="Document not found" description="It may have been deleted.">
        <LinkButton href="/library" size="sm">Back to My Library</LinkButton>
      </EmptyState>
    );

  const cap = describeCapabilities(d.capabilities);

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const pending = tagInput.trim() ? [...tags, tagInput] : tags;
      await updateDocument(db!, documentId, { title, author, description, subject_id: subjectId, tags: pending });
      await setDocumentCollections(db!, documentId, selectedCollections);
      setTagInput("");
      await doc.reload();
      await collections.reload();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <Link href="/library" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> My Library
      </Link>
      <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusBadge status={d.status} />
            <span className="text-xs text-muted">
              {[d.page_count ? `${d.page_count} pages` : null, formatBytes(d.file_size), `added ${new Date(d.created_at).toLocaleDateString()}`].filter(Boolean).join(" · ")}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold text-navy">{d.title}</h1>
          {d.author && <p className="text-sm text-muted">{d.author}</p>}
        </div>
        <div className="flex gap-2">
          <LinkButton href={`/reader/${d.id}`} className={d.status === "ready" ? "" : "pointer-events-none opacity-50"}>
            <BookOpen className="size-4" aria-hidden /> Open in Study Reader
          </LinkButton>
        </div>
      </header>

      {d.status === "failed" && (
        <div className="mb-4">
          <ErrorBlock message={`${d.processing_error ?? "This document has a problem."} You can delete it and upload the file again.`} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Section title="Details">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div>
              <Label htmlFor={`${uid}-title`}>Title</Label>
              <TextInput id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor={`${uid}-author`} hint="optional">Author</Label>
                <TextInput id={`${uid}-author`} value={author} onChange={(e) => setAuthor(e.target.value)} />
              </div>
              <div>
                <Label htmlFor={`${uid}-subject`}>Subject</Label>
                <SubjectSelect id={`${uid}-subject`} value={subjectId} onChange={setSubjectId} />
              </div>
            </div>
            <div>
              <Label htmlFor={`${uid}-desc`} hint="optional">Description</Label>
              <TextArea id={`${uid}-desc`} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div>
              <Label htmlFor={`${uid}-tags`} hint="press Enter to add">Tags</Label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <Chip key={t} onRemove={() => setTags(tags.filter((x) => x !== t))}>#{t}</Chip>
                ))}
              </div>
              <TextInput
                id={`${uid}-tags`}
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    if (tagInput.trim()) setTags([...tags, tagInput.trim()]);
                    setTagInput("");
                  }
                }}
                placeholder="e.g. circuits, semester-1"
              />
            </div>
            {(collections.data?.length ?? 0) > 0 && (
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Collections</legend>
                <div className="flex flex-wrap gap-3">
                  {collections.data!.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedCollections.includes(c.id)}
                        onChange={(e) => setSelectedCollections(e.target.checked ? [...selectedCollections, c.id] : selectedCollections.filter((x) => x !== c.id))}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <InlineError message={error} />
            <div className="flex items-center justify-end gap-3">
              {saved && <span className="text-sm text-green" role="status">Saved</span>}
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
            </div>
          </form>
        </Section>

        <div className="flex flex-col gap-6">
          <Section title="Reading features">
            <p className="text-sm font-medium text-ink">{cap.label}</p>
            <p className="mt-1 text-sm text-muted">{cap.detail}</p>
          </Section>
          <Section title="Notes from this document">
            {notes.data && notes.data.length === 0 && <p className="text-sm text-muted">No notes are linked to this document yet. Add them while reading.</p>}
            <ul className="flex flex-col gap-1">
              {(notes.data ?? []).map((n) => (
                <li key={n.id}>
                  <Link href={`/notes/${n.id}`} className="flex items-center gap-2 text-sm text-ink hover:text-blue">
                    <NotebookPen className="size-3.5 text-muted" aria-hidden /> {n.title}
                    {n.page && <span className="text-xs text-muted">p. {n.page}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Delete">
            <p className="mb-3 text-sm text-muted">Removes the PDF file, reading position, bookmarks and highlights. Notes and flashcards are kept.</p>
            <Button variant="secondary" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" aria-hidden /> Delete document
            </Button>
          </Section>
        </div>
      </div>

      <Dialog open={confirmDelete} title="Delete this document?" onClose={() => !deleting && setConfirmDelete(false)}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            <strong className="text-ink">{d.title}</strong> and its stored PDF will be permanently deleted, together with its reading position, bookmarks and highlights. Notes and flashcards keep their content but lose the link to this document. This can&apos;t be undone.
          </p>
          <InlineError message={deleteError} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={deleting}>Cancel</Button>
            <Button
              variant="danger"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                setDeleteError(null);
                try {
                  await deleteDocument(db, d);
                  endReaderSession(d.id);
                  router.replace("/library");
                } catch (e) {
                  setDeleteError(e instanceof Error ? e.message : "Could not delete.");
                  setDeleting(false);
                }
              }}
            >
              {deleting ? "Deleting…" : "Delete permanently"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
