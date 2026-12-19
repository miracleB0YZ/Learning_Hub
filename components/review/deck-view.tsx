"use client";

import { ArrowLeft, History, Pencil, Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Chip, Label, TextArea, TextInput } from "@/components/ui/fields";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { cardText } from "@/lib/review/card-text";
import { GRADES } from "@/lib/review/scheduler";
import { cardSource } from "@/lib/services/anki-import";
import { CARD_LIST_LIMIT, cardHistory, deleteCard, deleteDeck, type Flashcard, listCards, listDecks, updateCard, updateDeck } from "@/lib/services/review";
import { CardForm } from "./card-form";

const STATE_LABEL = ["New", "Learning", "Review", "Relearning"];

export function DeckView({ deckId }: { deckId: string }) {
  const db = useDb();
  const router = useRouter();
  const uid = useId();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [tag, setTag] = useState<string | null>(null);
  const deck = useAsync(async () => (db ? ((await listDecks(db)).find((d) => d.id === deckId) ?? null) : null), [db, deckId]);
  const cards = useAsync(() => (db ? listCards(db, { deckId, search: q, tag }) : Promise.resolve([])), [db, deckId, q, tag]);
  const [editing, setEditing] = useState<Flashcard | null>(null);
  const [history, setHistory] = useState<Flashcard | null>(null);
  const [deleting, setDeleting] = useState<Flashcard | null>(null);
  const [deckDialog, setDeckDialog] = useState<"edit" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!db) return <CloudRequired feature="Review Center" />;
  if (deck.status === "error") return <ErrorBlock message={deck.error} onRetry={deck.reload} />;
  if (deck.status === "loading") return <LoadingBlock rows={3} />;
  if (!deck.data)
    return (
      <EmptyState icon={Trash2} title="Deck not found" description="It may have been deleted.">
        <LinkButton href="/review" size="sm">Back to Review Center</LinkButton>
      </EmptyState>
    );
  const d = deck.data;

  return (
    <div>
      <Link href="/review" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Review Center
      </Link>
      <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-navy">{d.name}</h1>
          <p className="text-sm text-muted">{d.cards} card{d.cards === 1 ? "" : "s"}{d.description ? ` · ${d.description}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setDeckDialog("edit")}><Pencil className="size-3.5" aria-hidden /> Edit deck</Button>
          <Button variant="secondary" size="sm" onClick={() => setDeckDialog("delete")}><Trash2 className="size-3.5" aria-hidden /> Delete deck</Button>
          <LinkButton size="sm" href={`/review/cards/new?deck=${d.id}`}><Plus className="size-3.5" aria-hidden /> Add card</LinkButton>
        </div>
      </header>

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <TextInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search cards" aria-label="Search cards" className="pl-9" />
      </div>
      {tag && <p className="mb-3 text-sm text-muted">Cards tagged <Chip tone="blue" onRemove={() => setTag(null)}>{tag}</Chip></p>}
      <InlineError message={error} />
      {cards.status === "error" && <ErrorBlock message={cards.error} onRetry={cards.reload} />}
      {cards.data && cards.data.length === 0 && <p className="text-sm text-muted">{q || tag ? "No cards match." : "This deck has no cards yet."}</p>}
      <ul className="flex flex-col gap-2">
        {(cards.data ?? []).map((c) => (
          <li key={c.id} className="flex items-start gap-3 rounded-[var(--radius-control)] border border-line bg-surface p-3">
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-medium text-ink">{cardText(c.front, 300)}</p>
              {c.back && <p className="line-clamp-1 text-sm text-muted">{cardText(c.back, 300)}</p>}
              <p className="mt-1 text-xs text-muted">
                {c.review_states ? `${STATE_LABEL[c.review_states.fsrs_state] ?? "–"} · due ${new Date(c.review_states.due).toLocaleString()} · ${c.review_states.reps} review${c.review_states.reps === 1 ? "" : "s"}` : "No schedule"}
                {c.source_document_id && (
                  <>
                    {" · "}
                    <Link className="text-blue hover:underline" href={`/reader/${c.source_document_id}${c.source_page ? `?page=${c.source_page}` : ""}`}>source{c.source_page ? ` p. ${c.source_page}` : ""}</Link>
                  </>
                )}
              </p>
              {c.tags && c.tags.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-1">
                  {c.tags.slice(0, 8).map((t) => <button key={t} type="button" onClick={() => setTag(t)} title={`Show cards tagged ${t}`}><Chip>{t}</Chip></button>)}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-1">
              <IconBtn label="History" onClick={() => setHistory(c)}><History className="size-4" aria-hidden /></IconBtn>
              <IconBtn label="Edit" onClick={() => setEditing(c)}><Pencil className="size-4" aria-hidden /></IconBtn>
              <IconBtn label="Delete" onClick={() => setDeleting(c)}><Trash2 className="size-4" aria-hidden /></IconBtn>
            </div>
          </li>
        ))}
      </ul>
      {cards.data && cards.data.length >= CARD_LIST_LIMIT && <p className="mt-3 text-sm text-muted">Showing the {CARD_LIST_LIMIT.toLocaleString("en")} newest cards. Search to find others.</p>}

      <Dialog open={Boolean(editing)} title="Edit card" onClose={() => setEditing(null)}>
        {editing && (
          <CardForm
            initial={editing}
            submitLabel="Save card"
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              await updateCard(db, editing.id, v);
              setEditing(null);
              await cards.reload();
            }}
          />
        )}
      </Dialog>

      <Dialog open={Boolean(history)} title="Review history" onClose={() => setHistory(null)}>
        {history && <CardHistory cardId={history.id} />}
      </Dialog>

      <Dialog open={Boolean(deleting)} title="Delete this card?" onClose={() => setDeleting(null)}>
        <p className="mb-4 text-sm text-muted">The card and its schedule will be deleted. Its past review records are kept for your statistics. This can&apos;t be undone.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={async () => {
              try {
                await deleteCard(db, deleting!.id);
                setDeleting(null);
                await Promise.all([cards.reload(), deck.reload()]);
              } catch (e) {
                setDeleting(null);
                setError(e instanceof Error ? e.message : "Could not delete.");
              }
            }}
          >
            Delete card
          </Button>
        </div>
      </Dialog>

      <Dialog open={deckDialog === "edit"} title="Edit deck" onClose={() => setDeckDialog(null)}>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              await updateDeck(db, d.id, { name: String(f.get("name")), description: String(f.get("description")), subject_id: (f.get("subject") as string) || null });
              setDeckDialog(null);
              await deck.reload();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not save.");
            }
          }}
        >
          <div>
            <Label htmlFor={`${uid}-name`}>Name</Label>
            <TextInput id={`${uid}-name`} name="name" defaultValue={d.name} required />
          </div>
          <div>
            <Label htmlFor={`${uid}-desc`} hint="optional">Description</Label>
            <TextArea id={`${uid}-desc`} name="description" rows={2} defaultValue={d.description} />
          </div>
          <DeckSubject id={`${uid}-subject`} initial={d.subject_id} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeckDialog(null)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={deckDialog === "delete"} title="Delete this deck?" onClose={() => setDeckDialog(null)}>
        <p className="mb-4 text-sm text-muted">
          <strong className="text-ink">{d.name}</strong> and its {d.cards} card{d.cards === 1 ? "" : "s"} will be deleted. Past review records are kept. This can&apos;t be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeckDialog(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={async () => {
              try {
                await deleteDeck(db, d.id);
                router.replace("/review");
              } catch (e) {
                setDeckDialog(null);
                setError(e instanceof Error ? e.message : "Could not delete.");
              }
            }}
          >
            Delete deck
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function DeckSubject({ id, initial }: { id: string; initial: string | null }) {
  const [v, setV] = useState(initial);
  return (
    <div>
      <Label htmlFor={id}>Subject</Label>
      <SubjectSelect id={id} value={v} onChange={setV} />
      <input type="hidden" name="subject" value={v ?? ""} />
    </div>
  );
}

function CardHistory({ cardId }: { cardId: string }) {
  const db = useDb()!;
  const h = useAsync(() => cardHistory(db, cardId), [db, cardId]);
  if (h.status === "loading") return <LoadingBlock rows={2} />;
  if (h.status === "error") return <ErrorBlock message={h.error} />;
  if (h.data.length === 0) return <><p className="text-sm text-muted">Not reviewed yet.</p><AnkiOrigin cardId={cardId} /></>;
  return (
    <>
    <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto text-sm">
      {h.data.map((r) => (
        <li key={r.id} className="flex justify-between gap-3 border-b border-line py-1.5">
          <span>{new Date(r.reviewed_at).toLocaleString()}</span>
          <span className="font-medium">{GRADES.find((g) => g.grade === r.rating)?.label}</span>
          <span className="text-muted">next in {r.scheduled_days}d · {r.algorithm_version}</span>
        </li>
      ))}
    </ul>
    <AnkiOrigin cardId={cardId} />
    </>
  );
}

const ANKI_ANSWER = ["", "Again", "Hard", "Good", "Easy"];

/** Where an imported card came from, with Anki's old schedule if it was kept. Information only. */
function AnkiOrigin({ cardId }: { cardId: string }) {
  const db = useDb()!;
  const source = useAsync(() => cardSource(db, cardId).catch(() => null), [db, cardId]);
  const s = source.data;
  if (!s) return null;
  const a = s.anki_schedule;
  return (
    <div className="mt-4 rounded-[var(--radius-control)] bg-canvas p-3 text-sm">
      <p className="font-medium">Imported from Anki</p>
      <p className="text-muted">{s.deck_name} · {s.note_type}, {s.template_name}</p>
      {a && (
        <>
          <p className="mt-2">
            In Anki: {a.state}{a.suspended ? ", suspended" : ""}, {a.reps} review{a.reps === 1 ? "" : "s"}, {a.lapses} lapse{a.lapses === 1 ? "" : "s"}{a.intervalDays ? `, interval ${a.intervalDays} days` : ""}{a.due ? `, due ${new Date(a.due).toLocaleDateString()}` : ""}.
          </p>
          {a.reviews.length > 0 && (
            <ul className="mt-1 max-h-40 overflow-y-auto text-muted">
              {a.reviews.toReversed().map(([at, ease], i) => <li key={i}>{new Date(at).toLocaleString()} · {ANKI_ANSWER[ease] ?? "Changed by hand"}</li>)}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">For reference only. The schedule here starts fresh with FSRS-6.</p>
        </>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="flex size-8 items-center justify-center rounded text-muted hover:bg-canvas hover:text-ink">
      {children}
    </button>
  );
}
