/**
 * Pure helpers for the reader's position: which page is in view, how far
 * into it, and whether a position saved by another device should be offered.
 */

export interface PageBox {
  top: number;
  height: number;
}

/**
 * The page under the reading line (a third of the way down the viewport) and
 * the fraction of that page above the line. `pages` must be in order.
 */
export function locate(pages: readonly PageBox[], scrollTop: number, viewportHeight: number): { page: number; offset: number } {
  if (pages.length === 0) return { page: 1, offset: 0 };
  const line = scrollTop + viewportHeight / 3;
  let lo = 0;
  let hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pages[mid].top <= line) lo = mid;
    else hi = mid - 1;
  }
  const p = pages[lo];
  const offset = p.height > 0 ? Math.min(1, Math.max(0, (line - p.top) / p.height)) : 0;
  return { page: lo + 1, offset: round(offset) };
}

/** Scroll position that puts `offset` of `page` on the reading line. */
export function scrollTopFor(box: PageBox, offset: number, viewportHeight: number): number {
  return Math.max(0, box.top + box.height * offset - viewportHeight / 3);
}

/** How far through the book a page is, or null when either number is unknown. */
export function readingPercent(page: number | null | undefined, pageCount: number | null): number | null {
  if (!page || !pageCount) return null;
  return Math.min(100, Math.round((page / pageCount) * 100));
}

export interface SavedPosition {
  page: number;
  device_id: string | null;
  client_updated_at: string;
}

/**
 * True when the stored position came from another device, is newer than
 * anything this tab has saved or opened, and points somewhere else.
 */
export function isNewerElsewhere(stored: SavedPosition | null, mine: { deviceId: string; lastSavedAt: Date | null; page: number }): boolean {
  if (!stored || stored.device_id === mine.deviceId) return false;
  if (stored.page === mine.page) return false;
  const at = Date.parse(stored.client_updated_at);
  return mine.lastSavedAt === null || at > mine.lastSavedAt.getTime();
}

export type FitMode = "width" | "page" | "custom";

/** CSS width for a page given the fit mode. `natural` is the page width in CSS px at 100%. */
export function pageWidth(
  mode: FitMode,
  zoom: number,
  natural: { width: number; height: number },
  viewport: { width: number; height: number },
  gutter = 32,
): number {
  const availW = Math.max(200, viewport.width - gutter);
  const availH = Math.max(200, viewport.height - gutter);
  if (mode === "width") return Math.round(Math.min(availW, natural.width * 2.5));
  if (mode === "page") return Math.round(Math.min(availW, (availH * natural.width) / natural.height));
  return Math.round(natural.width * clampZoom(zoom));
}

export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export function clampZoom(z: number): number {
  return Math.min(4, Math.max(0.25, Number.isFinite(z) ? z : 1));
}

export function nextZoom(current: number, dir: 1 | -1): number {
  const steps = dir > 0 ? ZOOM_STEPS : [...ZOOM_STEPS].reverse();
  return steps.find((s) => (dir > 0 ? s > current + 0.001 : s < current - 0.001)) ?? clampZoom(current);
}

function round(n: number) {
  return Math.round(n * 10000) / 10000;
}
