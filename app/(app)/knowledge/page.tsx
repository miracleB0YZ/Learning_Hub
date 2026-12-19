import type { Metadata } from "next";
import { GraphView } from "@/components/knowledge/graph-view";

export const metadata: Metadata = { title: "Knowledge graph" };

export default function KnowledgePage() {
  return <GraphView />;
}
