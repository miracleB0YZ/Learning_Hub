// Sticky notes end to end through the data services, against a LOCAL Supabase
// with all migrations. See services.test.ts for how to run it.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Sticky, StickyDrafts } from "../../lib/reader/sticky-store.ts";
import { statusOf, StickyStore } from "../../lib/reader/sticky-store.ts";
import * as annotations from "../../lib/services/annotations.ts";
import * as documents from "../../lib/services/documents.ts";
import * as notes from "../../lib/services/notes.ts";
import { globalSearch } from "../../lib/services/search.ts";
import { isStickyPlace, stickyApi } from "../../lib/services/stickies.ts";

const URL_ = process.env.LOCAL_SUPABASE_URL!;
const KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY!;
const ADMIN = process.env.LOCAL_SUPABASE_SECRET_KEY!;
const OWNER = { email: "owner@local.test", password: "local-owner-password-123" };
const RUN = `sticky-${Date.now()}`;

assert.match(URL_ ?? "", /^http:\/\/(127\.0\.0\.1|localhost):/, "Integration tests only run against local Supabase");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const noDrafts: StickyDrafts = { load: () => [], save: () => {}, remove: () => {} };
let db: SupabaseClient;
let doc: documents.DocumentRecord;

const blank = (page: number, patch: Partial<Sticky> = {}): Sticky => ({
  id: crypto.randomUUID(),
  noteId: crypto.randomUUID(),
  page,
  color: "yellow",
  rect: { x: 0.25, y: 0.4, w: 0.3, h: 0.2 },
  collapsed: false,
  title: "",
  autoTitle: "",
  content: "",
  updatedAt: "",
  ...patch,
});
/** A device that has the book open. */
const device = async () => {
  const s = new StickyStore(stickyApi(db, doc.id), noDrafts, 5);
  await s.load();
  return s;
};

before(async () => {
  db = createClient(URL_, KEY, opts);
  let signIn = await db.auth.signInWithPassword(OWNER);
  if (signIn.error) {
    const created = await createClient(URL_, ADMIN, opts).auth.admin.createUser({ ...OWNER, email_confirm: true });
    assert.ifError(created.error);
    signIn = await db.auth.signInWithPassword(OWNER);
  }
  assert.ifError(signIn.error);
  doc = await documents.createDocumentRecord(db, { title: `${RUN} Circuits [2nd]`, author: null, description: "", subject_id: null, tags: [], file_size: 1, original_filename: "x.pdf", sha256: "0".repeat(64) });
});

after(async () => {
  await db.from("notes").delete().like("title", `${RUN}%`);
  await db.from("documents").delete().eq("id", doc.id);
  await db.auth.signOut();
});

describe("sticky notes", () => {
  test("text, place, colour and minimized state come back on another device", async () => {
    const laptop = await device();
    const a = blank(24);
    laptop.add(a);
    laptop.add(blank(24, { content: "second" }));
    await laptop.flushAll();
    laptop.editText(a.id, { content: "กฎของโอห์ม 電圧 电压 $V = IR$\n- [ ] ทบทวน" });
    laptop.place(a.id, { rect: { x: 0.61234, y: 0.12, w: 0.31, h: 0.22 }, color: "purple", collapsed: true });
    await laptop.flushAll();
    assert.equal(statusOf(laptop.get(a.id)!), "saved");

    const tablet = await device();
    assert.equal(tablet.onPage(24).length, 2);
    assert.equal(tablet.onPage(23).length, 0);
    const b = tablet.get(a.id)!.local;
    assert.equal(b.content, "กฎของโอห์ม 電圧 电压 $V = IR$\n- [ ] ทบทวน");
    assert.deepEqual([b.rect, b.color, b.collapsed, b.title], [{ x: 0.61234, y: 0.12, w: 0.31, h: 0.22 }, "purple", true, ""]);
    laptop.stop();
    tablet.stop();
  });

  test("an edit based on an old version is refused, not written over the newer one", async () => {
    const laptop = await device();
    const a = blank(3, { content: "start" });
    laptop.add(a);
    await laptop.flushAll();
    const tablet = await device();
    tablet.editText(a.id, { content: "from the tablet" });
    await tablet.flushAll();
    laptop.editText(a.id, { content: "from the laptop" });
    await laptop.flushAll();
    assert.equal(statusOf(laptop.get(a.id)!), "conflict");
    assert.equal((await notes.getNote(db, a.noteId))!.content, "from the tablet");
    laptop.resolve(a.id, "mine");
    await laptop.flushAll();
    assert.equal((await notes.getNote(db, a.noteId))!.content, "from the laptop");
    laptop.stop();
    tablet.stop();
  });

  test("titles, links and backlinks are those of My Notes", async () => {
    const target = await notes.createNote(db, { title: `${RUN} Kirchhoff`, content: "" });
    const s = await device();
    const a = blank(5, { content: `see [[${RUN} Kirchhoff]]` });
    s.add(a);
    await s.flushAll();
    assert.equal((await notes.backlinks(db, target.id)).length, 1);
    s.editText(a.id, { title: `${RUN} Nodes` });
    await s.flushAll();
    assert.deepEqual((await notes.backlinks(db, target.id)).map((b) => b.title), [`${RUN} Nodes`]);
    const listed = (await notes.listNotes(db, { search: `${RUN} Nodes` })).find((n) => n.id === a.noteId)!;
    assert.deepEqual([listed.document_id, listed.page, listed.annotations?.kind], [doc.id, 5, "sticky_note"]);
    assert.equal((await globalSearch(db, `${RUN} Nodes`)).find((r) => r.id === a.noteId)?.href, `/reader/${doc.id}?page=5&note=${a.noteId}`);
    s.stop();
  });

  test("highlights and page notes don't include sticky notes", async () => {
    const pageNote = await annotations.createAnnotation(db, { document_id: doc.id, page: 5, kind: "page_note", color: "blue", selected_text: null, text_anchor: null, rects: [], note: "kept" });
    const list = await annotations.listAnnotations(db, doc.id);
    assert.deepEqual(list.map((x) => x.id), [pageNote.id]);
    assert.equal(await isStickyPlace(db, pageNote.id), false);
  });

  test("a standalone note is the same note; deleting removes both parts", async () => {
    const s = await device();
    const [a, b] = [blank(9, { content: "keep me" }), blank(9, { content: "delete me" })];
    s.add(a);
    s.add(b);
    await s.flushAll();
    await s.detach(a.id);
    await s.remove(b.id);
    assert.equal(s.onPage(9).length, 0);
    const kept = await notes.getNote(db, a.noteId);
    assert.deepEqual([kept!.content, kept!.annotation_id, kept!.page], ["keep me", null, 9]);
    assert.equal(await notes.getNote(db, b.noteId), null);
    assert.equal(await isStickyPlace(db, b.id), false);
    s.stop();
  });

  test("signed-out visitors can't read or create sticky notes", async () => {
    const anon = createClient(URL_, KEY, opts);
    await assert.rejects(stickyApi(anon, doc.id).list(), /signed out|access/);
    await assert.rejects(stickyApi(anon, doc.id).create(blank(1)), /signed out|access/);
  });
});
