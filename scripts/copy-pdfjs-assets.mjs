// Copies the PDF.js worker, character maps, standard fonts, ICC profiles and
// wasm decoders from the installed pdfjs-dist into public/pdfjs/, so the
// Study Reader serves them from this app (no third-party CDN). The worker
// must match react-pdf's exact pdfjs-dist version, so it is taken from there.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const reactPdfDir = dirname(require.resolve("react-pdf/package.json"));
const pdfjsDir = dirname(createRequire(join(reactPdfDir, "package.json")).resolve("pdfjs-dist/package.json"));
const version = JSON.parse(readFileSync(join(pdfjsDir, "package.json"), "utf8")).version;

const out = join(process.cwd(), "public", "pdfjs");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(pdfjsDir, "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  if (existsSync(join(pdfjsDir, dir))) cpSync(join(pdfjsDir, dir), join(out, dir), { recursive: true });
}
console.log(`Copied PDF.js ${version} assets to public/pdfjs/`);

// SQLite for reading Anki packages in the browser (lib/anki/worker.ts).
const sqlOut = join(process.cwd(), "public", "sqljs");
mkdirSync(sqlOut, { recursive: true });
cpSync(join(dirname(require.resolve("sql.js")), "sql-wasm-browser.wasm"), join(sqlOut, "sql-wasm-browser.wasm"));
console.log("Copied SQLite to public/sqljs/");
