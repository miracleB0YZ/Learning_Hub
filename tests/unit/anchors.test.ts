import assert from "node:assert/strict";
import { test } from "node:test";
import { createAnchor, normalizeRects, rectFromPoints, resolveAnchor } from "../../lib/reader/anchors.ts";

const text = "Ohm's law: V = IR. The current I is proportional to V. Ohm's law holds for resistors.";

test("anchor round-trips at the same offsets", () => {
  const start = text.lastIndexOf("Ohm's law");
  const a = createAnchor(text, start, start + 9);
  assert.deepEqual(resolveAnchor(text, a), { start, end: start + 9 });
});

test("anchor uses context to pick the right occurrence when offsets shift", () => {
  const start = text.lastIndexOf("Ohm's law");
  const a = createAnchor(text, start, start + 9);
  const shifted = "Chapter 2. " + text;
  assert.deepEqual(resolveAnchor(shifted, a), { start: start + 11, end: start + 20 });
});

test("anchors work with Thai and Japanese text", () => {
  const t = "กฎของโอห์ม คือ V = IR และ オームの法則";
  const s = t.indexOf("オーム");
  const a = createAnchor(t, s, s + 3);
  assert.equal(a.exact, "オーム");
  assert.deepEqual(resolveAnchor("前置き " + t, a), { start: s + 4, end: s + 7 });
});

test("missing text resolves to null", () => {
  const a = createAnchor(text, 0, 5);
  assert.equal(resolveAnchor("completely different", a), null);
});

test("rects become zoom-independent fractions and same-line pieces merge", () => {
  const page = { left: 100, top: 50, width: 800, height: 1000 };
  const r = normalizeRects(
    [
      { left: 180, top: 150, width: 200, height: 20 },
      { left: 380, top: 150, width: 100, height: 20 },
      { left: 180, top: 180, width: 50, height: 20 },
    ],
    page,
  );
  assert.equal(r.length, 2);
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6]));
  assert.deepEqual(round({ ...r[0] }), { x: 0.1, y: 0.1, w: 0.375, h: 0.02 });
  // The same selection at 2x zoom normalises to the same values.
  const r2 = normalizeRects([{ left: 260, top: 250, width: 400, height: 40 }], { left: 100, top: 50, width: 1600, height: 2000 });
  assert.deepEqual(round({ ...r2[0] }), { x: 0.1, y: 0.1, w: 0.25, h: 0.02 });
});

test("area rectangles are clamped to the page", () => {
  assert.deepEqual(rectFromPoints({ x: 0.8, y: 0.9 }, { x: 1.2, y: 0.5 }), { x: 0.8, y: 0.5, w: 0.19999999999999996, h: 0.4 });
});
