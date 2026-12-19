import type { Metadata } from "next";
import { BoardsList } from "@/components/knowledge/boards-list";
import { WorkspacePage } from "@/components/knowledge/workspace";

export const metadata: Metadata = { title: "Canvas boards" };

export default function BoardsPage() {
  return (
    <WorkspacePage view="canvas">
      <BoardsList />
    </WorkspacePage>
  );
}
