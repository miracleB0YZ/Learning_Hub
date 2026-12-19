import { cardText } from "../review/card-text.ts";
import { type Db, likePattern, must } from "./db.ts";
import { stickyHref } from "./stickies.ts";

export type SearchKind = "document" | "note" | "subject" | "bookmark" | "flashcard" | "formula" | "vocabulary" | "board";

export interface SearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  snippet: string;
  href: string;
}

function snippet(text: string | null | undefined, q: string, len = 120): string {
  if (!text) return "";
  const i = text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());
  const start = Math.max(0, i - 40);
  const s = text.slice(start, start + len).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + s + (start + len < text.length ? "…" : "");
}

/**
 * Searches titles and metadata of everything the owner has saved. This is a
 * metadata search; text inside PDFs is searched in the Study Reader.
 */
export async function globalSearch(db: Db, query: string, perKind = 8): Promise<SearchResult[]> {
  const q = query.trim();
  if (q.length < 1) return [];
  const p = likePattern(q);
  const [docs, notes, subjects, bookmarks, cards, formulas, vocab, boards] = await Promise.all([
    db.from("documents").select("id, title, author, description").or(`title.ilike.${p},author.ilike.${p},description.ilike.${p},original_filename.ilike.${p}`).limit(perKind),
    db.from("notes").select("id, title, content, document_id, page, annotations(kind)").or(`title.ilike.${p},content.ilike.${p}`).limit(perKind),
    db.from("subjects").select("id, name, description").or(`name.ilike.${p},description.ilike.${p}`).limit(perKind),
    db.from("bookmarks").select("id, title, page, document_id, documents(title)").ilike("title", p).limit(perKind),
    db.from("flashcards").select("id, front, back, deck_id").or(`front.ilike.${p},back.ilike.${p}`).limit(perKind),
    db.from("formulas").select("id, title, latex, description, subject_id").or(`title.ilike.${p},latex.ilike.${p},description.ilike.${p}`).limit(perKind),
    db.from("vocabulary").select("id, term, reading, meaning, subject_id").or(`term.ilike.${p},reading.ilike.${p},meaning.ilike.${p}`).limit(perKind),
    db.from("boards").select("id, title, description").or(`title.ilike.${p},description.ilike.${p}`).limit(perKind),
  ]);
  const out: SearchResult[] = [];
  for (const d of must(docs) as { id: string; title: string; author: string | null; description: string }[])
    out.push({ kind: "document", id: d.id, title: d.title, snippet: [d.author, snippet(d.description, q)].filter(Boolean).join(" · "), href: `/library/${d.id}` });
  for (const n of must(notes) as { id: string; title: string; content: string; document_id: string | null; page: number | null; annotations: { kind: string } | null }[]) {
    // A sticky note opens where it sits on the page.
    const onPage = n.annotations?.kind === "sticky_note" && n.document_id;
    out.push({ kind: "note", id: n.id, title: n.title, snippet: snippet(n.content, q), href: onPage ? stickyHref(n.document_id!, n.page, n.id) : `/notes/${n.id}` });
  }
  for (const s of must(subjects) as { id: string; name: string; description: string }[])
    out.push({ kind: "subject", id: s.id, title: s.name, snippet: s.description, href: `/subjects/${s.id}` });
  for (const b of must(bookmarks) as { id: string; title: string; page: number; document_id: string; documents: { title: string } | null }[])
    out.push({ kind: "bookmark", id: b.id, title: b.title || `Page ${b.page}`, snippet: `${b.documents?.title ?? "Document"} · page ${b.page}`, href: `/reader/${b.document_id}?page=${b.page}` });
  for (const c of must(cards) as { id: string; front: string; back: string; deck_id: string }[])
    out.push({ kind: "flashcard", id: c.id, title: snippet(cardText(c.front), q, 80), snippet: snippet(cardText(c.back), q), href: `/review/decks/${c.deck_id}` });
  for (const f of must(formulas) as { id: string; title: string; latex: string; subject_id: string | null }[])
    out.push({ kind: "formula", id: f.id, title: f.title, snippet: f.latex, href: `/knowledge/formulas#${f.id}` });
  for (const v of must(vocab) as { id: string; term: string; reading: string; meaning: string; subject_id: string | null }[])
    out.push({ kind: "vocabulary", id: v.id, title: v.term, snippet: [v.reading, v.meaning].filter(Boolean).join(" · "), href: `/knowledge/vocabulary#${v.id}` });
  for (const b of must(boards) as { id: string; title: string; description: string }[])
    out.push({ kind: "board", id: b.id, title: b.title, snippet: b.description, href: `/knowledge/boards/${b.id}` });
  return out;
}
