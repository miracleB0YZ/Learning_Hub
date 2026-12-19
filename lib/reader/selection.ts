"use client";

import { createAnchor, normalizeRects, type NormalizedRect, type TextAnchor } from "./anchors";

export interface PageSelection {
  page: number;
  text: string;
  anchor: TextAnchor;
  rects: NormalizedRect[];
  /** Bounding box of the selection in viewport coordinates, for placing the menu. */
  box: { left: number; top: number; right: number; bottom: number };
}

/** The text of a rendered page's text layer, as the concatenation of its text nodes. */
export function textLayerText(textLayer: Element): string {
  let s = "";
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) s += n.nodeValue ?? "";
  return s;
}

function offsetIn(root: Element, node: Node, offset: number): number {
  if (node.nodeType !== Node.TEXT_NODE) {
    // Selection boundary on an element: count text before its offset-th child.
    const r = document.createRange();
    r.setStart(root, 0);
    r.setEnd(node, offset);
    return r.toString().length;
  }
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) return total + offset;
    total += n.nodeValue?.length ?? 0;
  }
  return total;
}

/**
 * Reads the current text selection if it lies inside one page's text layer.
 * Returns "multi-page" when it spans pages, so the UI can explain why.
 */
export function readSelection(): PageSelection | "multi-page" | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const el = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement);
  const startPage = el(range.startContainer)?.closest<HTMLElement>("[data-reader-page]");
  const endPage = el(range.endContainer)?.closest<HTMLElement>("[data-reader-page]");
  if (!startPage) return null;
  if (startPage !== endPage) return "multi-page";
  const layer = startPage.querySelector(".textLayer");
  if (!layer || !layer.contains(range.startContainer)) return null;

  const pageText = textLayerText(layer);
  const start = offsetIn(layer, range.startContainer, range.startOffset);
  const end = offsetIn(layer, range.endContainer, range.endOffset);
  if (end <= start) return null;
  const text = range.toString().trim();
  if (!text) return null;

  const pageBox = startPage.getBoundingClientRect();
  const clientRects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0 && r.height < pageBox.height / 4);
  const rects = normalizeRects(clientRects, pageBox);
  if (rects.length === 0) return null;
  const b = range.getBoundingClientRect();
  return {
    page: Number(startPage.dataset.readerPage),
    text: text.slice(0, 5000),
    anchor: createAnchor(pageText, start, Math.min(end, pageText.length)),
    rects,
    box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
  };
}
