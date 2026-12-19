/** Client-side checks run before a file is uploaded. */

export const MAX_PDF_BYTES = 50 * 1024 * 1024; // matches the documents bucket limit

export type PdfCheck = { ok: true } | { ok: false; reason: string };

/** Checks the real file contents (the %PDF- signature), not just the name. */
export function checkPdfHeader(firstBytes: Uint8Array): PdfCheck {
  // The signature must appear within the first 1024 bytes (PDF 1.7 §7.5.2).
  const head = new TextDecoder("latin1").decode(firstBytes.subarray(0, 1024));
  if (!head.includes("%PDF-")) return { ok: false, reason: "This file is not a PDF (its contents don't start with a PDF header)." };
  return { ok: true };
}

export function checkPdfSize(bytes: number): PdfCheck {
  if (bytes <= 0) return { ok: false, reason: "The file is empty." };
  if (bytes > MAX_PDF_BYTES) return { ok: false, reason: `The file is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.` };
  return { ok: true };
}

export function titleFromFilename(name: string): string {
  const base = name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (base || "Untitled document").slice(0, 300);
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
