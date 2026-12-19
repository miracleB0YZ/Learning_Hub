import type { Metadata } from "next";
import { VocabularyView } from "@/components/knowledge/collections";

export const metadata: Metadata = { title: "Vocabulary" };

export default function VocabularyPage() {
  return <VocabularyView />;
}
