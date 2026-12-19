import type { NormalizedRect, TextAnchor } from "../reader/anchors.ts";
import { type Db, must } from "./db.ts";

export type HighlightColor = "yellow" | "green" | "blue" | "pink";
export const HIGHLIGHT_COLORS: readonly { id: HighlightColor; label: string; swatch: string }[] = [
  { id: "yellow", label: "Important", swatch: "#fde047" },
  { id: "green", label: "Definition", swatch: "#86efac" },
  { id: "blue", label: "Formula", swatch: "#93c5fd" },
  { id: "pink", label: "Question / revisit", swatch: "#f9a8d4" },
];

export interface Bookmark {
  id: string;
  document_id: string;
  page: number;
  title: string;
  created_at: string;
}

export interface Annotation {
  id: string;
  document_id: string;
  page: number;
  kind: "highlight" | "area" | "page_note";
  color: HighlightColor;
  selected_text: string | null;
  text_anchor: TextAnchor | null;
  rects: NormalizedRect[];
  note: string;
  created_at: string;
  updated_at: string;
}

const A_COLS = "id, document_id, page, kind, color, selected_text, text_anchor, rects, note, created_at, updated_at";

export async function listBookmarks(db: Db, documentId: string): Promise<Bookmark[]> {
  return must(await db.from("bookmarks").select("id, document_id, page, title, created_at").eq("document_id", documentId).order("page")) as Bookmark[];
}

export async function addBookmark(db: Db, documentId: string, page: number, title: string): Promise<Bookmark> {
  return must(
    await db.from("bookmarks").insert({ document_id: documentId, page, title: title.trim().slice(0, 200) }).select("id, document_id, page, title, created_at").single(),
  ) as Bookmark;
}

export async function renameBookmark(db: Db, id: string, title: string): Promise<void> {
  must(await db.from("bookmarks").update({ title: title.trim().slice(0, 200) }).eq("id", id).select("id").single());
}

export async function deleteBookmark(db: Db, id: string): Promise<void> {
  must(await db.from("bookmarks").delete().eq("id", id).select("id"));
}

export async function listAnnotations(db: Db, documentId: string): Promise<Annotation[]> {
  const rows = must(await db.from("annotations").select(A_COLS).eq("document_id", documentId).order("page").order("created_at")) as (Omit<Annotation, "kind"> & { kind: string })[];
  // Sticky notes are loaded with their text by stickies.ts. Filtered here, so this also works before their migration.
  return rows.filter((r) => r.kind !== "sticky_note") as Annotation[];
}

export async function createAnnotation(
  db: Db,
  a: Omit<Annotation, "id" | "created_at" | "updated_at">,
): Promise<Annotation> {
  return must(await db.from("annotations").insert(a).select(A_COLS).single()) as Annotation;
}

export async function updateAnnotation(db: Db, id: string, patch: Partial<Pick<Annotation, "color" | "note">>): Promise<Annotation> {
  return must(await db.from("annotations").update(patch).eq("id", id).select(A_COLS).single()) as Annotation;
}

export async function deleteAnnotation(db: Db, id: string): Promise<void> {
  must(await db.from("annotations").delete().eq("id", id).select("id"));
}
