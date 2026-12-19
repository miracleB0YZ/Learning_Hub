import type { Metadata } from "next";
import { Suspense } from "react";
import { GraphView } from "@/components/knowledge/graph-view";
import { WorkspaceStage } from "@/components/knowledge/workspace";

export const metadata: Metadata = { title: "Knowledge graph" };

export default function KnowledgePage() {
  return (
    <WorkspaceStage view="graph">
      <Suspense fallback={null}>
        <GraphView />
      </Suspense>
    </WorkspaceStage>
  );
}
