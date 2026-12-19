// Continue Reading and Recently Read through the real Supabase client, against
// PGlite with every migration and RLS. Synthetic data.
//
// Run:  npm run test:services

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { markOpened, recentReading, saveProgress } from "../../lib/services/reading.ts";
import { OWNER, startLocalSupabase } from "../support/local-supabase.mjs";

let server: Awaited<ReturnType<typeof startLocalSupabase>>;
let db: SupabaseClient;
const ids = ["1", "2", "3"].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const [a, b, c] = ids;
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);

before(async () => {
  server = await startLocalSupabase();
  db = createClient(server.url, server.key, { auth: { persistSession: false, autoRefreshToken: false } });
  assert.ifError((await db.auth.signInWithPassword({ email: "owner@local.test", password: "synthetic" })).error);
});
after(() => server.close());

beforeEach(async () => {
  await server.sql("delete from documents");
  for (const id of ids)
    await server.sql("insert into documents (id, user_id, title, storage_path, file_size, sha256, page_count, status) values ($1, $2, $3, $4, 1, $5, 100, 'ready')", [id, OWNER, `Book ${id.slice(-1)}`, `${OWNER}/${id}.pdf`, id.slice(-1).repeat(64)]);
});

const save = (documentId: string, page: number, deviceId: string, at: Date) => saveProgress(db, { documentId, page, pageOffset: 0.25, zoom: 1.5, fitMode: "custom", deviceId, at });
const order = async () => (await recentReading(db)).map((r) => r.document.id);
const progressRows = () => server.sql("select * from reading_progress order by document_id");

test("books never opened are not listed", async () => {
  assert.deepEqual(await recentReading(db), []);
});

test("newest first by opening or reading, each book once", async () => {
  await save(a, 10, "laptop", ago(300));
  await save(b, 20, "laptop", ago(200));
  assert.deepEqual(await order(), [b, a]);
  await markOpened(db, c, ago(100));
  assert.deepEqual(await order(), [c, b, a]);
  await save(a, 11, "ipad", ago(50));
  assert.deepEqual(await order(), [a, c, b]);
  const recent = await recentReading(db, 2);
  assert.deepEqual(recent.map((r) => [r.document.id, r.progress?.page ?? null]), [[a, 11], [c, null]]);
});

test("opening a book changes no reading position and creates no record", async () => {
  await save(a, 42, "ipad", ago(60));
  const before = await progressRows();
  await markOpened(db, a);
  await markOpened(db, b);
  assert.deepEqual(await progressRows(), before);
});

test("opening on one device can't undo a page saved on another, and time never moves back", async () => {
  await save(a, 42, "ipad", ago(10));
  await markOpened(db, a, ago(500));
  const [item] = await recentReading(db);
  assert.equal(item.progress?.page, 42);
  assert.ok(Date.now() - Date.parse(item.openedAt) < 60_000);
});

test("the list waits for a save that is still being sent", async () => {
  await save(a, 5, "laptop", ago(60));
  void save(a, 6, "laptop", ago(1));
  assert.equal((await recentReading(db))[0].progress?.page, 6);
});

test("books that can't be read, or were deleted, are left out", async () => {
  for (const id of ids) await markOpened(db, id);
  await server.sql("update documents set status = 'failed' where id = $1", [a]);
  await server.sql("delete from documents where id = $1", [b]);
  assert.deepEqual(await order(), [c]);
});
