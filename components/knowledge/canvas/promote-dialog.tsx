"use client";

import { ArrowDown } from "lucide-react";
import { useId, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { useDb } from "@/lib/hooks/use-db";
import type { EntityRef } from "@/lib/knowledge/canvas";
import { createRelationship, RELATION_LABELS, type RelationType } from "@/lib/services/knowledge";

export interface Promotion {
  source: EntityRef;
  target: EntityRef;
  sourceTitle: string;
  targetTitle: string;
  label: string;
  /** Set when an end is a PDF page: relationships are kept between whole documents. */
  involvesPage: boolean;
}

/** Turns a canvas connection into a stored relationship. Nothing is stored until the owner confirms. */
export function PromoteDialog({ promotion, onClose, onSaved }: { promotion: Promotion | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={Boolean(promotion)} title="Add to knowledge graph" onClose={onClose}>
      {promotion && <PromoteForm promotion={promotion} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  );
}

function PromoteForm({ promotion: p, onClose, onSaved }: { promotion: Promotion; onClose: () => void; onSaved: () => void }) {
  const db = useDb()!;
  const uid = useId();
  const types = Object.keys(RELATION_LABELS) as RelationType[];
  const typed = p.label.trim();
  const match = types.find((t) => t !== "custom" && RELATION_LABELS[t].toLowerCase() === typed.toLowerCase());
  const [type, setType] = useState<RelationType>(match ?? (typed ? "custom" : "related_to"));
  const [custom, setCustom] = useState(match ? "" : typed.slice(0, 80));
  const [swapped, setSwapped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [from, to] = swapped ? [p.target, p.source] : [p.source, p.target];
  const [fromTitle, toTitle] = swapped ? [p.targetTitle, p.sourceTitle] : [p.sourceTitle, p.targetTitle];

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await createRelationship(db, { source_type: from.type, source_id: from.id, target_type: to.type, target_id: to.id, relation_type: type, custom_label: custom });
          onSaved();
          onClose();
        } catch (err) {
          const m = err instanceof Error ? err.message : "The relationship could not be saved.";
          setError(/already exists/i.test(m) ? "These two items already have this relationship." : m);
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-muted">This saves a lasting relationship between the two items. Removing the connection from this board later won&apos;t remove it.</p>
      <div className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-line bg-canvas p-3 text-sm">
        <p className="font-medium text-ink">{fromTitle}</p>
        <div className="flex items-center gap-2">
          <ArrowDown className="size-4 shrink-0 text-muted" aria-hidden />
          <Label htmlFor={`${uid}-type`}><span className="sr-only">Relationship</span></Label>
          <Select id={`${uid}-type`} value={type} onChange={(e) => setType(e.target.value as RelationType)}>
            {types.map((t) => <option key={t} value={t}>{RELATION_LABELS[t]}</option>)}
          </Select>
        </div>
        {type === "custom" && <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={80} required placeholder="e.g. contradicts" aria-label="Custom relationship" />}
        <p className="font-medium text-ink">{toTitle}</p>
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setSwapped((s) => !s)}>Swap direction</Button>
      </div>
      {p.involvesPage && <p className="text-sm text-muted">Relationships are kept for the whole textbook, so the page number stays on this board only.</p>}
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={busy || (type === "custom" && !custom.trim())}>Add relationship</Button>
      </div>
    </form>
  );
}
