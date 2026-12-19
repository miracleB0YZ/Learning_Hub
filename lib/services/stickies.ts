/**
 * Sticky notes on PDF pages. The text is an ordinary note; its place on the
 * page is an annotation of kind "sticky_note" that the note points to.
 */
import type { NormalizedRect } from "../reader/anchors.ts";
import type { StickyColor } from "../reader/sticky.ts";
import type { Sticky, StickyApi, StickyPlace } from "../reader/sticky-store.ts";
import { type Db, must } from "./db.ts";
import { linkTargets } from "../notes/wiki-links.ts";
import { deleteNote, type NoteText, saveNoteText, syncLinks } from "./notes.ts";

/** The sticky_notes migration has not been applied to this database. */
export class StickyNotesUnavailable extends Error {
  constructor() {
    super("Sticky notes aren't switched on yet. Apply the sticky_notes migration in supabase/migrations first.");
  }
}

export const stickyHref = (documentId: string, page: number | null, noteId: string) => `/reader/${documentId}?page=${page ?? 1}&note=${noteId}`;

/** Whether an annotation is the place of a sticky note. Also works before the migration. */
export async function isStickyPlace(db: Db, annotationId: string): Promise<boolean> {
  const row = must(await db.from("annotations").select("kind").eq("id", annotationId).maybeSingle()) as { kind: string } | null;
  return row?.kind === "sticky_note";
}

const COLS = "id, page, color, rects, collapsed, auto_title, notes(id, title, content, updated_at)";

interface Row {
  id: string;
  page: number;
  color: StickyColor;
  rects: NormalizedRect[];
  collapsed: boolean;
  auto_title: string;
  notes: NoteText[];
}

const text = (n: NoteText, autoTitle: string) => ({ title: n.title === autoTitle ? "" : n.title, content: n.content, updatedAt: n.updated_at });

/** A place whose note is missing has nothing to show and is left out. */
const toSticky = (r: Row): Sticky[] =>
  r.notes[0] && r.rects[0]
    ? [{ id: r.id, noteId: r.notes[0].id, page: r.page, color: r.color, rect: r.rects[0], collapsed: r.collapsed, autoTitle: r.auto_title, ...text(r.notes[0], r.auto_title) }]
    : [];

export function stickyApi(db: Db, documentId: string): StickyApi {
  return {
    async list() {
      const res = await db.from("annotations").select(COLS).eq("document_id", documentId).eq("kind", "sticky_note").order("page").order("created_at");
      // Unknown enum value or column: the migration is missing.
      if (res.error && ["22P02", "42703", "PGRST204"].includes(res.error.code)) throw new StickyNotesUnavailable();
      return (must(res) as Row[]).flatMap(toSticky);
    },

    async create(s) {
      must(
        await db.rpc("create_sticky_note", {
          p_id: s.id,
          p_note_id: s.noteId,
          p_document_id: documentId,
          p_page: s.page,
          p_color: s.color,
          p_rect: s.rect,
          p_collapsed: s.collapsed,
          // A title that can't be used is reported by the save that follows, after the text is safe.
          p_title: "",
          p_content: s.content.normalize("NFC"),
        }),
      );
      const [saved] = toSticky(must(await db.from("annotations").select(COLS).eq("id", s.id).single()) as Row);
      if (!saved) throw new Error("The sticky note couldn't be read back. Try again.");
      if (linkTargets(saved.content).length) await syncLinks(db, saved.noteId, saved.content);
      return saved;
    },

    async saveText(s, base) {
      const titled = (x: Sticky) => ({ title: x.title.trim() || s.autoTitle, content: x.content });
      const r = await saveNoteText(db, s.noteId, titled(s), { ...titled(base), updated_at: base.updatedAt });
      if ("saved" in r) return { saved: { ...s, ...text(r.saved, s.autoTitle) } };
      return { conflict: r.conflict && { ...s, ...text(r.conflict, s.autoTitle) } };
    },

    async savePlace(id, p: StickyPlace) {
      const rows = must(await db.from("annotations").update({ color: p.color, rects: [p.rect], collapsed: p.collapsed }).eq("id", id).select("id")) as { id: string }[];
      return rows.length > 0;
    },

    // Deleting the note also removes its place on the page (database trigger).
    remove: (s) => deleteNote(db, s.noteId),

    // Deleting the place keeps the note: notes.annotation_id becomes null.
    async detach(s) {
      must(await db.from("annotations").delete().eq("id", s.id).select("id"));
    },
  };
}
