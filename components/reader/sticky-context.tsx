"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createContext, use, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { PageSize } from "@/lib/reader/sticky";
import { type StickyDraft, type StickyDrafts, type StickyEntry, StickyStore } from "@/lib/reader/sticky-store";
import { stickyApi, StickyNotesUnavailable } from "@/lib/services/stickies";

function quietly<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback; // Storage blocked or full: autosave still works.
  }
}

/** Unsaved edits stay on this device until the server has them, so a lost connection or a closed tab loses nothing. */
function localDrafts(documentId: string): StickyDrafts {
  const prefix = `mlh:sticky-draft:${documentId}:`;
  return {
    load: () =>
      quietly(
        () =>
          Object.keys(localStorage)
            .filter((k) => k.startsWith(prefix))
            .map((k) => JSON.parse(localStorage.getItem(k)!) as StickyDraft),
        [],
      ),
    save: (d) => quietly(() => localStorage.setItem(prefix + d.local.id, JSON.stringify(d)), undefined),
    remove: (id) => quietly(() => localStorage.removeItem(prefix + id), undefined),
  };
}

export type StickyLoad = "loading" | "ready" | "unavailable" | "error";

/** Opens a book's sticky notes, keeps them fresh, and saves what is pending when the reader is left. */
export function useStickyStore(db: SupabaseClient, documentId: string): { store: StickyStore; load: StickyLoad } {
  const store = useMemo(() => new StickyStore(stickyApi(db, documentId), localDrafts(documentId)), [db, documentId]);
  const [load, setLoad] = useState<StickyLoad>("loading");

  useEffect(() => {
    let live = true;
    const refresh = () =>
      store.load().then(
        () => live && setLoad("ready"),
        (e) => live && setLoad((was) => (e instanceof StickyNotesUnavailable ? "unavailable" : was === "ready" ? was : "error")),
      );
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void store.flushAll();
      else void refresh();
    };
    const onPageHide = () => void store.flushAll();
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!store.hasUnsaved()) return;
      void store.flushAll();
      e.preventDefault();
    };
    void refresh();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", refresh);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      live = false;
      store.stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [store]);

  return { store, load };
}

export interface StickyUi {
  /** On top, and shown even while sticky notes are hidden. */
  active: string | null;
  editing: string | null;
  /** Waiting for a tap on the page that says where this note goes. */
  placing: string | null;
}

export const NO_STICKY: StickyUi = { active: null, editing: null, placing: null };

export interface StickyContextValue {
  store: StickyStore;
  ui: StickyUi;
  setUi: (patch: Partial<StickyUi>) => void;
  hidden: boolean;
  /** Small screens edit in a bottom sheet instead of on the card. */
  sheet: boolean;
  titles: readonly { id: string; title: string }[];
  pageSize: (page: number) => PageSize;
  askDelete: (id: string) => void;
  connect: (id: string) => void;
  detach: (id: string) => void;
}

export const StickyContext = createContext<StickyContextValue | null>(null);

export function useSticky(): StickyContextValue {
  const c = use(StickyContext);
  if (!c) throw new Error("Sticky notes need their provider.");
  return c;
}

export function useStickyEntry(store: StickyStore, id: string | null): StickyEntry | null {
  return useSyncExternalStore(
    store.subscribe,
    useCallback(() => store.get(id), [store, id]),
  );
}

export function usePageStickies(store: StickyStore, page: number): StickyEntry[] {
  return useSyncExternalStore(
    store.subscribe,
    useCallback(() => store.onPage(page), [store, page]),
  );
}

export function useAllStickies(store: StickyStore): StickyEntry[] {
  return useSyncExternalStore(store.subscribe, store.all);
}
