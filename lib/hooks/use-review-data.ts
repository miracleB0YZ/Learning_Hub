"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, dayStart, todayIn } from "@/lib/review/day";
import { recallEstimator } from "@/lib/review/scheduler";
import { PRESETS, type SelectContext, selectCards, type StudyConfig } from "@/lib/review/select";
import { estimateTime, planDay } from "@/lib/review/workload";
import { getReviewSettings, listDecks, listEvents, listReviewCards, openSession, startSession } from "@/lib/services/review";
import type { Db } from "@/lib/services/db";
import { useAsync } from "./use-async";
import { useDb } from "./use-db";

async function load(db: Db, opts: { days: number; fails: boolean }) {
  const now = new Date();
  const [settings, decks] = await Promise.all([getReviewSettings(db), listDecks(db)]);
  const today = todayIn(settings.timezone, now);
  const since = dayStart(addDays(today.key, 1 - opts.days), today.tz);
  const [cards, events, fails, session, recallOf] = await Promise.all([
    listReviewCards(db, decks),
    listEvents(db, { since }),
    opts.fails ? listEvents(db, { failsOnly: true }) : Promise.resolve([]),
    openSession(db, today.key),
    recallEstimator(now),
  ]);
  const recent = events.filter((e) => Date.parse(e.at) >= dayStart(addDays(today.key, -29), today.tz).getTime());
  const plan = planDay(cards, events, settings, today);
  const context: SelectContext = { today, now, plan, fails, recall: recallOf };
  return { now, today, settings, decks, cards, events, fails, session, plan, context, time: estimateTime(recent, settings) };
}

export type ReviewData = Awaited<ReturnType<typeof load>>;

/** Schedules, recent history and preferences for the review pages. Reloads when the tab is shown again. */
export function useReviewData(opts: { days?: number; fails?: boolean } = {}) {
  const db = useDb();
  const { days = 30, fails = false } = opts;
  const data = useAsync(async () => (db ? load(db, { days, fails }) : null), [db, days, fails]);
  const { reload } = data;
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [reload]);
  return data;
}

/** Saves a session for the chosen cards and opens it. */
export function useStartStudy() {
  const db = useDb();
  const router = useRouter();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = useCallback(
    async (data: ReviewData, config: StudyConfig, scope?: string) => {
      if (!db || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const { cards } = selectCards(data.cards, config, data.context);
        const s = await startSession(db, {
          mode: config.mode,
          title: scope ? `${PRESETS[config.preset].label} · ${scope}` : PRESETS[config.preset].label,
          config,
          cardIds: cards.map((c) => c.id),
          day: data.today.key,
        });
        router.push(`/review/study?session=${s.id}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The session could not be started.");
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [db, router],
  );
  return useMemo(() => ({ start, busy, error }), [start, busy, error]);
}
