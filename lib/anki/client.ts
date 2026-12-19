"use client";

import type { AnkiMedia, Analysis } from "./analyse.ts";
import { AnkiError, LIMITS } from "./limits.ts";
import type { Reply, Request } from "./worker.ts";

export interface OpenPackage {
  analysis: Analysis;
  readMedia: (m: AnkiMedia) => Promise<Uint8Array<ArrayBuffer>>;
  close: () => void;
}

/** Analyses a package in a worker. Nothing is uploaded. Stops after a time limit or when aborted. */
export function openPackage(file: File, onProgress: (p: Extract<Reply, { type: "progress" }>) => void, signal: AbortSignal): Promise<OpenPackage> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const waiting = new Map<number, { resolve: (d: Uint8Array<ArrayBuffer>) => void; reject: (e: Error) => void }>();
    let next = 0;
    const send = (m: Request) => worker.postMessage(m);
    const close = () => {
      clearTimeout(timer);
      worker.terminate();
      for (const w of waiting.values()) w.reject(new Error("The import was closed."));
      waiting.clear();
    };
    const fail = (e: Error) => {
      close();
      reject(e);
    };
    const timer = setTimeout(() => fail(new AnkiError("timeout", "Opening this package took too long, so it was stopped. Export a smaller deck from Anki.")), LIMITS.analyseMs);
    signal.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")), { once: true });

    worker.onerror = () => fail(new AnkiError("unexpected", "This package couldn't be opened. It may need more memory than this device has."));
    worker.onmessage = ({ data: m }: MessageEvent<Reply>) => {
      if (m.type === "progress") onProgress(m);
      else if (m.type === "analysis") {
        clearTimeout(timer);
        resolve({
          analysis: m.analysis,
          readMedia: (media) =>
            new Promise((res, rej) => {
              const id = next++;
              waiting.set(id, { resolve: res, reject: rej });
              send({ type: "media", id, media });
            }),
          close,
        });
      } else if (m.type === "media") {
        waiting.get(m.id)?.resolve(m.data);
        waiting.delete(m.id);
      } else if (m.id !== undefined) {
        waiting.get(m.id)?.reject(new AnkiError(m.code, m.message));
        waiting.delete(m.id);
      } else fail(new AnkiError(m.code, m.message));
    };
    send({ type: "analyse", file, name: file.name, wasm: new URL("/sqljs/sql-wasm-browser.wasm", location.origin).href });
  });
}
