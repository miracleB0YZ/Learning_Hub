import { BookOpen } from "lucide-react";
import type { Metadata } from "next";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "Study Reader" };

export default function ReaderPage() {
  return (
    <div>
      <PageHeader title="Study Reader" description="Read your textbooks with highlights, bookmarks, and notes that follow you between devices." />
      <EmptyState
        icon={BookOpen}
        title="No document open"
        description="Open a book from My Library to read it here. Your last page, zoom, and position will be restored on every device."
      >
          <LinkButton href="/library" variant="primary" size="sm">Go to My Library</LinkButton>
      </EmptyState>
    </div>
  );
}
