import type { Metadata } from "next";
import { Suspense } from "react";
import { NewNoteFromParams } from "@/components/notes/new-note";

export const metadata: Metadata = { title: "New note" };

export default function NewNotePage() {
  return (
    <Suspense fallback={null}>
      <NewNoteFromParams />
    </Suspense>
  );
}
