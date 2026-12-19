"use client";

import { useId } from "react";
import { useSubjects } from "@/lib/subjects/subjects-store";
import { Label, Select } from "@/components/ui/fields";
import type { ReviewData } from "@/lib/hooks/use-review-data";
import type { Deck } from "@/lib/services/review";
import type { Filter } from "@/lib/review/workload";

type Source = Pick<ReviewData, "cards" | "decks">;

/** Names for the subject and deck ids in the review data. */
export function useNames(data: { decks: readonly Pick<Deck, "id" | "name">[] }) {
  const subjects = useSubjects();
  // Only call a subject deleted once the list is known.
  const subject = (id: string) => (subjects.status === "ready" ? (subjects.subjects.find((s) => s.id === id)?.name ?? "Deleted subject") : "…");
  return {
    subject: (id: string | null) => (id ? subject(id) : "No subject"),
    deck: (id: string | null) => data.decks.find((d) => d.id === id)?.name ?? "Deleted deck",
  };
}

/** Only subjects that have cards: a filter that can't match is no help. */
function subjectIds(data: Source) {
  return [...new Set(data.cards.map((c) => c.subjectId).filter((x): x is string => x !== null))];
}

/** One subject and one deck, for looking at part of the workload. */
export function FilterBar({ data, value, onChange }: { data: Source; value: Filter; onChange: (f: Filter) => void }) {
  const uid = useId();
  const names = useNames(data);
  return (
    <div className="mb-6 grid gap-3 sm:max-w-xl sm:grid-cols-2">
      <div>
        <Label htmlFor={`${uid}-s`}>Subject</Label>
        <Select id={`${uid}-s`} value={value.subjectIds[0] ?? ""} onChange={(e) => onChange({ ...value, subjectIds: e.target.value ? [e.target.value] : [] })}>
          <option value="">All subjects</option>
          {subjectIds(data).map((id) => <option key={id} value={id}>{names.subject(id)}</option>)}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${uid}-d`}>Deck</Label>
        <Select id={`${uid}-d`} value={value.deckIds[0] ?? ""} onChange={(e) => onChange({ ...value, deckIds: e.target.value ? [e.target.value] : [] })}>
          <option value="">All decks</option>
          {data.decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </div>
    </div>
  );
}

/** Any number of subjects and decks. Nothing ticked means all. */
export function MultiFilter({ data, value, onChange }: { data: Source; value: Filter; onChange: (f: Filter) => void }) {
  const names = useNames(data);
  const toggle = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Checks title="Subjects" items={subjectIds(data).map((id) => ({ id, name: names.subject(id) }))} selected={value.subjectIds} onToggle={(id) => onChange({ ...value, subjectIds: toggle(value.subjectIds, id) })} />
      <Checks title="Decks" items={data.decks.map((d) => ({ id: d.id, name: d.name }))} selected={value.deckIds} onToggle={(id) => onChange({ ...value, deckIds: toggle(value.deckIds, id) })} />
    </div>
  );
}

function Checks({ title, items, selected, onToggle }: { title: string; items: { id: string; name: string }[]; selected: readonly string[]; onToggle: (id: string) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-medium">{title} <span className="font-normal text-muted">({selected.length ? `${selected.length} chosen` : "all"})</span></legend>
      <div className="max-h-44 overflow-y-auto rounded-[var(--radius-control)] border border-line p-1">
        {items.length === 0 && <p className="px-2 py-1 text-sm text-muted">None yet.</p>}
        {items.map((i) => (
          <label key={i.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-canvas pointer-coarse:py-2.5">
            <input type="checkbox" checked={selected.includes(i.id)} onChange={() => onToggle(i.id)} className="size-4 accent-blue" />
            <span className="min-w-0 truncate">{i.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** "Circuits, 2 decks" for session titles. */
export function scopeLabel(f: Filter, names: ReturnType<typeof useNames>): string | undefined {
  const one = (ids: readonly string[], name: (id: string) => string, many: string) => (ids.length === 0 ? null : ids.length === 1 ? name(ids[0]) : `${ids.length} ${many}`);
  return [one(f.subjectIds, names.subject, "subjects"), one(f.deckIds, names.deck, "decks")].filter(Boolean).join(", ") || undefined;
}
