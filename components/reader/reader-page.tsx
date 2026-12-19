"use client";

import { ImageOff, StickyNote } from "lucide-react";
import { memo, useCallback, useRef, useState } from "react";
import { Page } from "react-pdf";
import type { NormalizedRect } from "@/lib/reader/anchors";
import { rectFromPoints } from "@/lib/reader/anchors";
import { markMatches } from "@/lib/reader/text-search";
import { type Annotation, HIGHLIGHT_COLORS } from "@/lib/services/annotations";
import { StickyLayer } from "./sticky-layer";

const TINT: Record<string, string> = Object.fromEntries(HIGHLIGHT_COLORS.map((c) => [c.id, c.swatch]));

export interface ReaderPageProps {
  page: number;
  width: number;
  aspect: number;
  render: boolean;
  imageOnly: boolean;
  query: string;
  annotations: Annotation[];
  selectedId: string | null;
  areaTool: boolean;
  onSize: (page: number, aspect: number) => void;
  onTextCount: (page: number, chars: number) => void;
  onSelectAnnotation: (a: Annotation) => void;
  onArea: (page: number, rect: NormalizedRect, at: { x: number; y: number }) => void;
}

/**
 * One page of the reader. Pages far from the viewport render only a sized
 * placeholder, which keeps memory low on phones and tablets.
 */
export const ReaderPage = memo(function ReaderPage(props: ReaderPageProps) {
  const { page, width, aspect, render, imageOnly, query, annotations, selectedId, areaTool } = props;
  const height = Math.round(width * aspect);
  const boxRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);

  const point = useCallback((e: { clientX: number; clientY: number }) => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }, []);

  const textRenderer = useCallback((item: { str: string }) => markMatches(item.str, query), [query]);
  const pageNotes = annotations.filter((a) => a.kind === "page_note");
  const drawn = annotations.filter((a) => a.kind !== "page_note");

  return (
    <div
      ref={boxRef}
      data-reader-page={page}
      className="relative mx-auto mb-4 bg-white shadow-[0_1px_3px_rgb(16_24_40/0.12)]"
      style={{ width, height }}
      onClick={(e) => {
        if (areaTool) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        const p = point(e);
        const hit = drawn.find((a) => a.rects.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h));
        if (hit) props.onSelectAnnotation(hit);
      }}
    >
      {render ? (
        <Page
          pageNumber={page}
          width={width}
          devicePixelRatio={typeof window === "undefined" ? 1 : Math.min(2, window.devicePixelRatio || 1)}
          renderTextLayer
          renderAnnotationLayer
          customTextRenderer={query ? textRenderer : undefined}
          onLoadSuccess={(p) => props.onSize(page, p.originalHeight / p.originalWidth)}
          onGetTextSuccess={(tc) => props.onTextCount(page, tc.items.reduce((n, it) => n + ("str" in it ? it.str.trim().length : 0), 0))}
          loading={<PagePlaceholder page={page} />}
          error={<p className="p-6 text-sm text-danger">Page {page} could not be displayed.</p>}
          suspense={false}
        />
      ) : (
        <PagePlaceholder page={page} />
      )}

      {/* Highlight tints: multiply keeps the text readable underneath. */}
      <div className="pointer-events-none absolute inset-0 z-[3] mix-blend-multiply" aria-hidden>
        {drawn.map((a) =>
          a.rects.map((r, i) => (
            <div
              key={`${a.id}-${i}`}
              className={`absolute rounded-[2px] ${a.kind === "area" ? "border-2" : ""} ${selectedId === a.id ? "ring-2 ring-blue" : ""}`}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`,
                background: a.kind === "area" ? `${TINT[a.color]}55` : TINT[a.color],
                borderColor: a.kind === "area" ? TINT[a.color] : undefined,
                opacity: a.kind === "area" ? 1 : 0.55,
              }}
            />
          )),
        )}
      </div>

      {pageNotes.length > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            props.onSelectAnnotation(pageNotes[0]);
          }}
          className="absolute -left-3 top-3 z-[5] flex size-7 items-center justify-center rounded-full bg-blue text-white shadow"
          aria-label={`${pageNotes.length} page note${pageNotes.length > 1 ? "s" : ""} on page ${page}`}
          title="Page note"
        >
          <StickyNote className="size-3.5" aria-hidden />
        </button>
      )}

      {imageOnly && (
        <span
          className="absolute right-2 top-2 z-[5] inline-flex items-center gap-1 rounded-full bg-ink/70 px-2 py-0.5 text-[11px] text-white"
          title="This page is an image. Text selection and search aren't available here; bookmarks, page notes and area highlights work."
        >
          <ImageOff className="size-3" aria-hidden /> Image-only page
        </span>
      )}

      {render && <StickyLayer page={page} width={width} height={height} passive={areaTool} />}

      {areaTool && (
        <div
          className="absolute inset-0 z-[6] cursor-crosshair touch-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = point(e);
            setDraft({ a: p, b: p });
          }}
          onPointerMove={(e) => draft && setDraft({ a: draft.a, b: point(e) })}
          onPointerUp={(e) => {
            if (!draft) return;
            const rect = rectFromPoints(draft.a, point(e));
            setDraft(null);
            if (rect.w > 0.01 && rect.h > 0.01) props.onArea(page, rect, { x: e.clientX, y: e.clientY });
          }}
          onPointerCancel={() => setDraft(null)}
        >
          {draft && (
            <div
              className="absolute border-2 border-dashed border-blue bg-blue/10"
              style={{
                left: `${Math.min(draft.a.x, draft.b.x) * 100}%`,
                top: `${Math.min(draft.a.y, draft.b.y) * 100}%`,
                width: `${Math.abs(draft.b.x - draft.a.x) * 100}%`,
                height: `${Math.abs(draft.b.y - draft.a.y) * 100}%`,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
});

function PagePlaceholder({ page }: { page: number }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center text-sm text-muted/60" aria-hidden>
      {page}
    </div>
  );
}
