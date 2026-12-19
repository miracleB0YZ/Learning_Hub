// Integration tests: the app's data services against a real LOCAL Supabase
// stack (Postgres 17, PostgREST, GoTrue, Storage) with all migrations.
//
// Run:  npm run supabase:start   (once; needs Docker)
//       npm run test:integration
//
// scripts/with-local-supabase.mjs refuses to run unless the API URL is
// localhost, so this can never touch the production project. The local
// owner account is created with the local admin key only inside this test.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { imageOnlyPdf, textPdf } from "../fixtures/pdfs.ts";
import * as annotations from "../../lib/services/annotations.ts";
import * as boards from "../../lib/services/boards.ts";
import { sortDocuments } from "../../lib/library/sort.ts";
import * as documents from "../../lib/services/documents.ts";
import * as knowledge from "../../lib/services/knowledge.ts";
import * as notes from "../../lib/services/notes.ts";
import * as reading from "../../lib/services/reading.ts";
import * as review from "../../lib/services/review.ts";
import { globalSearch } from "../../lib/services/search.ts";
import { overview } from "../../lib/services/stats.ts";

const URL_ = process.env.LOCAL_SUPABASE_URL!;
const KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY!;
const ADMIN = process.env.LOCAL_SUPABASE_SECRET_KEY!;
const OWNER_EMAIL = "owner@local.test";
const OWNER_PASSWORD = "local-owner-password-123";
const RUN = `it-${Date.now()}`;

assert.match(URL_ ?? "", /^http:\/\/(127\.0\.0\.1|localhost):/, "Integration tests only run against local Supabase");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
let db: SupabaseClient;
let admin: SupabaseClient;
let ownerId: string;

before(async () => {
  admin = createClient(URL_, ADMIN, opts);
  db = createClient(URL_, KEY, opts);
  let signIn = await db.auth.signInWithPassword({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
  if (signIn.error) {
    const created = await admin.auth.admin.createUser({ email: OWNER_EMAIL, password: OWNER_PASSWORD, email_confirm: true });
    assert.ifError(created.error);
    signIn = await db.auth.signInWithPassword({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
  }
  assert.ifError(signIn.error);
  ownerId = signIn.data.user!.id;
});

after(async () => {
  // Remove what this run created (the local owner account itself is kept).
  const docs = await documents.listDocuments(db, { search: RUN });
  for (const d of docs) await documents.deleteDocument(db, d);
  await db.from("notes").delete().like("title", `${RUN}%`);
  await db.from("decks").delete().like("name", `${RUN}%`);
  await db.from("boards").delete().like("title", `${RUN}%`);
  await db.from("collections").delete().like("name", `${RUN}%`);
  await db.from("subjects").delete().like("name", `${RUN}%`);
  await db.auth.signOut();
});

describe("single owner", () => {
  test("a second account cannot be created, even by the admin API", async () => {
    const res = await admin.auth.admin.createUser({ email: `intruder-${RUN}@local.test`, password: "x".repeat(16), email_confirm: true });
    assert.ok(res.error, "a second account was created");
  });

  test("public sign-up is refused", async () => {
    const res = await createClient(URL_, KEY, opts).auth.signUp({ email: `signup-${RUN}@local.test`, password: "x".repeat(16) });
    assert.ok(res.error, "sign-up succeeded");
  });

  test("signed-out visitors cannot read any table", async () => {
    const anon = createClient(URL_, KEY, opts);
    for (const t of ["documents", "notes", "flashcards", "review_logs", "boards", "annotations", "reading_progress"]) {
      const { error } = await anon.from(t).select("*").limit(1);
      assert.equal(error?.code, "42501", `${t} is readable while signed out`);
    }
  });
});

describe("library", () => {
  let subjectId: string;
  let doc: documents.DocumentRecord;

  test("upload: record, private file, status, signed URL", async () => {
    const s = await db.from("subjects").insert({ name: `${RUN} Circuits`, learning_area: "engineering" }).select("id").single();
    assert.ifError(s.error);
    subjectId = s.data.id;

    const bytes = await textPdf(3);
    doc = await documents.createDocumentRecord(db, {
      title: `${RUN} Synthetic circuits`,
      author: "Test Author",
      description: "Generated for integration tests",
      subject_id: subjectId,
      tags: ["dc", "Basics", "dc"],
      file_size: bytes.byteLength,
      original_filename: "synthetic.pdf",
      sha256: "0".repeat(64),
    });
    assert.equal(doc.status, "uploading");
    assert.equal(doc.storage_path, `${ownerId}/${doc.id}.pdf`);
    assert.deepEqual(doc.tags, ["dc", "Basics"]);

    await documents.uploadDocumentBytes(db, doc.storage_path, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
    await documents.setDocumentStatus(db, doc.id, { status: "ready", page_count: 3, capabilities: { text: "all", pagesTotal: 3 } });

    const url = await documents.signedUrl(db, doc.storage_path, 60);
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5)), "%PDF-");

    const unsigned = await fetch(`${URL_}/storage/v1/object/public/documents/${doc.storage_path}`);
    assert.notEqual(unsigned.status, 200, "file readable without a signed URL");
  });

  test("the bucket rejects non-PDF content types", async () => {
    const { error } = await db.storage.from("documents").upload(`${ownerId}/${RUN}.txt`, new Blob(["hi"], { type: "text/plain" }), { contentType: "text/plain" });
    assert.ok(error);
  });

  test("list, search, filter and sort", async () => {
    const found = await documents.listDocuments(db, { search: "synthetic circ" });
    assert.ok(found.some((d) => d.id === doc.id));
    assert.ok((await documents.listDocuments(db, { subjectId })).some((d) => d.id === doc.id));
    assert.ok((await documents.listDocuments(db, { tag: "Basics" })).some((d) => d.id === doc.id));
    assert.equal((await documents.listDocuments(db, { search: "no-such-document-zzz" })).length, 0);
    const byTitle = await documents.listDocuments(db, { sort: "title" });
    assert.deepEqual(byTitle.map((d) => d.title), sortDocuments(byTitle, "title").map((d) => d.title));
  });

  test("edit metadata and collections", async () => {
    const updated = await documents.updateDocument(db, doc.id, { title: `${RUN} Synthetic circuits (2nd ed.)`, author: "A. Author", description: "x", subject_id: subjectId, tags: ["dc"] });
    assert.equal(updated.author, "A. Author");
    const c = await documents.createCollection(db, `${RUN} Semester 1`);
    await documents.setDocumentCollections(db, doc.id, [c.id]);
    assert.ok((await documents.listDocuments(db, { collectionId: c.id })).some((d) => d.id === doc.id));
    const cols = await documents.listCollections(db);
    assert.equal(cols.find((x) => x.id === c.id)?.count, 1);
    await documents.setDocumentCollections(db, doc.id, []);
    assert.equal((await documents.listDocuments(db, { collectionId: c.id })).length, 0);
  });

  describe("reading progress across devices", () => {
    test("newer position wins; an older device cannot overwrite it", async () => {
      const t1 = new Date(Date.now() - 60_000);
      const t2 = new Date(Date.now() - 30_000);
      const ipad = await reading.saveProgress(db, { documentId: doc.id, page: 45, pageOffset: 0.3, zoom: 1.2, fitMode: "width", deviceId: "ipad", at: t2 });
      assert.equal(ipad.page, 45);
      // Laptop was left open on page 3 and saves an older position later.
      const laptop = await reading.saveProgress(db, { documentId: doc.id, page: 3, pageOffset: 0, zoom: 1, fitMode: "page", deviceId: "laptop", at: t1 });
      assert.equal(laptop.page, 45, "stale device overwrote newer progress");
      assert.equal(laptop.device_id, "ipad");
      const restored = await reading.getProgress(db, doc.id);
      assert.equal(restored?.page, 45);
      assert.equal(restored?.page_offset.toFixed(2), "0.30");
    });

    test("continue reading lists the document and updates last access", async () => {
      const recent = await reading.recentReading(db);
      assert.ok(recent.some((r) => r.document.id === doc.id && r.progress.page === 45));
      const d = await documents.getDocument(db, doc.id);
      assert.ok(d?.last_accessed_at);
    });
  });

  describe("bookmarks and annotations", () => {
    test("bookmark lifecycle", async () => {
      const b = await annotations.addBookmark(db, doc.id, 2, "Kirchhoff");
      await annotations.renameBookmark(db, b.id, "KCL");
      const list = await annotations.listBookmarks(db, doc.id);
      assert.deepEqual(list.map((x) => [x.page, x.title]), [[2, "KCL"]]);
      await annotations.deleteBookmark(db, b.id);
      assert.equal((await annotations.listBookmarks(db, doc.id)).length, 0);
    });

    test("highlight, area and page note persist with normalised coordinates", async () => {
      const h = await annotations.createAnnotation(db, {
        document_id: doc.id, page: 1, kind: "highlight", color: "blue",
        selected_text: "V = I x R", text_anchor: { exact: "V = I x R", prefix: "law: ", suffix: ". The", start: 11, end: 20 },
        rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }], note: "",
      });
      await annotations.createAnnotation(db, { document_id: doc.id, page: 2, kind: "area", color: "pink", selected_text: null, text_anchor: null, rects: [{ x: 0.2, y: 0.3, w: 0.4, h: 0.2 }], note: "Diagram" });
      await annotations.createAnnotation(db, { document_id: doc.id, page: 3, kind: "page_note", color: "yellow", selected_text: null, text_anchor: null, rects: [], note: "Review this page" });
      await annotations.updateAnnotation(db, h.id, { color: "green", note: "Definition" });
      const all = await annotations.listAnnotations(db, doc.id);
      assert.deepEqual(all.map((a) => [a.page, a.kind, a.color]), [[1, "highlight", "green"], [2, "area", "pink"], [3, "page_note", "yellow"]]);
      assert.deepEqual(all[0].rects, [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }]);
      assert.equal(all[0].text_anchor?.exact, "V = I x R");
    });

    test("a highlight without anchor text is rejected by the database", async () => {
      await assert.rejects(annotations.createAnnotation(db, { document_id: doc.id, page: 1, kind: "highlight", color: "yellow", selected_text: null, text_anchor: null, rects: [], note: "" }));
    });
  });

  test("image-only PDFs upload and keep page notes", async () => {
    const bytes = await imageOnlyPdf(2);
    const d = await documents.createDocumentRecord(db, { title: `${RUN} Scanned`, file_size: bytes.byteLength, original_filename: "scan.pdf", sha256: "1".repeat(64) });
    await documents.uploadDocumentBytes(db, d.storage_path, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
    await documents.setDocumentStatus(db, d.id, { status: "ready", page_count: 2, capabilities: { text: "none", pagesTotal: 2 } });
    const n = await annotations.createAnnotation(db, { document_id: d.id, page: 2, kind: "page_note", color: "yellow", selected_text: null, text_anchor: null, rects: [], note: "สรุปหน้า 2" });
    assert.equal(n.note, "สรุปหน้า 2");
  });

  describe("notes and links", () => {
    let ohm: notes.Note;
    let kcl: notes.Note;

    test("links resolve to stable ids, including links written before the target existed", async () => {
      ohm = await notes.createNote(db, { title: `${RUN} Ohm's Law`, content: `V = IR. See [[${RUN} Kirchhoff]].\n\n$$V = IR$$`, subject_id: subjectId, tags: ["dc"], document_id: doc.id, page: 1 });
      let out = await notes.outgoingLinks(db, ohm.id);
      assert.deepEqual(out.map((l) => l.target_note_id), [null], "missing target should be a broken link");
      kcl = await notes.createNote(db, { title: `${RUN} Kirchhoff`, content: `Builds on [[${RUN} Ohm's Law]].` });
      out = await notes.outgoingLinks(db, ohm.id);
      assert.equal(out[0].target_note_id, kcl.id, "dangling link did not resolve after creating the target");
      const back = await notes.backlinks(db, ohm.id);
      assert.deepEqual(back.map((b) => b.id), [kcl.id]);
    });

    test("renaming a note rewrites links in other notes and keeps the relationship", async () => {
      await notes.updateNote(db, kcl.id, { title: `${RUN} Kirchhoff's laws`, content: kcl.content });
      const ohmNow = await notes.getNote(db, ohm.id);
      assert.ok(ohmNow?.content.includes(`[[${RUN} Kirchhoff's laws]]`));
      const out = await notes.outgoingLinks(db, ohm.id);
      assert.equal(out[0].target_note_id, kcl.id);
    });

    test("a stale edit from another device is refused", async () => {
      const current = await notes.getNote(db, ohm.id);
      await assert.rejects(
        notes.updateNote(db, ohm.id, { title: current!.title, content: "stale" }, "2000-01-01T00:00:00Z"),
        /another device/,
      );
    });

    test("notes are searchable and filterable", async () => {
      assert.ok((await notes.listNotes(db, { search: "V = IR" })).some((n) => n.id === ohm.id));
      assert.ok((await notes.listNotes(db, { documentId: doc.id })).some((n) => n.id === ohm.id));
      assert.ok((await notes.listNotes(db, { tag: "dc" })).some((n) => n.id === ohm.id));
    });

    test("semantic relationships are explicit and removed with their records", async () => {
      const r = await knowledge.createRelationship(db, { source_type: "note", source_id: kcl.id, target_type: "note", target_id: ohm.id, relation_type: "derived_from" });
      assert.ok((await knowledge.relationshipsFor(db, "note", ohm.id)).some((x) => x.id === r.id));
      const temp = await notes.createNote(db, { title: `${RUN} temp`, content: "" });
      await knowledge.createRelationship(db, { source_type: "note", source_id: temp.id, target_type: "document", target_id: doc.id, relation_type: "references" });
      await notes.deleteNote(db, temp.id);
      assert.equal((await knowledge.relationshipsFor(db, "note", temp.id)).length, 0);
    });
  });

  describe("mind map boards", () => {
    test("nodes, groups and edges persist and restore", async () => {
      const b = await boards.createBoard(db, `${RUN} Circuits map`);
      const group = { id: crypto.randomUUID(), board_id: b.id, node_type: "group" as const, ref_type: null, ref_id: null, ref_page: null, text: "DC", x: 0, y: 0, width: 600, height: 400, color: "blue" as const, parent_id: null };
      const text = { ...group, id: crypto.randomUUID(), node_type: "text" as const, text: "Idea", x: 20, y: 30, width: 160, height: 60, color: "yellow" as const, parent_id: group.id };
      const page = { ...group, id: crypto.randomUUID(), node_type: "page" as const, ref_type: "document" as const, ref_id: doc.id, ref_page: 2, text: "", x: 300, y: 30, width: 200, height: 80, color: null, parent_id: group.id };
      const edge = { id: crypto.randomUUID(), board_id: b.id, source_node_id: text.id, target_node_id: page.id, label: "see", direction: "forward" as const };
      await boards.saveBoardChanges(db, b.id, { nodes: [group, text, page], edges: [edge], deletedNodeIds: [], deletedEdgeIds: [] }, { x: 10, y: 20, zoom: 0.8 });
      let loaded = await boards.loadBoard(db, b.id);
      assert.equal(loaded?.nodes.length, 3);
      assert.equal(loaded?.edges[0].label, "see");
      assert.deepEqual(loaded?.board.viewport, { x: 10, y: 20, zoom: 0.8 });
      // Move a node and delete the other one; its edge goes with it.
      await boards.saveBoardChanges(db, b.id, { nodes: [{ ...text, x: 99 }], edges: [], deletedNodeIds: [page.id], deletedEdgeIds: [] });
      loaded = await boards.loadBoard(db, b.id);
      assert.deepEqual(loaded?.nodes.map((n) => n.id).sort(), [group.id, text.id].sort());
      assert.equal(loaded?.nodes.find((n) => n.id === text.id)?.x, 99);
      assert.equal(loaded?.edges.length, 0);
      // A second device that only adds a card leaves everything else in place.
      const other = { ...text, id: crypto.randomUUID(), text: "From the tablet", parent_id: null };
      await boards.saveBoardChanges(db, b.id, { nodes: [other], edges: [], deletedNodeIds: [], deletedEdgeIds: [] });
      assert.equal((await boards.loadBoard(db, b.id))?.nodes.length, 3);
      // A duplicate has its own rows but points at the same records.
      const copy = await boards.duplicateBoard(db, b.id);
      const copied = await boards.loadBoard(db, copy.id);
      assert.equal(copied?.nodes.length, 3);
      assert.ok(copied?.nodes.every((n) => ![group.id, text.id, other.id].includes(n.id)));
      // Visual edges are not semantic relationships.
      assert.equal((await knowledge.relationshipsFor(db, "document", doc.id)).filter((r) => r.relation_type === "references").length, 0);
    });
  });

  describe("review center (FSRS-6)", () => {
    test("create, review, history and conflict detection", async () => {
      const deck = await review.createDeck(db, { name: `${RUN} Circuits deck`, subject_id: subjectId });
      const card = await review.createCard(db, { deck_id: deck.id, front: "Ohm's law?", back: "V = IR", source_document_id: doc.id, source_page: 1, subject_id: subjectId });
      let queue = await review.dueQueue(db, { deckId: deck.id });
      assert.equal(queue.length, 1);
      assert.equal(queue[0].state.algorithm_version, "fsrs-6");
      const item = queue[0];
      assert.equal(await review.submitReview(db, item, 3), true);
      // The same stale item from another device is refused.
      assert.equal(await review.submitReview(db, item, 1), false);
      queue = await review.dueQueue(db, { deckId: deck.id });
      assert.equal(queue.length, 0, "card should be scheduled in the future after Good");
      const hist = await review.cardHistory(db, card.id);
      assert.equal(hist.length, 1);
      assert.equal(hist[0].rating, 3);
      const st = await db.from("review_states").select("reps, fsrs_state, due").eq("card_id", card.id).single();
      assert.equal(st.data?.reps, 1);
      assert.ok(new Date(st.data!.due).getTime() > Date.now());
    });

    test("review history is append-only", async () => {
      const { data } = await db.from("review_logs").select("id").limit(1);
      const id = data?.[0]?.id;
      assert.ok(id);
      const upd = await db.from("review_logs").update({ rating: 4 }).eq("id", id).select();
      assert.ok(upd.error || upd.data?.length === 0, "review log was modified");
      const del = await db.from("review_logs").delete().eq("id", id).select();
      assert.ok(del.error || del.data?.length === 0, "review log was deleted");
    });
  });

  test("global search and overview use real records", async () => {
    const results = await globalSearch(db, RUN);
    const kinds = new Set(results.map((r) => r.kind));
    for (const k of ["document", "note", "subject", "board"]) assert.ok(kinds.has(k as never), `search missing ${k}`);
    const o = await overview(db);
    assert.ok(o.documents >= 2 && o.notes >= 2 && o.cards >= 1 && o.reviews >= 1);
  });

  test("deleting a document removes its file and cascades its reader data", async () => {
    const path = doc.storage_path;
    await documents.deleteDocument(db, doc);
    assert.equal(await documents.getDocument(db, doc.id), null);
    const dl = await db.storage.from("documents").download(path);
    assert.ok(dl.error, "file still exists after delete");
    assert.equal((await annotations.listAnnotations(db, doc.id)).length, 0);
    // Notes keep their content and lose only the link.
    const n = await notes.listNotes(db, { search: `${RUN} Ohm` });
    assert.equal(n[0]?.document_id, null);
  });
});
