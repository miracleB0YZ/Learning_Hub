import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CARD_MIN, continueList, movedRect, newRect, plainPreview, resizedRect, shownBox, toggleChecklistLine, toggleTask } from "../../lib/reader/sticky.ts";

const rect = { x: 0.5, y: 0.25, w: 0.3, h: 0.2 };
const desktop = { width: 1000, height: 1400 };

describe("place on the page", () => {
  test("the stored fractions give the same spot at every zoom and window size", () => {
    for (const width of [700, 1000, 1600, 3200]) {
      const page = { width, height: width * 1.4 };
      const b = shownBox(rect, page);
      assert.ok(Math.abs(b.left / page.width - rect.x) < 1e-9 && Math.abs(b.top / page.height - rect.y) < 1e-9);
      assert.ok(Math.abs(b.width / page.width - rect.w) < 1e-9 && Math.abs(b.height / page.height - rect.h) < 1e-9);
    }
  });

  test("on a narrow page the card is drawn readable and inside the page", () => {
    const phone = { width: 340, height: 480 };
    const b = shownBox({ x: 0.9, y: 0.95, w: 0.1, h: 0.05 }, phone);
    assert.equal(b.width, CARD_MIN.width);
    assert.ok(b.left + b.width <= phone.width && b.top + b.height <= phone.height);
  });

  test("moving on a phone keeps the size that was set on a computer", () => {
    const phone = { width: 340, height: 480 };
    const moved = movedRect({ x: 0.1, y: 0.1, w: 0.2, h: 0.1 }, { left: 100, top: 200 }, phone);
    assert.deepEqual([moved.w, moved.h], [0.2, 0.1]);
    assert.ok(Math.abs(moved.x * phone.width - 100) < 0.01 && Math.abs(moved.y * phone.height - 200) < 0.01);
  });

  test("a note can't leave its page", () => {
    for (const to of [{ left: -500, top: -500 }, { left: 9999, top: 9999 }]) {
      const r = movedRect(rect, to, desktop);
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1.00001 && r.y + r.h <= 1.00001);
    }
    const big = resizedRect(rect, { width: 9999, height: 9999 }, desktop);
    assert.ok(big.x + big.w <= 1.00001 && big.y + big.h <= 1.00001);
    const small = resizedRect(rect, { width: 1, height: 1 }, desktop);
    assert.equal(Math.round(small.w * desktop.width), CARD_MIN.width);
  });

  test("a new note is centred in the visible part, and the next one is not on top of it", () => {
    const visible = { left: 0, top: 700, width: 1000, height: 600 };
    const a = newRect(visible, desktop, []);
    assert.ok(Math.abs((a.x + a.w / 2) * 1000 - 500) < 1 && Math.abs((a.y + a.h / 2) * 1400 - 1000) < 1);
    const b = newRect(visible, desktop, [a]);
    assert.ok(b.x > a.x && b.y > a.y);
  });
});

describe("text", () => {
  test("ticking a checklist item changes only that line", () => {
    const md = "ทบทวน\n- [ ] 復習する\n  - [x] 练习";
    assert.equal(toggleTask(md, 2), "ทบทวน\n- [x] 復習する\n  - [x] 练习");
    assert.equal(toggleTask(md, 3), "ทบทวน\n- [ ] 復習する\n  - [ ] 练习");
    assert.equal(toggleTask(md, 1), md);
    assert.equal(toggleTask(md, 99), md);
  });

  test("the checklist button adds and removes the box and keeps the cursor in place", () => {
    assert.deepEqual(toggleChecklistLine("a\nbc", 4), { text: "a\n- [ ] bc", cursor: 10 });
    assert.deepEqual(toggleChecklistLine("a\n- [ ] bc", 10), { text: "a\nbc", cursor: 4 });
    assert.deepEqual(toggleChecklistLine("- x", 3), { text: "- [ ] x", cursor: 7 });
    assert.deepEqual(toggleChecklistLine("", 0), { text: "- [ ] ", cursor: 6 });
  });

  test("Enter continues a list and an empty item ends it", () => {
    assert.deepEqual(continueList("- [x] done", 10), { text: "- [x] done\n- [ ] ", cursor: 17 });
    assert.deepEqual(continueList("- a", 3), { text: "- a\n- ", cursor: 6 });
    assert.deepEqual(continueList("- a\n- [ ] ", 10), { text: "- a\n", cursor: 4 });
    assert.equal(continueList("plain", 5), null);
  });

  test("the list preview is readable text", () => {
    assert.equal(plainPreview("# Ohm\n- [ ] read [[Note|this]]\n- [x] **done**"), "Ohm ☐ read this ☑ done");
    assert.equal(plainPreview("ก".repeat(200), 10), `${"ก".repeat(10)}…`);
  });
});
