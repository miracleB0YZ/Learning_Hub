"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { CloudRequired, ErrorBlock } from "@/components/data/states";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { endReaderSession, startReaderSession } from "@/lib/reader/session";
import { getDocument, signedUrl } from "@/lib/services/documents";
import { getProgress, markOpened } from "@/lib/services/reading";
import { BookOpen } from "lucide-react";

// PDF.js needs the browser, so the reader itself is never server-rendered.
const PdfReader = dynamic(() => import("./pdf-reader").then((m) => m.PdfReader), {
  ssr: false,
  loading: () => <ReaderSkeleton />,
});

/** Signed links are valid for 6 hours; the reader asks for a new one when it expires. */
const URL_SECONDS = 6 * 60 * 60;
/** Links are reused while they have at least an hour left, so coming back to a book can use the browser's copy. */
const REUSE_MS = (URL_SECONDS - 60 * 60) * 1000;
const links = new Map<string, { url: string; at: number }>();

async function documentLink(db: SupabaseClient, path: string): Promise<string> {
  const known = links.get(path);
  if (known && Date.now() - known.at < REUSE_MS) return known.url;
  const at = Date.now();
  const url = await signedUrl(db, path, URL_SECONDS);
  links.set(path, { url, at });
  return url;
}

export function ReaderView({ documentId }: { documentId: string }) {
  const db = useDb();
  // ?page=N (from notes, search and flashcards) opens at that page instead of the saved position.
  const params = useSearchParams();
  const requested = Number(params.get("page"));
  // &note=ID (from search and My Notes) also goes to that sticky note.
  const noteId = params.get("note");
  const startPage = Number.isInteger(requested) && requested > 0 ? requested : null;
  const view = `${startPage ?? "saved"}:${noteId ?? ""}`;
  const loaded = useAsync(async () => {
    if (!db) return null;
    const doc = await getDocument(db, documentId);
    if (!doc || doc.status !== "ready") return { view, doc, url: null, progress: null };
    const [url, progress] = await Promise.all([documentLink(db, doc.storage_path), getProgress(db, documentId)]);
    void markOpened(db, documentId).catch(() => {}); // only the order of recent books depends on it
    return { view, doc, url, progress };
  }, [db, documentId, view]);
  // The page stays mounted after leaving. A different start page must not begin from the position loaded last time.
  const data = loaded.data?.view === view ? loaded.data : null;

  const open = data ? Boolean(data.url) : null;
  const query = startPage ? params.toString() : "";
  useEffect(() => {
    if (open) startReaderSession(documentId, query);
    else if (open === false) endReaderSession(documentId);
  }, [open, documentId, query]);

  if (!db) return <CloudRequired feature="Study Reader" />;
  if (!data) return loaded.status === "error" ? <ErrorBlock message={loaded.error} onRetry={loaded.reload} /> : <ReaderSkeleton />;
  const { doc, url, progress } = data;
  if (!doc)
    return (
      <EmptyState icon={BookOpen} title="Document not found" description="It may have been deleted, or the link is wrong.">
        <LinkButton href="/library" size="sm">Back to My Library</LinkButton>
      </EmptyState>
    );
  if (!url)
    return (
      <EmptyState
        icon={BookOpen}
        title="This document isn't ready to read"
        description={doc.status === "failed" ? (doc.processing_error ?? "The upload didn't finish.") : "It is still being uploaded or checked. Try again in a moment."}
      >
        <LinkButton href={`/library/${doc.id}`} size="sm">Open document details</LinkButton>
      </EmptyState>
    );
  const initial = startPage
    ? { ...(progress ?? { document_id: doc.id, zoom: null, fit_mode: null, device_id: null, client_updated_at: new Date(0).toISOString(), updated_at: "" }), page: startPage, page_offset: 0 }
    : progress;
  return (
    <PdfReader
      key={view}
      db={db}
      doc={doc}
      url={url}
      initial={initial}
      openNoteId={noteId}
      onUrlExpired={() => {
        links.delete(doc.storage_path);
        void loaded.reload();
      }}
    />
  );
}

function ReaderSkeleton() {
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#eef1f5]" aria-busy="true" aria-label="Opening document">
      <div className="h-14 border-b border-line bg-surface" />
      <div className="mx-auto mt-6 h-[70vh] w-[min(52rem,92vw)] animate-pulse rounded bg-surface shadow-[var(--shadow-card)]" />
    </div>
  );
}
