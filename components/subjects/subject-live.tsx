"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { BookOpen, FileText, Layers, MessageSquareQuote, NotebookPen, PenLine, Plus, Sigma, SpellCheck, TrendingUp } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ErrorBlock, LoadingBlock } from "@/components/data/states";
import { EmptyState } from "@/components/ui/empty-state";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { must } from "@/lib/services/db";
import { listDocuments } from "@/lib/services/documents";
import { listFormulas, listVocabulary } from "@/lib/services/knowledge";
import { listNotes } from "@/lib/services/notes";
import type { LearningAreaId } from "@/lib/subjects/types";

/** The subject's real content, grouped the way each learning area studies. */
export function LiveWorkspace({ subjectId, area, languageCode }: { subjectId: string; area: LearningAreaId; languageCode?: string }) {
  const db = useDb()!;
  const data = useAsync(async () => {
    const [documents, notes, formulas, vocabulary, cards] = await Promise.all([
      listDocuments(db, { subjectId, sort: "accessed", limit: 50 }),
      listNotes(db, { subjectId, limit: 200 }),
      listFormulas(db, { subjectId }),
      listVocabulary(db, { subjectId }),
      db.from("flashcards").select("id, front, deck_id, review_states(due, fsrs_state)").eq("subject_id", subjectId).limit(500),
    ]);
    return { documents, notes, formulas, vocabulary, cards: must(cards) as { id: string; front: string; deck_id: string; review_states: { due: string; fsrs_state: number } | null }[] };
  }, [db, subjectId]);

  if (data.status === "error") return <ErrorBlock message={data.error} onRetry={data.reload} />;
  if (!data.data) return <LoadingBlock rows={4} />;
  const { documents, notes, formulas, vocabulary, cards } = data.data;
  const due = cards.filter((c) => c.review_states && c.review_states.fsrs_state !== 0 && new Date(c.review_states.due) <= new Date()).length;
  const tagged = (t: string) => notes.filter((n) => n.tags.some((x) => x.toLowerCase() === t));
  const docList = (
    <List
      empty="Assign documents to this subject in My Library."
      items={documents.slice(0, 8).map((d) => ({ id: d.id, href: `/library/${d.id}`, title: d.title, meta: d.page_count ? `${d.page_count} pages` : "" }))}
      icon={BookOpen}
      more={{ href: "/library", label: "Open My Library" }}
    />
  );
  const noteList = (items: typeof notes, hint: string, tag?: string) => (
    <List
      empty={hint}
      items={items.slice(0, 8).map((n) => ({ id: n.id, href: `/notes/${n.id}`, title: n.title, meta: new Date(n.updated_at).toLocaleDateString() }))}
      icon={NotebookPen}
      more={{ href: `/notes/new?subject=${subjectId}${tag ? `&title=${encodeURIComponent(tag)}` : ""}`, label: "New note" }}
    />
  );
  const cardBlock = (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        <span className="text-xl font-semibold tabular-nums text-navy">{cards.length}</span> card{cards.length === 1 ? "" : "s"}
        {due > 0 && <span className="text-blue"> · {due} due now</span>}
      </p>
      <Link href={`/review/cards/new?subject=${subjectId}`} className="inline-flex items-center gap-1 text-blue hover:underline"><Plus className="size-3.5" aria-hidden /> New card</Link>
    </div>
  );
  const progress = (
    <dl className="grid grid-cols-2 gap-3 text-sm">
      <Num label="Documents" v={documents.length} />
      <Num label="Opened recently" v={documents.filter((d) => d.last_accessed_at).length} />
      <Num label="Notes" v={notes.length} />
      <Num label="Cards" v={cards.length} />
    </dl>
  );

  const sections: { title: string; icon: typeof BookOpen; body: ReactNode }[] =
    area === "engineering"
      ? [
          { title: "Textbook Library", icon: BookOpen, body: docList },
          { title: "Study Notes", icon: NotebookPen, body: noteList(notes, "Problem-solving notes, derivations and summaries for this subject.") },
          { title: "Formula Library", icon: Sigma, body: <FormulaList formulas={formulas} /> },
          { title: "Flashcards", icon: Layers, body: cardBlock },
          { title: "Progress", icon: TrendingUp, body: progress },
        ]
      : [
          { title: "Vocabulary Library", icon: SpellCheck, body: <VocabList vocabulary={vocabulary} lang={languageCode} /> },
          { title: "Grammar Notes", icon: Layers, body: noteList(tagged("grammar"), "Notes tagged #grammar appear here.", "Grammar: ") },
          { title: "Reading Materials", icon: FileText, body: docList },
          {
            title: "Example Sentences",
            icon: MessageSquareQuote,
            body: (
              <List
                empty="Example sentences you add to vocabulary entries appear here."
                items={vocabulary.filter((v) => v.example).slice(0, 6).map((v) => ({ id: v.id, href: `/knowledge/vocabulary#${v.id}`, title: v.example, meta: v.term }))}
                icon={MessageSquareQuote}
              />
            ),
          },
          { title: "Writing Notes", icon: PenLine, body: noteList(tagged("writing"), "Notes tagged #writing appear here.", "Writing: ") },
          { title: "Flashcards", icon: Layers, body: cardBlock },
          { title: "Progress", icon: TrendingUp, body: progress },
        ];

  return (
    <ul className="grid gap-4 md:grid-cols-2" lang={languageCode}>
      {sections.map((s) => (
        <li key={s.title} className="rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
          <h2 className="mb-3 flex items-center gap-2 font-medium text-ink"><s.icon className="size-4 text-muted" aria-hidden /> {s.title}</h2>
          {s.body}
        </li>
      ))}
    </ul>
  );
}

function List({ items, empty, icon: Icon, more }: { items: { id: string; href: string; title: string; meta: string }[]; empty: string; icon: typeof BookOpen; more?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((i) => (
            <li key={i.id}>
              <Link href={i.href} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-canvas">
                <Icon className="size-3.5 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{i.title}</span>
                <span className="shrink-0 text-xs text-muted">{i.meta}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more && <Link href={more.href} className="self-start text-sm text-blue hover:underline">{more.label}</Link>}
    </div>
  );
}

function FormulaList({ formulas }: { formulas: { id: string; title: string; latex: string }[] }) {
  if (formulas.length === 0)
    return <EmptyState icon={Sigma} title="No formulas yet" description="Add formulas with this subject in Knowledge Workspace › Formulas." compact />;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {formulas.slice(0, 6).map((f) => (
          <li key={f.id}>
            <Link href={`/knowledge/formulas#${f.id}`} className="block rounded px-1 py-1 hover:bg-canvas">
              <span className="text-xs text-muted">{f.title}</span>
              <span className="block overflow-x-auto text-sm" dangerouslySetInnerHTML={{ __html: katex.renderToString(f.latex, { throwOnError: false }) }} />
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/knowledge/formulas" className="self-start text-sm text-blue hover:underline">All formulas</Link>
    </div>
  );
}

function VocabList({ vocabulary }: { vocabulary: { id: string; term: string; reading: string; meaning: string }[]; lang?: string }) {
  return (
    <List
      empty="Add words with this subject in Knowledge Workspace › Vocabulary."
      items={vocabulary.slice(0, 8).map((v) => ({ id: v.id, href: `/knowledge/vocabulary#${v.id}`, title: [v.term, v.reading].filter(Boolean).join(" · "), meta: v.meaning }))}
      icon={SpellCheck}
      more={{ href: "/knowledge/vocabulary", label: "All vocabulary" }}
    />
  );
}

function Num({ label, v }: { label: string; v: number }) {
  return (
    <div>
      <dd className="text-lg font-semibold tabular-nums text-navy">{v}</dd>
      <dt className="text-xs text-muted">{label}</dt>
    </div>
  );
}
