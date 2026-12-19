import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALGORITHM_VERSION,
  formatInterval,
  getScheduler,
  newStoredCard,
  previewIntervals,
  reviewCard,
} from "../../lib/review/scheduler.ts";

const T0 = new Date("2026-01-01T00:00:00.000Z");

test("scheduler is explicitly FSRS-6 (21 weights), not the FSRS-7 default", async () => {
  const s = await getScheduler();
  const weights = (s.config as { weights: number[] }).weights;
  assert.equal(weights.length, 21);
  assert.equal(ALGORITHM_VERSION, "fsrs-6");
});

test("new card is due immediately and has no history", async () => {
  const c = await newStoredCard(T0);
  assert.equal(c.reps, 0);
  assert.equal(c.state, 0);
  assert.equal(c.dueAt, T0.toISOString());
  assert.equal(c.lastReviewAt, null);
});

test("Good on a new card enters the 10 minute learning step (FSRS-6 default steps)", async () => {
  const r = await reviewCard(await newStoredCard(T0), 3, T0);
  assert.equal(r.next.state, 1);
  assert.equal(r.due, "2026-01-01T00:10:00.000Z");
  assert.equal(r.next.reps, 1);
  assert.equal(r.elapsedMs, 0);
  // FSRS-6 initial stability for Good is w[2].
  assert.equal(r.next.stability, 2.3065);
});

test("a deterministic review sequence survives a JSON round-trip", async () => {
  let card = await newStoredCard(T0);
  let now = T0;
  const dues: string[] = [];
  for (const grade of [3, 3, 3, 1, 3] as const) {
    const r = await reviewCard(JSON.parse(JSON.stringify(card)), grade, now);
    card = r.next;
    dues.push(r.due);
    now = new Date(r.due);
  }
  assert.deepEqual(dues, [
    "2026-01-01T00:10:00.000Z",
    "2026-01-03T00:10:00.000Z",
    "2026-01-14T00:10:00.000Z",
    "2026-01-14T00:20:00.000Z",
    "2026-01-16T00:20:00.000Z",
  ]);
  assert.equal(card.lapses, 1);
});

test("elapsed time uses precise timestamps, not calendar days", async () => {
  const first = await reviewCard(await newStoredCard(T0), 3, T0);
  const later = new Date(T0.getTime() + 36 * 3600_000); // 1.5 days later
  const second = await reviewCard(first.next, 3, later);
  assert.equal(second.elapsedMs, 36 * 3600_000);
  assert.equal(second.elapsedDays, 1.5);
});

test("preview gives increasing intervals Again < Hard < Good < Easy", async () => {
  const p = await previewIntervals(await newStoredCard(T0), T0);
  const t = [1, 2, 3, 4].map((g) => new Date(p[g as 1 | 2 | 3 | 4]).getTime());
  assert.ok(t[0] < t[1] && t[1] < t[2] && t[2] < t[3]);
});

test("invalid grades are rejected", async () => {
  await assert.rejects(reviewCard(await newStoredCard(T0), 5 as 1, T0));
});

test("interval labels", () => {
  assert.equal(formatInterval(T0.toISOString(), "2026-01-01T00:10:00.000Z"), "10m");
  assert.equal(formatInterval(T0.toISOString(), "2026-01-03T00:00:00.000Z"), "2d");
});
