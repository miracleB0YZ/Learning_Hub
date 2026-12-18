import { BrainCircuit, Plus } from "lucide-react";
import type { Metadata } from "next";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "Knowledge Workspace" };

export default function KnowledgePage() {
  return (
    <div>
      <PageHeader title="Knowledge Workspace" description="See how your knowledge connects, and arrange ideas on a mind map canvas." />
      <EmptyState
        icon={BrainCircuit}
        title="Your knowledge graph is empty"
        description="The graph is built only from real links between your notes, books, and concepts, so it grows as you study. You will also be able to create a first mind map canvas here in phase 5."
      >
          <Button size="sm" disabled title="Available in a later phase">
            <Plus className="size-4" aria-hidden /> New canvas (phase 5)
          </Button>
          <LinkButton href="/notes" variant="secondary" size="sm">Go to My Notes</LinkButton>
      </EmptyState>
    </div>
  );
}
