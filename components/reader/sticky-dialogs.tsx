"use client";

import { X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { plainPreview, stickyColor } from "@/lib/reader/sticky";
import type { StickyEntry } from "@/lib/reader/sticky-store";
import { type PickKind, searchSources } from "@/lib/services/canvas-sources";
import { createRelationship, RELATION_LABELS, type RelationType } from "@/lib/services/knowledge";
import { useSticky, useStickyEntry } from "./sticky-context";
import { PositionPad, StickyActions, StickyColors, StickyEditor } from "./sticky-editor";

/** The editor on small screens. Stays above the on-screen keyboard, with the page still visible behind it. */
export function StickySheet() {
  const { store, ui, setUi } = useSticky();
  const entry = useStickyEntry(store, ui.editing);
  const [view, setView] = useState({ bottom: 0, height: 0 });
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const measure = () => setView({ bottom: Math.max(0, window.innerHeight - v.height - v.offsetTop), height: v.height });
    v.addEventListener("resize", measure);
    v.addEventListener("scroll", measure);
    return () => {
      v.removeEventListener("resize", measure);
      v.removeEventListener("scroll", measure);
    };
  }, []);
  if (!entry) return null;
  const c = stickyColor(entry.local.color);
  const done = () => {
    void store.flush(entry.local.id);
    setUi({ editing: null });
  };
  return (
    <div
      role="dialog"
      aria-label={`Sticky note on page ${entry.local.page}`}
      data-sticky={entry.local.id}
      className="fixed inset-x-0 z-50 flex flex-col gap-2 overflow-y-auto rounded-t-2xl border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-base shadow-[var(--shadow-pop)]"
      style={{ bottom: view.bottom, maxHeight: view.height ? view.height * 0.62 : "62dvh", background: c.paper, borderColor: c.edge }}
    >
      <div className="flex shrink-0 items-center justify-between">
        <span className="text-sm text-ink/70">Sticky note · page {entry.local.page}</span>
        <button type="button" onClick={done} className="-my-1 flex h-11 items-center gap-1 rounded px-3 font-medium text-navy">
          Done <X className="size-4" aria-hidden />
        </button>
      </div>
      <StickyEditor key={entry.local.id} entry={entry} focus onDone={done} className="shrink-0" textClassName="min-h-28" />
      <StickyColors entry={entry} />
      <PositionPad entry={entry} />
      <div className="shrink-0 rounded bg-white/70">
        <StickyActions entry={entry} />
      </div>
    </div>
  );
}

export function DeleteStickyDialog({ entry, onClose, onDelete }: { entry: StickyEntry | null; onClose: () => void; onDelete: () => void }) {
  return (
    <Dialog open={Boolean(entry)} title="Delete this sticky note?" onClose={onClose}>
      {entry && (
        <>
          <p className="mb-4 text-sm text-muted">
            <strong className="text-ink">{entry.local.title || plainPreview(entry.local.content, 80) || "Empty note"}</strong> on page {entry.local.page} will be permanently deleted, also from My Notes. This can&apos;t be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="danger" onClick={onDelete}>Delete note</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const KINDS: { id: PickKind; label: string }[] = [
  { id: "note", label: "Note" },
  { id: "formula", label: "Formula" },
  { id: "vocabulary", label: "Vocabulary" },
  { id: "document", label: "Textbook" },
];

/** Connects a sticky note to something else the owner has saved. Nothing is ever connected automatically. */
export function ConnectStickyDialog({ entry, onClose, onConnected }: { entry: StickyEntry | null; onClose: () => void; onConnected: (title: string) => void }) {
  return (
    <Dialog open={Boolean(entry)} title="Connect this note" onClose={onClose}>
      {entry && <ConnectForm noteId={entry.local.noteId} onConnected={onConnected} />}
    </Dialog>
  );
}

function ConnectForm({ noteId, onConnected }: { noteId: string; onConnected: (title: string) => void }) {
  const db = useDb()!;
  const uid = useId();
  const [kind, setKind] = useState<PickKind>("note");
  const [type, setType] = useState<RelationType>("related_to");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useDebouncedValue(search, 200);
  const list = useAsync(async () => ({ kind, options: (await searchSources(db, kind, q)).filter((o) => o.id !== noteId) }), [db, kind, q, noteId]);
  // While another kind loads, the old list must not be clickable as the new kind.
  const options = list.data?.kind === kind ? list.data.options : null;

  async function connect(id: string, label: string) {
    setBusy(true);
    setError(null);
    try {
      await createRelationship(db, { source_type: "note", source_id: noteId, target_type: kind, target_id: id, relation_type: type });
      onConnected(label);
    } catch (err) {
      const m = err instanceof Error ? err.message : "The connection could not be saved.";
      setError(/already exists/i.test(m) ? "These two already have this connection." : m);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${uid}-type`}>This note</Label>
          <Select id={`${uid}-type`} value={type} onChange={(e) => setType(e.target.value as RelationType)}>
            {(Object.keys(RELATION_LABELS) as RelationType[]).filter((t) => t !== "custom").map((t) => (
              <option key={t} value={t}>{RELATION_LABELS[t]}</option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor={`${uid}-kind`}>What</Label>
          <Select id={`${uid}-kind`} value={kind} onChange={(e) => setKind(e.target.value as PickKind)}>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </Select>
        </div>
      </div>
      <TextInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search what to connect" />
      <InlineError message={error} />
      {list.status === "error" && <ErrorBlock message={list.error} onRetry={list.reload} />}
      {!options && list.status === "loading" && <LoadingBlock rows={2} />}
      {options?.length === 0 && <p className="text-sm text-muted">Nothing found.</p>}
      <ul className="-mx-2 flex max-h-[min(18rem,40vh)] flex-col overflow-y-auto">
        {(options ?? []).map((o) => (
          <li key={o.id}>
            <button type="button" disabled={busy} className="w-full rounded-[var(--radius-control)] px-2 py-2 text-left hover:bg-canvas disabled:opacity-50" onClick={() => void connect(o.id, o.label)}>
              <span className="block truncate text-sm text-ink">{o.label}</span>
              {o.detail && <span className="block truncate text-xs text-muted">{o.detail}</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">The connection shows in the knowledge graph. To link inside the text, type [[Note title]].</p>
    </div>
  );
}
