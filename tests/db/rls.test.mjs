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
