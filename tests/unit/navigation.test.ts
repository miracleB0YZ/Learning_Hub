import assert from "node:assert/strict";
import { test } from "node:test";
import { AREA_NAV, isActive, MAIN_NAV, navTarget, TOOLS_NAV } from "../../lib/navigation.ts";

const hrefs = (items: readonly { href: string }[]) => items.map((i) => i.href);

test("main items are the five learning destinations; review and progress are Study Tools", () => {
  assert.deepEqual(MAIN_NAV.map((i) => i.label), ["Dashboard", "My Library", "Study Reader", "My Notes", "Knowledge Workspace"]);
  assert.deepEqual(TOOLS_NAV.map((i) => i.label), ["Review Center", "Learning Progress"]);
  assert.equal(MAIN_NAV.filter((i) => i.mobilePrimary).length, 4, "the phone bar has room for four items and More");
});

test("no route was dropped or changed", () => {
  assert.deepEqual(hrefs([...MAIN_NAV, ...AREA_NAV, ...TOOLS_NAV]).sort(), ["/", "/knowledge", "/learn/engineering", "/learn/languages", "/library", "/notes", "/progress", "/reader", "/review"]);
});

test("pages below an item keep it highlighted", () => {
  assert.equal(isActive("/review/decks/d1", "/review"), true);
  assert.equal(isActive("/reader/d1", "/reader"), true);
  assert.equal(isActive("/reviews", "/review"), false);
  assert.equal(isActive("/library", "/"), false);
});

test("Study Reader returns to the open book; nothing else changes", () => {
  assert.equal(navTarget("/reader", "d1"), "/reader/d1");
  assert.equal(navTarget("/reader", null), "/reader");
  assert.equal(navTarget("/library", "d1"), "/library");
});
