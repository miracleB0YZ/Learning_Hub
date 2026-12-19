import type { Metadata } from "next";
import { Suspense } from "react";
import { CanvasEditor } from "@/components/knowledge/canvas-editor";
import { WorkspaceStage } from "@/components/knowledge/workspace";

export const metadata: Metadata = { title: "Canvas board" };

export default function BoardPage({ params }: PageProps<"/knowledge/boards/[boardId]">) {
  return (
    <WorkspaceStage view="canvas">
      <Suspense fallback={null}>
        <BoardParams params={params} />
      </Suspense>
    </WorkspaceStage>
  );
}

async function BoardParams({ params }: { params: PageProps<"/knowledge/boards/[boardId]">["params"] }) {
  const { boardId } = await params;
  return <CanvasEditor boardId={boardId} />;
}
