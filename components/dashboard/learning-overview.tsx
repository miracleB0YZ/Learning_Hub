"use client";

import { useSubjects } from "@/lib/subjects/subjects-store";

interface Stat {
  label: string;
  value: string;
  explains: string;
}

/**
 * Shows only numbers backed by stored data. Documents, notes, and reviews
 * have no storage until later phases, so they read as "Not tracked yet"
 * instead of a made-up zero or sample figure.
 */
export function LearningOverview() {
  const state = useSubjects();
  const subjectCount = state.status === "ready" ? String(state.subjects.length) : "…";

  const stats: Stat[] = [
    { label: "Subjects", value: subjectCount, explains: "Subjects you have set up across all learning areas." },
    { label: "Documents", value: "Not tracked yet", explains: "Counted once the cloud library is connected." },
    { label: "Notes", value: "Not tracked yet", explains: "Counted once notes are saved to your account." },
    { label: "Reviews completed", value: "Not tracked yet", explains: "Counted once you review flashcards." },
  ];

  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="border-l-2 border-line pl-3">
          <dt className="text-xs font-medium uppercase tracking-wider text-muted">{s.label}</dt>
          <dd
            className={`mt-1 font-semibold text-ink ${s.value.length > 4 ? "text-sm text-muted" : "text-xl"}`}
          >
            {s.value}
          </dd>
          <dd className="mt-0.5 text-xs text-muted">{s.explains}</dd>
        </div>
      ))}
    </dl>
  );
}
