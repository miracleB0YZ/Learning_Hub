/**
 * Book ordering for My Library. Sorting happens here rather than in Postgres
 * because one database collation can't order Thai, Japanese and Chinese titles
 * each by their own rules, or put "Book 2" before "Book 10".
 */

export type DocumentSort = "title" | "title-desc" | "created" | "accessed" | "author";

export const DEFAULT_DOCUMENT_SORT: DocumentSort = "title";

export const DOCUMENT_SORTS: { value: DocumentSort; label: string }[] = [
  { value: "title", label: "Title: A–Z" },
  { value: "title-desc", label: "Title: Z–A" },
  { value: "created", label: "Recently added" },
  { value: "accessed", label: "Recently opened" },
  { value: "author", label: "Author" },
];

/** A remembered preference, or the default when there is none (or it is unknown). */
export function parseDocumentSort(value: string | null): DocumentSort {
  return DOCUMENT_SORTS.find((s) => s.value === value)?.value ?? DEFAULT_DOCUMENT_SORT;
}

export interface SortableDocument {
  id: string;
  title: string | null;
  author: string | null;
  subject_id: string | null;
  created_at: string;
  last_accessed_at: string | null;
}

// Mixed libraries are listed in these sections, so each section can follow its
// own language's rules and the overall order stays consistent.
const LOCALES = ["en", "th", "ja", "zh-Hans"] as const; // "en" (the app's language) also covers every other script
const [GENERAL, THAI, JAPANESE, CHINESE] = [0, 1, 2, 3];

// "accent" ignores capitals. Punctuation is compared everywhere because the
// Thai rules would otherwise skip spaces.
const collators = LOCALES.map((l) => new Intl.Collator(l, { numeric: true, sensitivity: "accent", ignorePunctuation: false }));

interface Key {
  section: number;
  text: string;
}

/** What a title or name sorts by, or null when it is missing. Never shown or saved. */
function sortKey(value: string | null, language?: string): Key | null {
  const text = (value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const start = text.search(/[\p{L}\p{N}]/u);
  if (start < 0) return { section: GENERAL, text };
  // Opening quotes and brackets don't decide where a title goes.
  const rest = text.slice(start);
  if (/^\p{Script=Thai}/u.test(rest)) return { section: THAI, text: rest };
  if (!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(rest)) return { section: GENERAL, text: rest };
  // Kana means Japanese. A title in Chinese characters alone could be either,
  // so the subject's language decides.
  const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(rest) || /^ja\b/i.test(language ?? "");
  return { section: japanese ? JAPANESE : CHINESE, text: rest };
}

/** Missing values go last in both directions. */
function compareKeys(a: Key | null, b: Key | null, direction: 1 | -1 = 1): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return direction * (a.section - b.section || collators[a.section].compare(a.text, b.text));
}

function newestFirst(a: string | null, b: string | null): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return Date.parse(b) - Date.parse(a);
}

/**
 * Returns a sorted copy. Equal items fall back to title and then id, so the
 * order is the same on every device.
 */
export function sortDocuments<T extends SortableDocument>(
  docs: readonly T[],
  sort: DocumentSort,
  languageOf?: (subjectId: string | null) => string | undefined,
): T[] {
  const rows = docs.map((doc) => {
    const language = languageOf?.(doc.subject_id);
    return { doc, title: sortKey(doc.title, language), author: sort === "author" ? sortKey(doc.author, language) : null };
  });
  rows.sort((a, b) => {
    let primary = 0;
    if (sort === "title-desc") primary = compareKeys(a.title, b.title, -1);
    else if (sort === "created") primary = newestFirst(a.doc.created_at, b.doc.created_at);
    else if (sort === "accessed") primary = newestFirst(a.doc.last_accessed_at, b.doc.last_accessed_at);
    else if (sort === "author") primary = compareKeys(a.author, b.author);
    return primary || compareKeys(a.title, b.title) || (a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : 0);
  });
  return rows.map((r) => r.doc);
}
