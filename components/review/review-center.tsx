"use client";

import { FolderPlus, Layers, Play, Plus, Repeat2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { SubjectSelect, useSubjectName } from "@/components/subjects/subject-select";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, TextInput } from "@/components/ui/fields";
import { PageHeader } from "@/components/ui/page-header";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { createDeck, dueCount, listDecks, reviewStats } from "@/lib/services/review";
import { ReviewSession } from "./review-session";

export function ReviewCenter() {
  const db = useDb();
  const [session, setSession] = useState<{ deckId: string | null } | null>(null);
  const [newDeckOpen, setNewDeckOpen] = useState(false);
  const data = useAsync(async () => {
    if (!db) return null;
    const [decks, due, stats] = await Promise.all([listDecks(db), dueCount(db), reviewStats(db)]);
    return { decks, due, stats };
  }, [db, session]);
  const subjectName = useSubjectName();

  if (!db) return <CloudRequired feature="Review Center" />;
  if (session)
    return (
      <div>
        <PageHeader title="Review" description="Answer from memory, then rate how well you remembered." />
        <ReviewSession deckId={session.deckId} onDone={() => setSession(null)} />
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Review Center"
        description="Spaced repetition scheduled with FSRS-6, targeting 90% recall."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setNewDeckOpen(true)}>
              <FolderPlus className="size-4" aria-hidden /> New deck
            </Button>
            <LinkButton href="/review/cards/new">
              <Plus className="size-4" aria-hidden /> New card
            </LinkButton>
          </div>
        }
      />
      {data.status === "error" && <ErrorBlock message={data.error} onRetry={data.reload} />}
      {data.status === "loading" && !data.data && <LoadingBlock rows={2} />}
      {data.data && (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Due now" value={data.data.due} highlight />
            <Stat label="Reviewed today" value={data.data.stats.today} />
            <Stat label="Reviews, last 30 days" value={data.data.stats.last30Days} />
            <Stat label="Forgot rate, 30 days" value={data.data.stats.againRate === null ? "–" : `${Math.round(data.data.stats.againRate * 100)}%`} />
          </div>

          {data.data.due > 0 ? (
            <div className="mb-6 flex flex-col items-start gap-3 rounded-[var(--radius-card)] border border-blue/20 bg-blue-soft p-5 sm:flex-row sm:items-center">
              <Repeat2 className="size-6 text-blue" aria-hidden />
              <p className="flex-1 text-sm">
                <strong className="text-navy">{data.data.due} card{data.data.due > 1 ? "s" : ""}</strong> {data.data.due > 1 ? "are" : "is"} ready for review.
              </p>
              <Button onClick={() => setSession({ deckId: null })}>
                <Play className="size-4" aria-hidden /> Start review
              </Button>
            </div>
          ) : (
            data.data.decks.length > 0 && <p className="mb-6 text-sm text-muted">You&apos;re all caught up. New and forgotten cards will appear here when they are due.</p>
          )}

          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">Decks</h2>
          {data.data.decks.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No flashcards yet"
              description="Create a deck and add cards, or make cards from highlights in the Study Reader. Formulas and vocabulary in several languages work too."
            >
              <LinkButton href="/review/cards/new" size="sm">
                <Plus className="size-4" aria-hidden /> Create a card
              </LinkButton>
            </EmptyState>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.data.decks.map((d) => (
                <li key={d.id} className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4">
                  <Link href={`/review/decks/${d.id}`} className="font-medium text-navy hover:text-blue">{d.name}</Link>
                  <p className="mt-0.5 text-xs text-muted">
                    {d.cards} card{d.cards === 1 ? "" : "s"}
                    {d.subject_id && subjectName(d.subject_id) ? ` · ${subjectName(d.subject_id)}` : ""}
                  </p>
                  {d.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{d.description}</p>}
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setSession({ deckId: d.id })} disabled={d.cards === 0}>
                      <Play className="size-3.5" aria-hidden /> Review
                    </Button>
                    <LinkButton size="sm" variant="ghost" href={`/review/decks/${d.id}`}>Manage</LinkButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <NewDeckDialog open={newDeckOpen} onClose={() => setNewDeckOpen(false)} onCreated={() => void data.reload()} />
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: number | string; highlight?: boolean }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <p className={`text-2xl font-semibold tabular-nums ${highlight ? "text-blue" : "text-navy"}`}>{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

function NewDeckDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const db = useDb()!;
  const [name, setName] = useState("");
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} title="New deck" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await createDeck(db, { name, subject_id: subjectId });
            setName("");
            onCreated();
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not create the deck.");
          }
        }}
      >
        <div>
          <Label htmlFor="deck-name">Name</Label>
          <TextInput id="deck-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="e.g. Circuit analysis, JLPT N4 vocabulary" />
        </div>
        <div>
          <Label htmlFor="deck-subject">Subject</Label>
          <SubjectSelect id="deck-subject" value={subjectId} onChange={setSubjectId} />
        </div>
        <InlineError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!name.trim()}>Create deck</Button>
        </div>
      </form>
    </Dialog>
  );
}
