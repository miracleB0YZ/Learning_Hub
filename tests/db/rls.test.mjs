// Automated Row Level Security tests with simulated identities.
//
// Run:  npm run test:db
//
// Applies every migration in supabase/migrations to an in-process Postgres
// (PGlite), then acts as the owner, as a simulated intruder account, and as a
// signed-out visitor. No Supabase project, network or real account is used,
// so production never needs a second user or anonymous sign-ins.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { before, describe, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OWNER = "00000000-0000-4000-8000-00000000000a";
const INTRUDER = "00000000-0000-4000-8000-00000000000b";

let db;

/** Runs fn inside a transaction as the given identity, then rolls back unless keep. */
async function as(identity, fn, { keep = false } = {}) {
  await db.exec("begin");
  try {
    if (identity === "anon") {
      await db.exec("set local role anon");
    } else {
      await db.exec("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [identity]);
    }
    const result = await fn();
    await db.exec(keep ? "commit" : "rollback");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

const rows = async (sql, params) => (await db.query(sql, params)).rows;

async function expectDenied(identity, sql, params, pattern = /row-level security|permission denied|violates/) {
  await assert.rejects(as(identity, () => db.query(sql, params)), pattern);
}

before(async () => {
  db = await PGlite.create();
  await db.exec(await readFile(join(ROOT, "tests/db/supabase-stub.sql"), "utf8"));

  const dir = join(ROOT, "supabase/migrations");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    // The intruder account is created before the single-owner guard exists,
    // to simulate an account slipping in through a misconfiguration.
    if (file.includes("single_owner_guard")) {
      await db.query("insert into auth.users (id) values ($1), ($2)", [OWNER, INTRUDER]);
    }
    await db.exec(await readFile(join(dir, file), "utf8"));
  }

  // Owner data used by the tests below.
  await as(
    OWNER,
    async () => {
      await db.query("insert into subjects (id, name, learning_area) values ('10000000-0000-4000-8000-000000000001', 'Physics', 'engineering')");
      await db.query(
        `insert into documents (id, subject_id, title, storage_path, file_size)
         values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Owner book', $1, 1024)`,
        [`${OWNER}/book.pdf`],
      );
      await db.query("insert into storage.objects (bucket_id, name) values ('documents', $1)", [`${OWNER}/book.pdf`]);
    },
    { keep: true },
  );
});

describe("schema", () => {
  test("a profile is created for each account", async () => {
    const r = await rows("select count(*)::int as n from profiles");
    assert.equal(r[0].n, 2);
  });

  test("the documents bucket is private and PDF-only", async () => {
    const [b] = await rows("select public, allowed_mime_types from storage.buckets where id = 'documents'");
    assert.equal(b.public, false);
    assert.deepEqual(b.allowed_mime_types, ["application/pdf"]);
  });

  test("every table has RLS enabled", async () => {
    const r = await rows(
      "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity",
    );
    assert.deepEqual(r, [], `Tables without RLS: ${r.map((x) => x.relname).join(", ")}`);
  });
});

describe("owner", () => {
  test("can read their own subjects, documents, files and profile", async () => {
    const r = await as(OWNER, async () => ({
      s: await rows("select count(*)::int n from subjects"),
      d: await rows("select count(*)::int n from documents"),
      o: await rows("select count(*)::int n from storage.objects"),
      p: await rows("select id from profiles"),
    }));
    assert.equal(r.s[0].n, 1);
    assert.equal(r.d[0].n, 1);
    assert.equal(r.o[0].n, 1);
    assert.deepEqual(r.p.map((x) => x.id), [OWNER]);
  });

  test("can create, update and delete their own subject", async () => {
    await as(OWNER, async () => {
      const [s] = await rows("insert into subjects (name, learning_area) values ('Japanese', 'languages') returning id, user_id");
      assert.equal(s.user_id, OWNER, "user_id defaults to the signed-in owner");
      const u = await rows("update subjects set description = 'N3' where id = $1 returning id", [s.id]);
      assert.equal(u.length, 1);
      const d = await rows("delete from subjects where id = $1 returning id", [s.id]);
      assert.equal(d.length, 1);
    });
  });

  test("cannot change a document's owner or storage path", async () => {
    await assert.rejects(
      as(OWNER, () => db.query("update documents set storage_path = $1", [`${OWNER}/other.pdf`])),
      /cannot be changed/,
    );
  });

  test("deleting a subject keeps its documents, unassigned", async () => {
    await as(OWNER, async () => {
      await db.query("delete from subjects where id = '10000000-0000-4000-8000-000000000001'");
      const [d] = await rows("select subject_id from documents");
      assert.equal(d.subject_id, null);
    });
  });
});

describe("another identity", () => {
  test("cannot see any owner records or files", async () => {
    const r = await as(INTRUDER, async () => ({
      s: await rows("select count(*)::int n from subjects"),
      d: await rows("select count(*)::int n from documents"),
      o: await rows("select count(*)::int n from storage.objects"),
      p: await rows("select id from profiles"),
    }));
    assert.equal(r.s[0].n, 0);
    assert.equal(r.d[0].n, 0);
    assert.equal(r.o[0].n, 0);
    assert.deepEqual(r.p.map((x) => x.id), [INTRUDER]);
  });

  test("cannot update or delete owner records or files", async () => {
    const r = await as(INTRUDER, async () => ({
      u: await rows("update subjects set name = 'hacked' returning id"),
      d: await rows("delete from documents returning id"),
      o: await rows("delete from storage.objects returning id"),
      p: await rows("update profiles set display_name = 'x' where id = $1 returning id", [OWNER]),
    }));
    assert.equal(r.u.length + r.d.length + r.o.length + r.p.length, 0);
    const [left] = await rows("select count(*)::int n from documents");
    assert.equal(left.n, 1);
  });

  test("cannot create records in the owner's name", async () => {
    await expectDenied(INTRUDER, "insert into subjects (user_id, name, learning_area) values ($1, 'x', 'engineering')", [OWNER]);
    await expectDenied(
      INTRUDER,
      "insert into documents (user_id, title, storage_path, file_size) values ($1, 'x', $2, 1)",
      [OWNER, `${OWNER}/x.pdf`],
    );
  });

  test("cannot upload into the owner's storage folder", async () => {
    await expectDenied(INTRUDER, "insert into storage.objects (bucket_id, name) values ('documents', $1)", [`${OWNER}/evil.pdf`]);
  });

  test("cannot attach its documents to the owner's subjects", async () => {
    await assert.rejects(
      as(INTRUDER, () =>
        db.query(
          "insert into documents (subject_id, title, storage_path, file_size) values ('10000000-0000-4000-8000-000000000001', 'x', $1, 1)",
          [`${INTRUDER}/x.pdf`],
        ),
      ),
      /foreign key|violates/,
    );
  });

  test("cannot point a document at the owner's folder", async () => {
    await expectDenied(
      INTRUDER,
      "insert into documents (title, storage_path, file_size) values ('x', $1, 1)",
      [`${OWNER}/x.pdf`],
      /check constraint|violates/,
    );
  });
});

describe("signed-out visitor", () => {
  for (const table of ["subjects", "documents", "profiles"]) {
    test(`cannot read ${table}`, async () => {
      await expectDenied("anon", `select * from ${table}`, [], /permission denied/);
    });
  }

  test("cannot see or upload files", async () => {
    const r = await as("anon", () => rows("select count(*)::int n from storage.objects"));
    assert.equal(r[0].n, 0);
    await expectDenied("anon", "insert into storage.objects (bucket_id, name) values ('documents', 'x/y.pdf')", []);
  });
});

describe("single-owner guard", () => {
  test("no new account can be created once the owner exists", async () => {
    await assert.rejects(db.query("insert into auth.users default values"), /single owner/);
    const [u] = await rows("select count(*)::int n from auth.users");
    assert.equal(u.n, 2, "existing accounts are untouched");
  });

  test("signed-in identities cannot call the guard function directly", async () => {
    await expectDenied(OWNER, "select public.enforce_single_owner()", [], /permission denied|trigger functions/);
  });
});

describe("review management migration", () => {
  const CARD = "40000000-0000-4000-8000-000000000001";
  const start = "insert into study_sessions (mode, title, card_ids, study_day) values ($1, 'Due', $2, '2026-12-19') returning id";

  before(() =>
    as(
      OWNER,
      async () => {
        await db.query("insert into decks (id, name) values ('50000000-0000-4000-8000-000000000001', 'Circuits')");
        await db.query("insert into flashcards (id, deck_id, front, back) values ($1, '50000000-0000-4000-8000-000000000001', 'Q', 'A')", [CARD]);
        await db.query(start, ["review", [CARD]]);
      },
      { keep: true },
    ),
  );

  test("study sessions are private to the owner", async () => {
    assert.equal((await as(OWNER, () => rows("select id from study_sessions"))).length, 1);
    assert.equal((await as(INTRUDER, () => rows("select id from study_sessions"))).length, 0);
    assert.equal((await as(INTRUDER, () => rows("update study_sessions set status = 'ended' returning id"))).length, 0);
    await expectDenied("anon", "select * from study_sessions", []);
    await expectDenied(INTRUDER, "insert into study_sessions (user_id, mode, title, card_ids, study_day) values ($1, 'review', 'x', $2, '2026-12-19')", [OWNER, [CARD]]);
  });

  test("a session needs cards and a known mode", async () => {
    await expectDenied(OWNER, start, ["review", []], /check constraint/);
    await expectDenied(OWNER, start, ["cram", [CARD]], /check constraint/);
  });

  test("only the owner can record a review, through one function", async () => {
    const [f] = await rows("select count(*)::int n from pg_proc where proname = 'record_review'");
    assert.equal(f.n, 1);
    const call = `select record_review('${CARD}', 3::smallint, now(), 0, '{}', '{}', now(), 1, 1, 1, 0, 1::smallint, 1, 0, 0, 'fsrs-6', 'x')`;
    await expectDenied("anon", call, [], /permission denied/);
    await expectDenied(INTRUDER, call, [], /no longer exists/);
  });
});

describe("canvas images migration", () => {
  const BOARD = "30000000-0000-4000-8000-000000000001";
  const insert = (type, extra = {}) => {
    const v = { ref_type: null, ref_id: null, style: {}, ...extra };
    return db.query("insert into canvas_nodes (board_id, node_type, ref_type, ref_id, style) values ($1, $2, $3, $4, $5) returning id", [BOARD, type, v.ref_type, v.ref_id, JSON.stringify(v.style)]);
  };

  before(() => as(OWNER, () => db.query("insert into boards (id, title) values ($1, 'Circuits')", [BOARD]), { keep: true }));

  test("every earlier node type is still accepted", async () => {
    await as(OWNER, async () => {
      await insert("text");
      await insert("group");
      for (const type of ["note", "formula", "vocabulary", "document"]) await insert(type, { ref_type: type, ref_id: OWNER });
    });
  });

  test("an image needs a stored file, and references keep their rules", async () => {
    await as(OWNER, () => insert("image", { style: { image: `${OWNER}/a.png` } }));
    await expectDenied(OWNER, "insert into canvas_nodes (board_id, node_type) values ($1, 'image')", [BOARD], /canvas_nodes_image_check/);
    await expectDenied(OWNER, "insert into canvas_nodes (board_id, node_type) values ($1, 'note')", [BOARD], /canvas_nodes_reference_check/);
    await expectDenied(OWNER, "insert into canvas_nodes (board_id, node_type) values ($1, 'video')", [BOARD], /canvas_nodes_node_type_check/);
  });

  test("the image bucket is private and only the owner's folder is writable", async () => {
    assert.deepEqual(await rows("select public from storage.buckets where id = 'canvas-images'"), [{ public: false }]);
    const upload = "insert into storage.objects (bucket_id, name) values ('canvas-images', $1)";
    await as(OWNER, () => db.query(upload, [`${OWNER}/a.png`]));
    await expectDenied(INTRUDER, upload, [`${OWNER}/b.png`]);
    await expectDenied("anon", upload, [`${OWNER}/c.png`]);
  });

  test("another account can't see the owner's board or add to it", async () => {
    assert.equal((await as(INTRUDER, () => rows("select id from boards"))).length, 0);
    await expectDenied(INTRUDER, "insert into canvas_nodes (board_id, node_type) values ($1, 'text')", [BOARD]);
  });
});

describe("sticky notes migration", () => {
  const DOC = "20000000-0000-4000-8000-000000000001";
  const A = (n) => `40000000-0000-4000-8000-00000000000${n}`;
  const N = (n) => `50000000-0000-4000-8000-00000000000${n}`;
  const RECT = { x: 0.1, y: 0.2, w: 0.3, h: 0.2 };
  const create = (n, o = {}) =>
    db.query("select public.create_sticky_note($1, $2, $3, $4, $5, $6, $7, $8, $9)", [A(n), N(n), o.doc ?? DOC, 24, o.color ?? "yellow", JSON.stringify(o.rect ?? RECT), false, o.title ?? "", o.content ?? "V = IR"]);

  test("a sticky note is one note and one place on the page, created together", async () => {
    await as(OWNER, async () => {
      await create(1);
      const [n] = await rows("select n.title, n.content, n.document_id, n.page, n.annotation_id, a.kind::text, a.auto_title, a.rects, n.user_id from notes n join annotations a on a.id = n.annotation_id");
      assert.deepEqual(n, { title: "Owner book p. 24 sticky note", content: "V = IR", document_id: DOC, page: 24, annotation_id: A(1), kind: "sticky_note", auto_title: "Owner book p. 24 sticky note", rects: [RECT], user_id: OWNER });
    });
  });

  test("repeating a request changes nothing, and untitled notes get different names", async () => {
    await as(OWNER, async () => {
      await create(1);
      await create(1, { content: "again" });
      await create(2);
      await create(3, { title: "Own title" });
      const r = await rows("select title, content from notes order by id");
      assert.deepEqual(r.map((x) => x.title), ["Owner book p. 24 sticky note", "Owner book p. 24 sticky note 2", "Own title"]);
      assert.equal(r[0].content, "V = IR");
    });
  });

  test("deleting the note takes it off the page; taking it off the page keeps the note", async () => {
    await as(OWNER, async () => {
      await create(1);
      await create(2);
      await db.query("delete from notes where id = $1", [N(1)]);
      await db.query("delete from annotations where id = $1", [A(2)]);
      assert.equal((await rows("select id from annotations")).length, 0);
      assert.deepEqual(await rows("select id, content, annotation_id, page from notes"), [{ id: N(2), content: "V = IR", annotation_id: null, page: 24 }]);
      // Put back on the page: the same note, not a copy.
      await create(2, { content: "ignored" });
      assert.deepEqual(await rows("select id, content, annotation_id from notes"), [{ id: N(2), content: "V = IR", annotation_id: A(2) }]);
    });
  });

  test("deleting a note made from a highlight keeps the highlight", async () => {
    await as(OWNER, async () => {
      await db.query("insert into annotations (id, document_id, page, kind, note) values ($1, $2, 1, 'page_note', 'x')", [A(5), DOC]);
      await db.query("insert into notes (title, annotation_id) values ('From a page note', $1)", [A(5)]);
      await db.query("delete from notes");
      assert.equal((await rows("select id from annotations")).length, 1);
    });
  });

  test("the place must lie on the page, and other annotations keep their rules", async () => {
    for (const rect of [{ ...RECT, x: 0.9 }, { ...RECT, y: -0.1 }, { ...RECT, w: 0 }, { x: 0.1, y: 0.1 }])
      await assert.rejects(as(OWNER, () => create(1, { rect })), /annotations_sticky_note_check/);
    await as(OWNER, () => create(1, { color: "purple" }));
    await assert.rejects(as(OWNER, () => create(1, { color: "red" })), /annotations_color_check/);
    await expectDenied(OWNER, "insert into annotations (document_id, page, kind, color) values ($1, 1, 'page_note', 'purple')", [DOC], /annotations_color_check/);
    await expectDenied(OWNER, "insert into annotations (document_id, page, kind) values ($1, 1, 'area')", [DOC], /violates check/);
  });

  test("another account and signed-out visitors can't read, change or add sticky notes", async () => {
    await as(OWNER, () => create(7), { keep: true });
    const r = await as(INTRUDER, async () => ({
      n: await rows("select id from notes"),
      a: await rows("select id from annotations"),
      u: await rows("update annotations set collapsed = true returning id"),
      t: await rows("update notes set content = 'x' returning id"),
      d: await rows("delete from notes returning id"),
    }));
    assert.deepEqual(Object.values(r).map((x) => x.length), [0, 0, 0, 0, 0]);
    await assert.rejects(as(INTRUDER, () => create(8)), /no longer exists/);
    await assert.rejects(as("anon", () => create(8)), /permission denied/);
    await expectDenied("anon", "select * from annotations", []);
    await as(OWNER, () => db.query("delete from notes"), { keep: true });
  });
});

describe("anki import migration", () => {
  const DECK = "60000000-0000-4000-8000-000000000001";
  const OTHER_DECK = "60000000-0000-4000-8000-000000000002";
  const KEY = "a".repeat(64);
  const card = (n, extra = {}) => {
    const id = `61000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    return {
      id, deck_id: DECK, subject_id: null, front: `Q${n}`, back: "A", tags: ["t"], position: n, guid: `g${n}`, note_id: n, ord: 0, template: "Card 1", note_type: "Basic", deck_name: "D", source_tags: ["t"], schedule: null,
      algorithm_version: "fsrs-6", parameter_set_id: "p", state: { cardId: id, state: 0, reps: 0, lapses: 0, stability: 0, difficulty: 0, lastReviewAt: null, dueAt: "2026-12-19T00:00:00Z" }, ...extra,
    };
  };
  const importCards = (run, cards) => rows("select import_cards($1, $2) r", [run, JSON.stringify(cards)]).then((r) => r[0].r);
  const start = (options = {}) => rows("insert into card_imports (package_key, file_name, total_cards, options) values ($1, 'd.apkg', 2, $2) returning id", [KEY, JSON.stringify(options)]).then((r) => r[0].id);
  let run;

  before(() =>
    as(
      OWNER,
      async () => {
        await db.query("insert into decks (id, name) values ($1, 'Anki')", [DECK]);
        run = await start();
        assert.deepEqual(await importCards(run, [card(1), card(2)]), { added: 2, existing: 0 });
      },
      { keep: true },
    ),
  );

  test("imported cards are ordinary new cards, in Anki's order, without any review", async () => {
    const r = await as(OWNER, () => rows("select f.front, f.tags, s.fsrs_state, s.reps, s.last_review from flashcards f join review_states s on s.card_id = f.id where f.deck_id = $1 order by f.created_at", [DECK]));
    assert.deepEqual(r, [1, 2].map((n) => ({ front: `Q${n}`, tags: ["t"], fsrs_state: 0, reps: 0, last_review: null })));
    assert.deepEqual(await as(OWNER, () => rows("select count(*)::int n from review_logs l join flashcards f on f.id = l.card_id where f.deck_id = $1", [DECK])), [{ n: 0 }]);
  });

  test("a batch is saved completely or not at all, and can be repeated", async () => {
    await as(OWNER, async () => assert.deepEqual(await importCards(run, [card(1), card(2), card(3)]), { added: 1, existing: 2 }));
    await assert.rejects(as(OWNER, () => importCards(run, [card(4), card(5, { front: "" })])), /check constraint/);
    assert.equal((await as(OWNER, () => rows("select id from flashcards where front = 'Q4'"))).length, 0);
  });

  test("an import can't bring in a schedule or history", async () => {
    for (const state of [{ state: 2 }, { reps: 3 }, { stability: 5 }, { lastReviewAt: "2026-01-01T00:00:00Z" }]) {
      const c = card(9);
      await assert.rejects(as(OWNER, () => importCards(run, [{ ...c, state: { ...c.state, ...state } }])), /must start as new/);
    }
  });

  test("one unfinished import per file; a finished one takes no more cards", async () => {
    await expectDenied(OWNER, "insert into card_imports (package_key, file_name, total_cards) values ($1, 'again', 1)", [KEY], /card_imports_unfinished_key/);
    await assert.rejects(as(OWNER, async () => {
      await db.query("update card_imports set status = 'complete' where id = $1", [run]);
      await importCards(run, [card(6)]);
    }), /no longer open/);
  });

  test("another account can't see, change, use or undo the import", async () => {
    for (const t of ["card_imports", "card_sources", "card_media"]) {
      assert.equal((await as(INTRUDER, () => rows(`select * from ${t}`))).length, 0, t);
      await expectDenied("anon", `select * from ${t}`, []);
    }
    await expectDenied(INTRUDER, "select import_cards($1, '[]')", [run], /no longer open/);
    await expectDenied(INTRUDER, "select update_imported_cards($1, '[]')", [run], /no longer open/);
    await expectDenied(INTRUDER, "select undo_card_import($1)", [run], /unfinished import/);
    assert.deepEqual(await as(INTRUDER, () => rows("select find_card_sources(array['g1']) r")), [{ r: [] }]);
    // With an import of its own it still can't touch the owner's deck or cards.
    await assert.rejects(as(INTRUDER, async () => importCards(await start(), [card(7)])), /violates/);
    const own = await as(INTRUDER, async () => rows("select update_imported_cards($1, $2, true) r", [await start(), JSON.stringify([{ card_id: card(1).id, front: "x", back: "x", tags: null, source_tags: [] }])]));
    assert.deepEqual(own, [{ r: { updated: 0, edited: 0 } }]);
    await expectDenied(INTRUDER, "insert into card_sources (card_id, user_id, note_guid, card_ord, content_hash) values ($1, $2, 'x', 5, $3)", [card(1).id, INTRUDER, KEY]);
    for (const call of ["import_cards(null, '[]')", "update_imported_cards(null, '[]')", "undo_card_import(null)", "find_card_sources('{}')", "unused_card_media()"]) await expectDenied("anon", `select ${call}`, [], /permission denied/);
  });

  test("updating replaces text, never a schedule, and skips cards edited here", async () => {
    await as(OWNER, async () => {
      await db.query("update review_states set reps = 4, stability = 9, fsrs_state = 2 where card_id = $1", [card(1).id]);
      await db.query("update flashcards set back = 'mine' where id = $1", [card(2).id]);
      const before = await rows("select * from review_states order by card_id");
      const change = JSON.stringify([1, 2].map((n) => ({ card_id: card(n).id, front: `New ${n}`, back: "A", tags: null, source_tags: ["t"] })));
      assert.deepEqual(await rows("select update_imported_cards($1, $2) r", [run, change]), [{ r: { updated: 1, edited: 1 } }]);
      assert.deepEqual(await rows("select * from review_states order by card_id"), before);
      assert.deepEqual(await rows("select front, back, tags from flashcards where deck_id = $1 order by front", [DECK]), [{ front: "New 1", back: "A", tags: ["t"] }, { front: "Q2", back: "mine", tags: ["t"] }]);
      assert.deepEqual(await rows("select update_imported_cards($1, $2, true) r", [run, change]), [{ r: { updated: 2, edited: 0 } }]);
    });
  });

  test("undoing keeps studied and edited cards, other decks, and everything not imported", async () => {
    await as(OWNER, async () => {
      await db.query("insert into decks (id, name) values ($1, 'Made by the import')", [OTHER_DECK]);
      await db.query("update card_imports set deck_ids = array[$2::uuid, $3::uuid] where id = $1", [run, DECK, OTHER_DECK]);
      await importCards(run, [card(3)]);
      await db.query("insert into flashcards (deck_id, front, back) values ($1, 'made by hand', 'A')", [DECK]);
      await db.query("update review_states set reps = 1 where card_id = $1", [card(1).id]);
      await db.query("update flashcards set back = 'mine' where id = $1", [card(2).id]);
      assert.deepEqual(await rows("select undo_card_import($1) r", [run]), [{ r: { removed: 1, kept: 2, more: false } }]);
      assert.deepEqual((await rows("select front from flashcards where deck_id = $1 order by front", [DECK])).map((r) => r.front).sort(), ["Q1", "Q2", "made by hand"]);
      assert.deepEqual(await rows("select name from decks where id in ($1, $2)", [DECK, OTHER_DECK]), [{ name: "Anki" }]);
    });
  });

  test("a finished import can't be undone by mistake", async () => {
    await assert.rejects(as(OWNER, async () => {
      await db.query("update card_imports set status = 'complete' where id = $1", [run]);
      await db.query("select undo_card_import($1)", [run]);
    }), /unfinished import/);
  });

  test("the media bucket is private, per owner, and takes no pages or scripts", async () => {
    const [b] = await rows("select public, file_size_limit::int size, allowed_mime_types types from storage.buckets where id = 'card-media'");
    assert.deepEqual([b.public, b.size], [false, 20 * 1024 * 1024]);
    assert.ok(b.types.every((t) => /^(?:image|audio|video)\//.test(t) && !t.includes("svg")));
    const upload = "insert into storage.objects (bucket_id, name) values ('card-media', $1)";
    await as(OWNER, () => db.query(upload, [`${OWNER}/a.png`]), { keep: true });
    await expectDenied(INTRUDER, upload, [`${OWNER}/b.png`]);
    await expectDenied("anon", upload, [`${OWNER}/c.png`]);
    const read = "select name from storage.objects where bucket_id = 'card-media'";
    assert.equal((await as(OWNER, () => rows(read))).length, 1);
    assert.equal((await as(INTRUDER, () => rows(read))).length, 0);
    assert.equal((await as(INTRUDER, () => rows("delete from storage.objects where bucket_id = 'card-media' returning name"))).length, 0);
  });

  test("unused media is listed only when no card shows it and no import is running", async () => {
    const used = `${"1".repeat(64)}.png`, unused = `${"2".repeat(64)}.mp3`, pending = `${"3".repeat(64)}.png`;
    await as(OWNER, async () => {
      await db.query("update flashcards set back = $2 where id = $1", [card(1).id, `![](media:${used})`]);
      for (const [f, i] of [[used, null], [unused, null], [pending, run]]) await db.query("insert into card_media (file, import_id, mime_type, file_size) values ($1, $2, 'image/png', 1)", [f, i]);
      assert.deepEqual(await rows("select unused_card_media() r"), [{ r: [unused] }]);
    });
  });

  test("the hash matches the one the app computes", async () => {
    const { createHash } = await import("node:crypto");
    assert.deepEqual(await rows("select card_content_hash('猫 **x**', 'b') r"), [{ r: createHash("sha256").update("猫 **x**\x1fb").digest("hex") }]);
  });
});
