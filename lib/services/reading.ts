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

export async function getProgress(db: Db, documentId: string): Promise<ReadingProgress | null> {
  return must(await db.from("reading_progress").select("*").eq("document_id", documentId).maybeSingle()) as ReadingProgress | null;
}

/**
 * Saves a reading position. The database keeps whichever position has the
 * newest client timestamp and returns it, so the caller can see when another
 * device has moved further more recently.
 */
export async function saveProgress(
  db: Db,
  p: { documentId: string; page: number; pageOffset: number; zoom: number | null; fitMode: ReadingProgress["fit_mode"]; deviceId: string; at: Date },
): Promise<ReadingProgress> {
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

export interface ContinueItem {
  document: DocumentRecord;
  progress: ReadingProgress;
}

export async function recentReading(db: Db, limit = 6): Promise<ContinueItem[]> {
  const rows = must(
    await db
      .from("reading_progress")
      .select(`*, documents(${DOCUMENT_COLUMNS})`)
      .order("client_updated_at", { ascending: false })
      .limit(limit),
  ) as (ReadingProgress & { documents: DocumentRecord | null })[];
  return rows.filter((r) => r.documents).map(({ documents, ...progress }) => ({ document: documents!, progress }));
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
