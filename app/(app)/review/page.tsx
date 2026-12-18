import { Plus, Repeat2 } from "lucide-react";
import type { Metadata } from "next";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "Review Center" };

export default function ReviewPage() {
  return (
    <div>
      <PageHeader title="Review Center" description="Spaced repetition review, scheduled with FSRS-6." />
      <EmptyState
        icon={Repeat2}
        title="There are no cards to review"
        description="Once you create flashcards from your notes or books, the cards due today appear here one at a time."
      >
          <Button size="sm" disabled title="Available in a later phase">
            <Plus className="size-4" aria-hidden /> Create a card (phase 6)
          </Button>
          <LinkButton href="/notes" variant="secondary" size="sm">Go to My Notes</LinkButton>
      </EmptyState>
    </div>
  );
}
