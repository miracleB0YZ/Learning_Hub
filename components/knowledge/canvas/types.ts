import type { Edge, Node } from "@xyflow/react";
import { createContext } from "react";
import type { CanvasNodeData } from "@/lib/knowledge/canvas";
import type { CanvasColor, CanvasNodeType, EdgeDirection } from "@/lib/services/boards";
import type { SourceLookup } from "@/lib/services/canvas-sources";

export type CNode = Node<CanvasNodeData, CanvasNodeType>;
export type CEdge = Edge<{ direction: EdgeDirection; label: string; style?: Record<string, unknown> }>;

export const COLORS: Record<CanvasColor, { bg: string; border: string; label: string }> = {
  default: { bg: "#FFFFFF", border: "#D0D5DD", label: "White" },
  blue: { bg: "#EFF4FF", border: "#93B4F5", label: "Blue" },
  green: { bg: "#EDF8F1", border: "#86CFA0", label: "Green" },
  yellow: { bg: "#FEF9E7", border: "#F2D675", label: "Yellow" },
  pink: { bg: "#FDF0F7", border: "#F0A6CC", label: "Pink" },
  purple: { bg: "#F4EFFE", border: "#C4B0F5", label: "Purple" },
  gray: { bg: "#F2F4F7", border: "#D0D5DD", label: "Gray" },
};

export const NODE_LABEL: Record<CanvasNodeType, string> = {
  text: "Text card",
  note: "Note",
  document: "Textbook",
  page: "PDF page",
  formula: "Formula",
  vocabulary: "Vocabulary",
  image: "Image",
  group: "Group",
};

/** Where a node's source opens, or null when it has none. */
export function sourceHref(type: CanvasNodeType | undefined, data: CanvasNodeData): string | null {
  if (!data.refId) return null;
  switch (type) {
    case "note":
      return `/notes/${data.refId}`;
    case "document":
      return `/library/${data.refId}`;
    case "page":
      return `/reader/${data.refId}?page=${data.refPage ?? 1}`;
    case "formula":
      return `/knowledge/formulas#${data.refId}`;
    case "vocabulary":
      return `/knowledge/vocabulary#${data.refId}`;
    default:
      return null;
  }
}

/** What nodes need from the editor. Stable while dragging, so moving one node doesn't redraw the rest. */
export interface CanvasContextValue {
  sources: SourceLookup;
  titles: readonly { id: string; title: string }[];
  editable: boolean;
  editingId: string | null;
  startEditing: (id: string) => void;
  stopEditing: () => void;
  setText: (id: string, text: string) => void;
  /** Call before a change that should be one undo step. */
  checkpoint: () => void;
}

export const CanvasContext = createContext<CanvasContextValue | null>(null);
