import type { Metadata } from "next";
import { NotesList } from "@/components/notes/notes-list";

export const metadata: Metadata = { title: "My Notes" };

export default function NotesPage() {
  return <NotesList />;
}
