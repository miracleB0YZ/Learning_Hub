"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Link2, ListChecks, Minus, MousePointerClick, NotebookPen, Plus, RotateCw, Sigma, StickyNote, Trash2 } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";
import { continueList, movedRect, resizedRect, shownBox, STICKY_COLORS, type TextEdit, toggleChecklistLine } from "@/lib/reader/sticky";
import { type StickyEntry, statusOf } from "@/lib/reader/sticky-store";
import { useSticky } from "./sticky-context";

/** Says whether a note is stored. "Saved" appears only after the server confirmed it. */
export function StickyStatusLine({ entry, className = "" }: { entry: StickyEntry; className?: string }) {
  const { store } = useSticky();
  const status = statusOf(entry);
  const bad = status === "error" || status === "conflict";
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 text-[11px] leading-4 ${bad ? "text-danger" : "text-ink/60"} ${className}`} role="status">
      {status === "saving" && "Saving…"}
      {status === "saved" && "Saved"}
      {status === "conflict" && "Not saved"}
      {status === "error" && (
        <>
          Save failed
          <button type="button" onClick={() => void store.flush(entry.local.id)} className="inline-flex items-center gap-0.5 rounded px-1 underline pointer-coarse:min-h-8">
            <RotateCw className="size-3" aria-hidden /> Retry
          </button>
        </>
      )}
    </span>
  );
}

/** The choice must not stay below the edge of a small note. */
const bringIntoView = (el: HTMLElement | null) => {
  el?.scrollIntoView({ block: "nearest", inline: "nearest" });
};

/** Shown while another device's version and this one differ. Nothing is overwritten until the owner picks. */
export function StickyConflict({ entry }: { entry: StickyEntry }) {
  const { store } = useSticky();
  if (entry.phase !== "conflict") return null;
  const id = entry.local.id;
  return (
    <div ref={bringIntoView} className="flex flex-col gap-1.5 rounded border border-danger/30 bg-white/80 p-2 text-xs text-ink" role="alert">
      <p>{entry.remote ? "This note was changed on another device." : "This note was removed on another device."} Your version is kept here.</p>
      {entry.remote && (
        <p className="line-clamp-4 whitespace-pre-wrap border-l-2 border-line pl-2 text-muted">{[entry.remote.title, entry.remote.content].filter(Boolean).join("\n") || "(empty)"}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="rounded bg-navy px-2 py-1 text-white pointer-coarse:min-h-9" onClick={() => store.resolve(id, "mine")}>
          Keep mine
        </button>
        <button type="button" className="rounded border border-line bg-white px-2 py-1 pointer-coarse:min-h-9" onClick={() => store.resolve(id, "theirs")}>
          {entry.remote ? "Use the other version" : "Remove it here too"}
        </button>
      </div>
    </div>
  );
}

export function StickyColors({ entry }: { entry: StickyEntry }) {
  const { store } = useSticky();
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Colour">
      {STICKY_COLORS.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-label={c.label}
          title={c.label}
          aria-pressed={entry.local.color === c.id}
          onClick={() => store.place(entry.local.id, { color: c.id })}
          className={`size-6 rounded-full border-2 pointer-coarse:size-9 ${entry.local.color === c.id ? "border-navy" : "border-black/10"}`}
          style={{ background: c.pin }}
        />
      ))}
    </div>
  );
}

/** Title and Markdown text of one note, saved while typing. */
export function StickyEditor({
  entry,
  focus = false,
  className = "",
  textClassName = "",
  onDone,
}: {
  entry: StickyEntry;
  focus?: boolean;
  className?: string;
  textClassName?: string;
  onDone?: () => void;
}) {
  const { store } = useSticky();
  const { id, title, content, autoTitle } = entry.local;
  const area = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<number | null>(null);

  useEffect(() => {
    const el = area.current;
    // Don't take the keyboard away from something else, such as the search box.
    if (!focus || !el || document.activeElement?.closest("input, textarea, select")) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focus]);

  useLayoutEffect(() => {
    if (cursor.current === null) return;
    area.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [content]);

  const apply = (e: TextEdit) => {
    cursor.current = e.cursor;
    store.editText(id, { content: e.text });
    area.current?.focus({ preventScroll: true });
  };
  const insertFormula = () => {
    const { selectionStart: a, selectionEnd: b } = area.current!;
    apply({ text: `${content.slice(0, a)}$${content.slice(a, b)}$${content.slice(b)}`, cursor: a === b ? a + 1 : b + 2 });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // While Thai, Japanese or Chinese input is being composed, Enter and Escape belong to the input method.
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    if (e.key === "Escape" && onDone) {
      e.preventDefault();
      e.stopPropagation();
      onDone();
    } else if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && el.selectionStart === el.selectionEnd) {
      const next = continueList(content, el.selectionStart);
      if (!next) return;
      e.preventDefault();
      apply(next);
    }
  };
  const tool = "flex size-6 items-center justify-center rounded text-ink/70 hover:bg-black/5 pointer-coarse:size-10";

  return (
    <div className={`flex min-h-0 flex-col gap-1 ${className}`} onBlur={() => void store.flush(id)}>
      <input
        value={title}
        maxLength={200}
        onChange={(e) => store.editText(id, { title: e.target.value })}
        placeholder="Title (optional)"
        aria-label="Sticky note title"
        title={title ? undefined : autoTitle || undefined}
        className="w-full min-w-0 shrink-0 border-0 bg-transparent px-1 font-semibold text-ink placeholder:font-normal placeholder:text-ink/45 focus:outline-none pointer-coarse:text-base"
      />
      <textarea
        ref={area}
        value={content}
        maxLength={100_000}
        onChange={(e) => store.editText(id, { content: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder={"Write a note…\n**bold**, $V = IR$, [[link]]"}
        aria-label="Sticky note text"
        className={`min-h-16 w-full flex-1 resize-none rounded border-0 bg-white/50 px-1.5 py-1 leading-relaxed text-ink placeholder:text-ink/45 focus:outline-1 focus:outline-ink/20 pointer-coarse:text-base ${textClassName}`}
      />
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        <button type="button" className={tool} onMouseDown={(e) => e.preventDefault()} onClick={() => apply(toggleChecklistLine(content, area.current!.selectionStart))} aria-label="Checklist item" title="Checklist item">
          <ListChecks className="size-4" aria-hidden />
        </button>
        <button type="button" className={tool} onMouseDown={(e) => e.preventDefault()} onClick={insertFormula} aria-label="Formula" title="Formula ($…$)">
          <Sigma className="size-4" aria-hidden />
        </button>
        <StickyStatusLine entry={entry} className="ml-auto" />
      </div>
      {entry.phase === "error" && entry.error && <p className="shrink-0 text-[11px] leading-4 text-danger">{entry.error}</p>}
      <StickyConflict entry={entry} />
    </div>
  );
}

const STEP = 0.03;

/** Moving and resizing without dragging. */
export function PositionPad({ entry, onPlace }: { entry: StickyEntry; onPlace?: () => void }) {
  const { store, pageSize, setUi } = useSticky();
  const { id, rect, page } = entry.local;
  const size = pageSize(page);
  const box = shownBox(rect, size);
  const move = (dx: number, dy: number) => store.place(id, { rect: movedRect(rect, { left: box.left + dx * size.width, top: box.top + dy * size.height }, size) });
  const scale = (f: number) => store.place(id, { rect: resizedRect(rect, { width: box.width * f, height: box.height * f }, size) });
  const buttons = [
    { label: "Move left", icon: ArrowLeft, run: () => move(-STEP, 0) },
    { label: "Move up", icon: ArrowUp, run: () => move(0, -STEP) },
    { label: "Move down", icon: ArrowDown, run: () => move(0, STEP) },
    { label: "Move right", icon: ArrowRight, run: () => move(STEP, 0) },
    { label: "Smaller", icon: Minus, run: () => scale(1 / 1.15) },
    { label: "Larger", icon: Plus, run: () => scale(1.15) },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Position and size">
      {buttons.map((b) => (
        <button key={b.label} type="button" onClick={b.run} aria-label={b.label} title={b.label} className="flex size-8 items-center justify-center rounded border border-line bg-white text-ink hover:bg-canvas pointer-coarse:size-11">
          <b.icon className="size-4" aria-hidden />
        </button>
      ))}
      <button
        type="button"
        className="inline-flex h-8 items-center gap-1.5 rounded border border-line bg-white px-2 text-xs text-ink hover:bg-canvas pointer-coarse:h-11 pointer-coarse:text-sm"
        onClick={() => {
          setUi({ active: id, placing: id, editing: null });
          onPlace?.();
        }}
      >
        <MousePointerClick className="size-4" aria-hidden /> Pick a new place
      </button>
    </div>
  );
}

/** What can be done with a note besides writing in it. */
export function StickyActions({ entry, onAction }: { entry: StickyEntry; onAction?: () => void }) {
  const { askDelete, connect, detach } = useSticky();
  const { id, noteId } = entry.local;
  const stored = Boolean(entry.base);
  const row = "flex min-h-9 w-full items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1.5 text-left text-sm hover:bg-canvas disabled:opacity-50 pointer-coarse:min-h-11";
  const act = (fn: (id: string) => void) => () => {
    onAction?.();
    fn(id);
  };
  return (
    <div className="flex flex-col text-ink">
      <button type="button" className={row} disabled={!stored} onClick={act(connect)}>
        <Link2 className="size-4 text-muted" aria-hidden /> Connect to…
      </button>
      {stored && (
        <Link href={`/notes/${noteId}`} className={row}>
          <NotebookPen className="size-4 text-muted" aria-hidden /> Open in My Notes
        </Link>
      )}
      <button type="button" className={row} disabled={!stored} onClick={act(detach)} title="Takes the note off the page and keeps it in My Notes">
        <StickyNote className="size-4 text-muted" aria-hidden /> Make a standalone note
      </button>
      <button type="button" className={`${row} text-danger`} onClick={act(askDelete)}>
        <Trash2 className="size-4" aria-hidden /> Delete…
      </button>
    </div>
  );
}
