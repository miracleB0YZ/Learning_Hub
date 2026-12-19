/**
 * Pure canvas logic: conversion between stored rows and the editor's
 * node/edge objects, grouping, duplicating, and working out what changed.
 * Canvas connections are visual only; they never create knowledge relationships.
 */
import type { CanvasColor, CanvasEdgeRow, CanvasNodeRow, CanvasNodeType, EdgeDirection } from "../services/boards.ts";

export interface CanvasNodeData extends Record<string, unknown> {
  text: string;
  color: CanvasColor;
  refType: CanvasNodeRow["ref_type"];
  refId: string | null;
  refPage: number | null;
  /** Extra stored properties, kept as they are. `image` is a storage path. */
  style?: Record<string, unknown>;
}

export interface FlowNodeLike {
  id: string;
  type?: string;
  position: { x: number; y: number };
  parentId?: string;
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  style?: object;
  data: CanvasNodeData;
}

export interface FlowEdgeLike {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: { direction?: EdgeDirection; label?: string; style?: Record<string, unknown> };
}

export type Side = "top" | "right" | "bottom" | "left";
const SIDES: readonly string[] = ["top", "right", "bottom", "left"];
const asSide = (v: unknown): Side | null => (typeof v === "string" && SIDES.includes(v) ? (v as Side) : null);

export const DEFAULT_SIZE: Record<CanvasNodeType, { width: number; height: number }> = {
  text: { width: 220, height: 110 },
  note: { width: 280, height: 180 },
  document: { width: 240, height: 100 },
  page: { width: 240, height: 100 },
  formula: { width: 260, height: 130 },
  vocabulary: { width: 220, height: 120 },
  image: { width: 320, height: 240 },
  group: { width: 480, height: 320 },
};

/** Types whose content lives on the board itself rather than in a source record. */
const UNREFERENCED = new Set<string>(["text", "group", "image"]);

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const sizeOf = (n: FlowNodeLike) => {
  const d = DEFAULT_SIZE[(n.type ?? "text") as CanvasNodeType] ?? DEFAULT_SIZE.text;
  return { w: n.width ?? n.measured?.width ?? d.width, h: n.height ?? n.measured?.height ?? d.height };
};

function rectOf(n: FlowNodeLike, byId: ReadonlyMap<string, FlowNodeLike>): Rect {
  const parent = n.parentId ? byId.get(n.parentId) : undefined;
  return { x: n.position.x + (parent?.position.x ?? 0), y: n.position.y + (parent?.position.y ?? 0), ...sizeOf(n) };
}

const indexById = (nodes: readonly FlowNodeLike[]) => new Map(nodes.map((n) => [n.id, n]));

/** Groups first: a parent must exist before its children, and is drawn behind them. */
export function groupsFirst<N extends FlowNodeLike>(nodes: readonly N[]): N[] {
  return [...nodes.filter((n) => n.type === "group"), ...nodes.filter((n) => n.type !== "group")];
}

/** The facing sides of two boxes, used when a connection has no stored sides. */
export function facingSides(a: Rect, b: Rect): { source: Side; target: Side } {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? { source: "right", target: "left" } : { source: "left", target: "right" };
  return dy >= 0 ? { source: "bottom", target: "top" } : { source: "top", target: "bottom" };
}

export function sidesBetween(nodes: readonly FlowNodeLike[], source: string, target: string): { source: Side; target: Side } {
  const byId = indexById(nodes);
  const a = byId.get(source);
  const b = byId.get(target);
  return a && b ? facingSides(rectOf(a, byId), rectOf(b, byId)) : { source: "right", target: "left" };
}

export function rowsToFlow(nodes: readonly CanvasNodeRow[], edges: readonly CanvasEdgeRow[]): { nodes: FlowNodeLike[]; edges: FlowEdgeLike[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const flowNodes = groupsFirst(
    nodes.map((r): FlowNodeLike => {
      const size = DEFAULT_SIZE[r.node_type] ?? DEFAULT_SIZE.text;
      return {
        id: r.id,
        type: r.node_type,
        position: { x: r.x, y: r.y },
        ...(r.parent_id && ids.has(r.parent_id) ? { parentId: r.parent_id } : {}),
        width: r.width ?? size.width,
        height: r.height ?? size.height,
        ...(r.node_type === "group" ? { style: { zIndex: -1 } } : {}),
        data: { text: r.text, color: r.color ?? "default", refType: r.ref_type, refId: r.ref_id, refPage: r.ref_page, style: r.style ?? {} },
      };
    }),
  );
  return {
    nodes: flowNodes,
    edges: edges
      .filter((e) => ids.has(e.source_node_id) && ids.has(e.target_node_id))
      .map((e) => {
        const from = asSide(e.style?.sourceSide);
        const to = asSide(e.style?.targetSide);
        const auto = from && to ? null : sidesBetween(flowNodes, e.source_node_id, e.target_node_id);
        return {
          id: e.id,
          source: e.source_node_id,
          target: e.target_node_id,
          sourceHandle: from ?? auto!.source,
          targetHandle: to ?? auto!.target,
          data: { direction: e.direction, label: e.label, style: e.style ?? {} },
        };
      }),
  };
}

export function flowToRows(boardId: string, nodes: readonly FlowNodeLike[], edges: readonly FlowEdgeLike[]): { nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const clampSize = (v: number | undefined) => (v && Number.isFinite(v) ? Math.min(10000, Math.max(1, Math.round(v))) : null);
  return {
    nodes: nodes.map((n) => {
      const bare = UNREFERENCED.has(n.type ?? "text");
      return {
        id: n.id,
        board_id: boardId,
        node_type: (n.type ?? "text") as CanvasNodeType,
        ref_type: bare ? null : n.data.refType,
        ref_id: bare ? null : n.data.refId,
        ref_page: n.type === "page" ? (n.data.refPage ?? 1) : null,
        text: n.data.text.slice(0, 20000),
        x: Math.round(n.position.x * 10) / 10,
        y: Math.round(n.position.y * 10) / 10,
        width: clampSize(n.width ?? n.measured?.width),
        height: clampSize(n.height ?? n.measured?.height),
        color: n.data.color ?? "default",
        parent_id: n.parentId && ids.has(n.parentId) ? n.parentId : null,
        style: n.data.style ?? {},
      };
    }),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => {
        const from = asSide(e.sourceHandle);
        const to = asSide(e.targetHandle);
        return {
          id: e.id,
          board_id: boardId,
          source_node_id: e.source,
          target_node_id: e.target,
          label: (e.data?.label ?? "").slice(0, 200),
          direction: e.data?.direction ?? "forward",
          style: { ...e.data?.style, ...(from ? { sourceSide: from } : {}), ...(to ? { targetSide: to } : {}) },
        };
      }),
  };
}

// --- What changed since the last save ---------------------------------------

export interface BoardSnapshot {
  nodes: ReadonlyMap<string, string>;
  edges: ReadonlyMap<string, string>;
}

export interface BoardChanges {
  nodes: CanvasNodeRow[];
  edges: CanvasEdgeRow[];
  deletedNodeIds: string[];
  deletedEdgeIds: string[];
}

export function snapshot(rows: { nodes: readonly CanvasNodeRow[]; edges: readonly CanvasEdgeRow[] }): BoardSnapshot {
  return { nodes: new Map(rows.nodes.map((n) => [n.id, JSON.stringify(n)])), edges: new Map(rows.edges.map((e) => [e.id, JSON.stringify(e)])) };
}

/**
 * Only what this editor changed since `saved`. Rows it has never seen (added
 * on another device) are not in `saved`, so they are never reported as deleted.
 */
export function diffBoard(saved: BoardSnapshot, rows: { nodes: readonly CanvasNodeRow[]; edges: readonly CanvasEdgeRow[] }): BoardChanges {
  const nodeIds = new Set(rows.nodes.map((n) => n.id));
  const edgeIds = new Set(rows.edges.map((e) => e.id));
  return {
    nodes: rows.nodes.filter((n) => saved.nodes.get(n.id) !== JSON.stringify(n)),
    edges: rows.edges.filter((e) => saved.edges.get(e.id) !== JSON.stringify(e)),
    deletedNodeIds: [...saved.nodes.keys()].filter((id) => !nodeIds.has(id)),
    deletedEdgeIds: [...saved.edges.keys()].filter((id) => !edgeIds.has(id)),
  };
}

export const hasChanges = (c: BoardChanges) => c.nodes.length + c.edges.length + c.deletedNodeIds.length + c.deletedEdgeIds.length > 0;

// --- Groups -----------------------------------------------------------------

/** After a drag: nodes whose centre is inside a group join it, others leave theirs. */
export function settleIntoGroups<N extends FlowNodeLike>(nodes: readonly N[], movedIds: ReadonlySet<string>): N[] {
  const byId = indexById(nodes);
  const groups = nodes.filter((n) => n.type === "group");
  return nodes.map((n) => {
    if (!movedIds.has(n.id) || n.type === "group") return n;
    const r = rectOf(n, byId);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const home = groups.findLast((g) => {
      const b = rectOf(g, byId);
      return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
    });
    if (home?.id === n.parentId) return n;
    return { ...n, parentId: home?.id, position: { x: r.x - (home?.position.x ?? 0), y: r.y - (home?.position.y ?? 0) } };
  });
}

/** Draws a new group around the given nodes and moves them into it. */
export function groupNodes<N extends FlowNodeLike>(nodes: readonly N[], selectedIds: ReadonlySet<string>, groupId: string, title = "Group"): N[] {
  const byId = indexById(nodes);
  const members = nodes.filter((n) => selectedIds.has(n.id) && n.type !== "group");
  if (!members.length) return [...nodes];
  const rects = members.map((n) => rectOf(n, byId));
  const pad = 24;
  const header = 44;
  const x = Math.min(...rects.map((r) => r.x)) - pad;
  const y = Math.min(...rects.map((r) => r.y)) - header;
  const group = {
    id: groupId,
    type: "group",
    position: { x, y },
    width: Math.max(...rects.map((r) => r.x + r.w)) + pad - x,
    height: Math.max(...rects.map((r) => r.y + r.h)) + pad - y,
    style: { zIndex: -1 },
    data: { text: title, color: "gray", refType: null, refId: null, refPage: null, style: {} },
  } as unknown as N;
  const memberIds = new Set(members.map((n) => n.id));
  return groupsFirst([
    ...nodes.map((n) => {
      if (!memberIds.has(n.id)) return n;
      const r = rectOf(n, byId);
      return { ...n, parentId: groupId, position: { x: r.x - x, y: r.y - y } };
    }),
    group,
  ]);
}

/** Removes nodes. Items inside a removed group stay where they are on the board. */
export function removeNodes<N extends FlowNodeLike>(nodes: readonly N[], ids: ReadonlySet<string>): N[] {
  const byId = indexById(nodes);
  return nodes
    .filter((n) => !ids.has(n.id))
    .map((n) => {
      if (!n.parentId || !ids.has(n.parentId)) return n;
      const r = rectOf(n, byId);
      return { ...n, parentId: undefined, position: { x: r.x, y: r.y } };
    });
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

/** Copies stored rows onto another board with fresh ids. Source records are shared, not copied. */
export function copyRows(
  boardId: string,
  rows: { nodes: readonly CanvasNodeRow[]; edges: readonly CanvasEdgeRow[] },
  newId: () => string,
): { nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[] } {
  const map = new Map(rows.nodes.map((n) => [n.id, newId()]));
  return {
    nodes: rows.nodes.map((n) => ({ ...n, id: map.get(n.id)!, board_id: boardId, parent_id: n.parent_id ? (map.get(n.parent_id) ?? null) : null })),
    edges: rows.edges
      .filter((e) => map.has(e.source_node_id) && map.has(e.target_node_id))
      .map((e) => ({ ...e, id: newId(), board_id: boardId, source_node_id: map.get(e.source_node_id)!, target_node_id: map.get(e.target_node_id)! })),
  };
}

// --- Promotion to a semantic relationship -----------------------------------

export interface EntityRef {
  type: "note" | "document" | "formula" | "vocabulary";
  id: string;
}

/** The knowledge record a canvas node stands for, if any. A PDF page stands for its document. */
export function entityOf(n: Pick<FlowNodeLike, "data"> | undefined): EntityRef | null {
  return n?.data.refType && n.data.refId ? { type: n.data.refType, id: n.data.refId } : null;
}

/** Whether a canvas connection can become a semantic relationship, and between what. */
export function promotable(
  edge: FlowEdgeLike,
  nodes: readonly FlowNodeLike[],
): { ok: true; source: EntityRef; target: EntityRef } | { ok: false; reason: string } {
  const byId = indexById(nodes);
  const a = entityOf(byId.get(edge.source));
  const b = entityOf(byId.get(edge.target));
  if (!a || !b) return { ok: false, reason: "Both ends must be saved items, such as notes or textbooks. Text cards, images and groups exist only on this board." };
  if (a.type === b.type && a.id === b.id) return { ok: false, reason: "Both ends are the same item." };
  return edge.data?.direction === "backward" ? { ok: true, source: b, target: a } : { ok: true, source: a, target: b };
}
