/**
 * [[Wiki link]] parsing for notes.
 *
 * Content keeps the readable form [[Title]] or [[Title|shown text]]. The
 * stable relationship is stored separately in note_links.target_note_id, and
 * renaming a note rewrites the titles in linking notes (renameLinks), so a
 * link never depends on the title alone.
 */

export interface WikiLink {
  /** Target note title as typed, trimmed. */
  title: string;
  /** Optional display text after "|". */
  alias?: string;
  start: number;
  end: number;
}

const LINK = /\[\[([^\[\]|\n]{1,200})(?:\|([^\[\]\n]{1,200}))?\]\]/g;

export function normalizeTitle(title: string): string {
  return title.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** Finds links outside of code spans and fenced code blocks. */
export function parseWikiLinks(markdown: string): WikiLink[] {
  const masked = maskCode(markdown);
  const out: WikiLink[] = [];
  for (const m of masked.matchAll(LINK)) {
    const title = markdown.slice(m.index! + 2, m.index! + 2 + m[1].length).trim();
    if (!title) continue;
    out.push({
      title,
      alias: m[2]?.trim() || undefined,
      start: m.index!,
      end: m.index! + m[0].length,
    });
  }
  return out;
}

/** Unique link targets in order of first appearance. */
export function linkTargets(markdown: string): string[] {
  const seen = new Map<string, string>();
  for (const l of parseWikiLinks(markdown)) {
    const key = normalizeTitle(l.title);
    if (!seen.has(key)) seen.set(key, l.title);
  }
  return [...seen.values()];
}

/** Rewrites [[Old]] / [[Old|alias]] to the new title. Aliases are kept. */
export function renameLinks(markdown: string, oldTitle: string, newTitle: string): string {
  const key = normalizeTitle(oldTitle);
  const links = parseWikiLinks(markdown).filter((l) => normalizeTitle(l.title) === key);
  let result = markdown;
  for (const l of links.reverse()) {
    const replacement = `[[${newTitle}${l.alias ? `|${l.alias}` : ""}]]`;
    result = result.slice(0, l.start) + replacement + result.slice(l.end);
  }
  return result;
}

/**
 * Converts links to Markdown links for rendering. resolve() returns a note
 * id for a title, or null when the target does not exist (a broken link).
 */
export function wikiLinksToMarkdown(markdown: string, resolve: (title: string) => string | null): string {
  const links = parseWikiLinks(markdown);
  let result = markdown;
  for (const l of [...links].reverse()) {
    const id = resolve(l.title);
    const text = (l.alias ?? l.title).replace(/[\[\]]/g, "");
    const href = id ? `/notes/${id}` : `/notes/new?title=${encodeURIComponent(l.title)}`;
    const md = id ? `[${text}](${href})` : `[${text}](${href} "missing")`;
    result = result.slice(0, l.start) + md + result.slice(l.end);
  }
  return result;
}

/** The [[query at the cursor, for autocomplete. Returns null when not in a link. */
export function linkQueryAt(text: string, cursor: number): { query: string; start: number } | null {
  const before = text.slice(0, cursor);
  const open = before.lastIndexOf("[[");
  if (open === -1) return null;
  const segment = before.slice(open + 2);
  if (segment.includes("]]") || segment.includes("\n") || segment.includes("|")) return null;
  return { query: segment, start: open };
}

function maskCode(md: string): string {
  // Replace code content with spaces so offsets stay aligned.
  return md
    .replace(/```[\s\S]*?(```|$)/g, (s) => " ".repeat(s.length))
    .replace(/`[^`\n]*`/g, (s) => " ".repeat(s.length));
}
