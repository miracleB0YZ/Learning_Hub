import assert from "node:assert/strict";
import { test } from "node:test";
import { isNewerElsewhere, locate, nextZoom, pageWidth, scrollTopFor } from "../../lib/reader/position.ts";
import { markMatches, searchPages } from "../../lib/reader/text-search.ts";

const pages = [0, 1, 2, 3].map((i) => ({ top: i * 1010, height: 1000 }));

test("locate finds the page on the reading line and the offset into it", () => {
  assert.deepEqual(locate(pages, 0, 900), { page: 1, offset: 0.3 });
  assert.deepEqual(locate(pages, 1010 + 200, 900), { page: 2, offset: 0.5 });
  assert.equal(locate(pages, 99999, 900).page, 4);
  assert.deepEqual(locate([], 0, 900), { page: 1, offset: 0 });
});

test("scrollTopFor is the inverse of locate", () => {
  const top = scrollTopFor(pages[2], 0.25, 900);
  assert.deepEqual(locate(pages, top, 900), { page: 3, offset: 0.25 });
});

test("a newer position from another device is offered, older or same-device ones are not", () => {
  const mine = { deviceId: "a", lastSavedAt: new Date("2026-12-18T10:00:00Z"), page: 5 };
  assert.equal(isNewerElsewhere({ page: 40, device_id: "b", client_updated_at: "2026-12-18T11:00:00Z" }, mine), true);
  assert.equal(isNewerElsewhere({ page: 40, device_id: "b", client_updated_at: "2026-12-18T09:00:00Z" }, mine), false);
  assert.equal(isNewerElsewhere({ page: 40, device_id: "a", client_updated_at: "2026-12-18T11:00:00Z" }, mine), false);
  assert.equal(isNewerElsewhere({ page: 5, device_id: "b", client_updated_at: "2026-12-18T11:00:00Z" }, mine), false);
  assert.equal(isNewerElsewhere(null, mine), false);
});

test("page width follows the fit mode", () => {
  const natural = { width: 816, height: 1056 };
  assert.equal(pageWidth("width", 1, natural, { width: 1032, height: 800 }), 1000);
  assert.equal(pageWidth("page", 1, natural, { width: 1032, height: 800 }), Math.round((768 * 816) / 1056));
  assert.equal(pageWidth("custom", 1.5, natural, { width: 300, height: 300 }), 1224);
  assert.equal(nextZoom(1, 1), 1.1);
  assert.equal(nextZoom(1, -1), 0.9);
});

test("search is case-insensitive, whitespace-tolerant and multilingual", () => {
  const map = new Map([
    [1, "Ohm's law:  V = I R. ohm"],
    [2, "กฎของโอห์ม และ 電圧 と 電流"],
    [3, "电压和电流"],
  ]);
  assert.equal(searchPages(map, "OHM").length, 2);
  assert.equal(searchPages(map, "law: v").length, 1);
  assert.equal(searchPages(map, "โอห์ม")[0].page, 2);
  assert.equal(searchPages(map, "電流")[0].page, 2);
  assert.equal(searchPages(map, "电流")[0].page, 3);
  assert.deepEqual(searchPages(map, "   "), []);
});

test("markMatches escapes HTML and marks every match", () => {
  assert.equal(markMatches("a<b> A", "a"), '<mark class="reader-hit">a</mark>&lt;b&gt; <mark class="reader-hit">A</mark>');
  assert.equal(markMatches("<x>", ""), "&lt;x&gt;");
});
