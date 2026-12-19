import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dailyActivity, ratingCounts, retention, retentionEvents, studyMs, weeklyActivity } from "../../lib/review/analytics.ts";
import { addDays, dayKey, dayStart, daysBetween, isTimeZone, todayIn } from "../../lib/review/day.ts";
import { newStoredCard, recallEstimator, reviewCard } from "../../lib/review/scheduler.ts";
import { DEFAULT_CONFIG, selectCards, type SelectContext, type StudyConfig } from "../../lib/review/select.ts";
import { advance, nextCard, remainingItems, splitQueue } from "../../lib/review/session.ts";
import { DEFAULT_SETTINGS, parseSettings, type ReviewSettings } from "../../lib/review/settings.ts";
import { backlogBuckets, cardsOnDay, estimateTime, forecast, forecastBySubject, formatDuration, groupCounts, NO_FILTER, planDay, type ReviewCard, type ReviewEvent } from "../../lib/review/workload.ts";

const TZ = "Asia/Bangkok"; // UTC+7
const NOW = new Date("2026-12-19T03:00:00Z"); // 10:00 in Bangkok
const T = todayIn(TZ, NOW);
const local = (day: number, time = "12:00") => new Date(`${addDays("2026-12-19", day)}T${time}:00+07:00`).toISOString();

let seq = 0;
const card = (c: Partial<ReviewCard> = {}): ReviewCard => ({
  id: `c${String(++seq).padStart(4, "0")}`, deckId: "d1", subjectId: "s1", createdAt: local(-30), state: 2, due: local(0), stability: 10, difficulty: 5, reps: 3, lapses: 0, lastReview: local(-10), ...c,
});
const fresh = (c: Partial<ReviewCard> = {}) => card({ state: 0, due: local(-1), reps: 0, stability: 0, difficulty: 0, lastReview: null, ...c });
const event = (cardId: string | null, at: string, e: Partial<ReviewEvent> = {}): ReviewEvent => ({ id: `e${++seq}`, cardId, rating: 3, at, prevState: 2, prevDue: at, prevScheduledDays: 5, durationMs: 10_000, ...e });
const settings = (s: Partial<ReviewSettings> = {}): ReviewSettings => ({ ...DEFAULT_SETTINGS, ...s });
const ids = (cards: readonly ReviewCard[]) => cards.map((c) => c.id);

describe("calendar days", () => {
  test("a day runs midnight to midnight in the chosen zone", () => {
    assert.equal(T.key, "2026-12-19");
    assert.equal(T.start.toISOString(), "2026-12-18T17:00:00.000Z");
    assert.equal(T.end.toISOString(), "2026-12-19T17:00:00.000Z");
    assert.equal(dayKey("2026-12-19T16:59:59.999Z", TZ), "2026-12-19");
    assert.equal(dayKey("2026-12-19T17:00:00Z", TZ), "2026-12-20");
    assert.equal(dayKey("2026-12-19T17:00:00Z", "UTC"), "2026-12-19");
  });
  test("clock changes keep days whole", () => {
    assert.equal(dayStart("2026-03-08", "America/New_York").toISOString(), "2026-03-08T05:00:00.000Z");
    assert.equal(dayStart("2026-03-09", "America/New_York").toISOString(), "2026-03-09T04:00:00.000Z");
    // Midnight doesn't exist on this day in Santiago; the day starts at 01:00.
    const s = dayStart("2026-09-06", "America/Santiago");
    assert.equal(dayKey(s, "America/Santiago"), "2026-09-06");
    assert.equal(dayKey(s.getTime() - 1, "America/Santiago"), "2026-09-05");
  });
  test("helpers", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(daysBetween("2026-12-19", "2027-01-02"), 14);
    assert.equal(isTimeZone("Asia/Tokyo"), true);
    assert.equal(isTimeZone("Mars/Base"), false);
  });
});

describe("settings", () => {
  test("Bangkok unless a zone was chosen; bad values fall back", () => {
    assert.equal(parseSettings({}, "UTC").timezone, TZ);
    assert.equal(parseSettings({}, "Asia/Tokyo").timezone, "Asia/Tokyo");
    assert.equal(parseSettings({ review: { timezone: "UTC" } }, "UTC").timezone, "UTC");
    const s = parseSettings({ review: { newPerDay: -5, maxReviewsPerDay: "x", dailyTarget: 40 } });
    assert.deepEqual([s.newPerDay, s.maxReviewsPerDay, s.dailyTarget], [10, null, 40]);
  });
});

describe("daily plan", () => {
  test("due, overdue and new are separate, and a card counts once", () => {
    const relearning = card({ state: 3, due: local(0, "10:10") });
    const cards = [card({ due: local(0, "23:59") }), card({ due: local(0, "00:00") }), card({ due: local(-1, "23:59") }), card({ due: local(1, "00:00") }), relearning, card({ state: 1, due: local(0, "10:05") }), fresh(), fresh({ due: null })];
    // Three answers on the same relearning card today.
    const events = [event(relearning.id, local(0, "09:00"), { rating: 1 }), event(relearning.id, local(0, "09:20"), { rating: 1, prevState: 3 }), event(relearning.id, local(0, "09:40"), { rating: 1, prevState: 3 })];
    const p = planDay(cards, events, settings(), T);
    assert.deepEqual([p.dueToday, p.overdue, p.newTotal, p.learning, p.relearning], [4, 1, 2, 1, 1]);
    assert.deepEqual([p.completed, p.remaining, p.answers], [0, 7, 3]);
  });

  test("completed cards and the new-card limit follow the local day", () => {
    const a = card({ due: local(9) }), b = card({ due: local(1), state: 2 });
    const events = [event(a.id, local(0, "00:00")), event(b.id, local(0, "09:00"), { prevState: 0 }), event(a.id, local(-1, "23:59"))];
    const p = planDay([a, b, fresh(), fresh(), fresh()], events, settings({ newPerDay: 3 }), T);
    assert.deepEqual([p.completed, p.answers, p.newAvailable], [2, 2, 2]);
  });

  test("a review cap hides cards but reports them, and never holds back a card already started today", () => {
    const again = card({ state: 3, due: local(0) });
    const cards = [again, ...Array.from({ length: 5 }, () => card({ due: local(-2) }))];
    const events = [event(again.id, local(0, "09:00"), { rating: 1 })];
    const capped = settings({ maxReviewsPerDay: 3 });
    const p = planDay(cards, events, capped, T);
    assert.deepEqual([p.overdue, p.dueToday, p.hiddenByCap, p.remaining, p.reviewAllowance], [5, 1, 3, 3, 2]);
    const more = planDay(cards, events, { ...capped, today: { day: T.key, extraReviews: 2, extraNew: 0, pauseNew: false } }, T);
    assert.equal(more.hiddenByCap, 1);
    const stale = planDay(cards, events, { ...capped, today: { day: "2026-12-18", extraReviews: 2, extraNew: 0, pauseNew: false } }, T);
    assert.equal(stale.hiddenByCap, 3, "yesterday's increase is over");
  });

  test("a high backlog suggests pausing; only the chosen setting pauses", () => {
    const cards = [card({ due: local(-1) }), card({ due: local(-1) }), fresh()];
    const s = settings({ backlogThreshold: 1 });
    const p = planDay(cards, [], s, T);
    assert.deepEqual([p.pauseSuggested, p.newPaused, p.newAvailable], [true, null, 1]);
    const auto = planDay(cards, [], { ...s, autoPauseNew: true }, T);
    assert.deepEqual([auto.newPaused, auto.newAvailable, auto.overdue], ["backlog", 0, 2]);
  });

  test("groups and filters", () => {
    const cards = [card(), card({ subjectId: "s2", deckId: "d2" }), card({ subjectId: "s2", deckId: "d2", due: local(-3) }), fresh({ subjectId: null })];
    const g = groupCounts(cards, [], T, (c) => c.subjectId);
    assert.deepEqual(g.map((x) => [x.id, x.due, x.overdue, x.fresh]), [["s2", 1, 1, 0], ["s1", 1, 0, 0], [null, 0, 0, 1]]);
    assert.equal(planDay(cards, [], settings(), T, { subjectIds: ["s2"], deckIds: [] }).remaining, 2);
  });
});

describe("forecast", () => {
  const cards = [card({ due: local(-5) }), card({ due: local(0, "23:59") }), card({ due: local(1, "00:00") }), card({ due: local(1, "23:59") }), card({ due: local(6) }), card({ due: local(29) }), card({ due: local(30) }), ...Array.from({ length: 12 }, () => fresh())];
  const plan = planDay(cards, [], settings(), T);
  test("scheduled days, backlog and planned new cards", () => {
    const f = forecast(cards, T, 30, plan, settings(), 10);
    assert.deepEqual(f.slice(0, 3).map((d) => [d.day, d.due, d.overdue, d.newPlanned, d.backlog]), [["2026-12-19", 1, 1, 10, 2], ["2026-12-20", 2, 0, 2, 4], ["2026-12-21", 0, 0, 0, 4]]);
    assert.deepEqual([f[6].due, f[29].due, f[29].backlog], [1, 1, 6]);
    assert.equal(f[0].seconds, 120);
    assert.equal(f.reduce((n, d) => n + d.due + d.overdue, 0), f[29].backlog);
    assert.equal(forecast(cards, T, 7, plan, settings(), 10).length, 7);
  });
  test("the cards behind a day", () => {
    assert.equal(cardsOnDay(cards, T, "2026-12-20").length, 2);
    assert.equal(cardsOnDay(cards, T, T.key).length, 2, "today includes overdue");
  });
  test("reading a forecast leaves cards untouched", () => {
    const before = JSON.stringify(cards);
    forecast(cards, T, 30, plan, settings(), 10);
    backlogBuckets(cards, T);
    assert.equal(JSON.stringify(cards), before);
  });
});

describe("forecast by subject", () => {
  const cards = [
    card({ subjectId: "math", due: local(-3) }), card({ subjectId: "math", due: local(0, "23:59") }), card({ subjectId: "math", due: local(1, "00:00") }), card({ subjectId: "math", due: local(10) }),
    card({ subjectId: "ja", due: local(1) }), card({ subjectId: "ja", due: local(1, "23:59") }), card({ subjectId: "ja", due: local(25) }),
    card({ subjectId: "far", due: local(40) }), fresh({ subjectId: "new" }), card({ subjectId: null, due: local(2) }),
  ];
  const run = (days: number, list = cards, events: ReviewEvent[] = []) => new Map(forecastBySubject(list, events, T, days, settings()).map((f) => [f.subjectId, f]));

  test("every subject with cards has its own forecast, holding only its cards", () => {
    const f = run(7);
    assert.deepEqual([...f.keys()], ["math", "ja", "far", "new", null]);
    assert.deepEqual(f.get("math")!.rows.map((r) => r.due + r.overdue), [2, 1, 0, 0, 0, 0, 0]);
    assert.deepEqual(f.get("ja")!.rows.map((r) => r.due + r.overdue), [0, 2, 0, 0, 0, 0, 0]);
    assert.equal(f.get("math")!.overdue, 1);
    assert.deepEqual([f.get("far")!.total, f.get("new")!.total, f.get("new")!.newCards], [0, 0, 1]);
  });

  test("7, 14 and 30 days change every subject, and no card is counted twice", () => {
    for (const [days, math, ja] of [[7, 3, 2], [14, 4, 2], [30, 4, 3]]) {
      const f = run(days);
      assert.deepEqual([f.get("math")!.total, f.get("ja")!.total], [math, ja]);
      for (const x of f.values()) {
        assert.equal(x.rows.length, days);
        assert.equal(x.rows[days - 1].backlog, x.total);
      }
      const all = forecast(cards, T, days, planDay(cards, [], settings(), T), settings(), 10);
      all.forEach((r, i) => assert.equal([...f.values()].reduce((n, x) => n + x.rows[i].due + x.rows[i].overdue, 0), r.due + r.overdue));
    }
  });

  test("a new subject appears with its first card", () => {
    assert.equal(run(7).has("chem"), false);
    assert.equal(run(7, [...cards, card({ subjectId: "chem", due: local(3) })]).get("chem")!.rows[3].due, 1);
  });

  test("days follow the configured time zone", () => {
    const utc = todayIn("UTC", NOW);
    const [f] = forecastBySubject([card({ due: "2026-12-19T18:00:00Z" })], [], utc, 7, settings({ timezone: "UTC" }));
    assert.equal(f.rows[0].due, 1);
    assert.equal(run(7, [card({ due: "2026-12-19T18:00:00Z" })]).get("s1")!.rows[1].due, 1);
  });

  test("study time uses the subject's own timed answers, or is left out", () => {
    const events = cards.slice(0, 4).flatMap((c) => [1, 2, 3].map((d) => event(c.id, local(-d), { durationMs: 20_000 })));
    const f = run(7, cards, [...events, event(null, local(-1)), event(cards[4].id, local(-1))]);
    assert.equal(f.get("math")!.time!.secondsPerCard, 20);
    assert.equal(f.get("math")!.rows[0].seconds, 40);
    assert.equal(f.get("ja")!.time, null);
  });

  test("leaves cards untouched", () => {
    const before = JSON.stringify(cards);
    run(30);
    assert.equal(JSON.stringify(cards), before);
  });
});

test("backlog buckets use calendar days", () => {
  const days = [0, 1, 3, 4, 7, 8, 30, 31, 200];
  const b = backlogBuckets([...days.map((d) => card({ due: local(-d, "23:30") })), card({ due: local(1) }), fresh()], T);
  assert.deepEqual(Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.length])), { today: 1, "1-3": 2, "4-7": 2, "8-30": 2, "30+": 2 });
});

describe("choosing cards", () => {
  const ctx = (cards: ReviewCard[], s = settings(), fails: ReviewEvent[] = [], recall: SelectContext["recall"] = () => null): SelectContext => ({ today: T, now: NOW, plan: planDay(cards, fails, s, T), fails, recall });
  const cfg = (c: Partial<StudyConfig>): StudyConfig => ({ ...DEFAULT_CONFIG, ...c });

  test("today's plan respects both limits", () => {
    const cards = [card({ due: local(-1) }), card(), card(), fresh(), fresh()];
    const sel = selectCards(cards, cfg({ preset: "today" }), ctx(cards, settings({ maxReviewsPerDay: 2, newPerDay: 1 })));
    assert.deepEqual(ids(sel.cards), [cards[0].id, cards[1].id, cards[3].id]);
  });

  test("study ahead takes future cards only, by original due date", () => {
    const cards = [card(), card({ due: local(3) }), card({ due: local(1, "00:00") }), card({ due: local(4, "00:00") }), fresh()];
    const ahead = selectCards(cards, cfg({ preset: "ahead", mode: "practice", aheadTo: 3 }), ctx(cards));
    assert.deepEqual(ids(ahead.cards), [cards[2].id, cards[1].id]);
    assert.equal(selectCards(cards, cfg({ preset: "ahead", mode: "early", aheadFrom: 4, aheadTo: 4 }), ctx(cards)).cards.length, 1);
    assert.equal(selectCards(cards, cfg({ preset: "ahead", mode: "review" }), ctx(cards)).cards.length, 0, "normal review never takes cards early");
  });

  test("catch-up: today's cards first, then the chosen number by recall", () => {
    const [today, a, b, c] = [card(), card({ due: local(-9) }), card({ due: local(-5) }), card({ due: local(-2) })];
    const cards = [c, b, a, today];
    const recall = (x: ReviewCard) => ({ [a.id]: 0.8, [b.id]: 0.3, [c.id]: 0.6 })[x.id] ?? null;
    const pick = (o: Partial<StudyConfig>, r: SelectContext["recall"] = recall) => ids(selectCards(cards, cfg({ preset: "catchup", backlogCount: 2, ...o }), ctx(cards, settings(), [], r)).cards);
    assert.deepEqual(pick({}), [today.id, b.id, c.id]);
    assert.deepEqual(pick({ backlogOrder: "best-known" }), [today.id, a.id, c.id]);
    assert.deepEqual(pick({}, () => null), [today.id, a.id, b.id], "without recall: oldest due date first");
  });

  test("forgotten, again and difficult use real history; new cards are never difficult", () => {
    const cards = [card({ lapses: 4, due: local(5) }), card({ due: local(5) }), card({ due: local(5) }), fresh(), card()];
    const fails = [event(cards[1].id, local(-2), { rating: 1 }), event(cards[2].id, local(-40), { rating: 1 }), event(cards[3].id, local(-1), { rating: 1, prevState: 1 })];
    const pick = (o: Partial<StudyConfig>) => ids(selectCards(cards, cfg({ mode: "practice", ...o }), ctx(cards, settings(), fails)).cards);
    assert.deepEqual(pick({ preset: "forgotten" }), [cards[1].id]);
    assert.deepEqual(pick({ preset: "again" }).sort(), [cards[1].id, cards[2].id, cards[3].id]);
    assert.deepEqual(pick({ preset: "difficult" }), [cards[0].id]);
  });

  test("several subjects, a card limit, and due-only normal review", () => {
    const cards = [card({ subjectId: "a" }), card({ subjectId: "b", due: local(3) }), card({ subjectId: "c" }), card({ subjectId: "a" })];
    const all = { preset: "all" as const, subjectIds: ["a", "b"] };
    assert.equal(selectCards(cards, cfg({ ...all, mode: "practice" }), ctx(cards)).cards.length, 3);
    assert.equal(selectCards(cards, cfg({ ...all, mode: "review" }), ctx(cards)).cards.length, 2);
    assert.equal(selectCards(cards, cfg({ ...all, mode: "early", limit: 1 }), ctx(cards)).cards.length, 1);
    assert.equal(selectCards(cards, cfg({ ...NO_FILTER, preset: "new-preview", mode: "practice" }), ctx(cards)).cards.length, 0);
  });
});

describe("time estimates", () => {
  test("fallback without history; median that ignores interruptions with it", () => {
    const few = Array.from({ length: 9 }, (_, i) => event(`x${i}`, local(-1)));
    assert.deepEqual(estimateTime(few, settings({ fallbackSeconds: 20 })), { secondsPerCard: 20, source: "fallback", samples: 9 });
    const many = [...Array.from({ length: 10 }, (_, i) => event(`x${i}`, local(-1), { durationMs: 8_000 })), event("y", local(-1), { durationMs: 900_000 }), event("z", local(-1), { durationMs: null })];
    const e = estimateTime(many, settings());
    assert.deepEqual([e.source, e.samples, e.secondsPerCard], ["history", 10, 8]);
    // Every card answered twice a day costs twice the time.
    const twice = [...many, ...many.map((x) => ({ ...x, id: `${x.id}b` }))];
    assert.equal(estimateTime(twice, settings()).secondsPerCard, 16);
  });
  test("labels", () => assert.deepEqual([0, 45, 720, 3900].map(formatDuration), ["0 min", "45 s", "12 min", "1 h 5 min"]));
});

describe("statistics", () => {
  test("true retention: due Review cards, first answer of the day", () => {
    const events = [
      event("a", local(0, "09:00"), { rating: 1 }),
      event("a", local(0, "09:10"), { rating: 3, prevState: 3 }),
      event("b", local(0), { rating: 2 }),
      event("c", local(0), { prevDue: local(1) }), // early
      event("d", local(0, "08:00"), { prevDue: local(0, "20:00") }), // due later the same day
      event("e", local(0), { prevState: 1 }), // learning step
    ];
    assert.deepEqual(retention(retentionEvents(events, TZ)), { total: 3, kept: 2, rate: 2 / 3 });
    assert.equal(retention([]).rate, null);
    assert.deepEqual(ratingCounts(events), { 1: 1, 2: 1, 3: 4, 4: 0 });
  });
  test("activity counts answers and unique cards per local day", () => {
    const events = [event("a", local(0, "00:00")), event("a", local(0, "01:00")), event("b", local(-1, "23:59"), { durationMs: 3_000_000 })];
    const days = dailyActivity(events, T, 14);
    assert.deepEqual(days.slice(-2).map((d) => [d.answers, d.cards, d.ms]), [[1, 1, 300_000], [2, 1, 20_000]]);
    assert.deepEqual(weeklyActivity(days).map((w) => w.answers), [0, 3]);
    assert.equal(studyMs(events), 320_000);
  });
});

describe("session order", () => {
  const q = (id: string, state: number, due: string, last: string | null = null) => ({ card: { id }, state: { due, fsrs_state: state, last_review: last } });
  test("forgotten cards return after their wait, and close out the session", () => {
    const a = q("a", 2, local(0)), b = q("b", 2, local(0));
    let queue = advance({ main: [a, b], later: [] }, "a", q("a", 3, new Date(NOW.getTime() + 600_000).toISOString()));
    assert.equal(nextCard(queue, NOW)!.card.id, "b");
    assert.equal(nextCard(queue, new Date(NOW.getTime() + 600_000))!.card.id, "a");
    queue = advance(queue, "b", q("b", 2, local(4)));
    assert.equal(nextCard(queue, NOW)!.card.id, "a", "nothing else is left, so it is shown early");
    assert.equal(nextCard(advance(queue, "a", q("a", 2, local(1))), NOW), null);
  });
  test("resuming skips finished cards and cards answered elsewhere", () => {
    const at = { startedAt: local(0, "09:00"), endOfToday: T.end };
    const items = [q("done", 2, local(0)), q("elsewhere", 2, local(6), local(0, "09:30")), q("left", 2, local(0), local(-5)), q("step", 1, local(0, "10:05"), local(0, "09:55")), q("new", 0, local(-1))];
    assert.deepEqual(remainingItems(items, "review", ["done"], at).map((i) => i.card.id), ["left", "step", "new"]);
    assert.deepEqual(remainingItems([q("future", 2, local(6)), ...items], "early", ["done"], at).map((i) => i.card.id), ["future", "left", "step", "new"]);
    assert.equal(remainingItems(items, "practice", [], at).length, 5);
    assert.deepEqual(splitQueue(items, NOW).later.map((i) => i.card.id), ["step"]);
  });
});

describe("FSRS-6 early review (installed library)", () => {
  test("uses the real elapsed time: less gain than on time, never a manual interval", async () => {
    const t0 = new Date("2026-01-01T05:00:00Z");
    const at = (d: number) => new Date(t0.getTime() + d * 86_400_000);
    const learned = (await reviewCard(await newStoredCard(t0), 4, t0)).next;
    assert.equal(learned.scheduledDays, 8);
    const early = await reviewCard(learned, 3, at(3));
    const onTime = await reviewCard(learned, 3, at(8));
    const late = await reviewCard(learned, 3, at(20));
    assert.ok(learned.stability < early.next.stability && early.next.stability < onTime.next.stability && onTime.next.stability < late.next.stability);
    assert.equal(early.next.reps, learned.reps + 1);
    assert.equal(early.next.lastReviewAt, at(3).toISOString());
    assert.ok(new Date(early.due) > at(3));
    const recall = await recallEstimator(at(8));
    const r = recall({ state: 2, stability: learned.stability, difficulty: learned.difficulty, lastReview: learned.lastReviewAt })!;
    assert.ok(Math.abs(r - 0.9) < 0.01, `recall at the due date is ${r}`);
    assert.equal(recall({ state: 0, stability: 0, difficulty: 0, lastReview: null }), null);
  });
});
