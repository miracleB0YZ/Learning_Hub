"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ErrorBlock, LoadingBlock } from "@/components/data/states";
import { Dialog } from "@/components/ui/dialog";
import { Label, TextInput } from "@/components/ui/fields";
import { useAsync, useDebouncedValue } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { searchSources, type SourceOption } from "@/lib/services/canvas-sources";

export type PickerKind = "note" | "document" | "page" | "formula" | "vocabulary";

const COPY: Record<PickerKind, { title: string; search: string; empty: string; href: string; create: string }> = {
  note: { title: "Add a note", search: "Search notes", empty: "You have no notes yet.", href: "/notes/new", create: "Write a note" },
  document: { title: "Add a textbook", search: "Search your library", empty: "Your library is empty.", href: "/library", create: "Open My Library" },
  page: { title: "Add a PDF page", search: "Search your library", empty: "Your library is empty.", href: "/library", create: "Open My Library" },
  formula: { title: "Add a formula", search: "Search formulas", empty: "You have no formulas yet.", href: "/knowledge/formulas", create: "Add a formula" },
  vocabulary: { title: "Add vocabulary", search: "Search words, readings or meanings", empty: "You have no vocabulary yet.", href: "/knowledge/vocabulary", create: "Add a word" },
};

interface Props {
  kind: PickerKind | null;
  onClose: () => void;
  onPick: (kind: PickerKind, option: SourceOption, page: number | null) => void;
}

export function SourcePicker({ kind, onClose, onPick }: Props) {
  return (
    <Dialog open={Boolean(kind)} title={kind ? COPY[kind].title : ""} onClose={onClose}>
      {kind && <PickerBody key={kind} kind={kind} onPick={onPick} />}
    </Dialog>
  );
}

function PickerBody({ kind, onPick }: { kind: PickerKind; onPick: Props["onPick"] }) {
  const db = useDb()!;
  const uid = useId();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState("1");
  const q = useDebouncedValue(search, 200);
  const list = useAsync(() => searchSources(db, kind === "page" ? "document" : kind, q), [db, kind, q]);
  const copy = COPY[kind];
  const pageNumber = Math.max(1, Number(page) || 1);

  return (
    <div className="flex flex-col gap-3">
      <TextInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={copy.search} aria-label={copy.search} autoFocus />
      {kind === "page" && (
        <div className="flex items-center gap-2">
          <Label htmlFor={`${uid}-page`}>Page</Label>
          <TextInput id={`${uid}-page`} inputMode="numeric" className="w-24" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, "").slice(0, 5))} />
        </div>
      )}
      {list.status === "error" && <ErrorBlock message={list.error} onRetry={list.reload} />}
      {!list.data && list.status === "loading" && <LoadingBlock rows={2} />}
      {list.data?.length === 0 && (
        <p className="text-sm text-muted">
          {q.trim() ? `Nothing matches “${q.trim()}”.` : <>{copy.empty} <Link className="text-blue hover:underline" href={copy.href}>{copy.create}</Link></>}
        </p>
      )}
      <ul className="-mx-2 flex max-h-[min(20rem,45vh)] flex-col overflow-y-auto">
        {(list.data ?? []).map((o) => {
          const beyond = kind === "page" && Boolean(o.pages) && pageNumber > o.pages!;
          return (
            <li key={o.id}>
              <button
                type="button"
                disabled={beyond}
                className="w-full rounded-[var(--radius-control)] px-2 py-2 text-left hover:bg-canvas disabled:opacity-50"
                onClick={() => onPick(kind, o, kind === "page" ? pageNumber : null)}
              >
                <span className="block truncate text-sm text-ink">{o.label}</span>
                {(o.detail || beyond) && <span className="block truncate text-xs text-muted">{beyond ? `Only ${o.pages} pages` : o.detail}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
