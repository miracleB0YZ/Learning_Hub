import type { Metadata } from "next";
import { VocabularyView } from "@/components/knowledge/collections";
import { WorkspacePage } from "@/components/knowledge/workspace";

export const metadata: Metadata = { title: "Vocabulary" };

export default function VocabularyPage() {
  return (
    <WorkspacePage view="vocabulary">
      <VocabularyView />
    </WorkspacePage>
  );
}
