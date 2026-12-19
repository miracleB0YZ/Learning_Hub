import type { Metadata } from "next";
import { Suspense } from "react";
import { CanvasEditor } from "@/components/knowledge/canvas-editor";

export const metadata: Metadata = { title: "Canvas board" };

export default function BoardPage({ params }: PageProps<"/knowledge/boards/[boardId]">) {
  return (
    <Suspense fallback={null}>
      <BoardParams params={params} />
    </Suspense>
  );
}

async function BoardParams({ params }: { params: PageProps<"/knowledge/boards/[boardId]">["params"] }) {
  const { boardId } = await params;
  return <CanvasEditor boardId={boardId} />;
}
