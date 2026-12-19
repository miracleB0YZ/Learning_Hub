/**
 * Opens packages away from the page: a huge or hostile file can't freeze the
 * app, and stopping the worker frees everything it held.
 */
import initSqlJs from "sql.js";
import { type AnkiMedia, type Analysed, type Analysis, analysePackage } from "./analyse.ts";
import { AnkiError } from "./limits.ts";

export type Request = { type: "analyse"; file: Blob; name: string; wasm: string } | { type: "media"; id: number; media: AnkiMedia };
export type Reply =
  | { type: "progress"; step: "extract" | "parse" | "convert" | "media"; done: number; total: number }
  | { type: "analysis"; analysis: Analysis }
  | { type: "media"; id: number; data: Uint8Array<ArrayBuffer> }
  | { type: "error"; id?: number; code: string; message: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<Request>) => void) | null; postMessage: (m: Reply, transfer?: Transferable[]) => void };
let opened: Analysed | null = null;

scope.onmessage = async ({ data: m }) => {
  try {
    if (m.type === "analyse") {
      const SQL = await initSqlJs({ locateFile: () => m.wasm });
      opened = await analysePackage(m.file, m.name, SQL, (step, done, total) => scope.postMessage({ type: "progress", step, done, total }));
      scope.postMessage({ type: "analysis", analysis: opened.analysis });
    } else if (opened) {
      const data = await opened.readMedia(m.media);
      scope.postMessage({ type: "media", id: m.id, data }, [data.buffer]);
    }
  } catch (e) {
    const known = e instanceof AnkiError;
    const gone = e instanceof DOMException && e.name === "NotReadableError";
    scope.postMessage({
      type: "error",
      id: m.type === "media" ? m.id : undefined,
      code: known ? e.code : "unexpected",
      message: known ? e.message : gone ? "The file can't be read any more. It may have been moved or changed. Choose it again." : "This package couldn't be read. Export the deck from Anki again, or try a smaller deck.",
    });
    if (!known) console.error(e);
  }
};
