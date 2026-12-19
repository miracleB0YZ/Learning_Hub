import type { GraphEdgeKind, GraphNodeKind } from "@/lib/knowledge/graph";

/** Each type has its own colour and its own shape, so colour is never the only cue. */
export const KIND: Record<GraphNodeKind, { one: string; many: string; color: string; shape: Shape }> = {
  note: { one: "Note", many: "Notes", color: "#2563EB", shape: "circle" },
  document: { one: "Textbook", many: "Textbooks", color: "#173253", shape: "square" },
  page: { one: "PDF page", many: "PDF pages", color: "#64748B", shape: "page" },
  formula: { one: "Formula", many: "Formulas", color: "#16A34A", shape: "diamond" },
  vocabulary: { one: "Vocabulary", many: "Vocabulary", color: "#B45309", shape: "triangle" },
  flashcard: { one: "Flashcard", many: "Flashcards", color: "#7C3AED", shape: "card" },
  subject: { one: "Subject", many: "Subjects", color: "#0E7490", shape: "ring" },
};

export type Shape = "circle" | "square" | "page" | "diamond" | "triangle" | "card" | "ring";

export const EDGE: Record<GraphEdgeKind, { color: string; dash: number[]; width: number; meaning: string }> = {
  wiki_link: { color: "#7EA2F2", dash: [], width: 1.25, meaning: "A [[link]] between two notes" },
  relationship: { color: "#173253", dash: [], width: 1.75, meaning: "A relationship you added" },
  source: { color: "#98A2B3", dash: [5, 4], width: 1.25, meaning: "Where this item came from" },
  page: { color: "#CBD2DC", dash: [2, 3], width: 1.25, meaning: "A page of this textbook" },
  subject: { color: "#A5D3DC", dash: [], width: 1, meaning: "The subject this item is filed under" },
};

/** Traces a node's outline, centred on x, y. Fill or stroke it afterwards. */
export function traceShape(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, r: number) {
  ctx.beginPath();
  switch (shape) {
    case "square":
      ctx.roundRect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, r * 0.3);
      break;
    case "page":
      ctx.roundRect(x - r * 0.7, y - r * 0.95, r * 1.4, r * 1.9, r * 0.2);
      break;
    case "card":
      ctx.roundRect(x - r * 1.15, y - r * 0.75, r * 2.3, r * 1.5, r * 0.3);
      break;
    case "diamond":
      ctx.moveTo(x, y - r * 1.2);
      ctx.lineTo(x + r * 1.2, y);
      ctx.lineTo(x, y + r * 1.2);
      ctx.lineTo(x - r * 1.2, y);
      ctx.closePath();
      break;
    case "triangle":
      ctx.moveTo(x, y - r * 1.15);
      ctx.lineTo(x + r * 1.15, y + r * 0.85);
      ctx.lineTo(x - r * 1.15, y + r * 0.85);
      ctx.closePath();
      break;
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

/** The same marks as the graph, for legends and lists. */
export function KindMark({ kind, className = "size-3.5" }: { kind: GraphNodeKind; className?: string }) {
  const { color, shape } = KIND[kind];
  return (
    <svg viewBox="0 0 16 16" className={`shrink-0 ${className}`} fill={color} aria-hidden>
      {shape === "circle" && <circle cx="8" cy="8" r="6" />}
      {shape === "ring" && <circle cx="8" cy="8" r="5" fill="none" stroke={color} strokeWidth="3" />}
      {shape === "square" && <rect x="2" y="2" width="12" height="12" rx="2.5" />}
      {shape === "page" && <rect x="3.5" y="1.5" width="9" height="13" rx="1.5" />}
      {shape === "card" && <rect x="1" y="3.5" width="14" height="9" rx="2" />}
      {shape === "diamond" && <path d="M8 1l7 7-7 7-7-7z" />}
      {shape === "triangle" && <path d="M8 1.5l7 12H1z" />}
    </svg>
  );
}
