"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { CloudRequired, ErrorBlock } from "@/components/data/states";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { getDocument, signedUrl } from "@/lib/services/documents";
import { getProgress } from "@/lib/services/reading";
import { BookOpen } from "lucide-react";

// PDF.js needs the browser, so the reader itself is never server-rendered.
const PdfReader = dynamic(() => import("./pdf-reader").then((m) => m.PdfReader), {
  ssr: false,
  loading: () => <ReaderSkeleton />,
});

/** Signed links are valid for 6 hours; the reader asks for a new one when it expires. */
const URL_SECONDS = 6 * 60 * 60;

export function ReaderView({ documentId }: { documentId: string }) {
  const db = useDb();
  // ?page=N (from notes, search and flashcards) opens at that page instead of the saved position.
  const params = useSearchParams();
  const requested = Number(params.get("page"));
  // &note=ID (from search and My Notes) also goes to that sticky note.
  const noteId = params.get("note");
  const startPage = Number.isInteger(requested) && requested > 0 ? requested : null;
  const data = useAsync(async () => {
    if (!db) return null;
    const doc = await getDocument(db, documentId);
    if (!doc || doc.status !== "ready") return { doc, url: null, progress: null };
    const [url, progress] = await Promise.all([signedUrl(db, doc.storage_path, URL_SECONDS), getProgress(db, documentId)]);
    return { doc, url, progress };
  }, [db, documentId]);

  if (!db) return <CloudRequired feature="Study Reader" />;
  if (data.status === "error") return <ErrorBlock message={data.error} onRetry={data.reload} />;
  if (!data.data) return <ReaderSkeleton />;
  const { doc, url, progress } = data.data;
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
  return <PdfReader key={`${startPage ?? "saved"}:${noteId ?? ""}`} db={db} doc={doc} url={url} initial={initial} openNoteId={noteId} onUrlExpired={data.reload} />;
}

function ReaderSkeleton() {
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#eef1f5]" aria-busy="true" aria-label="Opening document">
      <div className="h-14 border-b border-line bg-surface" />
      <div className="mx-auto mt-6 h-[70vh] w-[min(52rem,92vw)] animate-pulse rounded bg-surface shadow-[var(--shadow-card)]" />
    </div>
  );
}
