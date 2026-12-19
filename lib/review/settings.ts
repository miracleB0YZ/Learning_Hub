import { DEFAULT_TIME_ZONE, isTimeZone } from "./day.ts";

/** Study preferences, stored in profiles.settings.review (time zone also in profiles.timezone). */
export interface ReviewSettings {
  timezone: string;
  newPerDay: number;
  /** null: no cap. */
  maxReviewsPerDay: number | null;
  /** Cards per day; null: use today's own workload. */
  dailyTarget: number | null;
  dailyMinutes: number | null;
  /** More overdue cards than this counts as a high backlog. */
  backlogThreshold: number;
  autoPauseNew: boolean;
  /** Overdue cards to add per day in Catch-Up Mode. */
  backlogPerDay: number | null;
  /** Seconds per card until enough answers have been timed. */
  fallbackSeconds: number;
  /** One-day adjustments. Ignored once the day is over. */
  today: { day: string; extraReviews: number; extraNew: number; pauseNew: boolean } | null;
}

export const DEFAULT_SETTINGS: ReviewSettings = {
  timezone: DEFAULT_TIME_ZONE,
  newPerDay: 10,
  maxReviewsPerDay: null,
  dailyTarget: null,
  dailyMinutes: null,
  backlogThreshold: 30,
  autoPauseNew: false,
  backlogPerDay: null,
  fallbackSeconds: 15,
  today: null,
};

const int = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);

/** Reads stored preferences, falling back to the default for anything missing or invalid. */
export function parseSettings(settings: unknown, profileTimezone?: string | null): ReviewSettings {
  const root = (settings ?? {}) as { review?: Record<string, unknown> };
  const r = root.review && typeof root.review === "object" ? root.review : {};
  const d = DEFAULT_SETTINGS;
  const t = r.today as Record<string, unknown> | null | undefined;
  // "UTC" is the column's database default, not a choice. A chosen time zone
  // (UTC included) is also saved in settings.
  const fromProfile = profileTimezone !== "UTC" && isTimeZone(profileTimezone) ? profileTimezone : d.timezone;
  return {
    timezone: isTimeZone(r.timezone) ? r.timezone : fromProfile,
    newPerDay: int(r.newPerDay, 0, 999) ?? d.newPerDay,
    maxReviewsPerDay: int(r.maxReviewsPerDay, 0, 9999) ?? null,
    dailyTarget: int(r.dailyTarget, 1, 9999) ?? null,
    dailyMinutes: int(r.dailyMinutes, 1, 1440) ?? null,
    backlogThreshold: int(r.backlogThreshold, 0, 9999) ?? d.backlogThreshold,
    autoPauseNew: r.autoPauseNew === true,
    backlogPerDay: int(r.backlogPerDay, 1, 500) ?? null,
    fallbackSeconds: int(r.fallbackSeconds, 1, 600) ?? d.fallbackSeconds,
    today:
      t && typeof t.day === "string"
        ? { day: t.day, extraReviews: int(t.extraReviews, 0, 9999) ?? 0, extraNew: int(t.extraNew, 0, 999) ?? 0, pauseNew: t.pauseNew === true }
        : null,
  };
}

export function adjustmentsFor(s: ReviewSettings, day: string) {
  return s.today?.day === day ? s.today : { day, extraReviews: 0, extraNew: 0, pauseNew: false };
}
