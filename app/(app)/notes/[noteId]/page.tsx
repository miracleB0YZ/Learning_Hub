import type { Metadata } from "next";
import { Suspense } from "react";
import { NoteEditorPage } from "@/components/notes/note-editor";

export const metadata: Metadata = { title: "Note" };

export default function NotePage({ params }: PageProps<"/notes/[noteId]">) {
  return (
    <Suspense fallback={null}>
      <NoteParams params={params} />
    </Suspense>
  );
}

async function NoteParams({ params }: { params: PageProps<"/notes/[noteId]">["params"] }) {
  const { noteId } = await params;
  return <NoteEditorPage noteId={noteId} />;
}
