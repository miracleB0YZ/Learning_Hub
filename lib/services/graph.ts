import type { GraphInput } from "../knowledge/graph.ts";
import { type Db, fetchAll, must } from "./db.ts";
import { RELATION_LABELS } from "./knowledge.ts";

const CARD_COLS = "id, front, deck_id, subject_id, note_id, source_document_id, source_page";

/** Loads every stored connection the owner has. `buildGraph` turns it into the knowledge graph. */
export async function loadGraphInput(db: Db): Promise<GraphInput> {
  const all = <T>(table: string, columns: string) => fetchAll<T>((from, to) => db.from(table).select(columns).order("id").range(from, to));
  const [notes, noteLinks, documents, formulas, vocabulary, subjects, relationships, sourced] = await Promise.all([
    all<GraphInput["notes"][number]>("notes", "id, title, document_id, page, subject_id"),
    fetchAll<GraphInput["noteLinks"][number]>((from, to) =>
      db.from("note_links").select("source_note_id, target_note_id").not("target_note_id", "is", null).order("id").range(from, to),
    ),
    all<GraphInput["documents"][number]>("documents", "id, title, subject_id"),
    all<GraphInput["formulas"][number]>("formulas", "id, title, subject_id, document_id, page"),
    all<GraphInput["vocabulary"][number]>("vocabulary", "id, term, subject_id, document_id, page"),
    all<GraphInput["subjects"][number]>("subjects", "id, name, learning_area"),
    all<GraphInput["relationships"][number]>("knowledge_relationships", "id, source_type, source_id, target_type, target_id, relation_type, custom_label"),
    // Cards that came from a note or a document are connected; others appear only when related below.
    fetchAll<GraphInput["flashcards"][number]>((from, to) =>
      db.from("flashcards").select(CARD_COLS).or("note_id.not.is.null,source_document_id.not.is.null").order("id").range(from, to),
    ),
  ]);
  const have = new Set(sourced.map((c) => c.id));
  const related = [...new Set(relationships.flatMap((r) => [r.source_type === "flashcard" ? r.source_id : "", r.target_type === "flashcard" ? r.target_id : ""]))].filter((id) => id && !have.has(id));
  const extra: GraphInput["flashcards"] = [];
  for (let i = 0; i < related.length; i += 100)
    extra.push(...(must(await db.from("flashcards").select(CARD_COLS).in("id", related.slice(i, i + 100))) as GraphInput["flashcards"]));
  return { notes, noteLinks, documents, formulas, vocabulary, subjects, relationships, flashcards: [...sourced, ...extra], relationLabels: RELATION_LABELS };
}
