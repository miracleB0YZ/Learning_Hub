"use client";

import { createContext, use, useEffect, useState } from "react";
import type { MediaKind } from "@/lib/anki/media";
import { useDb } from "@/lib/hooks/use-db";
import type { Db } from "@/lib/services/db";
import { mediaUrls } from "@/lib/services/anki-import";

const VALID_SECONDS = 6 * 3600;
const links = new Map<string, { url: string; until: number }>();
let batch: { files: Set<string>; result: Promise<Map<string, string>> } | null = null;

/** A temporary private link. Files asked for at the same moment share one request. */
async function linkTo(db: Db, file: string): Promise<string | null> {
  const known = links.get(file);
  if (known && known.until > Date.now()) return known.url;
  if (!batch) {
    const files = new Set<string>();
    batch = {
      files,
      result: new Promise((r) => setTimeout(r, 0)).then(async () => {
        batch = null;
        const found = await mediaUrls(db, [...files], VALID_SECONDS);
        for (const [f, url] of found) links.set(f, { url, until: Date.now() + (VALID_SECONDS - 600) * 1000 });
        return found;
      }),
    };
  }
  batch.files.add(file);
  return (await batch.result).get(file) ?? null;
}

/** Finds media of cards that aren't saved yet, for the preview before an import. */
export const LocalMedia = createContext<((file: string) => Promise<string | null>) | null>(null);

/** A picture, sound or video of a card, from the owner's private storage. */
export function CardMedia({ file, kind, alt }: { file: string; kind: MediaKind; alt: string }) {
  const db = useDb();
  const local = use(LocalMedia);
  const [state, setState] = useState<{ file: string; url: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!db) return;
    let live = true;
    (local ? local(file) : linkTo(db, file))
      .catch(() => null)
      .then((url) => live && setState({ file, url }));
    return () => {
      live = false;
    };
  }, [db, local, file, attempt]);

  const retry = () => {
    links.delete(file);
    setState(null);
    setAttempt((n) => n + 1);
  };
  // An expired link gets one new try by itself; after that the person decides.
  const onError = () => (attempt === 0 ? retry() : setState({ file, url: null }));

  if (!state || state.file !== file) return <span className="inline-block h-8 w-24 animate-pulse rounded bg-canvas align-middle" role="status" aria-label="Loading media" />;
  if (!state.url)
    return (
      <button type="button" onClick={retry} className="rounded border border-line px-2 py-1 text-sm text-muted hover:bg-canvas">
        {kind === "image" ? "Picture" : kind === "audio" ? "Sound" : "Video"} unavailable. Try again
      </button>
    );
  if (kind === "audio") return <audio controls preload="metadata" src={state.url} onError={onError} aria-label={alt && alt !== "sound" ? alt : "Sound"} className="my-1 block h-10 w-full max-w-sm" />;
  if (kind === "video") return <video controls playsInline preload="metadata" src={state.url} onError={onError} aria-label="Video" className="my-1 block max-h-96 max-w-full rounded" />;
  // eslint-disable-next-line @next/next/no-img-element -- private, short-lived link; nothing for the image optimiser to cache
  return <img src={state.url} alt={alt || "Picture on this card"} onError={onError} className="my-1 inline-block max-h-96 max-w-full rounded object-contain" />;
}
