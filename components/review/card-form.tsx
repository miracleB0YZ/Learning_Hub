"use client";

import { useId, useState } from "react";
import { InlineError } from "@/components/data/states";
import { MarkdownView } from "@/components/notes/markdown-view";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button } from "@/components/ui/button";
import { Label, Select, TextArea, TextInput } from "@/components/ui/fields";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { listDocuments } from "@/lib/services/documents";
import { type CardInput, createDeck, type Flashcard, listDecks } from "@/lib/services/review";

export interface CardFormValues {
  deck_id: string;
  front: string;
  back: string;
  card_type: Flashcard["card_type"];
  subject_id: string | null;
  source_document_id: string | null;
  source_page: number | null;
  note_id: string | null;
}

/** Create or edit a flashcard. Front and back support Markdown and $maths$. */
export function CardForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Partial<CardFormValues>;
  submitLabel: string;
  onSubmit: (v: CardInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const db = useDb()!;
  const uid = useId();
  const decks = useAsync(() => listDecks(db), [db]);
  const docs = useAsync(() => listDocuments(db, { sort: "title" }), [db]);
  const [deckId, setDeckId] = useState(initial.deck_id ?? "");
  const [newDeck, setNewDeck] = useState("");
  const [type, setType] = useState<Flashcard["card_type"]>(initial.card_type ?? "basic");
  const [front, setFront] = useState(initial.front ?? "");
  const [back, setBack] = useState(initial.back ?? "");
  const [subjectId, setSubjectId] = useState<string | null>(initial.subject_id ?? null);
  const [docId, setDocId] = useState<string | null>(initial.source_document_id ?? null);
  const [page, setPage] = useState(initial.source_page ? String(initial.source_page) : "");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const noDecks = decks.status === "ready" && decks.data.length === 0;
  const effectiveDeck = deckId || (decks.data?.length === 1 ? decks.data[0].id : "");

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          let deck = effectiveDeck;
          if (!deck) {
            if (!newDeck.trim()) throw new Error("Choose a deck, or name a new one.");
            deck = (await createDeck(db, { name: newDeck, subject_id: subjectId })).id;
            setDeckId(deck);
            setNewDeck("");
            await decks.reload();
          }
          await onSubmit({
            deck_id: deck,
            front,
            back,
            card_type: type,
            subject_id: subjectId,
            source_document_id: docId,
            source_page: docId && page ? Number(page) : null,
            note_id: initial.note_id ?? null,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save the card.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${uid}-deck`}>Deck</Label>
          {noDecks ? (
            <TextInput id={`${uid}-deck`} value={newDeck} onChange={(e) => setNewDeck(e.target.value)} placeholder="Name your first deck, e.g. Circuits" />
          ) : (
            <Select id={`${uid}-deck`} value={effectiveDeck} onChange={(e) => setDeckId(e.target.value)}>
              <option value="">{decks.status === "loading" ? "Loading…" : "New deck…"}</option>
              {(decks.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          )}
          {!noDecks && !effectiveDeck && (
            <TextInput className="mt-2" value={newDeck} onChange={(e) => setNewDeck(e.target.value)} placeholder="New deck name" aria-label="New deck name" />
          )}
        </div>
        <div>
          <Label htmlFor={`${uid}-type`}>Card type</Label>
          <Select id={`${uid}-type`} value={type} onChange={(e) => setType(e.target.value as Flashcard["card_type"])}>
            <option value="basic">Question and answer</option>
            <option value="formula">Formula</option>
            <option value="vocabulary">Vocabulary</option>
          </Select>
        </div>
      </div>
      <div>
        <div className="flex items-center justify-between">
          <Label htmlFor={`${uid}-front`}>Front</Label>
          <button type="button" className="text-xs text-blue hover:underline" onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</button>
        </div>
        {preview ? (
          <div className="rounded-[var(--radius-control)] border border-line p-3"><MarkdownView content={front} titles={[]} /></div>
        ) : (
          <TextArea id={`${uid}-front`} rows={3} value={front} onChange={(e) => setFront(e.target.value)} required placeholder={type === "vocabulary" ? "e.g. 電圧" : type === "formula" ? "Power dissipated in a resistor?" : "Question"} />
        )}
      </div>
      <div>
        <Label htmlFor={`${uid}-back`}>Back</Label>
        {preview ? (
          <div className="rounded-[var(--radius-control)] border border-line p-3"><MarkdownView content={back} titles={[]} /></div>
        ) : (
          <TextArea id={`${uid}-back`} rows={4} value={back} onChange={(e) => setBack(e.target.value)} placeholder={type === "vocabulary" ? "でんあつ · voltage · แรงดันไฟฟ้า" : type === "formula" ? "$P = I^2 R = V^2 / R$" : "Answer"} />
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor={`${uid}-subject`}>Subject</Label>
          <SubjectSelect id={`${uid}-subject`} value={subjectId} onChange={setSubjectId} />
        </div>
        <div>
          <Label htmlFor={`${uid}-doc`} hint="optional">Source</Label>
          <Select id={`${uid}-doc`} value={docId ?? ""} onChange={(e) => setDocId(e.target.value || null)}>
            <option value="">None</option>
            {(docs.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </Select>
        </div>
        {docId && (
          <div>
            <Label htmlFor={`${uid}-page`} hint="optional">Page</Label>
            <TextInput id={`${uid}-page`} inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} />
          </div>
        )}
      </div>
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={busy || !front.trim()}>{busy ? "Saving…" : submitLabel}</Button>
      </div>
    </form>
  );
}
