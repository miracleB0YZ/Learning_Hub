/**
 * Reads the records that canvas nodes point at. Boards store only ids, so a
 * renamed note or corrected formula shows up on every board that uses it.
 */
import { currentUserId, type Db, likePattern, must } from "./db.ts";

export interface SourceLookup {
  note: Record<string, { title: string; content: string }>;
  document: Record<string, { title: string; author: string | null; pages: number | null }>;
  formula: Record<string, { title: string; latex: string }>;
  vocabulary: Record<string, { term: string; reading: string; meaning: string; lang: string | null }>;
  /** Storage path to a temporary signed link. */
  image: Record<string, string>;
}

export const emptyLookup = (): SourceLookup => ({ note: {}, document: {}, formula: {}, vocabulary: {}, image: {} });

export interface SourceRefs {
  note: string[];
  document: string[];
  formula: string[];
  vocabulary: string[];
  image: string[];
}

export const IMAGE_BUCKET = "canvas-images";
const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export const IMAGE_ACCEPT = Object.keys(IMAGE_TYPES).join(",");
const IMAGE_MAX = 10 * 1024 * 1024;
const PREVIEW_CHARS = 1200;

/** The start of a note, cut at a line break so Markdown and maths stay whole. */
export function preview(content: string, max = PREVIEW_CHARS): string {
  if (content.length <= max) return content;
  const cut = content.lastIndexOf("\n", max);
  return `${content.slice(0, cut > max / 3 ? cut : max).trimEnd()}\n\n…`;
}

async function byIds<T extends { id: string }>(db: Db, table: string, columns: string, ids: readonly string[]): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
  const results = await Promise.all(parts.map((p) => db.from(table).select(columns).in("id", p)));
  return results.flatMap((r) => must(r) as T[]);
}

export async function loadSources(db: Db, refs: SourceRefs): Promise<SourceLookup> {
  const [notes, documents, formulas, vocabulary, image] = await Promise.all([
    byIds<{ id: string; title: string; content: string }>(db, "notes", "id, title, content", refs.note),
    byIds<{ id: string; title: string; author: string | null; page_count: number | null }>(db, "documents", "id, title, author, page_count", refs.document),
    byIds<{ id: string; title: string; latex: string }>(db, "formulas", "id, title, latex", refs.formula),
    byIds<{ id: string; term: string; reading: string; meaning: string; language_code: string | null }>(db, "vocabulary", "id, term, reading, meaning, language_code", refs.vocabulary),
    imageUrls(db, refs.image),
  ]);
  return {
    note: Object.fromEntries(notes.map((n) => [n.id, { title: n.title, content: preview(n.content) }])),
    document: Object.fromEntries(documents.map((d) => [d.id, { title: d.title, author: d.author, pages: d.page_count }])),
    formula: Object.fromEntries(formulas.map((f) => [f.id, { title: f.title, latex: f.latex }])),
    vocabulary: Object.fromEntries(vocabulary.map((v) => [v.id, { term: v.term, reading: v.reading, meaning: v.meaning, lang: v.language_code }])),
    image,
  };
}

export type PickKind = "note" | "document" | "formula" | "vocabulary";

export interface SourceOption {
  id: string;
  label: string;
  detail: string;
  pages?: number | null;
}

/** Finds records to place on a board. Runs a small query per search instead of loading everything. */
export async function searchSources(db: Db, kind: PickKind, search: string, limit = 40): Promise<SourceOption[]> {
  const q = search.trim();
  const p = likePattern(q);
  if (kind === "note") {
    let query = db.from("notes").select("id, title, tags");
    if (q) query = query.ilike("title", p);
    const rows = must(await query.order("updated_at", { ascending: false }).limit(limit)) as { id: string; title: string; tags: string[] }[];
    return rows.map((r) => ({ id: r.id, label: r.title, detail: r.tags.map((t) => `#${t}`).join(" ") }));
  }
  if (kind === "document") {
    let query = db.from("documents").select("id, title, author, page_count");
    if (q) query = query.or(`title.ilike.${p},author.ilike.${p}`);
    const rows = must(await query.order("title").limit(limit)) as { id: string; title: string; author: string | null; page_count: number | null }[];
    return rows.map((r) => ({ id: r.id, label: r.title, detail: [r.author, r.page_count ? `${r.page_count} pages` : null].filter(Boolean).join(" · "), pages: r.page_count }));
  }
  if (kind === "formula") {
    let query = db.from("formulas").select("id, title, latex");
    if (q) query = query.or(`title.ilike.${p},latex.ilike.${p}`);
    const rows = must(await query.order("title").limit(limit)) as { id: string; title: string; latex: string }[];
    return rows.map((r) => ({ id: r.id, label: r.title, detail: r.latex }));
  }
  let query = db.from("vocabulary").select("id, term, reading, meaning");
  if (q) query = query.or(`term.ilike.${p},reading.ilike.${p},meaning.ilike.${p}`);
  const rows = must(await query.order("term").limit(limit)) as { id: string; term: string; reading: string; meaning: string }[];
  return rows.map((r) => ({ id: r.id, label: r.term, detail: [r.reading, r.meaning].filter(Boolean).join(" · ") }));
}

// --- Images -----------------------------------------------------------------

async function imageUrls(db: Db, paths: readonly string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data } = await db.storage.from(IMAGE_BUCKET).createSignedUrls([...paths], 6 * 3600);
  // A missing picture shows as unavailable on its card; the board still opens.
  return Object.fromEntries((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : [])));
}

/** Stores a picture in the owner's private folder and returns its path. */
export async function uploadImage(db: Db, file: File): Promise<string> {
  const ext = IMAGE_TYPES[file.type];
  if (!ext) throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
  if (file.size > IMAGE_MAX) throw new Error("Choose an image smaller than 10 MB.");
  const path = `${await currentUserId(db)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from(IMAGE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) {
    if (/bucket not found/i.test(error.message)) throw new Error("Images aren't switched on yet. Apply the canvas_images migration in supabase/migrations first.");
    throw new Error(`The image could not be uploaded: ${error.message}`);
  }
  return path;
}
