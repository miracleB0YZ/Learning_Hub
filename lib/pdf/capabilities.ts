"use client";

import type { PdfCapabilities } from "@/lib/services/documents";
import { PDF_OPTIONS, pdfjs } from "./pdfjs";

const MIN_TEXT_CHARS = 20;
const MAX_SAMPLED_PAGES = 60;

/** Which pages to inspect: all of them for short books, an even spread otherwise. */
export function samplePages(total: number, max = MAX_SAMPLED_PAGES): number[] {
  if (total <= max) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total]);
  for (let i = 0; set.size < max && i < max; i++) set.add(1 + Math.round((i * (total - 1)) / (max - 1)));
  return [...set].sort((a, b) => a - b);
}

export type InspectResult =
  | { ok: true; pageCount: number; capabilities: PdfCapabilities }
  | { ok: false; reason: string; capabilities: PdfCapabilities };

/**
 * Opens the PDF and checks, page by page, whether it has extractable text.
 * The whole book is never classified from its first page alone.
 */
export async function inspectPdf(data: ArrayBuffer): Promise<InspectResult> {
  const detectedAt = new Date().toISOString();
  const task = pdfjs.getDocument({ ...PDF_OPTIONS, data: new Uint8Array(data.slice(0)) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    void task.destroy();
    const name = (e as { name?: string }).name;
    if (name === "PasswordException")
      return { ok: false, reason: "This PDF is password-protected. Remove the password and upload it again.", capabilities: { encrypted: true, detectedAt } };
    return { ok: false, reason: "This PDF could not be opened. It may be damaged.", capabilities: { error: String((e as Error).message ?? e), detectedAt } };
  }
  try {
    const pages = samplePages(doc.numPages);
    const textPages: number[] = [];
    const imageOnlyPages: number[] = [];
    for (const n of pages) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const chars = content.items.reduce((sum, it) => sum + ("str" in it ? it.str.replace(/\s/g, "").length : 0), 0);
      (chars >= MIN_TEXT_CHARS ? textPages : imageOnlyPages).push(n);
      page.cleanup();
    }
    const text: PdfCapabilities["text"] = textPages.length === 0 ? "none" : imageOnlyPages.length === 0 ? "all" : "partial";
    return {
      ok: true,
      pageCount: doc.numPages,
      capabilities: {
        pagesTotal: doc.numPages,
        pagesSampled: pages.length,
        pagesWithText: textPages.length,
        text,
        textPages: textPages.slice(0, 2000),
        imageOnlyPages: imageOnlyPages.slice(0, 2000),
        encrypted: false,
        detectedAt,
      },
    };
  } finally {
    void task.destroy();
  }
}

export function describeCapabilities(c: PdfCapabilities | null | undefined): { label: string; detail: string; tone: "green" | "blue" | "neutral" } {
  if (!c || !c.text) return { label: "Not inspected", detail: "Open the document once to check which features it supports.", tone: "neutral" };
  if (c.text === "all") return { label: "Searchable text", detail: "Text can be selected, highlighted and searched on every inspected page.", tone: "green" };
  if (c.text === "partial")
    return {
      label: "Mixed pages",
      detail: `${c.pagesWithText} of ${c.pagesSampled} inspected pages have selectable text. Image-only pages support reading, bookmarks, page notes and area highlights, but not text search or text highlights.`,
      tone: "blue",
    };
  return {
    label: "Image-only (scanned)",
    detail: "No selectable text was found, so text search and text highlights are unavailable. Reading, bookmarks, page notes and area highlights work normally. OCR is a later enhancement.",
    tone: "neutral",
  };
}
