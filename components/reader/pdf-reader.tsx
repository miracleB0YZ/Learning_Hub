"use client";

import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Maximize,
  Menu,
  Minimize,
  MoveHorizontal,
  MoveVertical,
  NotebookPen,
  PanelRight,
  Search,
  SquareDashedMousePointer,
  StickyNote,
  StickyNotePlus,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Document } from "react-pdf";
import { useOpenNavigation } from "@/components/layout/open-navigation";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextArea } from "@/components/ui/fields";
import { useAsync, useDebouncedCallback } from "@/lib/hooks/use-async";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { useMedia } from "@/lib/hooks/use-media";
import { PDF_OPTIONS } from "@/lib/pdf/pdfjs";
import type { NormalizedRect } from "@/lib/reader/anchors";
import { type FitMode, isNewerElsewhere, locate, nextZoom, pageWidth, scrollTopFor } from "@/lib/reader/position";
import { type PageSelection, readSelection } from "@/lib/reader/selection";
import { dropLinkedPage } from "@/lib/reader/session";
import { newRect } from "@/lib/reader/sticky";
import { type SearchHit, searchPages } from "@/lib/reader/text-search";
import {
  addBookmark,
  type Annotation,
  type Bookmark,
  createAnnotation,
  deleteAnnotation,
  deleteBookmark,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  listAnnotations,
  listBookmarks,
  renameBookmark,
  updateAnnotation,
} from "@/lib/services/annotations";
import type { DocumentRecord } from "@/lib/services/documents";
import { noteTitles } from "@/lib/services/notes";
import { deviceId, getProgress, type ReadingProgress, saveProgress } from "@/lib/services/reading";
import { useExitReader } from "./reader-origin";
import { type CommentDraft, type PanelTab, ReaderPanel } from "./reader-panel";
import { ReaderPage } from "./reader-page";
import { NO_STICKY, StickyContext, type StickyContextValue, type StickyUi, usePageStickies, useStickyStore } from "./sticky-context";
import { ConnectStickyDialog, DeleteStickyDialog, StickySheet } from "./sticky-dialogs";
import { StickyPanel } from "./sticky-panel";

interface Props {
  db: SupabaseClient;
  doc: DocumentRecord;
  url: string;
  initial: ReadingProgress | null;
  /** A sticky note to go to once the book is open. */
  openNoteId?: string | null;
  onUrlExpired: () => void;
}

type Pending =
  | { kind: "highlight"; sel: PageSelection; x: number; y: number }
  | { kind: "area"; page: number; rect: NormalizedRect; x: number; y: number };

const SAVE_DELAY_MS = 1200;
const RENDER_MARGIN = "150% 0px";

export function PdfReader({ db, doc, url, initial, openNoteId, onUrlExpired }: Props) {
  const file = useMemo(() => ({ url }), [url]);
  const options = useMemo(() => ({ ...PDF_OPTIONS }), []);
  const myDevice = useMemo(() => deviceId(), []);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [viewport, setViewport] = useState({ width: 800, height: 600 });
  const [fitMode, setFitMode] = useState<FitMode>(initial?.fit_mode ?? "width");
  const [zoom, setZoom] = useState(initial?.zoom ?? 1);
  const [page, setPage] = useState(initial?.page ?? 1);
  const [pageInput, setPageInput] = useState(String(initial?.page ?? 1));
  const [visible, setVisible] = useState<Set<number>>(() => new Set([initial?.page ?? 1]));
  const [textCounts, setTextCounts] = useState<Record<number, number>>({});

  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [areaTool, setAreaTool] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [pageNoteOpen, setPageNoteOpen] = useState(false);
  const [pageNoteText, setPageNoteText] = useState("");

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState<{ done: number; total: number } | null>(null);
  const pageText = useRef(new Map<number, string>());

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [elsewhere, setElsewhere] = useState<ReadingProgress | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  const position = useRef({ page: initial?.page ?? 1, offset: initial?.page_offset ?? 0 });
  const lastSavedAt = useRef<Date | null>(initial ? new Date(initial.client_updated_at) : null);
  const restored = useRef(false);
  const suppressSaveUntil = useRef(0);
  const pendingScroll = useRef<number | null>(null);

  // ---------- data ----------
  useEffect(() => {
    let live = true;
    Promise.all([listAnnotations(db, doc.id), listBookmarks(db, doc.id)])
      .then(([a, b]) => {
        if (!live) return;
        setAnnotations(a);
        setBookmarks(b);
      })
      .catch(() => live && setNotice("Highlights and bookmarks couldn't be loaded. Reload to try again."));
    return () => {
      live = false;
    };
  }, [db, doc.id]);

  const byPage = useMemo(() => {
    const m = new Map<number, Annotation[]>();
    for (const a of annotations) m.set(a.page, [...(m.get(a.page) ?? []), a]);
    return m;
  }, [annotations]);

  // ---------- layout ----------
  // The scroll area mounts inside <Document>, so observe it through a callback ref.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const attachScroll = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
  }, []);
  useLayoutEffect(() => {
    if (!scrollEl) return;
    const measure = () => setViewport({ width: scrollEl.clientWidth, height: scrollEl.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [scrollEl]);

  const width = natural ? pageWidth(fitMode, zoom, natural, viewport) : Math.min(viewport.width - 32, 900);
  const defaultAspect = natural ? natural.height / natural.width : 1.294;
  const zoomPercent = natural ? Math.round((width / natural.width) * 100) : 100;

  const pageBoxes = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return [];
    return [...el.querySelectorAll<HTMLElement>("[data-reader-page]")].map((p) => ({ top: p.offsetTop, height: p.offsetHeight }));
  }, []);

  const scrollToPosition = useCallback(
    (p: number, offset: number, smooth = false) => {
      const el = scrollRef.current;
      const boxes = pageBoxes();
      const box = boxes[p - 1];
      if (!el || !box) return;
      suppressSaveUntil.current = Date.now() + 600;
      el.scrollTo({ top: offset === 0 ? Math.max(0, box.top - 12) : scrollTopFor(box, offset, el.clientHeight), behavior: smooth ? "smooth" : "auto" });
    },
    [pageBoxes],
  );

  const goTo = useCallback(
    (p: number) => {
      const target = Math.min(Math.max(1, Math.round(p)), numPages || 1);
      position.current = { page: target, offset: 0 };
      setVisible((v) => new Set([...v, target]));
      setPage(target);
      setPageInput(String(target));
      // Offset 0 is the page top; put it just below the toolbar rather than on the reading line.
      const el = scrollRef.current;
      const box = pageBoxes()[target - 1];
      if (el && box) {
        suppressSaveUntil.current = 0;
        el.scrollTo({ top: Math.max(0, box.top - 12) });
      }
    },
    [numPages, pageBoxes],
  );

  // Restore once the page skeletons exist, and keep the same spot when the width changes.
  useLayoutEffect(() => {
    if (!numPages || !natural) return;
    const { page: p, offset } = position.current;
    scrollToPosition(Math.min(p, numPages), offset);
    restored.current = true;
  }, [numPages, natural, width, scrollToPosition]);

  // Render only pages near the viewport.
  useEffect(() => {
    const root = scrollEl;
    if (!root || !numPages) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const n = Number((e.target as HTMLElement).dataset.readerPage);
            if (e.isIntersecting) next.add(n);
            else next.delete(n);
          }
          return next;
        });
      },
      { root, rootMargin: RENDER_MARGIN },
    );
    root.querySelectorAll("[data-reader-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [numPages, scrollEl]);

  // ---------- saving position ----------
  const persist = useCallback(
    async (p: { page: number; offset: number }) => {
      const at = new Date();
      setSaveState("saving");
      try {
        const stored = await saveProgress(db, {
          documentId: doc.id,
          page: p.page,
          pageOffset: p.offset,
          zoom: fitMode === "custom" ? zoom : null,
          fitMode,
          deviceId: myDevice,
          at,
        });
        if (stored.device_id === myDevice && Date.parse(stored.client_updated_at) === at.getTime()) {
          lastSavedAt.current = at;
          setSaveState("saved");
          dropLinkedPage(doc.id);
        } else {
          // Another device saved a newer position; ours was not applied.
          setSaveState("idle");
          if (isNewerElsewhere(stored, { deviceId: myDevice, lastSavedAt: lastSavedAt.current, page: p.page })) setElsewhere(stored);
        }
      } catch {
        setSaveState("error");
      }
    },
    [db, doc.id, fitMode, zoom, myDevice],
  );
  const save = useDebouncedCallback(persist, SAVE_DELAY_MS);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !restored.current) return;
    const loc = locate(pageBoxes(), el.scrollTop, el.clientHeight);
    position.current = loc;
    if (loc.page !== page) {
      setPage(loc.page);
      setPageInput(String(loc.page));
    }
    if (Date.now() > suppressSaveUntil.current) save.call(loc);
    // Hide the highlight menu once the reader has really scrolled away from the selection.
    if (pendingScroll.current !== null && Math.abs(el.scrollTop - pendingScroll.current) > 80) {
      pendingScroll.current = null;
      setPending(null);
    }
  }, [pageBoxes, page, save]);

  // Save zoom/fit changes too. Effects also run again when the hidden page is
  // shown: nothing changed then, and saving could undo newer progress from another device.
  const savedView = useRef(`${fitMode}:${zoom}`);
  useEffect(() => {
    const view = `${fitMode}:${zoom}`;
    if (view === savedView.current) return;
    savedView.current = view;
    if (restored.current) save.call(position.current);
  }, [fitMode, zoom, save]);

  // Flush on tab hide/close; look for newer positions when coming back.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") save.flush();
    };
    const onShow = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const stored = await getProgress(db, doc.id);
        if (isNewerElsewhere(stored, { deviceId: myDevice, lastSavedAt: lastSavedAt.current, page: position.current.page })) setElsewhere(stored);
      } catch {
        /* offline: ignore */
      }
    };
    document.addEventListener("visibilitychange", onHide);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pagehide", save.flush);
    if (restored.current) void onShow(); // returning to a book that stayed open
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pagehide", save.flush);
    };
  }, [db, doc.id, myDevice, save]);

  // ---------- selection → highlight ----------
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (areaTool) return;
        const s = readSelection();
        if (s === "multi-page") {
          setNotice("Highlights can't cross pages. Select text on one page at a time.");
          return;
        }
        if (!s) return;
        pendingScroll.current = scrollRef.current?.scrollTop ?? 0;
        setPending({ kind: "highlight", sel: s, x: (s.box.left + s.box.right) / 2, y: s.box.bottom });
      }, 250);
    };
    // selectionchange covers touch selection on iPad and iPhone; pointerup makes desktop feel instant.
    document.addEventListener("selectionchange", check);
    document.addEventListener("pointerup", check);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", check);
      document.removeEventListener("pointerup", check);
    };
  }, [areaTool]);

  async function create(color: HighlightColor, thenEdit = false) {
    if (!pending) return;
    const p = pending;
    setPending(null);
    window.getSelection()?.removeAllRanges();
    try {
      const a = await createAnnotation(
        db,
        p.kind === "highlight"
          ? { document_id: doc.id, page: p.sel.page, kind: "highlight", color, selected_text: p.sel.text, text_anchor: p.sel.anchor, rects: p.sel.rects, note: "" }
          : { document_id: doc.id, page: p.page, kind: "area", color, selected_text: null, text_anchor: null, rects: [p.rect], note: "" },
      );
      setAnnotations((list) => [...list, a].sort((x, y) => x.page - y.page || x.created_at.localeCompare(y.created_at)));
      if (thenEdit) {
        setSelectedId(a.id);
        setPanel("highlights");
      }
      if (p.kind === "area") setAreaTool(false);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "The highlight couldn't be saved.");
    }
  }

  const onUpdateAnnotation = useCallback(
    async (a: Annotation, patch: { color?: HighlightColor; note?: string }) => {
      try {
        const next = await updateAnnotation(db, a.id, patch);
        setAnnotations((list) => list.map((x) => (x.id === a.id ? next : x)));
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "Couldn't save the change.");
      }
    },
    [db],
  );

  const onDeleteAnnotation = useCallback(
    async (a: Annotation) => {
      try {
        await deleteAnnotation(db, a.id);
        setAnnotations((list) => list.filter((x) => x.id !== a.id));
        setSelectedId(null);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "Couldn't delete.");
      }
    },
    [db],
  );

  const onSelectAnnotation = useCallback((a: Annotation | null) => {
    setSelectedId(a?.id ?? null);
    if (a) setPanel("highlights");
  }, []);

  // ---------- leaving ----------
  const commentDraft = useRef<CommentDraft | null>(null);
  const onCommentDraft = useCallback((d: CommentDraft | null) => {
    commentDraft.current = d;
  }, []);
  const exitReader = useExitReader(doc.id);
  const saveBeforeLeaving = () => {
    // The saves start now and finish in the background; leaving doesn't wait for them.
    save.flush();
    void stickies.flushAll();
    setStickyUiState(NO_STICKY); // the page stays mounted while hidden; do not come back mid-edit
    const draft = commentDraft.current;
    if (draft) void onUpdateAnnotation(draft.annotation, { note: draft.note });
    if (document.fullscreenElement) void document.exitFullscreen();
  };
  const onExit = () => exitReader(saveBeforeLeaving);
  // Going elsewhere from the menu keeps this book open; only Exit closes it.
  const openNavigation = useOpenNavigation();
  const onMenu = () => {
    saveBeforeLeaving();
    openNavigation();
  };

  // ---------- sticky notes ----------
  const { store: stickies, load: stickyLoad } = useStickyStore(db, doc.id);
  const [stickyUi, setStickyUiState] = useState<StickyUi>(NO_STICKY);
  const [stickyHiddenValue, setStickyHidden] = useLocalValue("mlh:sticky-notes-hidden");
  const stickyHidden = stickyHiddenValue === "1";
  const stickySheet = useMedia("(max-width: 639px), (max-height: 480px)");
  const [deletingSticky, setDeletingSticky] = useState<string | null>(null);
  const [connectingSticky, setConnectingSticky] = useState<string | null>(null);
  const stickiesHere = usePageStickies(stickies, page);
  const hasNoteLinks = useSyncExternalStore(stickies.subscribe, () => stickies.all().some((e) => e.local.content.includes("[[")));
  const titles = useAsync(() => (hasNoteLinks ? noteTitles(db) : Promise.resolve([])), [db, hasNoteLinks]).data;

  const pageSize = useCallback((n: number) => ({ width, height: Math.round(width * (aspects[n] ?? defaultAspect)) }), [width, aspects, defaultAspect]);

  /** Scrolls to a sticky note, `line` of the way down the window. */
  const revealSticky = useCallback(
    (id: string, line = 1 / 3) => {
      const el = scrollRef.current;
      const note = stickies.get(id)?.local;
      const pageEl = note && el?.querySelector<HTMLElement>(`[data-reader-page="${note.page}"]`);
      if (!el || !pageEl) return;
      const top = Math.max(0, pageEl.offsetTop + note.rect.y * pageEl.offsetHeight - el.clientHeight * line);
      setVisible((v) => new Set([...v, note.page]));
      // Kept here too, so a change of width before the scroll event lands in the same spot.
      position.current = locate(pageBoxes(), top, el.clientHeight);
      suppressSaveUntil.current = 0;
      el.scrollTo({ top, left: pageEl.offsetLeft + note.rect.x * pageEl.offsetWidth - el.clientWidth / 4 });
    },
    [stickies, pageBoxes],
  );

  const setStickyUi = useCallback(
    (patch: Partial<StickyUi>) => {
      setStickyUiState((ui) => ({ ...ui, ...patch }));
      // The sheet covers the lower part of a small screen; bring the note above it.
      if (patch.editing && stickySheet) revealSticky(patch.editing, 0.08);
    },
    [stickySheet, revealSticky],
  );

  function addSticky() {
    if (stickyLoad === "unavailable") {
      setNotice("Sticky notes aren't switched on yet. They need the sticky_notes database migration.");
      return;
    }
    const pageEl = scrollRef.current?.querySelector<HTMLElement>(`[data-reader-page="${page}"]`);
    if (!scrollRef.current || !pageEl) return;
    const view = scrollRef.current.getBoundingClientRect();
    const box = pageEl.getBoundingClientRect();
    const left = Math.max(view.left, box.left);
    const top = Math.max(view.top, box.top);
    const visible = { left: left - box.left, top: top - box.top, width: Math.min(view.right, box.right) - left, height: Math.min(view.bottom, box.bottom) - top };
    const id = crypto.randomUUID();
    stickies.add({
      id,
      noteId: crypto.randomUUID(),
      page,
      color: "yellow",
      rect: newRect(visible, { width: box.width, height: box.height }, stickies.onPage(page).map((e) => e.local.rect)),
      collapsed: false,
      title: "",
      autoTitle: "",
      content: "",
      updatedAt: "",
    });
    setStickyHidden(null);
    setAreaTool(false);
    setPending(null);
    if (!window.matchMedia("(min-width: 1024px)").matches) setPanel(null);
    setStickyUi({ active: id, editing: id, placing: null });
  }

  const openSticky = useCallback(
    (id: string) => {
      if (stickies.get(id)?.local.collapsed) stickies.place(id, { collapsed: false });
      setStickyUiState({ active: id, editing: null, placing: null });
      // Below this width the panel lies over the page.
      if (!window.matchMedia("(min-width: 1024px)").matches) setPanel(null);
      revealSticky(id);
    },
    [stickies, revealSticky],
  );

  const detachSticky = useCallback(
    async (id: string) => {
      try {
        await stickies.detach(id);
        setStickyUiState(NO_STICKY);
        setNotice("The note is now a standalone note in My Notes.");
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "The note couldn't be taken off the page.");
      }
    },
    [stickies],
  );

  async function deleteSticky(id: string) {
    setDeletingSticky(null);
    setStickyUiState(NO_STICKY);
    try {
      await stickies.remove(id);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't delete the note.");
    }
  }

  // Opened from search or My Notes: go to that note once, when the pages have their size.
  const toOpen = useRef(openNoteId ?? null);
  useEffect(() => {
    if (!toOpen.current || !numPages || !natural || stickyLoad === "loading") return;
    const t = setTimeout(() => {
      const target = stickies.all().find((e) => e.local.noteId === toOpen.current);
      toOpen.current = null;
      if (target) openSticky(target.local.id);
    }, 0);
    return () => clearTimeout(t);
  }, [numPages, natural, stickyLoad, stickies, openSticky]);

  const stickyContext = useMemo<StickyContextValue>(
    () => ({
      store: stickies,
      ui: stickyUi,
      setUi: setStickyUi,
      hidden: stickyHidden,
      sheet: stickySheet,
      titles: titles ?? [],
      pageSize,
      askDelete: setDeletingSticky,
      connect: setConnectingSticky,
      detach: (id) => void detachSticky(id),
    }),
    [stickies, stickyUi, setStickyUi, stickyHidden, stickySheet, titles, pageSize, detachSticky],
  );

  // While text is being selected on a page, sticky notes in the way let the pointer through.
  const startPageDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (e.pointerType === "touch" || (e.target as HTMLElement).closest("[data-sticky]")) return;
    el.dataset.selecting = "";
    const stop = () => {
      delete el.dataset.selecting;
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  // ---------- bookmarks ----------
  const currentBookmark = bookmarks.find((b) => b.page === page);
  async function toggleBookmark() {
    try {
      if (currentBookmark) {
        await deleteBookmark(db, currentBookmark.id);
        setBookmarks((l) => l.filter((b) => b.id !== currentBookmark.id));
      } else {
        const b = await addBookmark(db, doc.id, page, `Page ${page}`);
        setBookmarks((l) => [...l, b].sort((x, y) => x.page - y.page));
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't update the bookmark.");
    }
  }

  // ---------- search ----------
  const searchSupported: "all" | "partial" | "none" | "unknown" = doc.capabilities?.text ?? "unknown";
  const runSearch = useDebouncedCallback(async (q: string) => {
    const pdf = pdfRef.current;
    if (!pdf || !q.trim()) {
      setHits([]);
      return;
    }
    const image = new Set(doc.capabilities?.imageOnlyPages ?? []);
    const missing = Array.from({ length: pdf.numPages }, (_, i) => i + 1).filter((n) => !pageText.current.has(n) && !image.has(n));
    if (missing.length) {
      let done = pdf.numPages - missing.length;
      setSearching({ done, total: pdf.numPages });
      for (const n of missing) {
        try {
          const pg = await pdf.getPage(n);
          const tc = await pg.getTextContent();
          pageText.current.set(n, tc.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? " " : "") : "")).join(""));
          pg.cleanup();
        } catch {
          pageText.current.set(n, "");
        }
        done++;
        if (done % 10 === 0) {
          setSearching({ done, total: pdf.numPages });
          setHits(searchPages(pageText.current, q));
        }
      }
      setSearching(null);
    }
    setHits(searchPages(pageText.current, q));
  }, 300);

  // ---------- keyboard and fullscreen ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setPanel("search");
      } else if (e.key === "ArrowRight" && !e.altKey) goTo(page + 1);
      else if (e.key === "ArrowLeft" && !e.altKey) goTo(page - 1);
      else if (e.key === "Escape") {
        setPending(null);
        setAreaTool(false);
        setStickyUiState(NO_STICKY);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, page]);

  useEffect(() => {
    const on = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const canFullscreen = typeof document !== "undefined" && document.fullscreenEnabled;

  function zoomBy(dir: 1 | -1) {
    if (!natural) return;
    setZoom(nextZoom(width / natural.width, dir));
    setFitMode("custom");
  }

  const onSize = useCallback((p: number, aspect: number) => {
    setAspects((a) => (Math.abs((a[p] ?? 0) - aspect) < 0.001 ? a : { ...a, [p]: aspect }));
  }, []);
  const onTextCount = useCallback((p: number, chars: number) => {
    setTextCounts((c) => (c[p] === chars ? c : { ...c, [p]: chars }));
  }, []);
  const onArea = useCallback((p: number, rect: NormalizedRect, at: { x: number; y: number }) => {
    pendingScroll.current = scrollRef.current?.scrollTop ?? 0;
    setPending({ kind: "area", page: p, rect, x: at.x, y: at.y });
  }, []);

  const imageOnlySet = useMemo(() => new Set(doc.capabilities?.imageOnlyPages ?? []), [doc.capabilities]);
  const isImageOnly = (n: number) => (n in textCounts ? textCounts[n] === 0 : imageOnlySet.has(n));

  const panelEl = panel && (
    <ReaderPanel
      tab={panel}
      onTab={setPanel}
      onClose={() => setPanel(null)}
      documentId={doc.id}
      documentTitle={doc.title}
      goTo={goTo}
      bookmarks={bookmarks}
      onRenameBookmark={async (b, title) => {
        try {
          await renameBookmark(db, b.id, title);
          setBookmarks((l) => l.map((x) => (x.id === b.id ? { ...x, title } : x)));
        } catch (e) {
          setNotice(e instanceof Error ? e.message : "Couldn't rename.");
        }
      }}
      onDeleteBookmark={async (b) => {
        try {
          await deleteBookmark(db, b.id);
          setBookmarks((l) => l.filter((x) => x.id !== b.id));
        } catch (e) {
          setNotice(e instanceof Error ? e.message : "Couldn't delete.");
        }
      }}
      annotations={annotations}
      selectedId={selectedId}
      onSelect={onSelectAnnotation}
      onUpdateAnnotation={onUpdateAnnotation}
      onDeleteAnnotation={onDeleteAnnotation}
      onCommentDraft={onCommentDraft}
      searchSupported={searchSupported}
      query={query}
      onQuery={(q) => {
        setQuery(q);
        runSearch.call(q);
      }}
      hits={hits}
      searching={searching}
      stickies={<StickyPanel load={stickyLoad} onOpen={openSticky} onAdd={addSticky} />}
    />
  );

  return (
    <StickyContext value={stickyContext}>
    <div ref={rootRef} className="fixed inset-0 z-40 flex flex-col bg-[#eef1f5] text-ink">
      {/* Top bar */}
      <header className="flex shrink-0 flex-col border-b border-line bg-surface pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center gap-2 px-2 sm:px-3">
          <ToolButton label="Exit reader" onClick={onExit}>
            <ArrowLeft className="size-5" aria-hidden />
          </ToolButton>
          <ToolButton label="Menu (keeps this book open)" onClick={onMenu}>
            <Menu className="size-5" aria-hidden />
          </ToolButton>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-navy" title={doc.title}>{doc.title}</h1>
          <span className="hidden text-xs text-muted sm:inline" role="status" aria-live="polite">
            {saveState === "saving" ? "Saving position…" : saveState === "saved" ? "Position saved" : saveState === "error" ? "Position not saved (offline?)" : ""}
          </span>
          <ToolButton label={currentBookmark ? "Remove bookmark" : "Bookmark this page"} pressed={Boolean(currentBookmark)} onClick={toggleBookmark}>
            <BookmarkIcon className={`size-4.5 ${currentBookmark ? "fill-blue text-blue" : ""}`} aria-hidden />
          </ToolButton>
          <ToolButton label="Search" pressed={panel === "search"} onClick={() => setPanel(panel === "search" ? null : "search")}>
            <Search className="size-4.5" aria-hidden />
          </ToolButton>
          <ToolButton label="Panel" pressed={Boolean(panel) && panel !== "search"} onClick={() => setPanel(panel ? null : "contents")}>
            <PanelRight className="size-4.5" aria-hidden />
          </ToolButton>
        </div>
        <div className="flex h-11 items-center gap-1 overflow-x-auto border-t border-line px-2 sm:px-3">
          <ToolButton label="Previous page" onClick={() => goTo(page - 1)} disabled={page <= 1}>
            <ChevronLeft className="size-4.5" aria-hidden />
          </ToolButton>
          <form
            className="flex shrink-0 items-center gap-1 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(pageInput);
              if (Number.isFinite(n)) goTo(n);
            }}
          >
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
              onBlur={() => setPageInput(String(page))}
              inputMode="numeric"
              aria-label="Page number"
              className="h-8 w-12 rounded border border-line text-center"
            />
            <span className="text-muted">/ {numPages || "…"}</span>
          </form>
          <ToolButton label="Next page" onClick={() => goTo(page + 1)} disabled={page >= numPages}>
            <ChevronRight className="size-4.5" aria-hidden />
          </ToolButton>
          {stickiesHere.length > 0 && (
            <button
              type="button"
              onClick={() => setPanel("stickies")}
              className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#fef9c3] px-2 text-xs text-ink tabular-nums hover:bg-[#fdf3a0]"
              aria-label={`${stickiesHere.length} sticky note${stickiesHere.length > 1 ? "s" : ""} on this page. Show the list.`}
              title="Sticky notes on this page"
            >
              <StickyNote className="size-3.5" aria-hidden /> {stickiesHere.length}
            </button>
          )}
          <Divider />
          <ToolButton label="Add sticky note" onClick={addSticky}>
            <StickyNotePlus className="size-4.5" aria-hidden />
          </ToolButton>
          <ToolButton
            label={stickyHidden ? "Show sticky notes" : "Hide sticky notes"}
            pressed={stickyHidden}
            onClick={() => {
              setStickyHidden(stickyHidden ? null : "1");
              setStickyUi(NO_STICKY);
            }}
          >
            {stickyHidden ? <EyeOff className="size-4.5" aria-hidden /> : <Eye className="size-4.5" aria-hidden />}
          </ToolButton>
          <Divider />
          <ToolButton label="Zoom out" onClick={() => zoomBy(-1)}>
            <ZoomOut className="size-4.5" aria-hidden />
          </ToolButton>
          <span className="w-12 shrink-0 text-center text-xs text-muted tabular-nums">{zoomPercent}%</span>
          <ToolButton label="Zoom in" onClick={() => zoomBy(1)}>
            <ZoomIn className="size-4.5" aria-hidden />
          </ToolButton>
          <ToolButton label="Fit width" pressed={fitMode === "width"} onClick={() => setFitMode("width")}>
            <MoveHorizontal className="size-4.5" aria-hidden />
          </ToolButton>
          <ToolButton label="Fit page" pressed={fitMode === "page"} onClick={() => setFitMode("page")}>
            <MoveVertical className="size-4.5" aria-hidden />
          </ToolButton>
          <Divider />
          <ToolButton label="Area highlight (for diagrams and image-only pages)" pressed={areaTool} onClick={() => { setAreaTool(!areaTool); setStickyUi(NO_STICKY); }}>
            <SquareDashedMousePointer className="size-4.5" aria-hidden />
          </ToolButton>
          <ToolButton label="Page note" onClick={() => { setPageNoteText(""); setPageNoteOpen(true); }}>
            <StickyNote className="size-4.5" aria-hidden />
          </ToolButton>
          <Link
            href={`/notes/new?${new URLSearchParams({ title: `${doc.title} p. ${page}`, document: doc.id, page: String(page) })}`}
            className="flex size-9 shrink-0 items-center justify-center rounded text-muted hover:bg-canvas hover:text-ink"
            aria-label="New note for this page"
            title="New note for this page"
          >
            <NotebookPen className="size-4.5" aria-hidden />
          </Link>
          {canFullscreen && (
            <ToolButton
              label={fullscreen ? "Exit full screen" : "Full screen"}
              onClick={() => (document.fullscreenElement ? document.exitFullscreen() : rootRef.current?.requestFullscreen())}
            >
              {fullscreen ? <Minimize className="size-4.5" aria-hidden /> : <Maximize className="size-4.5" aria-hidden />}
            </ToolButton>
          )}
        </div>
      </header>

      {elsewhere && (
        <div className="flex flex-wrap items-center gap-2 border-b border-blue/20 bg-blue-soft px-3 py-2 text-sm" role="status">
          <span className="flex-1">
            You were on page {elsewhere.page} on another device{" "}
            <span className="text-muted">({new Date(elsewhere.client_updated_at).toLocaleString()})</span>.
          </span>
          <Button size="sm" onClick={() => { position.current = { page: elsewhere.page, offset: elsewhere.page_offset }; lastSavedAt.current = new Date(elsewhere.client_updated_at); scrollToPosition(elsewhere.page, elsewhere.page_offset); setElsewhere(null); }}>
            Go to page {elsewhere.page}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => { setElsewhere(null); lastSavedAt.current = new Date(elsewhere.client_updated_at); save.call(position.current); }}>
            Stay here
          </Button>
        </div>
      )}
      {searchSupported === "none" && (
        <p className="border-b border-line bg-surface px-3 py-1.5 text-xs text-muted">
          Scanned PDF: text selection and search aren&apos;t available. Bookmarks, page notes and area highlights work on every page.
        </p>
      )}
      {areaTool && <p className="border-b border-line bg-surface px-3 py-1.5 text-xs text-blue">Drag a box on the page to highlight an area. Press Esc to cancel.</p>}
      {stickyUi.placing && (
        <p className="flex items-center gap-2 border-b border-line bg-surface px-3 py-1.5 text-xs text-blue" role="status">
          <span className="flex-1">Click or tap the page where the note&apos;s top-left corner should go.</span>
          <button type="button" className="rounded px-2 py-1 underline" onClick={() => setStickyUi({ placing: null })}>Cancel</button>
        </p>
      )}

      <Document
        file={file}
        options={options}
        suspense={false}
        externalLinkTarget="_blank"
        externalLinkRel="noopener noreferrer"
        className="flex min-h-0 flex-1"
        onLoadSuccess={async (pdf) => {
          pdfRef.current = pdf;
          setLoadError(null); // an expired link was replaced
          const first = await pdf.getPage(1);
          const v = first.getViewport({ scale: 1 });
          setNatural({ width: (v.width * 4) / 3, height: (v.height * 4) / 3 });
          setNumPages(pdf.numPages);
        }}
        onLoadError={(e) => setLoadError(/403|400|expired|signature/i.test(String(e?.message)) ? "expired" : String(e?.message ?? e))}
        onPassword={() => setLoadError("This PDF is password-protected and can't be opened in the reader.")}
        onItemClick={({ pageNumber }) => goTo(pageNumber)}
        loading={null}
        error={null}
      >
        <div
          ref={attachScroll}
          onScroll={onScroll}
          onPointerDown={startPageDrag}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("[data-sticky]") && (stickyUi.active || stickyUi.editing)) setStickyUi(NO_STICKY);
          }}
          className="relative min-w-0 flex-1 overflow-auto overscroll-contain px-4 py-4" style={{ WebkitOverflowScrolling: "touch" }}>
          {loadError ? (
            <div className="mx-auto mt-10 max-w-md rounded-[var(--radius-card)] border border-line bg-surface p-5 text-sm" role="alert">
              <p className="font-medium text-ink">The document couldn&apos;t be opened.</p>
              <p className="mt-1 text-muted">{loadError === "expired" ? "The secure link expired." : loadError}</p>
              <Button className="mt-3" size="sm" onClick={onUrlExpired}>Try again</Button>
            </div>
          ) : !numPages ? (
            <div className="mx-auto h-[70vh] w-[min(52rem,92%)] animate-pulse rounded bg-surface shadow" aria-busy="true" aria-label="Loading document" />
          ) : (
            <div style={{ width: Math.max(width, 0) }} className="mx-auto">
              {Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
                <ReaderPage
                  key={n}
                  page={n}
                  width={width}
                  aspect={aspects[n] ?? defaultAspect}
                  render={visible.has(n) || Math.abs(n - page) <= 1}
                  imageOnly={isImageOnly(n)}
                  query={panel === "search" ? query : ""}
                  annotations={byPage.get(n) ?? EMPTY}
                  selectedId={selectedId}
                  areaTool={areaTool}
                  onSize={onSize}
                  onTextCount={onTextCount}
                  onSelectAnnotation={onSelectAnnotation}
                  onArea={onArea}
                />
              ))}
            </div>
          )}
        </div>

        {panelEl && (
          <>
            <div className="fixed inset-0 z-40 bg-ink/20 lg:hidden" onClick={() => setPanel(null)} aria-hidden />
            <div className="fixed inset-y-0 right-0 z-50 w-[min(22rem,90vw)] border-l border-line shadow-[var(--shadow-pop)] lg:static lg:z-auto lg:w-88 lg:shadow-none">
              {panelEl}
            </div>
          </>
        )}
      </Document>

      {pending && (
        <SelectionMenu
          x={pending.x}
          y={pending.y}
          onColor={(c) => void create(c)}
          onNote={() => void create("yellow", true)}
          onCopy={pending.kind === "highlight" ? () => void navigator.clipboard?.writeText(pending.sel.text) : undefined}
          onCancel={() => setPending(null)}
        />
      )}

      {stickySheet && stickyUi.editing && <StickySheet />}
      <DeleteStickyDialog entry={stickies.get(deletingSticky)} onClose={() => setDeletingSticky(null)} onDelete={() => deletingSticky && void deleteSticky(deletingSticky)} />
      <ConnectStickyDialog
        entry={stickies.get(connectingSticky)}
        onClose={() => setConnectingSticky(null)}
        onConnected={(title) => {
          setConnectingSticky(null);
          setNotice(`Connected to “${title}”.`);
        }}
      />

      {notice && (
        <div className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-full bg-ink px-4 py-2 text-sm text-white shadow" role="status">
          {notice}
          <button type="button" className="text-white/70 hover:text-white" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      <Dialog open={pageNoteOpen} title={`Note on page ${page}`} onClose={() => setPageNoteOpen(false)}>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!pageNoteText.trim()) return;
            try {
              const a = await createAnnotation(db, { document_id: doc.id, page, kind: "page_note", color: "blue", selected_text: null, text_anchor: null, rects: [], note: pageNoteText.trim() });
              setAnnotations((l) => [...l, a].sort((x, y) => x.page - y.page));
              setPageNoteOpen(false);
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "Couldn't save the note.");
            }
          }}
        >
          <TextArea autoFocus rows={5} value={pageNoteText} onChange={(e) => setPageNoteText(e.target.value)} placeholder="What matters on this page?" aria-label="Page note" />
          <p className="text-xs text-muted">Page notes work on every page, including scanned ones. For a full note with links, use “New note for this page”.</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPageNoteOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={!pageNoteText.trim()}>Save page note</Button>
          </div>
        </form>
      </Dialog>
    </div>
    </StickyContext>
  );
}

const EMPTY: Annotation[] = [];

function ToolButton({ label, pressed, disabled, onClick, children }: { label: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`flex size-9 shrink-0 items-center justify-center rounded transition-colors disabled:opacity-40 ${
        pressed ? "bg-blue-soft text-blue" : "text-muted hover:bg-canvas hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden />;
}

function SelectionMenu({ x, y, onColor, onNote, onCopy, onCancel }: { x: number; y: number; onColor: (c: HighlightColor) => void; onNote: () => void; onCopy?: () => void; onCancel: () => void }) {
  const left = Math.min(Math.max(8, x - 120), (typeof window === "undefined" ? 800 : window.innerWidth) - 248);
  const top = Math.min(y + 10, (typeof window === "undefined" ? 800 : window.innerHeight) - 60);
  return (
    <div
      className="fixed z-50 flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-1.5 shadow-[var(--shadow-pop)]"
      style={{ left, top }}
      role="toolbar"
      aria-label="Highlight"
      onPointerDown={(e) => e.preventDefault()}
    >
      {HIGHLIGHT_COLORS.map((c) => (
        <button key={c.id} type="button" onClick={() => onColor(c.id)} className="size-7 rounded-full border border-black/10" style={{ background: c.swatch }} aria-label={`Highlight: ${c.label}`} title={c.label} />
      ))}
      <span className="mx-1 h-5 w-px bg-line" aria-hidden />
      <button type="button" onClick={onNote} className="flex h-7 items-center gap-1 rounded-full px-2 text-xs text-ink hover:bg-canvas">
        <NotebookPen className="size-3.5" aria-hidden /> Comment
      </button>
      {onCopy && (
        <button type="button" onClick={() => { onCopy(); onCancel(); }} className="flex size-7 items-center justify-center rounded-full text-muted hover:bg-canvas" aria-label="Copy text" title="Copy">
          <Copy className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}
