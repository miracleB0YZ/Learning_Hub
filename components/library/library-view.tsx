"use client";

import { BookOpen, FileUp, FolderPlus, Library, Pencil, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { memo, useMemo, useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { SubjectSelect, useSubjectLanguage, useSubjectName } from "@/components/subjects/subject-select";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { PageHeader } from "@/components/ui/page-header";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { formatBytes } from "@/lib/library/pdf-validate";
import { DOCUMENT_SORTS, parseDocumentSort, sortDocuments } from "@/lib/library/sort";
import {
  allDocumentTags,
  createCollection,
  deleteCollection,
  type DocumentRecord,
  listCollections,
  listDocuments,
  renameCollection,
} from "@/lib/services/documents";
import { StatusBadge } from "./status-badge";
import { UploadDialog } from "./upload-dialog";

export function LibraryView() {
  const db = useDb();
  const [search, setSearch] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [savedSort, setSavedSort] = useLocalValue("library-sort");
  const sort = parseDocumentSort(savedSort);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [collectionDialog, setCollectionDialog] = useState<{ mode: "create" } | { mode: "rename" | "delete"; id: string; name: string } | null>(null);
  const q = useDebouncedValue(search, 250);
  const subjectName = useSubjectName();
  const languageOf = useSubjectLanguage();

  const docs = useAsync(() => (db ? listDocuments(db, { search: q, subjectId, collectionId, tag }) : Promise.resolve([])), [db, q, subjectId, collectionId, tag]);
  const collections = useAsync(() => (db ? listCollections(db) : Promise.resolve([])), [db]);
  const tags = useAsync(() => (db ? allDocumentTags(db) : Promise.resolve([])), [db, docs.data?.length]);

  // Every match is loaded, so changing the order needs no request.
  const list = useMemo(() => sortDocuments(docs.data ?? [], sort, languageOf), [docs.data, sort, languageOf]);
  const hasAuthors = useMemo(() => (docs.data ?? []).some((d) => d.author), [docs.data]);

  if (!db) {
    return (
      <div>
        <PageHeader title="My Library" description="Your private cloud library for textbooks, slides, and lecture notes." />
        <CloudRequired feature="My Library" />
      </div>
    );
  }

  const filtering = Boolean(q || subjectId || collectionId || tag);

  return (
    <div>
      <PageHeader
        title="My Library"
        description="Your private cloud library for textbooks, slides, and lecture notes."
        actions={
          <Button onClick={() => setUploadOpen(true)}>
            <FileUp className="size-4" aria-hidden /> Upload PDF
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
        <div className="min-w-0">
          <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <TextInput aria-label="Search titles, authors and descriptions" placeholder="Search title, author, description" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            <SubjectSelect id="lib-subject" value={subjectId} onChange={setSubjectId} emptyLabel="All subjects" />
            <Select aria-label="Sort" value={sort} onChange={(e) => setSavedSort(e.target.value)}>
              {DOCUMENT_SORTS.filter((s) => s.value !== "author" || hasAuthors || sort === "author").map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>
          {(tags.data?.length ?? 0) > 0 && (
            <div className="mb-4 flex flex-wrap gap-1.5" aria-label="Filter by tag">
              {tags.data!.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTag(tag === t ? null : t)}
                  aria-pressed={tag === t}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${tag === t ? "border-blue bg-blue-soft text-navy" : "border-line text-muted hover:text-ink"}`}
                >
                  #{t}
                </button>
              ))}
            </div>
          )}

          {docs.status === "error" && <ErrorBlock message={docs.error} onRetry={docs.reload} />}
          {docs.status === "loading" && !docs.data && <LoadingBlock rows={4} />}
          {docs.data && list.length === 0 && !filtering && (
            <EmptyState icon={Library} title="No textbooks have been uploaded yet" description="Upload your first PDF to read it on any device. Your files stay private to your account. You can organise them by subject, collection and tag.">
              <Button size="sm" onClick={() => setUploadOpen(true)}>
                <FileUp className="size-4" aria-hidden /> Upload your first PDF
              </Button>
              <LinkButton href="/learn/engineering" size="sm" variant="secondary">
                Browse subjects
              </LinkButton>
            </EmptyState>
          )}
          {docs.data && list.length === 0 && filtering && (
            <EmptyState icon={Search} title="No matching documents" description="Try a different search, or clear the filters." compact>
              <Button size="sm" variant="secondary" onClick={() => { setSearch(""); setSubjectId(null); setCollectionId(null); setTag(null); }}>
                Clear filters
              </Button>
            </EmptyState>
          )}
          {list.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface" aria-busy={docs.status === "loading"}>
              {list.map((d) => (
                <DocumentRow key={d.id} d={d} subject={subjectName(d.subject_id)} />
              ))}
            </ul>
          )}
        </div>

        <aside className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Collections</h2>
            <Button size="sm" variant="ghost" onClick={() => setCollectionDialog({ mode: "create" })} aria-label="New collection">
              <FolderPlus className="size-4" aria-hidden />
            </Button>
          </div>
          {collections.status === "error" && <ErrorBlock message={collections.error} onRetry={collections.reload} />}
          <ul className="flex flex-col gap-0.5 text-sm">
            <li>
              <button type="button" onClick={() => setCollectionId(null)} className={`w-full rounded px-2 py-1.5 text-left ${collectionId === null ? "bg-blue-soft font-medium text-navy" : "text-muted hover:bg-canvas"}`}>
                All documents
              </button>
            </li>
            {(collections.data ?? []).map((c) => (
              <li key={c.id} className="group flex items-center">
                <button type="button" onClick={() => setCollectionId(c.id)} className={`min-w-0 flex-1 truncate rounded px-2 py-1.5 text-left ${collectionId === c.id ? "bg-blue-soft font-medium text-navy" : "text-muted hover:bg-canvas"}`}>
                  {c.name} <span className="text-xs">({c.count})</span>
                </button>
                <button type="button" className="p-1 text-muted opacity-60 hover:text-ink group-hover:opacity-100" aria-label={`Rename ${c.name}`} onClick={() => setCollectionDialog({ mode: "rename", id: c.id, name: c.name })}>
                  <Pencil className="size-3.5" aria-hidden />
                </button>
                <button type="button" className="p-1 text-muted opacity-60 hover:text-danger group-hover:opacity-100" aria-label={`Delete ${c.name}`} onClick={() => setCollectionDialog({ mode: "delete", id: c.id, name: c.name })}>
                  <Trash2 className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {collections.data?.length === 0 && <p className="px-2 text-xs text-muted">Group documents by course, semester or topic.</p>}
        </aside>
      </div>

      <UploadDialog db={db} open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={() => void docs.reload()} defaultSubjectId={subjectId} />
      <CollectionDialog
        state={collectionDialog}
        onClose={() => setCollectionDialog(null)}
        onSubmit={async (name) => {
          if (!collectionDialog) return;
          if (collectionDialog.mode === "create") await createCollection(db, name);
          else if (collectionDialog.mode === "rename") await renameCollection(db, collectionDialog.id, name);
          else {
            await deleteCollection(db, collectionDialog.id);
            if (collectionId === collectionDialog.id) setCollectionId(null);
          }
          setCollectionDialog(null);
          await collections.reload();
          await docs.reload();
        }}
      />
    </div>
  );
}

/** Memoised, and skipped by the browser while off screen, so large libraries stay quick to re-sort and search. */
const DocumentRow = memo(function DocumentRow({ d, subject }: { d: DocumentRecord; subject: string | null }) {
  return (
    <li className="[contain-intrinsic-size:auto_4.75rem] [content-visibility:auto] flex items-center gap-3 p-3 sm:p-4">
      <span className="flex h-12 w-9 shrink-0 items-center justify-center rounded border border-line bg-canvas text-[10px] font-semibold text-muted" aria-hidden>
        PDF
      </span>
      <div className="min-w-0 flex-1">
        <Link href={`/library/${d.id}`} className="block truncate font-medium text-ink hover:text-blue">
          {d.title}
        </Link>
        <p className="truncate text-xs text-muted">
          {[d.author, subject, d.page_count ? `${d.page_count} pages` : null, formatBytes(d.file_size)].filter(Boolean).join(" · ")}
        </p>
      </div>
      <StatusBadge status={d.status} />
      <LinkButton href={`/reader/${d.id}`} size="sm" variant="secondary" className={d.status === "ready" ? "" : "pointer-events-none opacity-50"}>
        <BookOpen className="size-3.5" aria-hidden /> <span className="hidden sm:inline">Read</span>
      </LinkButton>
    </li>
  );
});

function CollectionDialog({
  state,
  onClose,
  onSubmit,
}: {
  state: { mode: "create" } | { mode: "rename" | "delete"; id: string; name: string } | null;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = state?.mode === "create" ? "New collection" : state?.mode === "rename" ? "Rename collection" : "Delete collection?";
  return (
    <Dialog open={state !== null} title={title} onClose={onClose}>
      {state && (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await onSubmit(String(new FormData(e.currentTarget).get("name") ?? ""));
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not save.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {state.mode === "delete" ? (
            <p className="text-sm text-muted">
              <strong className="text-ink">{state.name}</strong> will be removed. The documents in it are not deleted.
            </p>
          ) : (
            <div>
              <Label htmlFor="collection-name">Name</Label>
              <TextInput id="collection-name" name="name" defaultValue={state.mode === "rename" ? state.name : ""} autoFocus required />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={state.mode === "delete" ? "danger" : "primary"} disabled={busy}>
              {state.mode === "delete" ? "Delete collection" : "Save"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
