// Importing Anki packages through the real Supabase client, against PGlite
// with every migration, RLS and the bucket rules (tests/support). Synthetic data.
//
// Run:  npm run test:services

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { type Analysed, analysePackage } from "../../lib/anki/analyse.ts";
import { commonRoot, fieldsUsedBefore, type ImportOptions, makePlan, matchCards, withFields } from "../../lib/anki/plan.ts";
import { todayIn } from "../../lib/review/day.ts";
import { recallEstimator } from "../../lib/review/scheduler.ts";
import { DEFAULT_CONFIG, selectCards, type StudyConfig } from "../../lib/review/select.ts";
import { forecast, planDay } from "../../lib/review/workload.ts";
import { cardSource, cleanUpMedia, earlierFields, findExisting, mediaUrls, runImport, undoImport, unfinishedImports } from "../../lib/services/anki-import.ts";
import * as review from "../../lib/services/review.ts";
import { globalSearch } from "../../lib/services/search.ts";
import { apkg, fixture, type Note, png, SQL } from "../support/make-apkg.ts";
import { OWNER, startLocalSupabase } from "../support/local-supabase.mjs";

let server: Awaited<ReturnType<typeof startLocalSupabase>>;
let db: SupabaseClient;

before(async () => {
  server = await startLocalSupabase();
  db = createClient(server.url, server.key, { auth: { persistSession: false, autoRefreshToken: false } });
  assert.ifError((await db.auth.signInWithPassword({ email: "owner@local.test", password: "synthetic" })).error);
});
after(() => server.close());

beforeEach(async () => {
  server.fault(null);
  for (const t of ["study_sessions", "review_logs", "decks", "card_imports", "card_media", "storage.objects"]) await server.sql(`delete from ${t}`);
  server.files.clear();
});

const open = (blob: Blob, name = "deck.apkg") => analysePackage(blob, name, SQL);

async function run(p: Analysed, change: Partial<ImportOptions> = {}, readMedia = p.readMedia) {
  const a = p.analysis;
  const options: ImportOptions = { subjectId: null, decks: "tree", name: commonRoot(a.decks) ?? "", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none", ...change };
  const plan = makePlan(await matchCards(a.cards, await findExisting(db, a.cards)), options);
  return runImport(db, { analysis: a, options, plan, readMedia });
}

const decks = async () => Object.fromEntries((await review.listDecks(db)).map((d) => [d.name, d.cards]));
const one = async (sql: string, params?: unknown[]) => Number(Object.values((await server.sql(sql, params))[0])[0]);
const total = (table: string) => one(`select count(*) from ${table}`);
const many = (n: number, prefix = "g"): Note[] => Array.from({ length: n }, (_, i) => ({ guid: `${prefix}${i}`, fields: [`Q${i}`, `A${i}`] }));
const schedules = async () => JSON.stringify([await server.sql("select * from review_states order by card_id"), await server.sql("select * from review_logs order by id")]);

describe("importing a deck", () => {
  test("decks, cards, tags and media arrive as ordinary new flashcards", async () => {
    const p = await open(fixture("anki-latest.apkg"));
    const r = await run(p);
    assert.equal(r.summary.added, 24);
    assert.equal(r.summary.unsupported, 2);
    assert.equal(r.summary.media, p.analysis.media.length);
    assert.deepEqual(await decks(), { Japanese: 4, "Japanese::Grammar": 6, "Japanese::Kanji": 6, "Japanese::Vocabulary": 8 });
    assert.equal((await review.listDecks(db)).find((d) => d.id === r.deckId)?.name, "Japanese");

    // Exactly what a card made by hand gets: new in FSRS-6, no review, no memory.
    const hand = await review.createCard(db, { deck_id: r.deckId!, front: "hand", back: "made" });
    const states = await server.sql("select card_id, card - 'cardId' - 'dueAt' as card, stability, difficulty, reps, lapses, fsrs_state, last_review, algorithm_version, parameter_set_id from review_states");
    const expected = states.find((s) => s.card_id === hand.id);
    assert.equal(states.length, 25);
    for (const s of states) assert.deepEqual({ ...s, card_id: hand.id }, expected);
    assert.equal(expected.algorithm_version, "fsrs-6");
    assert.equal(expected.reps, 0);
    assert.equal(await total("review_logs"), 0);

    const vocabulary = (await review.listDecks(db)).find((d) => d.name === "Japanese::Vocabulary")!;
    const tagged = await review.listCards(db, { deckId: vocabulary.id, tag: "jlpt::n5" });
    assert.equal(tagged.length, 2);
    assert.equal((await unfinishedImports(db)).length, 0);
    const [found] = (await globalSearch(db, "neko")).filter((x) => x.kind === "flashcard");
    assert.equal(found.title, "猫 neko");
  });

  test("stored media opens through a private link with a safe type, from any device", async () => {
    const p = await open(fixture("anki-latest.apkg"));
    await run(p);
    // A second client stands for another device: same account, nothing cached.
    const phone = createClient(server.url, server.key, { auth: { persistSession: false, autoRefreshToken: false } });
    await phone.auth.signInWithPassword({ email: "owner@local.test", password: "synthetic" });
    const files = p.analysis.media.map((m) => m.file);
    const urls = await mediaUrls(phone, [...files, `${"0".repeat(64)}.png`], 60);
    assert.deepEqual([...urls.keys()].sort(), [...files].sort());
    for (const m of p.analysis.media) {
      const res = await fetch(urls.get(m.file)!);
      assert.equal(res.headers.get("content-type"), m.mime);
      assert.deepEqual(new Uint8Array(await res.arrayBuffer()), await p.readMedia(m));
    }
  });

  test("new cards keep Anki's order and join the daily plan at the usual pace", async () => {
    await run(await open(apkg(many(30))));
    const listed = await review.listDecks(db);
    const cards = await review.listReviewCards(db, listed);
    const settings = await review.getReviewSettings(db);
    const now = new Date(), today = todayIn(settings.timezone, now);
    const plan = planDay(cards, [], settings, today);
    assert.equal(plan.newTotal, 30);
    assert.equal(plan.newAvailable, Math.min(30, settings.newPerDay));
    const ctx = { today, now, plan, fails: [], recall: await recallEstimator(now) };
    const pick = (c: Partial<StudyConfig>) => selectCards(cards, { ...DEFAULT_CONFIG, ...c }, ctx).cards;
    const fronts = await review.cardFronts(db, pick({ preset: "new" }).map((c) => c.id));
    assert.deepEqual(pick({ preset: "new" }).slice(0, 5).map((c) => fronts.get(c.id)), ["Q0", "Q1", "Q2", "Q3", "Q4"]);
    assert.equal(pick({ preset: "due" }).length, 0);

    // Studying one works like any card, and the forecast follows it.
    const [item] = await review.loadItems(db, [pick({ preset: "new" })[0].id]);
    const answer = await review.submitReview(db, item, 4);
    assert.equal(answer.recorded, true);
    const again = await review.listReviewCards(db, listed);
    const days = forecast(again, today, 60, planDay(again, await review.listEvents(db, {}), settings, today), settings, 10);
    assert.equal(days.reduce((n, d) => n + d.due, 0), 1);
    assert.ok(new Date(answer.item!.state.due) > now);
  });

  test("subject, one deck, an existing deck, and no tags", async () => {
    const mine = await review.createDeck(db, { name: "Mine" });
    const own = await review.createCard(db, { deck_id: mine.id, front: "hand", back: "made" });
    const subject = (await server.sql("select id from subjects limit 1"))[0]?.id ?? null;
    const p = await open(fixture("anki-latest.apkg"));
    const r = await run(p, { decks: "single", deckId: mine.id, tags: false, subjectId: subject });
    assert.equal(r.deckId, mine.id);
    assert.deepEqual(await decks(), { Mine: 25 });
    assert.equal(await one("select count(*) from flashcards where cardinality(tags) > 0"), 0);
    if (subject) assert.equal(await one("select count(*) from flashcards where subject_id = $1", [subject]), 24);
    const kept = (await review.listCards(db, { deckId: mine.id })).find((c) => c.id === own.id)!;
    assert.deepEqual([kept.front, kept.back], ["hand", "made"]);
  });

  test("a renamed top deck, and a deck that already exists under another capitalisation", async () => {
    await review.createDeck(db, { name: "languages" });
    await run(await open(fixture("anki-latest.apkg")), { name: "Languages" });
    assert.deepEqual(Object.keys(await decks()).sort(), ["Languages::Grammar", "Languages::Kanji", "Languages::Vocabulary", "languages"]);
  });

  test("the Anki schedule is kept as a reference and never reaches FSRS", async () => {
    const p = await open(fixture("anki-fsrs.apkg"));
    await run(p, { schedule: "reference" });
    assert.equal(await one("select count(*) from review_states where fsrs_state <> 0 or reps <> 0 or stability <> 0"), 0);
    assert.equal(await total("review_logs"), 0);
    const [card] = await server.sql("select id from flashcards where front like '%question 1'");
    const s = await cardSource(db, card.id);
    assert.equal(s?.deck_name, "Biology");
    assert.equal(s?.anki_schedule?.reps, 1);
    assert.equal(s?.anki_schedule?.fsrs?.stability, 8.2956);
  });

  test("without that choice nothing of the schedule is stored", async () => {
    await run(await open(fixture("anki-sm2.apkg")));
    assert.ok((await total("card_sources")) > 0);
    assert.equal(await one("select count(*) from card_sources where anki_schedule is not null"), 0);
  });
});

describe("importing again", () => {
  test("an unchanged deck adds nothing and changes nothing", async () => {
    const p = await open(fixture("anki-latest.apkg"));
    await run(p);
    const before = [await schedules(), await server.sql("select * from flashcards order by id"), await decks()];
    for (const duplicates of ["skip", "update"] as const) {
      const r = await run(p, { duplicates });
      assert.deepEqual([r.summary.added, r.summary.updated, r.summary.skipped], [0, 0, 24]);
    }
    // The older export of the same deck is recognised as the same cards too.
    assert.equal((await run(await open(fixture("anki-legacy.apkg")))).summary.added, 0);
    assert.deepEqual([await schedules(), await server.sql("select * from flashcards order by id"), await decks()], before);
  });

  test("updating changes text only: progress stays, and cards edited here are left alone", async () => {
    await run(await open(fixture("anki-latest.apkg")));
    const [dog] = await server.sql("select id from flashcards where front like '犬%'");
    const [item] = await review.loadItems(db, [dog.id]);
    await review.submitReview(db, item, 3);
    const before = await schedules();

    const next = await open(fixture("anki-latest-v2.apkg"));
    // Skipping adds the new note and leaves the changed one.
    const skip = await run(next);
    assert.equal(skip.summary.updated, 0);
    assert.ok(skip.summary.added > 0);
    assert.doesNotMatch((await server.sql("select back from flashcards where id = $1", [dog.id]))[0].back, /hound/);

    const r = await run(next, { duplicates: "update" });
    assert.equal(r.summary.added, 0);
    assert.ok(r.summary.updated >= 1);
    assert.match((await server.sql("select back from flashcards where id = $1", [dog.id]))[0].back, /hound/);
    const old = JSON.parse(before), now = JSON.parse(await schedules());
    assert.deepEqual(now[0].filter((s: { card_id: string }) => old[0].some((o: { card_id: string }) => o.card_id === s.card_id)), old[0]);
    assert.deepEqual(now[1], old[1]);
  });

  test("script-only fields: remembered for a re-import, and can be added later without touching the schedule", async () => {
    const S = { fields: ["W", "Kind", "Id"], templates: [{ q: "{{W}}<script>x('{{Kind}}{{Id}}')</script>", a: "{{W}} back" }] };
    const p = await open(apkg([{ guid: "1", fields: ["a", "noun", "7"], model: "S" }, { guid: "2", fields: ["b", "verb", "8"], model: "S" }], { models: { S } }));
    const using = (fields: string[]): Analysed => ({ ...p, analysis: { ...p.analysis, cards: withFields(p.analysis.cards, fields) } });
    const guess = async () => fieldsUsedBefore(p.analysis, await findExisting(db, p.analysis.cards), await earlierFields(db));
    assert.deepEqual(await guess(), []);

    await run(p);
    assert.deepEqual(await guess(), []);
    const before = await schedules();
    const r = await run(using(["Kind"]), { duplicates: "update", fields: ["Kind"] });
    assert.deepEqual([r.summary.added, r.summary.updated], [0, 2]);
    assert.equal(await schedules(), before);
    assert.ok((await review.listCards(db)).every((c) => /\*\*Kind:\*\* (?:noun|verb)$/.test(c.back)));

    assert.deepEqual(await guess(), ["Kind"]);
    const again = await run(using(await guess()), { duplicates: "update", fields: await guess() });
    assert.deepEqual([again.summary.added, again.summary.updated], [0, 0]);
  });

  test("an unfinished import can't be continued with other fields", async () => {
    const p = await open(apkg([{ guid: "1", fields: ["a", "b"] }]));
    await server.sql("insert into card_imports (user_id, package_key, file_name, options, total_cards) values ($1, $2, 'deck.apkg', $3, 1)", [OWNER, p.analysis.key, JSON.stringify({ subjectId: null, decks: "tree", name: "", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none", fields: ["Kind"] })]);
    await assert.rejects(run(p), /unfinished import with other choices/);
  });

  test("my own edits are overwritten only when I say so", async () => {
    await run(await open(apkg([{ guid: "a", fields: ["q", "one"] }])));
    const [c] = await review.listCards(db);
    await review.updateCard(db, c.id, { deck_id: c.deck_id, front: "q", back: "my words" });
    const changed = await open(apkg([{ guid: "a", fields: ["q", "two"] }]));
    const back = async () => (await review.listCards(db))[0].back;

    const r = await run(changed, { duplicates: "update" });
    assert.deepEqual([r.summary.updated, r.summary.keptEdited], [0, 1]);
    assert.equal(await back(), "my words");
    assert.equal((await run(changed, { duplicates: "update", overwriteEdited: true })).summary.updated, 1);
    assert.equal(await back(), "two");
  });

  test("the same text in another note is not a duplicate; a separate copy is a choice", async () => {
    const p = await open(apkg([{ guid: "a", fields: ["same", "x"] }]));
    await run(p);
    assert.equal((await run(await open(apkg([{ guid: "b", fields: ["same", "x"] }])))).summary.added, 1);
    assert.equal((await run(p, { duplicates: "copy" })).summary.added, 1);
    assert.equal(await total("flashcards"), 3);
  });

  test("a deleted card can be imported again", async () => {
    const p = await open(apkg(many(2)));
    await run(p);
    await review.deleteCard(db, (await review.listCards(db))[0].id);
    assert.equal((await run(p)).summary.added, 1);
  });
});

describe("when something goes wrong", () => {
  test("a lost reply is retried without doubling cards", async () => {
    const p = await open(apkg(many(250)));
    const a = p.analysis;
    const plan = makePlan(await matchCards(a.cards, []), { duplicates: "skip", overwriteEdited: false });
    let lost = false;
    const r = await runImport(db, {
      analysis: a, plan, readMedia: p.readMedia,
      options: { subjectId: null, decks: "tree", name: "Test", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none" },
      onProgress: (step) => {
        if (step === "cards" && !lost) {
          lost = true;
          server.fault("drop");
        }
      },
    });
    assert.equal(r.summary.added, 250);
    assert.equal(await total("flashcards"), 250);
    assert.equal(await total("review_states"), 250);
  });

  test("an interrupted import is shown as unfinished and continues without duplicates", async () => {
    const p = await open(apkg([...many(5), { guid: "pic", fields: ["<img src=a.png>", "[sound:b.png]"] }], { media: { "a.png": png(1), "b.png": png(2) } }));
    let reads = 0;
    const dies = (m: Parameters<typeof p.readMedia>[0]) => (++reads > 1 ? Promise.reject(new Error("The tab was closed.")) : p.readMedia(m));
    await assert.rejects(run(p, {}, dies), /tab was closed/);
    assert.equal(await total("flashcards"), 0);
    const [left] = await unfinishedImports(db);
    assert.deepEqual([left.status, left.saved, left.total_cards], ["importing", 0, 6]);

    const r = await run(p);
    assert.equal(r.importId, left.id);
    assert.equal(r.summary.added, 6);
    assert.equal(server.files.size, 2);
    assert.equal((await unfinishedImports(db)).length, 0);
  });

  test("stopping half way keeps whole batches, and continuing adds only the rest", async () => {
    const p = await open(apkg(many(450)));
    const real = db.rpc.bind(db);
    let calls = 0;
    const broken = Object.create(db, { rpc: { value: (name: string, args: object) => (name === "import_cards" && ++calls === 2 ? Promise.resolve({ data: null, error: { message: "The computer went to sleep.", code: "X" } }) : real(name, args)) } }) as SupabaseClient;
    const a = p.analysis;
    const options: ImportOptions = { subjectId: null, decks: "tree", name: "Test", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none" };
    await assert.rejects(runImport(broken, { analysis: a, options, plan: makePlan(await matchCards(a.cards, []), options), readMedia: p.readMedia }));
    assert.equal(await total("flashcards"), 200);
    assert.equal((await unfinishedImports(db))[0].saved, 200);
    const r = await run(p);
    assert.equal(r.summary.added, 450);
    assert.equal(r.summary.skipped, 0);
    assert.equal(await total("flashcards"), 450);
    const order = await server.sql("select front from flashcards order by created_at");
    assert.deepEqual(order.map((x) => x.front), many(450).map((n) => n.fields[0]));
  });

  test("two starts at once make one set of cards", async () => {
    const p = await open(apkg(many(60)));
    const results = await Promise.allSettled([run(p), run(p)]);
    assert.ok(results.some((r) => r.status === "fulfilled"));
    assert.equal(await total("flashcards"), 60);
    assert.equal(await total("decks"), 1);
  });

  test("undoing removes the import and its media, and nothing else", async () => {
    const mine = await review.createDeck(db, { name: "Mine" });
    await review.createCard(db, { deck_id: mine.id, front: "hand", back: "made" });
    const p = await open(apkg([...many(220), { guid: "pic", fields: ["<img src=a.png>", "x"] }], { media: { "a.png": png(1) } }));
    const real = db.rpc.bind(db);
    let calls = 0;
    const broken = Object.create(db, { rpc: { value: (name: string, args: object) => (name === "import_cards" && ++calls === 2 ? Promise.resolve({ data: null, error: { message: "stopped", code: "X" } }) : real(name, args)) } }) as SupabaseClient;
    const options: ImportOptions = { subjectId: null, decks: "tree", name: "Test", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none" };
    await assert.rejects(runImport(broken, { analysis: p.analysis, options, plan: makePlan(await matchCards(p.analysis.cards, []), options), readMedia: p.readMedia }));
    const [left] = await unfinishedImports(db);
    // One of the saved cards was studied in the meantime: it and its history stay.
    const [studied] = await server.sql("select id from flashcards where front = 'Q3'");
    const [item] = await review.loadItems(db, [studied.id]);
    await review.submitReview(db, item, 3);

    assert.deepEqual(await undoImport(db, left.id), { removed: 199, kept: 1 });
    assert.deepEqual(await decks(), { Mine: 1, Test: 1 });
    assert.equal(await total("review_logs"), 1);
    assert.equal(server.files.size, 0);
    assert.equal((await unfinishedImports(db)).length, 0);
  });

  test("media is deleted only when no card uses it any more", async () => {
    const p = await open(apkg([{ guid: "a", fields: ["<img src=a.png>", "x"] }, { guid: "b", fields: ["<img src=a.png>", "y"] }], { media: { "a.png": png(1) } }));
    await run(p);
    const [a, b] = await review.listCards(db);
    await review.deleteCard(db, a.id);
    assert.equal(await cleanUpMedia(db), 0);
    await review.deleteCard(db, b.id);
    assert.equal(await cleanUpMedia(db), 1);
    assert.equal(server.files.size, 0);
  });
});

test("5,000 cards import in order within a reasonable time", async () => {
  const t = performance.now();
  const p = await open(apkg(many(5000)));
  const r = await run(p);
  assert.equal(r.summary.added, 5000);
  assert.ok(performance.now() - t < 60_000, `${Math.round(performance.now() - t)} ms`);
});
