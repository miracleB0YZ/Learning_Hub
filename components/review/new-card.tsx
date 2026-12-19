"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { CloudRequired } from "@/components/data/states";
import { Button, LinkButton } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { useDb } from "@/lib/hooks/use-db";
import { createCard } from "@/lib/services/review";
import { CardForm } from "./card-form";

/** /review/cards/new?deck=&document=&page=&front=&back=&note=&subject= */
export function NewCard() {
  const db = useDb();
  const p = useSearchParams();
  const [round, setRound] = useState(0);
  const [created, setCreated] = useState<{ deckId: string } | null>(null);
  if (!db) return <CloudRequired feature="Review Center" />;
  const page = Number(p.get("page"));
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="New flashcard" description="The card is scheduled with FSRS-6 and is due for its first review right away." />
      {created && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-green/30 bg-green-soft p-3 text-sm" role="status">
          <CheckCircle2 className="size-4 text-green" aria-hidden />
          <span className="flex-1">Card saved.</span>
          <Link className="text-blue hover:underline" href={`/review/decks/${created.deckId}`}>View deck</Link>
          <LinkButton size="sm" variant="secondary" href="/review">Review Center</LinkButton>
        </div>
      )}
      <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <CardForm
          key={round}
          initial={{
            deck_id: created?.deckId ?? p.get("deck") ?? undefined,
            front: round === 0 ? (p.get("front") ?? "") : "",
            back: round === 0 ? (p.get("back") ?? "") : "",
            subject_id: p.get("subject"),
            source_document_id: p.get("document"),
            source_page: Number.isInteger(page) && page > 0 ? page : null,
            note_id: p.get("note"),
          }}
          submitLabel="Save card"
          onSubmit={async (v) => {
            await createCard(db, v);
            setCreated({ deckId: v.deck_id });
            setRound((r) => r + 1);
          }}
        />
      </div>
      {created && (
        <p className="mt-3 text-center text-sm text-muted">
          Add another card above, or <Button variant="ghost" size="sm" onClick={() => history.back()}>go back</Button>
        </p>
      )}
    </div>
  );
}
