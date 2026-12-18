"use client";

import { useSyncExternalStore } from "react";
import {
  LocalSubjectRepository,
  readLocalSubjectInputs,
  SUBJECTS_STORAGE_KEY,
} from "@/lib/data/local-subject-repository";
import type { SubjectRepository } from "@/lib/data/subject-repository";
import { SupabaseSubjectRepository } from "@/lib/data/supabase-subject-repository";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/is-configured";
import type { LearningAreaId, Subject, SubjectInput } from "./types";

export type SubjectsState =
  | { status: "loading" }
  | { status: "ready"; subjects: Subject[] }
  | { status: "error"; message: string };

const LOADING: SubjectsState = { status: "loading" };

let repository: SubjectRepository | null = null;
let state: SubjectsState = LOADING;
let started = false;
const listeners = new Set<() => void>();

function emit(next: SubjectsState) {
  state = next;
  listeners.forEach((l) => l());
}

/** Cloud storage when Supabase is configured, otherwise this browser only. */
function getRepository(): SubjectRepository {
  repository ??= isSupabaseConfigured()
    ? new SupabaseSubjectRepository(getSupabaseBrowserClient(), () => readLocalSubjectInputs(window.localStorage))
    : new LocalSubjectRepository(window.localStorage);
  return repository;
}

async function refresh() {
  try {
    const subjects = await getRepository().list();
    emit({ status: "ready", subjects });
  } catch (error) {
    emit({ status: "error", message: error instanceof Error ? error.message : "Could not load subjects." });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void refresh();
    if (isSupabaseConfigured()) {
      // Reload after sign-in, sign-out or account switch.
      getSupabaseBrowserClient().auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void refresh();
      });
      // Pick up changes made on another device when this tab regains focus.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void refresh();
      });
    } else {
      // Keep multiple tabs in sync.
      window.addEventListener("storage", (event) => {
        if (event.key === SUBJECTS_STORAGE_KEY) void refresh();
      });
    }
  }
  return () => listeners.delete(listener);
}

export function useSubjects(): SubjectsState {
  return useSyncExternalStore(subscribe, () => state, () => LOADING);
}

export function useSubjectsInArea(area: LearningAreaId): SubjectsState {
  const s = useSubjects();
  if (s.status !== "ready") return s;
  return { status: "ready", subjects: s.subjects.filter((x) => x.learningArea === area) };
}

export const subjectActions = {
  async create(input: SubjectInput): Promise<Subject> {
    const subject = await getRepository().create(input);
    await refresh();
    return subject;
  },
  async update(id: string, input: SubjectInput): Promise<Subject> {
    const subject = await getRepository().update(id, input);
    await refresh();
    return subject;
  },
  async remove(id: string): Promise<void> {
    await getRepository().remove(id);
    await refresh();
  },
};
