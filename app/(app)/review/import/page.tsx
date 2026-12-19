import type { Metadata } from "next";
import { AnkiImport } from "@/components/review/anki-import";

export const metadata: Metadata = { title: "Import from Anki" };

export default function ImportPage() {
  return <AnkiImport />;
}
