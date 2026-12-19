/**
 * Sticky note geometry and text helpers. A note's place is stored as fractions
 * of the page as it is displayed (the PDF's own rotation already applied), so
 * it doesn't depend on zoom, window size or device. Pixels exist only here,
 * between reading the stored fractions and drawing.
 */
import type { NormalizedRect } from "./anchors.ts";

export type StickyColor = "yellow" | "pink" | "blue" | "green" | "purple";

export const STICKY_COLORS: readonly { id: StickyColor; label: string; paper: string; edge: string; pin: string }[] = [
  { id: "yellow", label: "Yellow", paper: "#fef9c3", edge: "#f3e08a", pin: "#facc15" },
  { id: "pink", label: "Pink", paper: "#fce7f3", edge: "#f5bfdb", pin: "#f472b6" },
  { id: "blue", label: "Blue", paper: "#e0edff", edge: "#b5d1fa", pin: "#60a5fa" },
  { id: "green", label: "Green", paper: "#dcfce7", edge: "#a9e8bf", pin: "#4ade80" },
  { id: "purple", label: "Purple", paper: "#ede9fe", edge: "#cfc5fb", pin: "#a78bfa" },
];

export const stickyColor = (id: StickyColor) => STICKY_COLORS.find((c) => c.id === id) ?? STICKY_COLORS[0];

export interface PageSize {
  width: number;
  height: number;
}
export interface PixelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Smallest size a card is drawn at. On a narrow page the card is shown larger than stored; the stored size is kept. */
export const CARD_MIN = { width: 176, height: 112 };
export const CARD_MIN_EDITING = { width: 240, height: 210 };
export const PIN_SIZE = { width: 28, height: 28 };

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(lo, n), Math.max(lo, hi));
const round = (n: number) => Math.round(n * 1e5) / 1e5;

/** Where a note is drawn on a page of this size. Always inside the page. */
export function shownBox(rect: NormalizedRect, page: PageSize, min = CARD_MIN): PixelBox {
  const width = Math.min(page.width, Math.max(min.width, rect.w * page.width));
  const height = Math.min(page.height, Math.max(min.height, rect.h * page.height));
  return { left: clamp(rect.x * page.width, 0, page.width - width), top: clamp(rect.y * page.height, 0, page.height - height), width, height };
}

/** A new top-left corner, in pixels. The size is left alone. */
export function movedRect(rect: NormalizedRect, to: { left: number; top: number }, page: PageSize, min = CARD_MIN): NormalizedRect {
  const box = shownBox(rect, page, min);
  return {
    ...rect,
    x: round(clamp(clamp(to.left, 0, page.width - box.width) / page.width, 0, 1 - rect.w)),
    y: round(clamp(clamp(to.top, 0, page.height - box.height) / page.height, 0, 1 - rect.h)),
  };
}

/** A new size, in pixels, from a note's corner. Stays inside the page. */
export function resizedRect(rect: NormalizedRect, to: { width: number; height: number }, page: PageSize, min = CARD_MIN): NormalizedRect {
  const box = shownBox(rect, page, min);
  const x = round(box.left / page.width);
  const y = round(box.top / page.height);
  return {
    x,
    y,
    w: round(Math.min(Math.max(min.width, to.width) / page.width, 1 - x)),
    h: round(Math.min(Math.max(min.height, to.height) / page.height, 1 - y)),
  };
}

/** A place for a new note: the middle of the visible part of the page, stepped aside from notes already there. */
export function newRect(visible: PixelBox, page: PageSize, taken: readonly NormalizedRect[]): NormalizedRect {
  // Upper limits keep a note made on a phone from covering the page on a computer.
  const w = round(clamp(240 / page.width, 0.2, 0.32));
  const h = round(clamp(180 / page.height, 0.1, 0.17));
  let rect = movedRect(
    { x: 0, y: 0, w, h },
    { left: visible.left + (visible.width - w * page.width) / 2, top: visible.top + (visible.height - h * page.height) / 2 },
    page,
  );
  for (let i = 0; i < 12 && taken.some((t) => Math.abs(t.x - rect.x) < 0.015 && Math.abs(t.y - rect.y) < 0.015); i++) {
    const next = movedRect(rect, { left: rect.x * page.width + 24, top: rect.y * page.height + 24 }, page);
    if (next.x === rect.x && next.y === rect.y) break;
    rect = next;
  }
  return rect;
}

// --- Text -------------------------------------------------------------------

const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** Ticks or unticks the checklist item on a line (counted from 1). */
export function toggleTask(content: string, line: number): string {
  const lines = content.split("\n");
  const m = lines[line - 1]?.match(TASK);
  if (!m) return content;
  lines[line - 1] = m[1] + (m[2] === " " ? "x" : " ") + m[3] + lines[line - 1].slice(m[0].length);
  return lines.join("\n");
}

export interface TextEdit {
  text: string;
  cursor: number;
}

/** Makes the line at the cursor a checklist item, or a plain line again. */
export function toggleChecklistLine(text: string, cursor: number): TextEdit {
  const start = text.lastIndexOf("\n", cursor - 1) + 1;
  const line = text.slice(start);
  const existing = line.match(/^[-*+] \[[ xX]\] /)?.[0];
  if (existing) return { text: text.slice(0, start) + line.slice(existing.length), cursor: Math.max(start, cursor - existing.length) };
  const bullet = line.match(/^[-*+] /)?.[0] ?? "";
  return { text: `${text.slice(0, start)}- [ ] ${line.slice(bullet.length)}`, cursor: Math.max(start, cursor - bullet.length) + 6 };
}

/** What Enter does inside a list: starts the next item, or ends the list on an empty one. Null means a normal Enter. */
export function continueList(text: string, cursor: number): TextEdit | null {
  const start = text.lastIndexOf("\n", cursor - 1) + 1;
  const m = text.slice(start, cursor).match(/^(\s*[-*+] )(\[[ xX]\] )?(.*)$/);
  if (!m) return null;
  if (!m[3].trim()) return { text: text.slice(0, start) + text.slice(cursor), cursor: start };
  const marker = `\n${m[1]}${m[2] ? "[ ] " : ""}`;
  return { text: text.slice(0, cursor) + marker + text.slice(cursor), cursor: cursor + marker.length };
}

/** One line of readable text for lists. */
export function plainPreview(content: string, max = 160): string {
  const s = content
    .replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s*/gm, (_, c: string) => (c === " " ? "☐ " : "☑ "))
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, t: string, a?: string) => a ?? t)
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...s].length > max ? `${[...s].slice(0, max).join("")}…` : s;
}
