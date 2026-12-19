"use client";

/**
 * Single place that configures PDF.js. Assets are served from /pdfjs/
 * (copied from pdfjs-dist by scripts/copy-pdfjs-assets.mjs).
 */
import { pdfjs } from "react-pdf";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";

export const PDF_OPTIONS = {
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
  iccUrl: "/pdfjs/iccs/",
  // Never run scripts embedded in PDFs.
  isEvalSupported: false,
  enableXfa: false,
} as const;

export { pdfjs };
