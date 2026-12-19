/**
 * Where the reader was opened from, so Exit can return there. Pure rules
 * only; the browser side lives in components/reader/reader-origin.tsx.
 */

export const READER_FALLBACK = "/library";

const READER_PATH = /^\/reader\/([^/?#]+)/;

/** The document id in a reader URL, or null for any other page (including the empty /reader page). */
export function readerDocumentId(url: string): string | null {
  return READER_PATH.exec(url)?.[1] ?? null;
}

/** Only pages of this app can be returned to, and never another reader page. */
export function isValidOrigin(url: string | null | undefined): url is string {
  return Boolean(url) && /^\/(?![/\\])/.test(url!) && readerDocumentId(url!) === null;
}

/**
 * The origin to remember when a reader page is shown.
 *
 * - Opened by a link: the page that had the link.
 * - Browser Back/Forward to the reader, a refresh, or returning from the menu
 *   to a book that is still open: keep what was remembered.
 * - Opened directly (typed address, bookmark, new tab): nothing to return to.
 */
export function originOnOpen(p: { previous: string | null; viaHistory: boolean; resumed?: boolean; loadType: string; stored: string | null }): string | null {
  const stored = isValidOrigin(p.stored) ? p.stored : null;
  if (p.previous === null) return p.loadType === "reload" || p.loadType === "back_forward" ? stored : null;
  if (p.viaHistory || p.resumed) return stored;
  return isValidOrigin(p.previous) ? p.previous : stored;
}

/**
 * How to leave. Going back restores the page as it was (scroll, filters), but
 * is only used when the previous history entry is known to be the target.
 */
export function exitPlan(stored: string | null, previousEntry: string | null): { url: string; method: "back" | "replace" } {
  const url = isValidOrigin(stored) ? stored : READER_FALLBACK;
  return { url, method: previousEntry === url ? "back" : "replace" };
}
