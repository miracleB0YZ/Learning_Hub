"use client";

import { useId, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { DEFAULT_SETTINGS, type ReviewSettings } from "@/lib/review/settings";
import { getReviewSettings, saveReviewSettings } from "@/lib/services/review";
import { ReviewShell } from "./review-shell";

type NumberKey = "newPerDay" | "maxReviewsPerDay" | "dailyTarget" | "dailyMinutes" | "backlogThreshold" | "backlogPerDay" | "fallbackSeconds";

const FIELDS: { key: NumberKey; label: string; hint: string; min: number; max: number; optional?: boolean }[] = [
  { key: "newPerDay", label: "New cards per day", hint: "Each new card adds several reviews in the following days. 0 stops new cards.", min: 0, max: 999 },
  { key: "maxReviewsPerDay", label: "Maximum reviews per day", hint: "Leave empty for no limit. Cards held back stay due and are always shown as outstanding.", min: 0, max: 9999, optional: true },
  { key: "dailyTarget", label: "Daily target, in cards", hint: "Leave empty to measure against each day's own plan.", min: 1, max: 9999, optional: true },
  { key: "dailyMinutes", label: "Study time per day, in minutes", hint: "Leave empty for no time budget. It only warns you; it never hides cards.", min: 1, max: 1440, optional: true },
  { key: "backlogThreshold", label: "High backlog threshold, in cards", hint: "With more overdue cards than this, you get a suggestion to pause new cards.", min: 0, max: 9999 },
  { key: "backlogPerDay", label: "Overdue cards to add in Catch-Up Mode", hint: "Your starting number each day. Leave empty for 10.", min: 1, max: 500, optional: true },
  { key: "fallbackSeconds", label: "Seconds per card before there is timing history", hint: "Used for time estimates until 10 answers have been timed.", min: 1, max: 600 },
];

export function ReviewSettingsView() {
  const db = useDb();
  const data = useAsync(async () => (db ? getReviewSettings(db) : null), [db]);
  return (
    <ReviewShell title="Review Settings" description="Used on all your devices. Changing them never reschedules a card." data={data}>
      {(s) => <SettingsForm initial={s} />}
    </ReviewShell>
  );
}

function SettingsForm({ initial }: { initial: ReviewSettings }) {
  const db = useDb()!;
  const uid = useId();
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map((f) => [f.key, initial[f.key]?.toString() ?? ""])) as Record<NumberKey, string>);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [autoPauseNew, setAutoPause] = useState(initial.autoPauseNew);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [zones] = useState(() => [...new Set([initial.timezone, DEFAULT_SETTINGS.timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])].sort());

  return (
    <form
      className="flex max-w-2xl flex-col gap-6"
      onChange={() => setStatus("idle")}
      onSubmit={async (e) => {
        e.preventDefault();
        setStatus("saving");
        setError(null);
        try {
          const numbers = Object.fromEntries(
            FIELDS.map((f) => {
              const raw = values[f.key].trim();
              if (!raw && f.optional) return [f.key, null];
              const n = Number(raw);
              if (!raw || !Number.isInteger(n) || n < f.min || n > f.max) throw new Error(`${f.label}: enter a whole number from ${f.min} to ${f.max}.`);
              return [f.key, n];
            }),
          ) as Pick<ReviewSettings, NumberKey>;
          await saveReviewSettings(db, { ...numbers, timezone, autoPauseNew });
          setStatus("saved");
        } catch (err) {
          setStatus("idle");
          setError(err instanceof Error ? err.message : "The settings could not be saved.");
        }
      }}
    >
      <Section title="Daily study">
        <div className="flex flex-col gap-5">
          {FIELDS.map((f) => (
            <div key={f.key}>
              <Label htmlFor={`${uid}-${f.key}`} hint={f.optional ? "optional" : undefined}>{f.label}</Label>
              <TextInput id={`${uid}-${f.key}`} type="number" inputMode="numeric" min={f.min} max={f.max} value={values[f.key]} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} aria-describedby={`${uid}-${f.key}-hint`} className="max-w-40" />
              <p id={`${uid}-${f.key}-hint`} className="mt-1 text-xs text-muted">{f.hint}</p>
            </div>
          ))}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-4 accent-blue" checked={autoPauseNew} onChange={(e) => setAutoPause(e.target.checked)} />
            Pause new cards automatically while the backlog is above the threshold
          </label>
        </div>
      </Section>
      <Section title="Time zone" description="Decides when a study day starts and ends (midnight to midnight), whatever device you use.">
        <Label htmlFor={`${uid}-tz`}>Time zone</Label>
        <Select id={`${uid}-tz`} value={timezone} onChange={(e) => setTimezone(e.target.value)} className="max-w-sm">
          {zones.map((z) => <option key={z} value={z}>{z.replaceAll("_", " ")}</option>)}
        </Select>
      </Section>
      <InlineError message={error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={status === "saving"}>{status === "saving" ? "Saving…" : "Save settings"}</Button>
        <span role="status" className="text-sm text-green">{status === "saved" ? "Saved." : ""}</span>
      </div>
    </form>
  );
}
