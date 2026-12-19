/**
 * In-document text search over the extracted text of each page.
 * Matching is case-insensitive and ignores differences in whitespace, and
 * works for Thai, Japanese and Chinese (no word boundaries are assumed).
 */

export interface SearchHit {
  page: number;
  /** Index of the match on that page (0-based), for "n of m". */
  index: number;
  before: string;
  match: string;
  after: string;
}

export function normalizeForSearch(s: string): string {
  return s.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ");
}

export function searchPages(pages: ReadonlyMap<number, string>, query: string, limit = 500): SearchHit[] {
  const q = normalizeForSearch(query).trim();
  if (q.length === 0) return [];
  const hits: SearchHit[] = [];
  const ordered = [...pages.keys()].sort((a, b) => a - b);
  for (const page of ordered) {
    const text = normalizeForSearch(pages.get(page) ?? "");
    let index = 0;
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
      hits.push({
        page,
        index: index++,
        before: text.slice(Math.max(0, i - 40), i).trimStart(),
        match: text.slice(i, i + q.length),
        after: text.slice(i + q.length, i + q.length + 40).trimEnd(),
      });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/** Wraps matches of `query` in <mark> for a PDF.js text item, escaping HTML. */
export function markMatches(str: string, query: string): string {
  const esc = escapeHtml(str);
  const q = query.trim();
  if (!q) return esc;
  const lower = str.toLocaleLowerCase();
  const ql = q.toLocaleLowerCase();
  if (!lower.includes(ql)) return esc;
  let out = "";
  let last = 0;
  for (let i = lower.indexOf(ql); i !== -1; i = lower.indexOf(ql, i + ql.length)) {
    out += escapeHtml(str.slice(last, i)) + '<mark class="reader-hit">' + escapeHtml(str.slice(i, i + ql.length)) + "</mark>";
    last = i + ql.length;
  }
  return out + escapeHtml(str.slice(last));
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
