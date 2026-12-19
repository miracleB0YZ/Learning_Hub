import assert from "node:assert/strict";
import { test } from "node:test";
import { exitPlan, isValidOrigin, originOnOpen, readerDocumentId } from "../../lib/reader/origin.ts";

const open = (p: Partial<Parameters<typeof originOnOpen>[0]>) => originOnOpen({ previous: null, viaHistory: false, loadType: "navigate", stored: null, ...p });

test("remembers the page whose link opened the book", () => {
  assert.equal(open({ previous: "/library" }), "/library");
  assert.equal(open({ previous: "/library/d1" }), "/library/d1");
  assert.equal(open({ previous: "/search?q=ohm", stored: "/library" }), "/search?q=ohm");
});

test("a new visit from My Library replaces an older visit from the detail page", () => {
  assert.equal(open({ previous: "/library", stored: "/library/d1" }), "/library");
});

test("refresh and browser Back/Forward keep the origin; a direct visit clears it", () => {
  assert.equal(open({ loadType: "reload", stored: "/library/d1" }), "/library/d1");
  assert.equal(open({ loadType: "back_forward", stored: "/library" }), "/library");
  assert.equal(open({ previous: "/notes/new", viaHistory: true, stored: "/library" }), "/library");
  assert.equal(open({ loadType: "navigate", stored: "/library/d1" }), null);
});

test("moving within the reader keeps the origin", () => {
  assert.equal(open({ previous: "/reader/d1?page=2", stored: "/library" }), "/library");
});

test("only in-app, non-reader pages are valid origins", () => {
  for (const ok of ["/", "/library", "/reader", "/notes/n1?x=1"]) assert.equal(isValidOrigin(ok), true, ok);
  for (const bad of [null, "", "library", "//evil.test", "/\\evil.test", "https://evil.test", "/reader/d1"]) assert.equal(isValidOrigin(bad), false, String(bad));
  assert.equal(readerDocumentId("/reader/d1?page=3"), "d1");
  assert.equal(readerDocumentId("/reader"), null);
});

test("exit goes back only when the previous entry is the origin, and falls back to My Library", () => {
  assert.deepEqual(exitPlan("/library/d1", "/library/d1"), { url: "/library/d1", method: "back" });
  assert.deepEqual(exitPlan("/library", "/library/d1"), { url: "/library", method: "replace" });
  assert.deepEqual(exitPlan("/library", null), { url: "/library", method: "replace" });
  // No remembered origin: never the edit page, even if it is the previous entry.
  assert.deepEqual(exitPlan(null, "/library/d1"), { url: "/library", method: "replace" });
  assert.deepEqual(exitPlan("https://evil.test", null), { url: "/library", method: "replace" });
});

test("returning to an open book from the menu keeps where it was opened from", () => {
  assert.equal(open({ previous: "/notes", resumed: true, stored: "/library" }), "/library");
  // From the book's edit page: Exit must not lead back to it.
  assert.equal(open({ previous: "/library/d1", resumed: true, stored: "/library" }), "/library");
  assert.equal(open({ previous: "/library/d1", resumed: true }), null);
});
