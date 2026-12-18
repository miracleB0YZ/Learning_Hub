import { NotebookPen, Plus } from "lucide-react";
import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "My Notes" };

export default function NotesPage() {
  return (
    <div>
      <PageHeader title="My Notes" description="Personal notes with formulas, multilingual text, and links between ideas." />
      <EmptyState
        icon={NotebookPen}
        title="Create your first note"
        description="Notes can be attached to a book, a page, or a selection, and linked to each other with [[wiki links]]. The note editor arrives in phase 4."
      >
          <Button size="sm" disabled title="Available in a later phase">
            <Plus className="size-4" aria-hidden /> New note (phase 4)
          </Button>
      </EmptyState>
    </div>
  );
}
