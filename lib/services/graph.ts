import { buildGraph, type GraphInput } from "../knowledge/graph.ts";
import { type Db, must } from "./db.ts";
import { RELATION_LABELS } from "./knowledge.ts";

/** Loads every real connection the owner has and derives the knowledge graph. */
export async function loadGraph(db: Db, opts: { includeSubjects?: boolean } = {}) {
  const [notes, noteLinks, documents, formulas, vocabulary, subjects, relationships] = await Promise.all([
    db.from("notes").select("id, title, document_id, page, subject_id").limit(5000),
    db.from("note_links").select("source_note_id, target_note_id").not("target_note_id", "is", null).limit(20000),
    db.from("documents").select("id, title, subject_id").limit(5000),
    db.from("formulas").select("id, title, subject_id, document_id").limit(5000),
    db.from("vocabulary").select("id, term, subject_id, document_id").limit(5000),
    db.from("subjects").select("id, name").limit(500),
    db.from("knowledge_relationships").select("id, source_type, source_id, target_type, target_id, relation_type, custom_label").limit(20000),
  ]);
  const rels = must(relationships) as GraphInput["relationships"];
  // Flashcards appear only when something is explicitly related to them.
  const cardIds = [...new Set(rels.flatMap((r) => [r.source_type === "flashcard" ? r.source_id : null, r.target_type === "flashcard" ? r.target_id : null]).filter(Boolean))] as string[];
  const flashcards = cardIds.length ? (must(await db.from("flashcards").select("id, front, deck_id").in("id", cardIds)) as GraphInput["flashcards"]) : [];
  const input: GraphInput = {
    notes: must(notes) as GraphInput["notes"],
    noteLinks: must(noteLinks) as GraphInput["noteLinks"],
    documents: must(documents) as GraphInput["documents"],
    formulas: must(formulas) as GraphInput["formulas"],
    vocabulary: must(vocabulary) as GraphInput["vocabulary"],
    subjects: must(subjects) as GraphInput["subjects"],
    flashcards,
    relationships: rels,
    relationLabels: RELATION_LABELS,
  };
  return buildGraph(input, opts);
}
