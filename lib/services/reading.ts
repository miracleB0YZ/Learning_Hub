import type { Db } from "./db.ts";
import { must } from "./db.ts";
import { DOCUMENT_COLUMNS, type DocumentRecord } from "./documents.ts";

export interface ReadingProgress {
  document_id: string;
  page: number;
  page_offset: number;
  zoom: number | null;
  fit_mode: "width" | "page" | "custom" | null;
  device_id: string | null;
  client_updated_at: string;
  updated_at: string;
}

// Saves are sent while the reader is being left, so the next page could
// otherwise read the position from before them.
const saving = new Set<Promise<unknown>>();
const SETTLE_MS = 2000;

function track<T>(save: Promise<T>): Promise<T> {
  saving.add(save);
  const done = () => void saving.delete(save);
  save.then(done, done);
  return save;
}

/** Waits for saves already sent from this tab, but not for long when the connection is bad. */
async function savesSettled(): Promise<void> {
  if (saving.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...saving]), new Promise((resolve) => (timer = setTimeout(resolve, SETTLE_MS)))]);
  clearTimeout(timer);
}

export async function getProgress(db: Db, documentId: string): Promise<ReadingProgress | null> {
  await savesSettled();
  return must(await db.from("reading_progress").select("*").eq("document_id", documentId).maybeSingle()) as ReadingProgress | null;
}

/**
 * Saves a reading position. The database keeps whichever position has the
 * newest client timestamp and returns it, so the caller can see when another
 * device has moved further more recently.
 */
export function saveProgress(
  db: Db,
  p: { documentId: string; page: number; pageOffset: number; zoom: number | null; fitMode: ReadingProgress["fit_mode"]; deviceId: string; at: Date },
): Promise<ReadingProgress> {
  return track(sendProgress(db, p));
}

async function sendProgress(db: Db, p: Parameters<typeof saveProgress>[1]): Promise<ReadingProgress> {
  const res = await db.rpc("save_reading_progress", {
    p_document_id: p.documentId,
    p_page: Math.max(1, Math.round(p.page)),
    p_page_offset: Math.min(1, Math.max(0, p.pageOffset)),
    p_zoom: p.zoom,
    p_fit_mode: p.fitMode,
    p_device_id: p.deviceId.slice(0, 64),
    p_client_updated_at: p.at.toISOString(),
  });
  return must(res) as ReadingProgress;
}

/**
 * Records that a book was opened, without touching its saved position: that
 * could undo a page another device saved a moment ago. Never moves back in time.
 */
export function markOpened(db: Db, documentId: string, at = new Date()): Promise<void> {
  return track(sendOpened(db, documentId, at.toISOString()));
}

async function sendOpened(db: Db, documentId: string, at: string): Promise<void> {
  must(await db.from("documents").update({ last_accessed_at: at }).eq("id", documentId).or(`last_accessed_at.is.null,last_accessed_at.lt.${at}`).select("id"));
}

export interface ContinueItem {
  document: DocumentRecord;
  /** Null when the book was opened but no position has been saved yet. */
  progress: ReadingProgress | null;
  /** Last opened or read, on any device. */
  openedAt: string;
}

/** Books by when they were last opened or read on any device, newest first. Each book appears once. */
export async function recentReading(db: Db, limit = 6): Promise<ContinueItem[]> {
  await savesSettled();
  const documents = must(
    await db
      .from("documents")
      .select(DOCUMENT_COLUMNS)
      .eq("status", "ready")
      .not("last_accessed_at", "is", null)
      .order("last_accessed_at", { ascending: false })
      .order("id")
      .limit(limit),
  ) as DocumentRecord[];
  if (documents.length === 0) return [];
  const rows = must(await db.from("reading_progress").select("*").in("document_id", documents.map((d) => d.id))) as ReadingProgress[];
  const progress = new Map(rows.map((r) => [r.document_id, r]));
  return documents.map((document) => ({ document, progress: progress.get(document.id) ?? null, openedAt: document.last_accessed_at! }));
}

/** A stable random id for this browser, so progress shows where it came from. */
export function deviceId(): string {
  if (typeof window === "undefined") return "server";
  const key = "mlh:device-id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    window.localStorage.setItem(key, id);
  }
  return id;
}
