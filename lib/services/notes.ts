import { linkTargets, normalizeTitle, renameLinks } from "../notes/wiki-links.ts";
import { cleanTags, type Db, likePattern, must } from "./db.ts";

export interface Note {
  id: string;
  subject_id: string | null;
  title: string;
  content: string;
  format: "markdown";
  tags: string[];
  is_bookmarked: boolean;
  document_id: string | null;
  page: number | null;
  annotation_id: string | null;
  created_at: string;
  updated_at: string;
}

export type NoteSummary = Pick<Note, "id" | "title" | "subject_id" | "tags" | "is_bookmarked" | "document_id" | "page" | "updated_at" | "created_at"> & {
  /** The highlight, comment or sticky note in the Reader this note belongs to. */
  annotations: { kind: string; color: string } | null;
};

const COLS = "id, subject_id, title, content, format, tags, is_bookmarked, document_id, page, annotation_id, created_at, updated_at";
const SUMMARY = "id, title, subject_id, tags, is_bookmarked, document_id, page, updated_at, created_at, annotations(kind, color)";

export interface NoteQuery {
  search?: string;
  subjectId?: string | null;
  tag?: string | null;
  bookmarkedOnly?: boolean;
  documentId?: string;
  limit?: number;
}

export async function listNotes(db: Db, q: NoteQuery = {}): Promise<NoteSummary[]> {
  let query = db.from("notes").select(SUMMARY);
  if (q.subjectId) query = query.eq("subject_id", q.subjectId);
  if (q.tag) query = query.contains("tags", [q.tag]);
  if (q.bookmarkedOnly) query = query.eq("is_bookmarked", true);
  if (q.documentId) query = query.eq("document_id", q.documentId);
  if (q.search?.trim()) {
    const p = likePattern(q.search.trim());
    query = query.or(`title.ilike.${p},content.ilike.${p}`);
  }
  return must(await query.order("updated_at", { ascending: false }).limit(q.limit ?? 500)) as NoteSummary[];
}

export async function getNote(db: Db, id: string): Promise<Note | null> {
  return must(await db.from("notes").select(COLS).eq("id", id).maybeSingle()) as Note | null;
}

export async function noteTitles(db: Db): Promise<{ id: string; title: string }[]> {
  return must(await db.from("notes").select("id, title").order("title")) as { id: string; title: string }[];
}

export interface NoteInput {
  title: string;
  content: string;
  subject_id?: string | null;
  tags?: string[];
  is_bookmarked?: boolean;
  document_id?: string | null;
  page?: number | null;
  annotation_id?: string | null;
}

export function cleanTitle(raw: string): string {
  const title = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (!title) throw new Error("Give the note a title.");
  if ([...title].length > 200) throw new Error("Keep the title under 200 characters.");
  if (/[\[\]|]/.test(title)) throw new Error("Titles can't contain [ ] or |, because they are used for links.");
  return title;
}

function validate(n: NoteInput) {
  return {
    title: cleanTitle(n.title),
    content: n.content.normalize("NFC"),
    subject_id: n.subject_id ?? null,
    tags: cleanTags(n.tags ?? []),
    is_bookmarked: n.is_bookmarked ?? false,
    document_id: n.document_id ?? null,
    page: n.document_id ? (n.page ?? null) : null,
    annotation_id: n.annotation_id ?? null,
  };
}

/** Rebuilds note_links for a note from its content, resolving titles to ids. */
export async function syncLinks(db: Db, noteId: string, content: string): Promise<void> {
  const targets = linkTargets(content);
  const all = await noteTitles(db);
  const byTitle = new Map(all.map((n) => [normalizeTitle(n.title), n.id]));
  must(await db.from("note_links").delete().eq("source_note_id", noteId).select("id"));
  if (targets.length === 0) return;
  must(
    await db
      .from("note_links")
      .insert(targets.map((t) => ({ source_note_id: noteId, target_title: t, target_note_id: byTitle.get(normalizeTitle(t)) ?? null })))
      .select("id"),
  );
}

/** Links elsewhere that were typed before this note existed now resolve to it. */
async function resolveDanglingLinks(db: Db, note: { id: string; title: string }) {
  const rows = must(await db.from("note_links").select("id, target_title").is("target_note_id", null)) as { id: string; target_title: string }[];
  const ids = rows.filter((r) => normalizeTitle(r.target_title) === normalizeTitle(note.title)).map((r) => r.id);
  if (ids.length) must(await db.from("note_links").update({ target_note_id: note.id }).in("id", ids).select("id"));
}

export async function createNote(db: Db, input: NoteInput): Promise<Note> {
  const note = must(await db.from("notes").insert(validate(input)).select(COLS).single()) as Note;
  await syncLinks(db, note.id, note.content);
  await resolveDanglingLinks(db, note);
  return note;
}

export async function updateNote(db: Db, id: string, input: NoteInput, expectedUpdatedAt?: string): Promise<Note> {
  const before = await getNote(db, id);
  if (!before) throw new Error("This note no longer exists.");
  if (expectedUpdatedAt && before.updated_at !== expectedUpdatedAt) {
    throw new Error("This note was changed on another device. Copy your edits, reload, and apply them again.");
  }
  const v = validate(input);
  const note = must(await db.from("notes").update(v).eq("id", id).select(COLS).single()) as Note;
  await syncLinks(db, id, note.content);
  await followRename(db, before.title, note);
  return note;
}

/** Renamed: rewrite [[Old title]] in every note that links here. */
async function followRename(db: Db, oldTitle: string, note: { id: string; title: string }) {
  const id = note.id;
  if (oldTitle !== note.title) {
    const sources = must(await db.from("note_links").select("source_note_id").eq("target_note_id", id)) as { source_note_id: string }[];
    for (const sid of new Set(sources.map((s) => s.source_note_id))) {
      if (sid === id) continue;
      const src = await getNote(db, sid);
      if (!src) continue;
      const rewritten = renameLinks(src.content, oldTitle, note.title);
      if (rewritten !== src.content) {
        must(await db.from("notes").update({ content: rewritten }).eq("id", sid).select("id").single());
        await syncLinks(db, sid, rewritten);
      }
    }
    await resolveDanglingLinks(db, note);
  }
}

export type NoteText = Pick<Note, "id" | "title" | "content" | "updated_at">;

/**
 * Saves only a note's title and text, and only over the version it was based
 * on. If the stored note is newer, nothing is written and it is returned as
 * the conflict (null when the note is gone).
 */
export async function saveNoteText(
  db: Db,
  id: string,
  next: { title: string; content: string },
  base: { title: string; content: string; updated_at: string },
): Promise<{ saved: NoteText } | { conflict: NoteText | null }> {
  const v = { title: cleanTitle(next.title), content: next.content.normalize("NFC") };
  const cols = "id, title, content, updated_at";
  const rows = must(await db.from("notes").update(v).eq("id", id).eq("updated_at", base.updated_at).select(cols)) as NoteText[];
  let note = rows[0];
  if (!note) {
    const stored = must(await db.from("notes").select(cols).eq("id", id).maybeSingle()) as NoteText | null;
    // The same text is already there when an earlier answer was lost; only its links may be missing.
    if (!stored || stored.title !== v.title || stored.content !== v.content) return { conflict: stored };
    note = stored;
  }
  if (linkTargets(base.content).length || linkTargets(note.content).length) await syncLinks(db, id, note.content);
  await followRename(db, base.title, note);
  return { saved: note };
}

export async function setNoteBookmarked(db: Db, id: string, value: boolean): Promise<void> {
  must(await db.from("notes").update({ is_bookmarked: value }).eq("id", id).select("id").single());
}

export async function deleteNote(db: Db, id: string): Promise<void> {
  must(await db.from("notes").delete().eq("id", id).select("id"));
}

export interface Backlink {
  id: string;
  title: string;
  updated_at: string;
}

export async function backlinks(db: Db, noteId: string): Promise<Backlink[]> {
  const rows = must(
    await db.from("note_links").select("notes!note_links_source_note_id_user_id_fkey(id, title, updated_at)").eq("target_note_id", noteId),
  ) as { notes: Backlink | null }[];
  const map = new Map<string, Backlink>();
  for (const r of rows) if (r.notes && r.notes.id !== noteId) map.set(r.notes.id, r.notes);
  return [...map.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export interface OutgoingLink {
  target_title: string;
  target_note_id: string | null;
}

export async function outgoingLinks(db: Db, noteId: string): Promise<OutgoingLink[]> {
  return must(await db.from("note_links").select("target_title, target_note_id").eq("source_note_id", noteId)) as OutgoingLink[];
}

export async function allNoteTags(db: Db): Promise<string[]> {
  const rows = must(await db.from("notes").select("tags")) as { tags: string[] }[];
  return [...new Set(rows.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));
}
