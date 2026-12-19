// The review services through the real Supabase client, against PGlite with
// every migration and RLS (tests/support/local-supabase.mjs). Synthetic data.
//
// Run:  npm run test:services

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { dailyActivity, retention, retentionEvents } from "../../lib/review/analytics.ts";
import { addDays, dayKey, todayIn } from "../../lib/review/day.ts";
import { newStoredCard, recallEstimator, reviewCard } from "../../lib/review/scheduler.ts";
import { DEFAULT_CONFIG, selectCards, type StudyConfig } from "../../lib/review/select.ts";
import { cardsOnDay, forecast, forecastBySubject, planDay } from "../../lib/review/workload.ts";
import * as review from "../../lib/services/review.ts";
import { activity, overview } from "../../lib/services/stats.ts";
import { startLocalSupabase } from "../support/local-supabase.mjs";

const TZ = "Asia/Bangkok";
const DAY = 86_400_000;
// Real time, because the database refuses reviews dated in the future. Noon
// keeps "days ago" clear of midnight.
const today = todayIn(TZ, new Date());
const noon = (offset: number) => new Date(today.start.getTime() + offset * DAY + DAY / 2);

let server: Awaited<ReturnType<typeof startLocalSupabase>>;
let db: SupabaseClient;
let deck: review.Deck;

before(async () => {
  server = await startLocalSupabase();
  db = createClient(server.url, server.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.auth.signInWithPassword({ email: "owner@local.test", password: "synthetic" });
  assert.ifError(error);
});
after(() => server.close());

let n = 0;
beforeEach(async () => {
  await server.sql("delete from study_sessions");
  await server.sql("delete from review_logs");
  await server.sql("delete from decks");
  await server.sql("update profiles set settings = '{}', timezone = 'UTC'");
  deck = await review.createDeck(db, { name: `Deck ${++n}` });
});

/** A card in the Review state: learned `reviewedAgo` days ago and due `due` days from now. */
async function learned(due: number, reviewedAgo = 10, front = "Q") {
  const card = await review.createCard(db, { deck_id: deck.id, front, back: "A" }, noon(-reviewedAgo));
  let s = (await reviewCard(await newStoredCard(noon(-reviewedAgo), card.id), 4, noon(-reviewedAgo))).next;
  s = { ...s, dueAt: noon(due).toISOString(), scheduledDays: due + reviewedAgo };
  await server.sql("update review_states set card = $2::jsonb, due = $3, stability = $4, difficulty = $5, reps = 1, fsrs_state = 2, last_review = $6 where card_id = $1", [card.id, JSON.stringify(s), s.dueAt, s.stability, s.difficulty, s.lastReviewAt]);
  return card;
}

const snapshot = async () => JSON.stringify([await server.sql("select * from review_states order by card_id"), await server.sql("select * from review_logs order by id")]);

async function context(now = new Date()) {
  const settings = await review.getReviewSettings(db);
  const cards = await review.listReviewCards(db, await review.listDecks(db));
  const events = await review.listEvents(db, { since: noon(-90) });
  const fails = await review.listEvents(db, { failsOnly: true });
  const plan = planDay(cards, events, settings, today);
  return { cards, events, settings, plan, ctx: { today, now, plan, fails, recall: await recallEstimator(now) } };
}
const cfg = (c: Partial<StudyConfig>): StudyConfig => ({ ...DEFAULT_CONFIG, ...c });

describe("recording reviews", () => {
  test("a new card is reviewed, logged with its answer time, and rescheduled", async () => {
    const card = await review.createCard(db, { deck_id: deck.id, front: "Ohm's law?", back: "V = IR" });
    const [item] = await review.loadItems(db, [card.id]);
    const r = await review.submitReview(db, item, 3, { durationMs: 4200.4 });
    assert.equal(r.recorded, true);
    const [log] = await server.sql("select rating, duration_ms, algorithm_version from review_logs");
    assert.deepEqual(log, { rating: 3, duration_ms: 4200, algorithm_version: "fsrs-6" });
    const [reloaded] = await review.loadItems(db, [card.id]);
    assert.equal(new Date(reloaded.state.due).toISOString(), r.item!.state.due);
    assert.deepEqual(reloaded.state.card, r.item!.state.card);
  });

  test("simultaneous answers from two devices store exactly one review", async () => {
    const card = await learned(0);
    const [a] = await review.loadItems(db, [card.id]);
    const [b] = await review.loadItems(db, [card.id]);
    const results = await Promise.all([review.submitReview(db, a, 3), review.submitReview(db, b, 1), review.submitReview(db, a, 3)]);
    assert.equal(results.filter((r) => r.recorded).length, 1);
    assert.equal((await server.sql("select id from review_logs")).length, 1);
    assert.equal((await server.sql("select reps from review_states"))[0].reps, 2);
  });

  test("retrying after a lost reply does not record the review twice", async () => {
    const card = await learned(0);
    const [item] = await review.loadItems(db, [card.id]);
    const opts = { reviewId: crypto.randomUUID(), now: new Date(), durationMs: 1000 };
    server.fault("drop");
    await assert.rejects(review.submitReview(db, item, 3, opts), /Can't reach the server/);
    const retry = await review.submitReview(db, item, 3, opts);
    assert.equal(retry.recorded, true);
    assert.equal((await server.sql("select id from review_logs")).length, 1);
    const [reloaded] = await review.loadItems(db, [card.id]);
    assert.deepEqual(reloaded.state.card, retry.item!.state.card);
  });

  test("a card without a saved schedule counts as new and can be studied", async () => {
    const card = await review.createCard(db, { deck_id: deck.id, front: "Q", back: "A" });
    await server.sql("delete from review_states");
    const { plan } = await context();
    assert.equal(plan.newTotal, 1);
    const [item] = await review.loadItems(db, [card.id]);
    assert.equal((await review.submitReview(db, item, 3)).recorded, true);
    assert.equal((await review.submitReview(db, item, 3)).recorded, false);
    assert.equal((await server.sql("select reps from review_states"))[0].reps, 1);
  });

  test("the database refuses inconsistent or misdated schedules", async () => {
    const card = await learned(0);
    const [item] = await review.loadItems(db, [card.id]);
    await assert.rejects(review.submitReview(db, item, 3, { now: new Date(Date.now() + DAY) }), /clock is ahead/);
    const r = await reviewCard(item.state.card, 3, new Date());
    const args = {
      p_card_id: card.id, p_rating: 3, p_reviewed_at: r.reviewedAt, p_expected_reps: 1, p_previous_state: r.previous, p_next_card: r.next, p_due: r.due,
      p_stability: r.next.stability, p_difficulty: r.next.difficulty, p_reps: r.next.reps, p_lapses: r.next.lapses, p_fsrs_state: r.next.state,
      p_scheduled_days: 1, p_elapsed_days: 1, p_elapsed_ms: 1, p_algorithm_version: "fsrs-6", p_parameter_set_id: r.parameterSetId,
    };
    for (const bad of [{ p_due: noon(400).toISOString() }, { p_stability: 999 }, { p_reps: 9 }, { p_algorithm_version: "fsrs-7" }, { p_rating: 5 }]) {
      const { error } = await db.rpc("record_review", { ...args, ...bad });
      assert.ok(error, `accepted ${JSON.stringify(bad)}`);
    }
    assert.equal((await server.sql("select id from review_logs")).length, 0);
    // The 17 arguments the app sent before this migration still work.
    const { data, error } = await db.rpc("record_review", args);
    assert.ifError(error);
    assert.equal(data, true);
  });

  test("history is append-only and survives deleting the card", async () => {
    const card = await learned(0);
    const [item] = await review.loadItems(db, [card.id]);
    await review.submitReview(db, item, 3);
    assert.ok((await db.from("review_logs").update({ rating: 1 }).eq("card_id", card.id).select()).error);
    assert.ok((await db.from("review_logs").delete().eq("card_id", card.id).select()).error);
    await review.deleteCard(db, card.id);
    assert.equal(await review.reviewTotal(db), 1);
    const { cards, plan } = await context();
    assert.equal(cards.length, 0);
    assert.equal(plan.answers, 1);
  });
});

describe("study ahead", () => {
  test("practice changes no schedule, history or retention", async () => {
    await learned(2);
    await learned(5);
    const { cards, ctx } = await context();
    const beforeAll = await snapshot();
    const config = cfg({ preset: "ahead", mode: "practice", aheadTo: 3 });
    const chosen = selectCards(cards, config, ctx).cards;
    assert.equal(chosen.length, 1);
    const s = await review.startSession(db, { mode: "practice", title: "Study ahead", config, cardIds: chosen.map((c) => c.id), day: today.key });
    await review.loadItems(db, s.card_ids);
    await review.saveSession(db, s.id, { done_ids: s.card_ids, active_ms: 5000, status: "finished" });
    assert.equal(await snapshot(), beforeAll);
    const { events, plan } = await context();
    assert.equal(retention(retentionEvents(events, TZ)).total, 0);
    assert.equal(plan.completed, 0);
  });

  test("an early review is real: one event, FSRS-6 schedule, left out of true retention", async () => {
    const card = await learned(5, 10);
    const [item] = await review.loadItems(db, [card.id]);
    const now = new Date();
    const expected = await reviewCard(item.state.card, 3, now);
    const r = await review.submitReview(db, item, 3, { now });
    assert.equal(r.item!.state.due, expected.due);
    const logs = await server.sql("select previous_state->>'dueAt' as due, algorithm_version from review_logs");
    assert.deepEqual(logs, [{ due: noon(5).toISOString(), algorithm_version: "fsrs-6" }]);
    assert.ok(new Date(r.item!.state.due) > noon(5), "the new date is later than the old one");
    const { events, plan } = await context();
    assert.equal(events.length, 1);
    assert.equal(retention(retentionEvents(events, TZ)).total, 0);
    assert.equal(plan.completed, 1);
  });
});

describe("forecast and backlog", () => {
  test("matches stored due dates, never writes, and follows a real review", async () => {
    const first = await learned(-40, 60);
    await learned(-2);
    await learned(0);
    await learned(1);
    await learned(1);
    await learned(20);
    const run = async () => {
      const c = await context();
      return { ...c, rows: forecast(c.cards, today, 30, c.plan, c.settings, 15) };
    };
    const beforeAll = await snapshot();
    const { rows, cards, plan } = await run();
    assert.equal(await snapshot(), beforeAll);
    assert.deepEqual([rows[0].overdue, rows[0].due, rows[0].backlog], [2, 1, 3]);
    assert.deepEqual([rows[1].due, rows[1].backlog], [2, 5]);
    assert.equal(cardsOnDay(cards, today, addDays(today.key, 1)).length, 2);
    assert.equal(rows[29].backlog, 6);
    assert.deepEqual([plan.overdue, plan.dueToday], [2, 1]);
    assert.equal(await review.overdueCount(db, today), 2);
    assert.equal((await overview(db)).dueNow, 3);

    const [item] = await review.loadItems(db, [first.id]);
    const r = await review.submitReview(db, item, 3);
    const next = await run();
    assert.equal(next.rows[0].overdue, 1);
    const day = next.rows.find((x) => x.day === dayKey(r.item!.state.due, TZ));
    if (day) assert.ok(day.due >= 1);
    await review.deleteCard(db, first.id);
    assert.equal((await run()).cards.length, 5, "deleted cards leave the forecast");
  });

  test("each stored subject gets its own forecast, and reading it writes nothing", async () => {
    const subject = async (name: string) => {
      const { data, error } = await db.from("subjects").insert({ name, learning_area: "engineering" }).select("id").single();
      assert.ifError(error);
      return data!.id as string;
    };
    const [maths, physics] = [await subject("Forecast maths"), await subject("Forecast physics")];
    const run = async (days: number) => {
      const { cards, events, settings } = await context();
      return new Map(forecastBySubject(cards, events, today, days, settings).map((f) => [f.subjectId, f]));
    };
    await review.updateDeck(db, deck.id, { name: deck.name, subject_id: maths });
    await learned(-2);
    await learned(1);
    await learned(12);
    assert.deepEqual([...(await run(7)).keys()], [maths]);

    // A card's own subject wins over its deck's, so the card moves and is not counted in both.
    const moved = await learned(1);
    await server.sql("update flashcards set subject_id = $2 where id = $1", [moved.id, physics]);
    const before = await snapshot();
    const week = await run(7), month = await run(30);
    assert.equal(await snapshot(), before);
    assert.deepEqual([week.get(maths)!.total, week.get(physics)!.total], [2, 1]);
    assert.deepEqual([month.get(maths)!.total, month.get(physics)!.total], [3, 1]);
    assert.deepEqual([week.get(maths)!.rows[0].overdue, week.get(maths)!.rows[1].due, month.get(maths)!.rows[12].due], [1, 1, 1]);
  });

  test("catching up reviews overdue cards without resetting them", async () => {
    const late = await learned(-9, 20);
    const { cards, ctx } = await context();
    const chosen = selectCards(cards, cfg({ preset: "catchup", backlogCount: 5 }), ctx).cards;
    assert.deepEqual(chosen.map((c) => c.id), [late.id]);
    const [item] = await review.loadItems(db, [late.id]);
    await review.submitReview(db, item, 3);
    const [s] = await server.sql("select reps, fsrs_state from review_states");
    assert.deepEqual(s, { reps: 2, fsrs_state: 2 });
  });
});

describe("settings", () => {
  test("defaults, partial changes, and other profile data are kept", async () => {
    await server.sql(`update profiles set settings = '{"subjects_seeded": true}'`);
    const d = await review.getReviewSettings(db);
    assert.deepEqual([d.timezone, d.newPerDay], [TZ, 10]);
    await review.saveReviewSettings(db, { newPerDay: 4 });
    const s = await review.saveReviewSettings(db, { timezone: "UTC", maxReviewsPerDay: 50 });
    assert.deepEqual([s.timezone, s.newPerDay, s.maxReviewsPerDay], ["UTC", 4, 50]);
    assert.deepEqual(await review.getReviewSettings(db), s);
    const [p] = await server.sql("select settings->'subjects_seeded' as seeded, timezone from profiles");
    assert.deepEqual(p, { seeded: true, timezone: "UTC" });
  });

  test("pausing new cards changes no schedule", async () => {
    await learned(0);
    await review.createCard(db, { deck_id: deck.id, front: "New", back: "" });
    const beforeAll = await snapshot();
    assert.equal((await context()).plan.newAvailable, 1);
    await review.saveReviewSettings(db, { today: { day: today.key, extraNew: 0, extraReviews: 0, pauseNew: true } });
    const { plan } = await context();
    assert.deepEqual([plan.newAvailable, plan.dueToday], [0, 1]);
    assert.equal(await snapshot(), beforeAll);
  });
});

describe("sessions", () => {
  test("an unfinished session can be resumed the same day; a new one replaces it", async () => {
    const card = await learned(0);
    const start = () => review.startSession(db, { mode: "review", title: "Due", config: DEFAULT_CONFIG, cardIds: [card.id], day: today.key });
    const a = await start();
    assert.equal((await review.openSession(db, today.key))?.id, a.id);
    assert.equal(await review.openSession(db, addDays(today.key, 1)), null);
    const b = await start();
    assert.equal((await review.openSession(db, today.key))?.id, b.id);
    assert.equal((await review.getSession(db, a.id))?.status, "ended");
    await review.saveSession(db, b.id, { status: "finished" });
    assert.equal(await review.openSession(db, today.key), null);
  });
});

test("history longer than one API page is read completely", async () => {
  const card = await learned(0);
  const state = JSON.stringify({ state: 2, dueAt: noon(-1).toISOString(), scheduledDays: 3 });
  await server.sql(
    `insert into review_logs (user_id, card_id, rating, reviewed_at, previous_state, resulting_state, scheduled_days, elapsed_days, elapsed_ms, algorithm_version, parameter_set_id)
     select user_id, card_id, 1 + i % 4, $1::timestamptz - make_interval(secs => i), $2::jsonb, $2::jsonb, 1, 1, 1, 'fsrs-6', 'x' from review_states, generate_series(1, 2300) i where card_id = $3`,
    [noon(-1).toISOString(), state, card.id],
  );
  const events = await review.listEvents(db, { since: noon(-3) });
  assert.equal(events.length, 2300);
  assert.equal(dailyActivity(events, today, 7)[5].answers, 2300);
  assert.equal((await activity(db, 7))[5].reviews, 2300);
  assert.equal(await review.againRate(db), 575 / 2300);
});
