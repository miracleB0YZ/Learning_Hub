"use client";

import { useCallback } from "react";
import { Select } from "@/components/ui/fields";
import { useSubjects } from "@/lib/subjects/subjects-store";
import { LEARNING_AREAS } from "@/lib/subjects/types";

interface Props {
  id: string;
  value: string | null;
  onChange: (id: string | null) => void;
  emptyLabel?: string;
  className?: string;
}

/** Subject picker grouped by learning area. */
export function SubjectSelect({ id, value, onChange, emptyLabel = "No subject", className }: Props) {
  const state = useSubjects();
  const subjects = state.status === "ready" ? state.subjects : [];
  return (
    <Select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className={className} disabled={state.status !== "ready"}>
      <option value="">{state.status === "loading" ? "Loading subjects…" : emptyLabel}</option>
      {LEARNING_AREAS.map((area) => (
        <optgroup key={area.id} label={area.name}>
          {subjects
            .filter((s) => s.learningArea === area.id)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

export function useSubjectName(): (id: string | null | undefined) => string | null {
  const state = useSubjects();
  return (id) => (id && state.status === "ready" ? (state.subjects.find((s) => s.id === id)?.name ?? null) : null);
}

/** Looks up a subject's language code, e.g. "ja". The function only changes when the subjects do. */
export function useSubjectLanguage(): (id: string | null) => string | undefined {
  const state = useSubjects();
  const subjects = state.status === "ready" ? state.subjects : null;
  return useCallback((id) => (id ? subjects?.find((s) => s.id === id)?.languageCode : undefined), [subjects]);
}
