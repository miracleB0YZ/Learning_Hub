"use client";

import {
  ArrowLeft,
  BookOpen,
  type LucideIcon,
  FileText,
  Layers,
  ListTree,
  MessageSquareQuote,
  NotebookPen,
  PenLine,
  Repeat2,
  Share2,
  Sigma,
  SpellCheck,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { useDb } from "@/lib/hooks/use-db";
import { useSubjects } from "@/lib/subjects/subjects-store";
import { LiveWorkspace } from "./subject-live";
import { getLearningArea, type LearningAreaId } from "@/lib/subjects/types";

interface WorkspaceTool {
  title: string;
  icon: LucideIcon;
  empty: string;
}

// Each learning area gets the structure that suits it; subjects don't all
// have to look the same.
const TOOLS: Record<LearningAreaId, WorkspaceTool[]> = {
  engineering: [
    { title: "Textbook Library", icon: BookOpen, empty: "Textbooks assigned to this subject appear here." },
    { title: "Study Notes", icon: NotebookPen, empty: "Problem-solving notes, derivations, and summaries." },
    { title: "Topics", icon: ListTree, empty: "Break the subject into topics as you study." },
    { title: "Formula Library", icon: Sigma, empty: "Formulas with their meaning, units, and sources." },
    { title: "Flashcards", icon: Repeat2, empty: "Cards for terms, formulas, and concepts." },
    { title: "Knowledge Connections", icon: Share2, empty: "How this subject's concepts link together." },
    { title: "Progress", icon: TrendingUp, empty: "Reading and review activity for this subject." },
  ],
  languages: [
    { title: "Vocabulary Library", icon: SpellCheck, empty: "Words with readings, meanings, and examples." },
    { title: "Grammar Notes", icon: Layers, empty: "Grammar points and patterns you are learning." },
    { title: "Reading Materials", icon: FileText, empty: "Texts and PDFs for reading practice." },
    { title: "Example Sentences", icon: MessageSquareQuote, empty: "Sentences collected from your reading." },
    { title: "Writing Notes", icon: PenLine, empty: "Drafts, corrections, and writing practice." },
    { title: "Flashcards", icon: Repeat2, empty: "Vocabulary and grammar cards for review." },
    { title: "Knowledge Connections", icon: Share2, empty: "Links between words, grammar, and readings." },
    { title: "Progress", icon: TrendingUp, empty: "Study and review activity for this language." },
  ],
};

export function SubjectWorkspace({ subjectId }: { subjectId: string }) {
  const state = useSubjects();
  const db = useDb();

  if (state.status === "loading") {
    return <div className="h-40 animate-pulse rounded-[var(--radius-card)] bg-surface" aria-busy="true" />;
  }
  if (state.status === "error") {
    return <p role="alert" className="rounded-[var(--radius-card)] bg-danger-soft p-4 text-sm text-danger">{state.message}</p>;
  }

  const subject = state.subjects.find((s) => s.id === subjectId);
  if (!subject) {
    return (
      <EmptyState icon={BookOpen} title="Subject not found" description="It may have been deleted, or it was created on another device before cloud sync was available.">
        <Link href="/learn/engineering" className="text-sm font-medium text-blue hover:underline">Engineering</Link>
        <Link href="/learn/languages" className="text-sm font-medium text-blue hover:underline">Languages</Link>
      </EmptyState>
    );
  }

  const area = getLearningArea(subject.learningArea);

  return (
    <div>
      <Link href={`/learn/${area.id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {area.name}
      </Link>
      <div lang={subject.languageCode}>
        <PageHeader eyebrow={`${area.name} · Subject overview`} title={subject.name} description={subject.description || undefined} />
      </div>
      {db ? (
        <LiveWorkspace subjectId={subject.id} area={area.id} languageCode={subject.languageCode} />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {TOOLS[area.id].map((tool) => (
            <li key={tool.title} className="rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
              <h2 className="mb-3 font-medium text-ink">{tool.title}</h2>
              <EmptyState icon={tool.icon} title={`No ${tool.title.toLowerCase()} yet`} description={`${tool.empty} Connect Supabase to start saving them.`} compact />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
