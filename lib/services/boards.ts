import { type Db, must } from "./db.ts";

export type CanvasNodeType = "text" | "note" | "document" | "page" | "formula" | "vocabulary" | "group";
export type CanvasColor = "default" | "blue" | "green" | "yellow" | "pink" | "purple" | "gray";
export type EdgeDirection = "forward" | "backward" | "both" | "none";

export interface Board {
  id: string;
  title: string;
  description: string;
  subject_id: string | null;
  viewport: { x: number; y: number; zoom: number } | null;
  created_at: string;
  updated_at: string;
}

export interface CanvasNodeRow {
  id: string;
  board_id: string;
  node_type: CanvasNodeType;
  ref_type: "note" | "document" | "formula" | "vocabulary" | null;
  ref_id: string | null;
  ref_page: number | null;
  text: string;
  x: number;
  y: number;
  width: number | null;
  height: number | null;
  color: CanvasColor | null;
  parent_id: string | null;
}

export interface CanvasEdgeRow {
  id: string;
  board_id: string;
  source_node_id: string;
  target_node_id: string;
  label: string;
  direction: EdgeDirection;
}

const B_COLS = "id, title, description, subject_id, viewport, created_at, updated_at";
const N_COLS = "id, board_id, node_type, ref_type, ref_id, ref_page, text, x, y, width, height, color, parent_id";
const E_COLS = "id, board_id, source_node_id, target_node_id, label, direction";

export async function listBoards(db: Db): Promise<(Board & { nodes: number })[]> {
  const rows = must(await db.from("boards").select(`${B_COLS}, canvas_nodes(count)`).order("updated_at", { ascending: false })) as (Board & {
    canvas_nodes: { count: number }[];
  })[];
  return rows.map(({ canvas_nodes, ...b }) => ({ ...b, nodes: canvas_nodes[0]?.count ?? 0 }));
}

export async function createBoard(db: Db, title: string, subjectId: string | null = null): Promise<Board> {
  const t = title.normalize("NFC").trim();
  if (!t) throw new Error("Enter a name for the board.");
  return must(await db.from("boards").insert({ title: t, subject_id: subjectId }).select(B_COLS).single()) as Board;
}

export async function renameBoard(db: Db, id: string, title: string): Promise<void> {
  const t = title.normalize("NFC").trim();
  if (!t) throw new Error("Enter a name for the board.");
  must(await db.from("boards").update({ title: t }).eq("id", id).select("id").single());
}

export async function deleteBoard(db: Db, id: string): Promise<void> {
  must(await db.from("boards").delete().eq("id", id).select("id"));
}

export async function loadBoard(db: Db, id: string): Promise<{ board: Board; nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[] } | null> {
  const board = must(await db.from("boards").select(B_COLS).eq("id", id).maybeSingle()) as Board | null;
  if (!board) return null;
  const nodes = must(await db.from("canvas_nodes").select(N_COLS).eq("board_id", id)) as CanvasNodeRow[];
  const edges = must(await db.from("canvas_edges").select(E_COLS).eq("board_id", id)) as CanvasEdgeRow[];
  return { board, nodes, edges };
}

/**
 * Saves the whole board state: upserts the given nodes and edges and removes
 * any that are no longer on the canvas. Parents are written before children
 * and nodes before edges so every reference exists when it is written.
 */
export async function saveBoard(
  db: Db,
  boardId: string,
  state: { nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[]; viewport?: Board["viewport"] },
): Promise<void> {
  const existingNodes = must(await db.from("canvas_nodes").select("id").eq("board_id", boardId)) as { id: string }[];
  const existingEdges = must(await db.from("canvas_edges").select("id").eq("board_id", boardId)) as { id: string }[];
  const keepNodes = new Set(state.nodes.map((n) => n.id));
  const keepEdges = new Set(state.edges.map((e) => e.id));

  const goneEdges = existingEdges.filter((e) => !keepEdges.has(e.id)).map((e) => e.id);
  if (goneEdges.length) must(await db.from("canvas_edges").delete().in("id", goneEdges).select("id"));
  const goneNodes = existingNodes.filter((n) => !keepNodes.has(n.id)).map((n) => n.id);
  if (goneNodes.length) must(await db.from("canvas_nodes").delete().in("id", goneNodes).select("id"));

  const rows = state.nodes.map((n) => ({ ...n, board_id: boardId }));
  const groups = rows.filter((n) => !n.parent_id);
  const children = rows.filter((n) => n.parent_id);
  if (groups.length) must(await db.from("canvas_nodes").upsert(groups).select("id"));
  if (children.length) must(await db.from("canvas_nodes").upsert(children).select("id"));
  if (state.edges.length) must(await db.from("canvas_edges").upsert(state.edges.map((e) => ({ ...e, board_id: boardId }))).select("id"));
  // Touch the board so it sorts as recently updated.
  must(await db.from("boards").update({ viewport: state.viewport ?? null }).eq("id", boardId).select("id").single());
}
