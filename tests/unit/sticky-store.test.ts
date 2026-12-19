// Autosave, drafts and conflicts of sticky notes, against a fake server.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { type Sticky, type StickyApi, type StickyDraft, type StickyDrafts, statusOf, StickyStore } from "../../lib/reader/sticky-store.ts";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const sticky = (id: string, patch: Partial<Sticky> = {}): Sticky => ({
  id,
  noteId: `n-${id}`,
  page: 24,
  color: "yellow",
  rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
  collapsed: false,
  title: "",
  autoTitle: "",
  content: "",
  updatedAt: "",
  ...patch,
});

class Server implements StickyApi {
  rows = new Map<string, Sticky>();
  version = 0;
  offline = false;
  /** Stores the text, then loses the answer. */
  loseAnswer = false;
  badTitle: string | null = null;
  saves = 0;
  gate: Promise<void> | null = null;

  private async arrive() {
    await this.gate;
    if (this.offline) throw new Error("Can't reach the server.");
  }
  write(id: string, patch: Partial<Sticky>) {
    this.rows.set(id, { ...this.rows.get(id)!, ...patch, updatedAt: `v${++this.version}` });
  }
  async list() {
    await this.arrive();
    return [...this.rows.values()];
  }
  async create(s: Sticky) {
    await this.arrive();
    if (!this.rows.has(s.id)) this.rows.set(s.id, { ...s, title: "", autoTitle: "Book p. 24 sticky note", updatedAt: `v${++this.version}` });
    return this.rows.get(s.id)!;
  }
  async saveText(s: Sticky, base: Sticky) {
    await this.arrive();
    this.saves++;
    const row = this.rows.get(s.id);
    if (!row || row.updatedAt !== base.updatedAt) return { conflict: row ?? null };
    if (this.badTitle && s.title === this.badTitle) throw new Error("Something with this name already exists.");
    this.write(s.id, { title: s.title, content: s.content });
    if (this.loseAnswer) {
      this.loseAnswer = false;
      throw new Error("Can't reach the server.");
    }
    return { saved: this.rows.get(s.id)! };
  }
  async savePlace(id: string, place: object) {
    await this.arrive();
    const row = this.rows.get(id);
    if (row) this.rows.set(id, { ...row, ...place });
    return Boolean(row);
  }
  async remove(s: Sticky) {
    await this.arrive();
    this.rows.delete(s.id);
  }
  detach = (s: Sticky) => this.remove(s);
}

class Drafts implements StickyDrafts {
  map = new Map<string, string>();
  load = () => [...this.map.values()].map((v) => JSON.parse(v) as StickyDraft);
  save = (d: StickyDraft) => void this.map.set(d.local.id, JSON.stringify(d));
  remove = (id: string) => void this.map.delete(id);
}

let server: Server;
let drafts: Drafts;
const open = async () => {
  const s = new StickyStore(server, drafts, 5);
  await s.load();
  return s;
};
const status = (s: StickyStore, id = "a") => statusOf(s.get(id)!);

beforeEach(() => {
  server = new Server();
  drafts = new Drafts();
});

describe("saving", () => {
  test("a note is created, edited, and only then shown as saved", async () => {
    const s = await open();
    s.add(sticky("a"));
    assert.equal(status(s), "saving");
    await s.flushAll();
    s.editText("a", { content: "V = IR" });
    assert.equal(status(s), "saving");
    assert.equal(server.rows.get("a")!.content, "");
    await tick(20);
    assert.equal(server.rows.get("a")!.content, "V = IR");
    assert.equal(status(s), "saved");
    assert.equal(drafts.map.size, 0);
    s.stop();
  });

  test("text typed while a save is on its way is saved too", async () => {
    const s = await open();
    s.add(sticky("a"));
    await s.flushAll();
    let release = () => {};
    server.gate = new Promise((r) => (release = r));
    s.editText("a", { content: "one" });
    const saving = s.flush("a");
    await tick();
    s.editText("a", { content: "one two" });
    release();
    await saving;
    assert.equal(status(s), "saving", "the newer text is not confirmed yet");
    await tick(20);
    assert.equal(server.rows.get("a")!.content, "one two");
    assert.equal(status(s), "saved");
    s.stop();
  });

  test("moving, colour and minimizing don't touch the text version", async () => {
    server.rows.set("a", sticky("a", { content: "x", updatedAt: "v0" }));
    const s = await open();
    s.place("a", { color: "purple", collapsed: true, rect: { x: 0.5, y: 0.5, w: 0.3, h: 0.2 } });
    await tick(10);
    const row = server.rows.get("a")!;
    assert.deepEqual([row.color, row.collapsed, row.rect.x, row.updatedAt], ["purple", true, 0.5, "v0"]);
    assert.equal(server.saves, 0);
    s.stop();
  });

  test("a title that is refused doesn't hold back the text", async () => {
    server.rows.set("a", sticky("a", { updatedAt: "v0" }));
    server.badTitle = "Taken";
    const s = await open();
    s.editText("a", { title: "Taken", content: "important" });
    await s.flush("a");
    assert.equal(server.rows.get("a")!.content, "important");
    assert.equal(status(s), "error");
    assert.match(s.get("a")!.error!, /already exists/);
    s.editText("a", { title: "Free" });
    await s.flush("a");
    assert.equal(server.rows.get("a")!.title, "Free");
    assert.equal(status(s), "saved");
    s.stop();
  });
});

describe("a lost connection", () => {
  test("keeps the edit, reports the failure, and saves after a retry", async () => {
    server.rows.set("a", sticky("a", { updatedAt: "v0" }));
    const s = await open();
    server.offline = true;
    s.editText("a", { content: "offline text" });
    await s.flush("a");
    assert.equal(status(s), "error");
    assert.equal(s.get("a")!.local.content, "offline text");
    server.offline = false;
    await s.flush("a");
    assert.equal(server.rows.get("a")!.content, "offline text");
    assert.equal(status(s), "saved");
    s.stop();
  });

  test("a note made offline survives closing the tab and is created later, once", async () => {
    const s = new StickyStore(server, drafts, 5);
    server.offline = true;
    s.add(sticky("a"));
    s.editText("a", { content: "made offline" });
    await s.flushAll();
    s.stop();
    const again = new StickyStore(server, drafts, 5);
    assert.equal(again.get("a")!.local.content, "made offline");
    server.offline = false;
    await again.load();
    await tick(20);
    assert.equal(server.rows.get("a")!.content, "made offline");
    assert.equal(server.rows.size, 1);
    assert.equal(drafts.map.size, 0);
    again.stop();
  });

  test("a save whose answer was lost is not mistaken for another device's change", async () => {
    server.rows.set("a", sticky("a", { content: "x", updatedAt: "v0" }));
    const s = await open();
    server.loseAnswer = true;
    s.editText("a", { content: "x1" });
    await s.flush("a");
    assert.equal(status(s), "error");
    s.editText("a", { content: "x12" });
    await s.flush("a");
    assert.equal(status(s), "saved");
    assert.equal(server.rows.get("a")!.content, "x12");
    s.stop();
  });
});

describe("two devices", () => {
  const conflict = async () => {
    server.rows.set("a", sticky("a", { content: "start", updatedAt: "v0" }));
    const s = await open();
    server.write("a", { content: "theirs" });
    s.editText("a", { content: "mine" });
    await s.flush("a");
    assert.equal(status(s), "conflict");
    assert.equal(server.rows.get("a")!.content, "theirs", "nothing is overwritten silently");
    assert.equal(s.get("a")!.remote!.content, "theirs");
    assert.equal(s.get("a")!.local.content, "mine");
    return s;
  };

  test("keep mine", async () => {
    const s = await conflict();
    s.resolve("a", "mine");
    await s.flush("a");
    assert.equal(server.rows.get("a")!.content, "mine");
    assert.equal(status(s), "saved");
    s.stop();
  });

  test("use theirs", async () => {
    const s = await conflict();
    s.resolve("a", "theirs");
    assert.equal(s.get("a")!.local.content, "theirs");
    assert.equal(status(s), "saved");
    s.stop();
  });

  test("a refresh shows the other device's edits, moves, new notes and deletions", async () => {
    server.rows.set("a", sticky("a", { content: "a", updatedAt: "v0" }));
    server.rows.set("b", sticky("b", { content: "b", updatedAt: "v0" }));
    const s = await open();
    server.write("a", { content: "a2", color: "blue" });
    server.rows.delete("b");
    server.rows.set("c", sticky("c", { page: 3 }));
    await s.load();
    assert.equal(s.get("a")!.local.content, "a2");
    assert.equal(s.get("a")!.local.color, "blue");
    assert.equal(s.get("b"), null);
    assert.deepEqual(s.all().map((e) => e.local.id), ["c", "a"]);
    assert.deepEqual(s.onPage(3).map((e) => e.local.id), ["c"]);
    s.stop();
  });

  test("unsaved text of a note deleted elsewhere is kept until the owner decides", async () => {
    server.rows.set("a", sticky("a", { content: "start", updatedAt: "v0" }));
    const s = await open();
    server.rows.delete("a");
    s.editText("a", { content: "typed here" });
    await s.load();
    assert.equal(status(s), "conflict");
    s.resolve("a", "mine");
    await s.flush("a");
    await tick(20);
    assert.equal(server.rows.get("a")!.content, "typed here");
    s.stop();
  });
});

describe("removing", () => {
  test("a deleted note does not come back with a late answer", async () => {
    server.rows.set("a", sticky("a", { updatedAt: "v0" }));
    const s = await open();
    s.editText("a", { content: "typing" });
    await s.remove("a");
    await s.load();
    await tick(20);
    assert.equal(s.get("a"), null);
    assert.equal(server.rows.size, 0);
    assert.equal(drafts.map.size, 0);
    s.stop();
  });

  test("a failed delete keeps the note", async () => {
    server.rows.set("a", sticky("a", { updatedAt: "v0" }));
    const s = await open();
    server.offline = true;
    await assert.rejects(s.remove("a"));
    assert.ok(s.get("a"));
    s.stop();
  });

  test("a note with unsaved text is not turned into a standalone note", async () => {
    server.rows.set("a", sticky("a", { updatedAt: "v0" }));
    const s = await open();
    server.offline = true;
    s.editText("a", { content: "unsaved" });
    await assert.rejects(s.detach("a"), /aren't saved yet/);
    assert.equal(s.get("a")!.local.content, "unsaved");
    s.stop();
  });
});

test("lists keep their identity until one of their notes changes", async () => {
  server.rows.set("a", sticky("a", { updatedAt: "v0" }));
  server.rows.set("b", sticky("b", { page: 2, updatedAt: "v0" }));
  const s = await open();
  const two = s.onPage(2);
  s.editText("a", { content: "x" });
  assert.equal(s.onPage(2), two);
  s.stop();
});
