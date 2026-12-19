"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { exitPlan, originOnOpen, readerDocumentId } from "@/lib/reader/origin";
import { endReaderSession } from "@/lib/reader/session";

const key = (documentId: string) => `mlh:reader-origin:${documentId}`;

// sessionStorage keeps the origin per tab and across a refresh. It can be unavailable; Exit then uses My Library.
function readOrigin(documentId: string): string | null {
  try {
    return window.sessionStorage.getItem(key(documentId));
  } catch {
    return null;
  }
}

function writeOrigin(documentId: string, url: string | null) {
  try {
    if (url) window.sessionStorage.setItem(key(documentId), url);
    else window.sessionStorage.removeItem(key(documentId));
  } catch {
    /* storage blocked */
  }
}

/** In-app URL of the history entry before this one, where the browser can tell (Navigation API). */
function previousEntryUrl(): string | null {
  const nav = (window as { navigation?: { currentEntry: { index: number } | null; entries(): { url: string | null }[] } }).navigation;
  const index = nav?.currentEntry?.index ?? 0;
  const url = index > 0 ? nav?.entries()[index - 1]?.url : null;
  if (!url) return null;
  const u = new URL(url);
  return u.origin === window.location.origin ? u.pathname + u.search : null;
}

let resuming = false;

/** Call when the menu returns to a book that is still open, so Exit keeps leading to where it was opened from. */
export function markResuming() {
  resuming = true;
}

/** Sits in the app shell and remembers which page each book was opened from. */
export function ReaderOriginTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const url = search ? `${pathname}?${search}` : pathname;
  const previous = useRef<string | null>(null);
  const viaHistory = useRef(false);

  useEffect(() => {
    const onPop = () => {
      viaHistory.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (previous.current === url) return;
    const documentId = readerDocumentId(url);
    if (documentId) {
      const load = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      writeOrigin(
        documentId,
        originOnOpen({ previous: previous.current, viaHistory: viaHistory.current, resumed: resuming, loadType: load?.type ?? "navigate", stored: readOrigin(documentId) }),
      );
    }
    previous.current = url;
    viaHistory.current = false;
    resuming = false;
  }, [url]);

  return null;
}

/** Closes the book and leaves the reader, once per visit, however many times it is called. */
export function useExitReader(documentId: string) {
  const router = useRouter();
  const leaving = useRef(false);
  // The reader stays mounted but hidden after leaving, so allow Exit again when it is shown again.
  useEffect(() => {
    leaving.current = false;
  }, []);

  return useCallback(
    (beforeLeaving: () => void) => {
      if (leaving.current) return;
      leaving.current = true;
      beforeLeaving();
      endReaderSession(documentId);
      const plan = exitPlan(readOrigin(documentId), previousEntryUrl());
      if (plan.method === "back") router.back();
      else router.replace(plan.url);
    },
    [documentId, router],
  );
}
