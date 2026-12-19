import { type Db, likePattern, must } from "./db.ts";

export type EntityType = "note" | "document" | "formula" | "vocabulary" | "flashcard" | "subject";
export type RelationType = "related_to" | "explains" | "derived_from" | "example_of" | "prerequisite_for" | "part_of" | "references" | "custom";

export const RELATION_LABELS: Record<RelationType, string> = {
  related_to: "Related to",
  explains: "Explains",
  derived_from: "Derived from",
  example_of: "Example of",
  prerequisite_for: "Prerequisite for",
  part_of: "Part of",
  references: "References",
  custom: "Custom",
};

export interface Relationship {
  id: string;
  source_type: EntityType;
  source_id: string;
  target_type: EntityType;
  target_id: string;
  relation_type: RelationType;
  custom_label: string | null;
  created_at: string;
}

const R_COLS = "id, source_type, source_id, target_type, target_id, relation_type, custom_label, created_at";

export async function listRelationships(db: Db): Promise<Relationship[]> {
  return must(await db.from("knowledge_relationships").select(R_COLS).order("created_at", { ascending: false }).limit(5000)) as Relationship[];
}

export async function relationshipsFor(db: Db, type: EntityType, id: string): Promise<Relationship[]> {
  return must(
    await db
      .from("knowledge_relationships")
      .select(R_COLS)
      .or(`and(source_type.eq.${type},source_id.eq.${id}),and(target_type.eq.${type},target_id.eq.${id})`),
  ) as Relationship[];
}

export async function createRelationship(
  db: Db,
  r: { source_type: EntityType; source_id: string; target_type: EntityType; target_id: string; relation_type: RelationType; custom_label?: string | null },
): Promise<Relationship> {
  if (r.source_type === r.target_type && r.source_id === r.target_id) throw new Error("An item can't be related to itself.");
  const custom_label = r.relation_type === "custom" ? r.custom_label?.trim().slice(0, 80) || null : null;
  if (r.relation_type === "custom" && !custom_label) throw new Error("Enter a label for the custom relationship.");
  return must(await db.from("knowledge_relationships").insert({ ...r, custom_label }).select(R_COLS).single()) as Relationship;
}

export async function deleteRelationship(db: Db, id: string): Promise<void> {
  must(await db.from("knowledge_relationships").delete().eq("id", id).select("id"));
}

// --- Formulas and vocabulary -------------------------------------------------

export interface Formula {
  id: string;
  subject_id: string | null;
  title: string;
  latex: string;
  description: string;
  document_id: string | null;
  page: number | null;
  updated_at: string;
}

export interface VocabularyEntry {
  id: string;
  subject_id: string | null;
  term: string;
  reading: string;
  meaning: string;
  example: string;
  language_code: string | null;
  document_id: string | null;
  page: number | null;
  updated_at: string;
}

const F_COLS = "id, subject_id, title, latex, description, document_id, page, updated_at";
const V_COLS = "id, subject_id, term, reading, meaning, example, language_code, document_id, page, updated_at";

export async function listFormulas(db: Db, q: { subjectId?: string; search?: string } = {}): Promise<Formula[]> {
  let query = db.from("formulas").select(F_COLS);
  if (q.subjectId) query = query.eq("subject_id", q.subjectId);
  if (q.search?.trim()) {
    const p = likePattern(q.search.trim());
    query = query.or(`title.ilike.${p},latex.ilike.${p},description.ilike.${p}`);
  }
  return must(await query.order("title")) as Formula[];
}

export async function saveFormula(db: Db, f: Omit<Formula, "id" | "updated_at"> & { id?: string }): Promise<Formula> {
  const v = {
    subject_id: f.subject_id,
    title: f.title.normalize("NFC").trim(),
    latex: f.latex.trim(),
    description: f.description.trim(),
    document_id: f.document_id,
    page: f.document_id ? f.page : null,
  };
  if (!v.title) throw new Error("Enter a name for the formula.");
  if (!v.latex) throw new Error("Enter the formula.");
  const q = f.id ? db.from("formulas").update(v).eq("id", f.id) : db.from("formulas").insert(v);
  return must(await q.select(F_COLS).single()) as Formula;
}

export async function deleteFormula(db: Db, id: string): Promise<void> {
  must(await db.from("formulas").delete().eq("id", id).select("id"));
}

export async function listVocabulary(db: Db, q: { subjectId?: string; search?: string } = {}): Promise<VocabularyEntry[]> {
  let query = db.from("vocabulary").select(V_COLS);
  if (q.subjectId) query = query.eq("subject_id", q.subjectId);
  if (q.search?.trim()) {
    const p = likePattern(q.search.trim());
    query = query.or(`term.ilike.${p},reading.ilike.${p},meaning.ilike.${p},example.ilike.${p}`);
  }
  return must(await query.order("term")) as VocabularyEntry[];
}

export async function saveVocabulary(db: Db, v: Omit<VocabularyEntry, "id" | "updated_at"> & { id?: string }): Promise<VocabularyEntry> {
  const row = {
    subject_id: v.subject_id,
    term: v.term.normalize("NFC").trim(),
    reading: v.reading.normalize("NFC").trim(),
    meaning: v.meaning.normalize("NFC").trim(),
    example: v.example.normalize("NFC").trim(),
    language_code: v.language_code || null,
    document_id: v.document_id,
    page: v.document_id ? v.page : null,
  };
  if (!row.term) throw new Error("Enter the word or phrase.");
  const q = v.id ? db.from("vocabulary").update(row).eq("id", v.id) : db.from("vocabulary").insert(row);
  return must(await q.select(V_COLS).single()) as VocabularyEntry;
}

export async function deleteVocabulary(db: Db, id: string): Promise<void> {
  must(await db.from("vocabulary").delete().eq("id", id).select("id"));
}
