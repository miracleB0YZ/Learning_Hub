import type { Metadata } from "next";
import { BoardsList } from "@/components/knowledge/boards-list";

export const metadata: Metadata = { title: "Canvas boards" };

export default function BoardsPage() {
  return <BoardsList />;
}
