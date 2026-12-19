"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { inspectPdf } from "@/lib/pdf/capabilities";
import { checkPdfHeader, checkPdfSize, sha256Hex } from "@/lib/library/pdf-validate";
import {
  createDocumentRecord,
  type DocumentMetadata,
  type DocumentRecord,
  findBySha,
  setDocumentStatus,
} from "@/lib/services/documents";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

export type UploadPhase = "checking" | "uploading" | "processing" | "done" | "failed";

export interface UploadProgress {
  phase: UploadPhase;
  /** 0..1 for the byte transfer. */
  fraction: number;
  message?: string;
}

/** Validates a file locally before anything is sent. */
export async function preflight(db: SupabaseClient, file: File): Promise<{ ok: true; data: ArrayBuffer; sha: string; duplicate: DocumentRecord | null } | { ok: false; reason: string }> {
  const size = checkPdfSize(file.size);
  if (!size.ok) return size;
  const data = await file.arrayBuffer();
  const header = checkPdfHeader(new Uint8Array(data, 0, Math.min(1024, data.byteLength)));
  if (!header.ok) return header;
  const sha = await sha256Hex(data);
  const duplicate = await findBySha(db, sha);
  return { ok: true, data, sha, duplicate };
}

function putWithProgress(url: string, token: string, apikey: string, body: ArrayBuffer, onProgress: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", apikey);
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let msg = `HTTP ${xhr.status}`;
        try {
          msg = JSON.parse(xhr.responseText).message ?? msg;
        } catch {}
        reject(new Error(`Upload failed: ${msg}`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed: the connection was interrupted."));
    xhr.send(body);
  });
}

/**
 * Full upload: metadata row (uploading) → private file → inspection → ready.
 * Any failure marks the record as failed with a reason; nothing is deleted
 * silently, so the owner can retry or delete it.
 */
export async function uploadPdf(
  db: SupabaseClient,
  file: File,
  prepared: { data: ArrayBuffer; sha: string },
  meta: DocumentMetadata,
  onProgress: (p: UploadProgress) => void,
): Promise<DocumentRecord> {
  onProgress({ phase: "uploading", fraction: 0 });
  const record = await createDocumentRecord(db, { ...meta, file_size: file.size, original_filename: file.name, sha256: prepared.sha });
  try {
    const { data: session } = await db.auth.getSession();
    const token = session.session?.access_token;
    if (!token) throw new Error("You are signed out. Sign in again.");
    const { url, publishableKey } = getSupabasePublicEnv();
    const path = record.storage_path.split("/").map(encodeURIComponent).join("/");
    await putWithProgress(`${url}/storage/v1/object/documents/${path}`, token, publishableKey, prepared.data, (f) =>
      onProgress({ phase: "uploading", fraction: f }),
    );
    await setDocumentStatus(db, record.id, { status: "processing" });
    onProgress({ phase: "processing", fraction: 1, message: "Checking pages for selectable text…" });
    const inspected = await inspectPdf(prepared.data);
    if (inspected.ok) {
      await setDocumentStatus(db, record.id, { status: "ready", page_count: inspected.pageCount, capabilities: inspected.capabilities, processing_error: null });
    } else {
      await setDocumentStatus(db, record.id, { status: "failed", capabilities: inspected.capabilities, processing_error: inspected.reason });
      throw new Error(inspected.reason);
    }
    onProgress({ phase: "done", fraction: 1 });
    return { ...record, status: "ready", page_count: inspected.pageCount, capabilities: inspected.capabilities };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "Upload failed.";
    await setDocumentStatus(db, record.id, { status: "failed", processing_error: reason }).catch(() => {});
    onProgress({ phase: "failed", fraction: 0, message: reason });
    throw e;
  }
}
