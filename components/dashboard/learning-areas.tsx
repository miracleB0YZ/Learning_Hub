"use client";

import { ChevronRight, Cpu, Languages } from "lucide-react";
import Link from "next/link";
import { useSubjects } from "@/lib/subjects/subjects-store";
import { LEARNING_AREAS } from "@/lib/subjects/types";

const ICONS = { engineering: Cpu, languages: Languages } as const;

export function LearningAreasSummary() {
  const state = useSubjects();

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {LEARNING_AREAS.map((area) => {
        const Icon = ICONS[area.id];
        const subjects = state.status === "ready" ? state.subjects.filter((s) => s.learningArea === area.id) : [];
        const tone = area.accent === "blue" ? "bg-blue-soft text-blue" : "bg-green-soft text-green";
        return (
          <li key={area.id} className="min-w-0">
            <Link
              href={`/learn/${area.id}`}
              className="group flex items-center gap-4 rounded-[var(--radius-card)] border border-line p-4 transition-colors hover:border-blue/40 hover:bg-canvas"
            >
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${tone}`}>
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{area.name}</span>
                <span className="block truncate text-sm text-muted">
                  {state.status === "loading"
                    ? "Loading subjects…"
                    : state.status === "error"
                      ? "Subjects unavailable"
                      : subjects.length === 0
                        ? "No subjects yet"
                        : subjects.map((s) => s.name).join(" · ")}
                </span>
              </span>
              <ChevronRight className="size-4 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
