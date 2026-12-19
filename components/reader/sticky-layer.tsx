"use client";

import { Check, Ellipsis, GripHorizontal, Minus, Pencil, StickyNote } from "lucide-react";
import { memo, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { MarkdownView } from "@/components/notes/markdown-view";
import { Menu } from "@/components/ui/menu";
import { CARD_MIN, CARD_MIN_EDITING, movedRect, type PageSize, PIN_SIZE, plainPreview, resizedRect, shownBox, stickyColor, toggleTask } from "@/lib/reader/sticky";
import { type StickyEntry, statusOf } from "@/lib/reader/sticky-store";
import { usePageStickies, useSticky } from "./sticky-context";
import { PositionPad, StickyActions, StickyColors, StickyConflict, StickyEditor, StickyStatusLine } from "./sticky-editor";

interface Drag {
  dx: number;
  dy: number;
}

/**
 * Pointer dragging that counts only once the pointer has really moved. Touch
 * can be left out, so swiping over a pin scrolls the page.
 */
function useDrag(onEnd: (d: Drag) => void, touch = true) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const start = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  const stop = () => {
    start.current = null;
    setDrag(null);
  };
  return {
    drag,
    /** True during the click that the browser sends at the end of a drag. */
    endedDrag: () => justDragged.current,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        justDragged.current = false;
        if (e.button !== 0 || (!touch && e.pointerType === "touch")) return;
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        const d = { dx: e.clientX - s.x, dy: e.clientY - s.y };
        if (!s.moved && Math.hypot(d.dx, d.dy) < 4) return;
        s.moved = true;
        setDrag(d);
      },
      onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        justDragged.current = s.moved;
        if (s.moved) onEnd({ dx: e.clientX - s.x, dy: e.clientY - s.y });
        stop();
      },
      onPointerCancel: stop,
    },
  };
}

/**
 * The sticky notes of one page. The layer lets every click through to the
 * PDF; only the notes react. While an area is being marked (`passive`) or text
 * is being selected on the page, the notes let the pointer through too.
 */
export const StickyLayer = memo(function StickyLayer({ page, width, height, passive }: { page: number; width: number; height: number; passive: boolean }) {
  const { store, ui, hidden, setUi } = useSticky();
  const entries = usePageStickies(store, page);
  const shown = hidden ? entries.filter((e) => e.local.id === ui.active) : entries;
  const size = { width, height };
  const placing = ui.placing ? entries.find((e) => e.local.id === ui.placing) : undefined;
  const onTop = entries.some((e) => e.local.id === ui.active);

  return (
    <div className={`pointer-events-none absolute inset-0 ${onTop ? "z-[8]" : "z-[7]"}`}>
      {shown.map((e) => {
        const Shape = e.local.collapsed && ui.editing !== e.local.id ? Pin : Card;
        return <Shape key={e.local.id} entry={e} size={size} passive={passive || Boolean(placing)} />;
      })}
      {placing && (
        <div
          className="pointer-events-auto absolute inset-0 z-[2] cursor-crosshair bg-blue/5 outline-2 outline-dashed outline-blue"
          data-sticky="placing"
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            store.place(placing.local.id, { rect: movedRect(placing.local.rect, { left: e.clientX - r.left, top: e.clientY - r.top }, size) });
            setUi({ placing: null });
          }}
        />
      )}
    </div>
  );
});

interface ShapeProps {
  entry: StickyEntry;
  size: PageSize;
  passive: boolean;
}

function Pin({ entry, size, passive }: ShapeProps) {
  const { store, ui, setUi } = useSticky();
  const { id, rect, color, title, content, page } = entry.local;
  const box = shownBox({ ...rect, w: 0, h: 0 }, size, PIN_SIZE);
  const { drag, endedDrag, handlers } = useDrag((d) => store.place(id, { rect: movedRect(rect, { left: box.left + d.dx, top: box.top + d.dy }, size, PIN_SIZE) }), false);
  const label = title || plainPreview(content, 60) || "Empty note";
  const failed = ["error", "conflict"].includes(statusOf(entry));
  return (
    <button
      type="button"
      data-sticky={id}
      {...handlers}
      onClick={(e) => {
        e.stopPropagation();
        if (endedDrag()) return;
        store.place(id, { collapsed: false });
        setUi({ active: id });
      }}
      aria-label={`Open sticky note on page ${page}: ${label}`}
      title={label}
      className={`absolute flex size-7 items-center justify-center rounded-full rounded-bl-none border border-black/15 text-ink/80 shadow-sm before:absolute before:-inset-2 before:content-[''] ${passive ? "" : "pointer-events-auto"} ${failed ? "ring-2 ring-danger" : ""}`}
      style={{ left: box.left + (drag?.dx ?? 0), top: box.top + (drag?.dy ?? 0), background: stickyColor(color).pin, zIndex: ui.active === id ? 1 : undefined }}
    >
      <StickyNote className="size-3.5" aria-hidden />
    </button>
  );
}

function Card({ entry, size, passive }: ShapeProps) {
  const { store, ui, setUi, sheet, titles } = useSticky();
  const { id, rect, color, title, content, page } = entry.local;
  const editing = ui.editing === id && !sheet;
  const active = ui.active === id;
  const min = editing ? CARD_MIN_EDITING : CARD_MIN;
  const box = shownBox(rect, size, min);
  const moveTo = (d: Drag) => movedRect(rect, { left: box.left + d.dx, top: box.top + d.dy }, size, min);
  const sizeTo = (d: Drag) => resizedRect(rect, { width: box.width + d.dx, height: box.height + d.dy }, size);
  const mover = useDrag((d) => store.place(id, { rect: moveTo(d) }));
  const sizer = useDrag((d) => store.place(id, { rect: sizeTo(d) }));
  const draw = shownBox(mover.drag ? moveTo(mover.drag) : sizer.drag ? sizeTo(sizer.drag) : rect, size, min);
  const c = stickyColor(color);
  const status = statusOf(entry);

  const edit = () => setUi({ active: id, editing: id });
  const finish = () => {
    setUi({ editing: null });
    void store.flush(id);
  };
  const iconButton = "flex size-6 shrink-0 items-center justify-center rounded text-ink/65 hover:bg-black/5 hover:text-ink pointer-coarse:size-8";

  return (
    <section
      data-sticky={id}
      aria-label={`Sticky note on page ${page}${title ? `: ${title}` : ""}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={() => !active && setUi({ active: id })}
      className={`absolute flex flex-col rounded-[6px] border text-ink ${active ? "shadow-[0_3px_10px_rgb(16_24_40/0.18)]" : "shadow-[0_1px_3px_rgb(16_24_40/0.16)]"} ${passive ? "opacity-60" : "pointer-events-auto"}`}
      style={{
        ...draw,
        background: c.paper,
        borderColor: active ? c.pin : c.edge,
        zIndex: active ? 1 : undefined,
        fontSize: Math.min(20, Math.max(12.5, (13 * size.width) / 800)),
      }}
    >
      <header
        {...mover.handlers}
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest("[data-no-drag]")) mover.handlers.onPointerDown(e);
        }}
        className={`flex shrink-0 touch-none select-none items-center gap-0.5 px-1 py-0.5 ${mover.drag ? "cursor-grabbing" : "cursor-grab"}`}
      >
        <button
          type="button"
          className="flex h-6 shrink-0 cursor-[inherit] items-center rounded px-0.5 text-ink/40"
          aria-label="Move sticky note. Arrow keys move it, Shift with arrow keys resizes it."
          title="Drag to move"
          onKeyDown={(e) => {
            const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!d) return;
            e.preventDefault();
            e.stopPropagation();
            store.place(id, { rect: e.shiftKey ? sizeTo({ dx: d[0] * 16, dy: d[1] * 16 }) : moveTo({ dx: d[0] * 0.01 * size.width, dy: d[1] * 0.01 * size.height }) });
          }}
        >
          <GripHorizontal className="size-3.5" aria-hidden />
        </button>
        <span className="min-w-0 flex-1 truncate text-[0.95em] font-semibold">{editing ? "" : title}</span>
        <span data-no-drag className="flex cursor-default items-center">
          {editing ? (
            <button type="button" className={iconButton} onClick={finish} aria-label="Done editing" title="Done (Esc)">
              <Check className="size-4" aria-hidden />
            </button>
          ) : (
            <button type="button" className={iconButton} onClick={edit} aria-label="Edit sticky note" title="Edit">
              <Pencil className="size-3.5" aria-hidden />
            </button>
          )}
          <button
            type="button"
            className={iconButton}
            onClick={() => {
              store.place(id, { collapsed: true });
              setUi({ active: null, editing: null });
            }}
            aria-label="Minimize sticky note"
            title="Minimize"
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <Menu label="More actions" trigger={<Ellipsis className="size-4" aria-hidden />} triggerClassName={iconButton} align={draw.left + draw.width < 250 ? "start" : "end"} className="w-60">
            {(close) => <CardMenu entry={entry} close={close} />}
          </Menu>
        </span>
      </header>

      {editing ? (
        <StickyEditor entry={entry} focus onDone={finish} className="flex-1 overflow-y-auto px-1.5 pb-1.5" />
      ) : (
        <>
          <div className="sticky-prose min-h-0 flex-1 cursor-text select-text overflow-y-auto px-2 pb-1.5 [scrollbar-width:thin]" onDoubleClick={edit}>
            {content.trim() ? (
              <MarkdownView content={content} titles={titles} onToggleTask={(line) => store.editText(id, { content: toggleTask(content, line) })} />
            ) : (
              <button type="button" className="text-ink/50" onClick={edit}>
                Write a note…
              </button>
            )}
          </div>
          {status !== "saved" && (
            <div className="shrink-0 px-2 pb-1">
              <StickyStatusLine entry={entry} />
              {entry.phase === "error" && entry.error && <p className="line-clamp-2 text-[11px] leading-4 text-danger">{entry.error}</p>}
              <StickyConflict entry={entry} />
            </div>
          )}
        </>
      )}

      <div {...sizer.handlers} data-sticky-resize className="absolute -bottom-1 -right-1 size-4 cursor-nwse-resize touch-none pointer-coarse:size-7" title="Drag to resize" aria-hidden>
        <span className="absolute bottom-1.5 right-1.5 size-2 border-b-2 border-r-2 border-ink/30" />
      </div>
    </section>
  );
}

function CardMenu({ entry, close }: { entry: StickyEntry; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Near the bottom of the window the menu would otherwise open out of sight.
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a clean-up function.
    ref.current?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  return (
    <div ref={ref} className="flex flex-col gap-2 p-1">
      <StickyColors entry={entry} />
      <PositionPad entry={entry} onPlace={close} />
      <StickyActions entry={entry} onAction={close} />
    </div>
  );
}
