/**
 * Conversion between stored canvas rows and the editor's node/edge objects.
 * Canvas arrows are visual only; they never create knowledge relationships.
 */
import type { CanvasColor, CanvasEdgeRow, CanvasNodeRow, CanvasNodeType, EdgeDirection } from "../services/boards.ts";

export interface CanvasNodeData extends Record<string, unknown> {
  text: string;
  color: CanvasColor;
  refType: CanvasNodeRow["ref_type"];
  refId: string | null;
  refPage: number | null;
}

export interface FlowNodeLike {
  id: string;
  type?: string;
  position: { x: number; y: number };
  parentId?: string;
  extent?: "parent";
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  style?: Record<string, unknown>;
  data: CanvasNodeData;
}

export interface FlowEdgeLike {
  id: string;
  source: string;
  target: string;
  data?: { direction?: EdgeDirection; label?: string };
}

export const DEFAULT_SIZE: Record<CanvasNodeType, { width: number; height: number }> = {
  text: { width: 220, height: 110 },
  note: { width: 240, height: 90 },
  document: { width: 240, height: 90 },
  page: { width: 240, height: 90 },
  formula: { width: 260, height: 110 },
  vocabulary: { width: 220, height: 100 },
  group: { width: 480, height: 320 },
};

export function rowsToFlow(nodes: readonly CanvasNodeRow[], edges: readonly CanvasEdgeRow[]): { nodes: FlowNodeLike[]; edges: FlowEdgeLike[] } {
  const ids = new Set(nodes.map((n) => n.id));
  // Parents must come before their children.
  const ordered = [...nodes].sort((a, b) => Number(Boolean(a.parent_id)) - Number(Boolean(b.parent_id)));
  return {
    nodes: ordered.map((r) => {
      const parent = r.parent_id && ids.has(r.parent_id) ? r.parent_id : undefined;
      const size = DEFAULT_SIZE[r.node_type];
      return {
        id: r.id,
        type: r.node_type,
        position: { x: r.x, y: r.y },
        ...(parent ? { parentId: parent, extent: "parent" as const } : {}),
        width: r.width ?? size.width,
        height: r.height ?? size.height,
        ...(r.node_type === "group" ? { style: { zIndex: -1 } } : {}),
        data: { text: r.text, color: r.color ?? "default", refType: r.ref_type, refId: r.ref_id, refPage: r.ref_page },
      };
    }),
    edges: edges
      .filter((e) => ids.has(e.source_node_id) && ids.has(e.target_node_id))
      .map((e) => ({ id: e.id, source: e.source_node_id, target: e.target_node_id, data: { direction: e.direction, label: e.label } })),
  };
}

export function flowToRows(boardId: string, nodes: readonly FlowNodeLike[], edges: readonly FlowEdgeLike[]): { nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const clampSize = (v: number | undefined) => (v && Number.isFinite(v) ? Math.min(10000, Math.max(1, Math.round(v))) : null);
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      board_id: boardId,
      node_type: (n.type ?? "text") as CanvasNodeType,
      ref_type: n.type === "text" || n.type === "group" ? null : n.data.refType,
      ref_id: n.type === "text" || n.type === "group" ? null : n.data.refId,
      ref_page: n.type === "page" ? (n.data.refPage ?? 1) : null,
      text: n.data.text.slice(0, 20000),
      x: Math.round(n.position.x * 10) / 10,
      y: Math.round(n.position.y * 10) / 10,
      width: clampSize(n.width ?? n.measured?.width),
      height: clampSize(n.height ?? n.measured?.height),
      color: n.data.color ?? "default",
      parent_id: n.parentId && ids.has(n.parentId) ? n.parentId : null,
    })),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ id: e.id, board_id: boardId, source_node_id: e.source, target_node_id: e.target, label: (e.data?.label ?? "").slice(0, 200), direction: e.data?.direction ?? "forward" })),
  };
}

/** Copies nodes (and edges between them) with fresh ids, offset so the copy is visible. */
export function duplicate(
  nodes: readonly FlowNodeLike[],
  edges: readonly FlowEdgeLike[],
  selectedIds: ReadonlySet<string>,
  newId: () => string,
  offset = 32,
): { nodes: FlowNodeLike[]; edges: FlowEdgeLike[] } {
  // Selecting a group copies its children too.
  const pick = new Set(selectedIds);
  for (const n of nodes) if (n.parentId && pick.has(n.parentId)) pick.add(n.id);
  const map = new Map<string, string>();
  for (const id of pick) map.set(id, newId());
  const copies = nodes
    .filter((n) => pick.has(n.id))
    .map((n) => {
      const inCopiedParent = n.parentId && pick.has(n.parentId);
      return {
        ...n,
        id: map.get(n.id)!,
        parentId: inCopiedParent ? map.get(n.parentId!) : n.parentId,
        position: inCopiedParent ? n.position : { x: n.position.x + offset, y: n.position.y + offset },
        data: { ...n.data },
      };
    });
  const edgeCopies = edges
    .filter((e) => pick.has(e.source) && pick.has(e.target))
    .map((e) => ({ ...e, id: newId(), source: map.get(e.source)!, target: map.get(e.target)!, data: { ...e.data } }));
  return { nodes: copies, edges: edgeCopies };
}
