"use client";

import { useSearchParams } from "next/navigation";
import { NoteEditorPage } from "./note-editor";

/** /notes/new?title=&document=&page=&annotation=&quote=&subject= */
export function NewNoteFromParams() {
  const p = useSearchParams();
  const page = Number(p.get("page"));
  return (
    <NoteEditorPage
      key={p.toString()}
      defaults={{
        title: p.get("title")?.replace(/[\[\]|]/g, "").slice(0, 200) ?? "",
        documentId: p.get("document"),
        page: Number.isInteger(page) && page > 0 ? page : null,
        annotationId: p.get("annotation"),
        quote: p.get("quote") ?? undefined,
        subjectId: p.get("subject"),
      }}
    />
  );
}
