import { TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "Learning Progress" };

export default function ProgressPage() {
  return (
    <div>
      <PageHeader title="Learning Progress" description="Activity across reading, notes, connections, and reviews." />
      <EmptyState
        icon={TrendingUp}
        title="No activity recorded yet"
        description="Progress is calculated only from what you actually do: pages read, notes written, links made, and cards reviewed. Nothing is estimated or invented."
      >
          <LinkButton href="/" variant="secondary" size="sm">Back to Dashboard</LinkButton>
      </EmptyState>
    </div>
  );
}
