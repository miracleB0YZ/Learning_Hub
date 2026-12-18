/**
 * Subject domain types.
 *
 * Learning areas are stored as data, not as hard-coded routes, so new areas
 * and subjects can be added without changing application code.
 */

export type LearningAreaId = "engineering" | "languages";

export interface LearningArea {
  id: LearningAreaId;
  name: string;
  description: string;
  /** Accent token used for this area. Keeps one coherent palette. */
  accent: "blue" | "green";
}

export interface Subject {
  id: string;
  name: string;
  learningArea: LearningAreaId;
  description: string;
  /** BCP 47 language tag for language subjects, e.g. "ja" or "zh-Hans". */
  languageCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubjectInput {
  name: string;
  learningArea: LearningAreaId;
  description?: string;
  languageCode?: string;
}

export const LEARNING_AREAS: readonly LearningArea[] = [
  {
    id: "engineering",
    name: "Engineering",
    description: "Technical subjects, formulas, circuits, and problem solving.",
    accent: "blue",
  },
  {
    id: "languages",
    name: "Languages",
    description: "Vocabulary, grammar, reading, and writing in any language.",
    accent: "green",
  },
] as const;

export function getLearningArea(id: LearningAreaId): LearningArea {
  const area = LEARNING_AREAS.find((a) => a.id === id);
  if (!area) throw new Error(`Unknown learning area: ${id}`);
  return area;
}

export function isLearningAreaId(value: unknown): value is LearningAreaId {
  return value === "engineering" || value === "languages";
}
