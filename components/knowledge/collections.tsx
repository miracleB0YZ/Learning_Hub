"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { BookOpen, Pencil, Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { SubjectSelect, useSubjectName } from "@/components/subjects/subject-select";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, Select, TextArea, TextInput } from "@/components/ui/fields";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { listDocuments } from "@/lib/services/documents";
import { deleteFormula, deleteVocabulary, type Formula, listFormulas, listVocabulary, saveFormula, saveVocabulary, type VocabularyEntry } from "@/lib/services/knowledge";

function Latex({ src }: { src: string }) {
  const html = useMemo(() => katex.renderToString(src, { throwOnError: false, displayMode: true }), [src]);
  return <div className="overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
}

function SourceFields({ docId, setDocId, page, setPage, uid }: { docId: string | null; setDocId: (v: string | null) => void; page: string; setPage: (v: string) => void; uid: string }) {
  const db = useDb()!;
  const docs = useAsync(() => listDocuments(db, { sort: "title" }), [db]);
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
      <div>
        <Label htmlFor={`${uid}-doc`} hint="optional">Source document</Label>
        <Select id={`${uid}-doc`} value={docId ?? ""} onChange={(e) => setDocId(e.target.value || null)}>
          <option value="">None</option>
          {(docs.data ?? []).map((d) => (
            <option key={d.id} value={d.id}>{d.title}</option>
          ))}
        </Select>
      </div>
      {docId && (
        <div>
          <Label htmlFor={`${uid}-page`}>Page</Label>
          <TextInput id={`${uid}-page`} inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} />
        </div>
      )}
    </div>
  );
}

function SourceLink({ docId, page }: { docId: string | null; page: number | null }) {
  if (!docId) return null;
  return (
    <Link href={`/reader/${docId}${page ? `?page=${page}` : ""}`} className="inline-flex items-center gap-1 text-xs text-blue hover:underline">
      <BookOpen className="size-3" aria-hidden /> source{page ? ` p. ${page}` : ""}
    </Link>
  );
}

// ---------------------------------------------------------------------------

export function FormulasView() {
  const db = useDb();
  const [search, setSearch] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const q = useDebouncedValue(search, 250);
  const list = useAsync(() => (db ? listFormulas(db, { search: q, subjectId: subjectId ?? undefined }) : Promise.resolve([])), [db, q, subjectId]);
  const [editing, setEditing] = useState<Partial<Formula> | null>(null);
  const [deleting, setDeleting] = useState<Formula | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subjectName = useSubjectName();

  if (!db) return <CloudRequired feature="Formulas" />;
  return (
    <div>
      <Toolbar search={search} setSearch={setSearch} subjectId={subjectId} setSubjectId={setSubjectId} placeholder="Search formulas" onAdd={() => setEditing({})} addLabel="New formula" />
      <InlineError message={error} />
      {list.status === "error" && <ErrorBlock message={list.error} onRetry={list.reload} />}
      {list.status === "loading" && !list.data && <LoadingBlock rows={2} />}
      {list.data?.length === 0 && (
        <EmptyState icon={Plus} title={q || subjectId ? "No formulas match" : "No formulas yet"} description="Keep the formulas you need in one place, written in LaTeX, e.g. P = \frac{V^2}{R}. Link them to the page they came from.">
          <Button size="sm" onClick={() => setEditing({})}><Plus className="size-4" aria-hidden /> New formula</Button>
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {(list.data ?? []).map((f) => (
          <li key={f.id} id={f.id} className="flex flex-col gap-1 rounded-[var(--radius-card)] border border-line bg-surface p-4 target:ring-2 target:ring-blue">
            <div className="flex items-start gap-2">
              <p className="flex-1 font-medium text-navy">{f.title}</p>
              <ItemActions onEdit={() => setEditing(f)} onDelete={() => setDeleting(f)} label={f.title} />
            </div>
            <Latex src={f.latex} />
            {f.description && <p className="text-sm text-muted">{f.description}</p>}
            <div className="flex gap-3 text-xs text-muted">
              {f.subject_id && <span>{subjectName(f.subject_id)}</span>}
              <SourceLink docId={f.document_id} page={f.page} />
            </div>
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(editing)} title={editing?.id ? "Edit formula" : "New formula"} onClose={() => setEditing(null)}>
        {editing && (
          <FormulaForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await list.reload();
            }}
          />
        )}
      </Dialog>
      <ConfirmDelete
        item={deleting?.title}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          try {
            await deleteFormula(db, deleting!.id);
            await list.reload();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not delete.");
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

function FormulaForm({ initial, onCancel, onSaved }: { initial: Partial<Formula>; onCancel: () => void; onSaved: () => void }) {
  const db = useDb()!;
  const uid = useId();
  const [title, setTitle] = useState(initial.title ?? "");
  const [latex, setLatex] = useState(initial.latex ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [subjectId, setSubjectId] = useState<string | null>(initial.subject_id ?? null);
  const [docId, setDocId] = useState<string | null>(initial.document_id ?? null);
  const [page, setPage] = useState(initial.page ? String(initial.page) : "");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await saveFormula(db, { id: initial.id, title, latex, description, subject_id: subjectId, document_id: docId, page: docId && page ? Number(page) : null });
          onSaved();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save.");
        }
      }}
    >
      <div>
        <Label htmlFor={`${uid}-title`}>Name</Label>
        <TextInput id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. Power in a resistor" />
      </div>
      <div>
        <Label htmlFor={`${uid}-latex`}>Formula (LaTeX)</Label>
        <TextArea id={`${uid}-latex`} rows={2} value={latex} onChange={(e) => setLatex(e.target.value)} required className="font-mono" placeholder="P = I^2 R = \frac{V^2}{R}" />
        {latex.trim() && (
          <div className="mt-2 rounded-[var(--radius-control)] border border-line bg-canvas px-3">
            <Latex src={latex} />
          </div>
        )}
      </div>
      <div>
        <Label htmlFor={`${uid}-desc`} hint="optional">Meaning and when to use it</Label>
        <TextArea id={`${uid}-desc`} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={`${uid}-subject`}>Subject</Label>
        <SubjectSelect id={`${uid}-subject`} value={subjectId} onChange={setSubjectId} />
      </div>
      <SourceFields uid={uid} docId={docId} setDocId={setDocId} page={page} setPage={setPage} />
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit">Save</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "ja", label: "Japanese" },
  { code: "zh", label: "Chinese" },
  { code: "th", label: "Thai" },
];

export function VocabularyView() {
  const db = useDb();
  const [search, setSearch] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const q = useDebouncedValue(search, 250);
  const list = useAsync(() => (db ? listVocabulary(db, { search: q, subjectId: subjectId ?? undefined }) : Promise.resolve([])), [db, q, subjectId]);
  const [editing, setEditing] = useState<Partial<VocabularyEntry> | null>(null);
  const [deleting, setDeleting] = useState<VocabularyEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!db) return <CloudRequired feature="Vocabulary" />;
  return (
    <div>
      <Toolbar search={search} setSearch={setSearch} subjectId={subjectId} setSubjectId={setSubjectId} placeholder="Search words, readings, meanings" onAdd={() => setEditing({})} addLabel="New word" />
      <InlineError message={error} />
      {list.status === "error" && <ErrorBlock message={list.error} onRetry={list.reload} />}
      {list.status === "loading" && !list.data && <LoadingBlock rows={2} />}
      {list.data?.length === 0 && (
        <EmptyState icon={Plus} title={q || subjectId ? "No words match" : "No vocabulary yet"} description="Save words with their reading and meaning, for example 電圧 · でんあつ · voltage.">
          <Button size="sm" onClick={() => setEditing({})}><Plus className="size-4" aria-hidden /> New word</Button>
        </EmptyState>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
        {(list.data ?? []).map((v) => (
          <li key={v.id} id={v.id} className="flex items-start gap-3 px-4 py-3 target:bg-blue-soft">
            <div className="min-w-0 flex-1">
              <p className="text-lg text-ink" lang={v.language_code ?? undefined}>
                {v.term} {v.reading && <span className="text-sm text-muted">{v.reading}</span>}
              </p>
              {v.meaning && <p className="text-sm text-ink">{v.meaning}</p>}
              {v.example && <p className="text-sm italic text-muted" lang={v.language_code ?? undefined}>{v.example}</p>}
              <div className="mt-1 flex gap-3 text-xs text-muted">
                {v.language_code && <span>{LANGUAGES.find((l) => l.code === v.language_code)?.label ?? v.language_code}</span>}
                <SourceLink docId={v.document_id} page={v.page} />
              </div>
            </div>
            <ItemActions onEdit={() => setEditing(v)} onDelete={() => setDeleting(v)} label={v.term} />
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(editing)} title={editing?.id ? "Edit word" : "New word"} onClose={() => setEditing(null)}>
        {editing && (
          <VocabForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await list.reload();
            }}
          />
        )}
      </Dialog>
      <ConfirmDelete
        item={deleting?.term}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          try {
            await deleteVocabulary(db, deleting!.id);
            await list.reload();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not delete.");
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

function VocabForm({ initial, onCancel, onSaved }: { initial: Partial<VocabularyEntry>; onCancel: () => void; onSaved: () => void }) {
  const db = useDb()!;
  const uid = useId();
  const [term, setTerm] = useState(initial.term ?? "");
  const [reading, setReading] = useState(initial.reading ?? "");
  const [meaning, setMeaning] = useState(initial.meaning ?? "");
  const [example, setExample] = useState(initial.example ?? "");
  const [lang, setLang] = useState(initial.language_code ?? "");
  const [subjectId, setSubjectId] = useState<string | null>(initial.subject_id ?? null);
  const [docId, setDocId] = useState<string | null>(initial.document_id ?? null);
  const [page, setPage] = useState(initial.page ? String(initial.page) : "");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await saveVocabulary(db, { id: initial.id, term, reading, meaning, example, language_code: lang || null, subject_id: subjectId, document_id: docId, page: docId && page ? Number(page) : null });
          onSaved();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save.");
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${uid}-term`}>Word or phrase</Label>
          <TextInput id={`${uid}-term`} value={term} onChange={(e) => setTerm(e.target.value)} required lang={lang || undefined} />
        </div>
        <div>
          <Label htmlFor={`${uid}-reading`} hint="optional">Reading</Label>
          <TextInput id={`${uid}-reading`} value={reading} onChange={(e) => setReading(e.target.value)} placeholder="e.g. でんあつ, diànyā" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${uid}-meaning`}>Meaning</Label>
        <TextInput id={`${uid}-meaning`} value={meaning} onChange={(e) => setMeaning(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={`${uid}-example`} hint="optional">Example sentence</Label>
        <TextArea id={`${uid}-example`} rows={2} value={example} onChange={(e) => setExample(e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${uid}-lang`}>Language</Label>
          <Select id={`${uid}-lang`} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">Not set</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor={`${uid}-subject`}>Subject</Label>
          <SubjectSelect id={`${uid}-subject`} value={subjectId} onChange={setSubjectId} />
        </div>
      </div>
      <SourceFields uid={uid} docId={docId} setDocId={setDocId} page={page} setPage={setPage} />
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit">Save</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

function Toolbar(p: { search: string; setSearch: (v: string) => void; subjectId: string | null; setSubjectId: (v: string | null) => void; placeholder: string; onAdd: () => void; addLabel: string }) {
  const uid = useId();
  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <TextInput type="search" value={p.search} onChange={(e) => p.setSearch(e.target.value)} placeholder={p.placeholder} aria-label={p.placeholder} className="pl-9" />
      </div>
      <SubjectSelect id={`${uid}-filter`} value={p.subjectId} onChange={p.setSubjectId} emptyLabel="All subjects" className="sm:w-56" />
      <Button onClick={p.onAdd}><Plus className="size-4" aria-hidden /> {p.addLabel}</Button>
    </div>
  );
}

function ItemActions({ onEdit, onDelete, label }: { onEdit: () => void; onDelete: () => void; label: string }) {
  return (
    <div className="flex shrink-0 gap-1">
      <button type="button" onClick={onEdit} aria-label={`Edit ${label}`} className="rounded p-1 text-muted hover:bg-canvas hover:text-ink"><Pencil className="size-4" aria-hidden /></button>
      <button type="button" onClick={onDelete} aria-label={`Delete ${label}`} className="rounded p-1 text-muted hover:bg-canvas hover:text-danger"><Trash2 className="size-4" aria-hidden /></button>
    </div>
  );
}

function ConfirmDelete({ item, onCancel, onConfirm }: { item: string | undefined; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={Boolean(item)} title="Delete this item?" onClose={onCancel}>
      <p className="mb-4 text-sm text-muted">
        <strong className="text-ink">{item}</strong> will be deleted, together with its relationships in the knowledge graph. This can&apos;t be undone.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="danger" onClick={onConfirm}>Delete</Button>
      </div>
    </Dialog>
  );
}
