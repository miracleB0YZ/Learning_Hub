"use client";

import { ChevronDown, EyeOff, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/fields";
import { plainPreview, STICKY_COLORS, type StickyColor, stickyColor } from "@/lib/reader/sticky";
import { statusOf } from "@/lib/reader/sticky-store";
import { type StickyLoad, useAllStickies, useSticky } from "./sticky-context";
import { StickyActions, StickyColors, StickyEditor } from "./sticky-editor";

/** Every sticky note in the open book: find one, go to it, or edit it here. */
export function StickyPanel({ load, onOpen, onAdd }: { load: StickyLoad; onOpen: (id: string) => void; onAdd: () => void }) {
  const { store, hidden, ui } = useSticky();
  const all = useAllStickies(store);
  const [query, setQuery] = useState("");
  const [color, setColor] = useState<StickyColor | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  if (load === "unavailable") return <p className="text-sm text-muted">Sticky notes aren&apos;t switched on yet. They need the sticky_notes database migration.</p>;

  const q = query.normalize("NFC").trim().toLocaleLowerCase();
  const used = STICKY_COLORS.filter((c) => c.id === color || all.some((e) => e.local.color === c.id));
  // The note being edited stays listed even when an edit makes it stop matching.
  const list = all.filter(
    ({ local: s }) => s.id === editing || ((!color || s.color === color) && (!q || `${s.title}\n${s.content}`.normalize("NFC").toLocaleLowerCase().includes(q))),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <TextInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search sticky notes" aria-label="Search sticky notes" className="h-9 min-w-0 flex-1" />
        <Button size="sm" variant="secondary" className="h-9" onClick={onAdd}>
          <Plus className="size-4" aria-hidden /> Add
        </Button>
      </div>
      {used.length > 1 && (
        <div className="flex items-center gap-1.5" role="group" aria-label="Filter by colour">
          {used.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={color === c.id}
              aria-label={`Only ${c.label.toLowerCase()}`}
              title={c.label}
              onClick={() => setColor(color === c.id ? null : c.id)}
              className={`size-6 rounded-full border-2 pointer-coarse:size-9 ${color === c.id ? "border-navy" : "border-black/10"}`}
              style={{ background: c.pin }}
            />
          ))}
          {color && (
            <button type="button" onClick={() => setColor(null)} className="px-1 text-xs text-blue hover:underline">
              All colours
            </button>
          )}
        </div>
      )}
      {hidden && all.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <EyeOff className="size-3.5 shrink-0" aria-hidden /> Hidden on the pages. Open one here to see it.
        </p>
      )}
      {load === "error" && (
        <p className="text-sm text-danger" role="alert">
          Sticky notes couldn&apos;t be loaded. They are tried again when you are back online or return to this tab.
        </p>
      )}
      {load === "loading" && all.length === 0 && <p className="text-sm text-muted" role="status">Loading…</p>}
      {load === "ready" && all.length === 0 && <p className="text-sm text-muted">No sticky notes in this book yet.</p>}
      {all.length > 0 && (
        <p className="text-xs text-muted" role="status">
          {list.length === 0 ? "No sticky notes match." : list.length === all.length ? `${all.length} sticky note${all.length > 1 ? "s" : ""}` : `${list.length} of ${all.length}`}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {list.map((e) => {
          const s = e.local;
          const c = stickyColor(s.color);
          const open = editing === s.id;
          const status = statusOf(e);
          return (
            <li key={s.id} className={`overflow-hidden rounded-[var(--radius-control)] border ${ui.active === s.id ? "border-blue" : "border-line"}`}>
              <div className="flex items-start">
                <button type="button" onClick={() => onOpen(s.id)} className="flex min-w-0 flex-1 items-start gap-2 p-2 text-left">
                  <span className="mt-1 size-3 shrink-0 rounded-sm border border-black/10" style={{ background: c.pin }} title={c.label} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted">
                      Page {s.page} · <span className="sr-only">{c.label} · </span>
                      {s.updatedAt ? new Date(s.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "new"}
                      {status !== "saved" && <span className={status === "saving" ? "" : "text-danger"}> · {status === "saving" ? "Saving…" : "Not saved"}</span>}
                    </span>
                    {s.title && <span className="block truncate text-sm font-medium text-ink">{s.title}</span>}
                    <span className="line-clamp-2 block text-sm text-muted">{plainPreview(s.content) || (s.title ? "" : "Empty note")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(open ? null : s.id)}
                  aria-expanded={open}
                  aria-label={open ? "Close editor" : `Edit sticky note on page ${s.page}`}
                  title={open ? "Close" : "Edit here"}
                  className="m-1 flex size-8 shrink-0 items-center justify-center rounded text-muted hover:bg-canvas hover:text-ink pointer-coarse:size-10"
                >
                  {open ? <ChevronDown className="size-4" aria-hidden /> : <Pencil className="size-3.5" aria-hidden />}
                </button>
              </div>
              {open && (
                <div className="flex flex-col gap-2 border-t border-line p-2 text-sm" style={{ background: c.paper }}>
                  <StickyEditor entry={e} focus textClassName="min-h-28" />
                  <StickyColors entry={e} />
                  <div className="rounded bg-white/70">
                    <StickyActions entry={e} />
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
