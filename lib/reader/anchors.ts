/**
 * Text anchors and page-relative geometry for annotations.
 *
 * A highlight stores the selected text plus some text before and after it
 * and its character offsets in the page's text, together with rectangles as
 * fractions of the page box. Fractions don't change with zoom or screen
 * size, and the text quote lets a highlight be found again if offsets shift.
 */

export interface TextAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  start: number;
  end: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CONTEXT = 32;

export function createAnchor(pageText: string, start: number, end: number): TextAnchor {
  if (start < 0 || end > pageText.length || start >= end) throw new Error("Invalid selection range");
  return {
    exact: pageText.slice(start, end),
    prefix: pageText.slice(Math.max(0, start - CONTEXT), start),
    suffix: pageText.slice(end, end + CONTEXT),
    start,
    end,
  };
}

/**
 * Finds the anchor in (possibly re-extracted) page text. Prefers the stored
 * offsets, then the occurrence whose surrounding text matches best.
 */
export function resolveAnchor(pageText: string, a: TextAnchor): { start: number; end: number } | null {
  if (pageText.slice(a.start, a.end) === a.exact) return { start: a.start, end: a.end };
  let best: { start: number; score: number } | null = null;
  for (let i = pageText.indexOf(a.exact); i !== -1; i = pageText.indexOf(a.exact, i + 1)) {
    const before = pageText.slice(Math.max(0, i - a.prefix.length), i);
    const after = pageText.slice(i + a.exact.length, i + a.exact.length + a.suffix.length);
    const score = commonSuffix(before, a.prefix) + commonPrefix(after, a.suffix) - Math.abs(i - a.start) / 1e6;
    if (!best || score > best.score) best = { start: i, score };
  }
  return best ? { start: best.start, end: best.start + a.exact.length } : null;
}

/** Converts client rectangles to fractions of the page element's box. */
export function normalizeRects(
  rects: readonly { left: number; top: number; width: number; height: number }[],
  page: { left: number; top: number; width: number; height: number },
): NormalizedRect[] {
  if (page.width <= 0 || page.height <= 0) return [];
  return mergeLines(
    rects
      .filter((r) => r.width > 0.5 && r.height > 0.5)
      .map((r) => ({
        x: clamp01((r.left - page.left) / page.width),
        y: clamp01((r.top - page.top) / page.height),
        w: clamp01(r.width / page.width),
        h: clamp01(r.height / page.height),
      })),
  );
}

/** Merges overlapping rectangles on the same line to avoid double tinting. */
export function mergeLines(rects: NormalizedRect[]): NormalizedRect[] {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: NormalizedRect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    const sameLine = last && Math.abs(last.y - r.y) < Math.min(last.h, r.h) * 0.5;
    if (sameLine && r.x <= last.x + last.w + 0.002) {
      const right = Math.max(last.x + last.w, r.x + r.w);
      const top = Math.min(last.y, r.y);
      const bottom = Math.max(last.y + last.h, r.y + r.h);
      last.x = Math.min(last.x, r.x);
      last.w = right - last.x;
      last.y = top;
      last.h = bottom - top;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

/** Rectangle from two points, normalised, for area annotations. */
export function rectFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): NormalizedRect {
  const x = clamp01(Math.min(a.x, b.x));
  const y = clamp01(Math.min(a.y, b.y));
  return { x, y, w: clamp01(Math.max(a.x, b.x)) - x, h: clamp01(Math.max(a.y, b.y)) - y };
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n));
}
function commonSuffix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function commonPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
