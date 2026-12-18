"use client";

import { FilePlus2, FolderPlus, NotebookPen } from "lucide-react";
import { useSyncExternalStore } from "react";
import { LinkButton } from "@/components/ui/button";

function greetingFor(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

// The date depends on the reader's own clock and time zone, so it renders on
// the client only. The server snapshot is null and shows a neutral greeting.
const subscribeMinute = (cb: () => void) => {
  const id = window.setInterval(cb, 60_000);
  return () => window.clearInterval(id);
};
const minuteKey = () => Math.floor(Date.now() / 60_000);

export function Welcome() {
  const minute = useSyncExternalStore(subscribeMinute, minuteKey, () => null);
  const now = minute === null ? null : new Date(minute * 60_000);

  return (
    <section className="flex flex-col gap-5 rounded-[var(--radius-card)] bg-navy p-6 text-white sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-sm text-white/70" suppressHydrationWarning>
          {now
            ? new Intl.DateTimeFormat(undefined, {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
              }).format(now)
            : "\u00a0"}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          {now ? greetingFor(now.getHours()) : "Welcome"}
        </h1>
        <p className="mt-1 text-sm text-white/80">Pick up where you left off, or add something new to learn.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/library" variant="secondary" size="sm" className="border-transparent">
          <FilePlus2 className="size-4" aria-hidden /> Add a PDF
        </LinkButton>
        <LinkButton href="/notes" variant="secondary" size="sm" className="border-transparent">
          <NotebookPen className="size-4" aria-hidden /> New note
        </LinkButton>
        <LinkButton href="/learn/engineering" variant="secondary" size="sm" className="border-transparent">
          <FolderPlus className="size-4" aria-hidden /> Add a subject
        </LinkButton>
      </div>
    </section>
  );
}
