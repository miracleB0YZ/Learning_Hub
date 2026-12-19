// Synthetic PDFs for tests, generated in code. No real documents are used.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Pages with selectable Latin text and a formula. */
export async function textPdf(pages = 3): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Synthetic test page ${i}`, { x: 50, y: 780, size: 20, font });
    page.drawText("Ohm's law: V = I x R. The current I is proportional to the voltage V.", { x: 50, y: 740, size: 12, font });
    page.drawText("Kirchhoff's current law: the sum of currents into a node is zero.", { x: 50, y: 720, size: 12, font });
  }
  return doc.save();
}

/** Pages with only drawn shapes, standing in for a scanned page (no text layer). */
export async function imageOnlyPdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([595, 842]);
    for (let y = 100; y < 760; y += 24) page.drawRectangle({ x: 50, y, width: 400 + ((y * 7) % 90), height: 10, color: rgb(0.2, 0.2, 0.2) });
  }
  return doc.save();
}

/** Alternating text pages and image-only pages. */
export async function mixedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 4; i++) {
    const page = doc.addPage([595, 842]);
    if (i % 2 === 1) page.drawText(`Text page ${i}: P = V x I`, { x: 50, y: 780, size: 14, font });
    else page.drawRectangle({ x: 50, y: 300, width: 400, height: 300, color: rgb(0.6, 0.7, 0.9) });
  }
  return doc.save();
}
