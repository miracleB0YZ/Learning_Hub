import { type BoardChanges, copyRows } from "../knowledge/canvas.ts";
import { type Db, fetchAll, must } from "./db.ts";

export type CanvasNodeType = "text" | "note" | "document" | "page" | "formula" | "vocabulary" | "image" | "group";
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
  /** Extra properties. Images keep their storage path in `image`. */
  style?: Record<string, unknown>;
}

export interface CanvasEdgeRow {
  id: string;
  board_id: string;
  source_node_id: string;
  target_node_id: string;
  label: string;
  direction: EdgeDirection;
  /** The sides the connection is attached to: `sourceSide`, `targetSide`. */
  style?: Record<string, unknown>;
}

const B_COLS = "id, title, description, subject_id, viewport, created_at, updated_at";
const N_COLS = "id, board_id, node_type, ref_type, ref_id, ref_page, text, x, y, width, height, color, parent_id, style";
const E_COLS = "id, board_id, source_node_id, target_node_id, label, direction, style";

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

/** Copies a board's layout. The copy points at the same notes, documents and formulas. */
export async function duplicateBoard(db: Db, id: string): Promise<Board> {
  const source = await loadBoard(db, id);
  if (!source) throw new Error("This board no longer exists.");
  const { board } = source;
  const copy = must(
    await db
      .from("boards")
      .insert({ title: `${[...board.title].slice(0, 190).join("")} (copy)`, description: board.description, subject_id: board.subject_id, viewport: board.viewport })
      .select(B_COLS)
      .single(),
  ) as Board;
  try {
    await saveBoardChanges(db, copy.id, { ...copyRows(copy.id, source, () => crypto.randomUUID()), deletedNodeIds: [], deletedEdgeIds: [] });
  } catch (e) {
    // Don't leave a half-filled copy behind.
    await deleteBoard(db, copy.id).catch(() => {});
    throw e;
  }
  return copy;
}

/** Boards that show a given record, most recently updated first. */
export async function boardsContaining(db: Db, refType: string, refId: string): Promise<{ id: string; title: string }[]> {
  const rows = must(await db.from("canvas_nodes").select("board_id").eq("ref_type", refType).eq("ref_id", refId)) as { board_id: string }[];
  const ids = [...new Set(rows.map((r) => r.board_id))].slice(0, 50);
  if (!ids.length) return [];
  return must(await db.from("boards").select("id, title").in("id", ids).order("updated_at", { ascending: false })) as { id: string; title: string }[];
}

export async function loadBoard(db: Db, id: string): Promise<{ board: Board; nodes: CanvasNodeRow[]; edges: CanvasEdgeRow[] } | null> {
  const [board, nodes, edges] = await Promise.all([
    db.from("boards").select(B_COLS).eq("id", id).maybeSingle(),
    fetchAll<CanvasNodeRow>((from, to) => db.from("canvas_nodes").select(N_COLS).eq("board_id", id).order("created_at").order("id").range(from, to)),
    fetchAll<CanvasEdgeRow>((from, to) => db.from("canvas_edges").select(E_COLS).eq("board_id", id).order("created_at").order("id").range(from, to)),
  ]);
  const b = must(board) as Board | null;
  return b ? { board: b, nodes, edges } : null;
}

const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * Saves what changed on one board and leaves every other row alone, so two
 * devices can edit the same board. Additions are written before deletions: if
 * the connection drops half-way nothing is lost, and repeating the same call
 * is safe. Groups are written before the nodes inside them, and nodes before
 * edges, so every reference exists when it is written.
 */
export async function saveBoardChanges(db: Db, boardId: string, changes: BoardChanges, viewport?: Board["viewport"]): Promise<void> {
  const nodes = changes.nodes.map((n) => ({ ...n, style: n.style ?? {}, board_id: boardId }));
  const edges = changes.edges.map((e) => ({ ...e, style: e.style ?? {}, board_id: boardId }));
  for (const part of chunks(nodes.filter((n) => !n.parent_id), 500)) must(await db.from("canvas_nodes").upsert(part).select("id"));
  for (const part of chunks(nodes.filter((n) => n.parent_id), 500)) must(await db.from("canvas_nodes").upsert(part).select("id"));
  for (const part of chunks(edges, 500)) must(await db.from("canvas_edges").upsert(part).select("id"));
  // Ids travel in the URL, so deletions go in smaller batches.
  for (const part of chunks(changes.deletedEdgeIds, 100)) must(await db.from("canvas_edges").delete().eq("board_id", boardId).in("id", part).select("id"));
  for (const part of chunks(changes.deletedNodeIds, 100)) must(await db.from("canvas_nodes").delete().eq("board_id", boardId).in("id", part).select("id"));
  // Also marks the board as recently updated.
  must(await db.from("boards").update({ id: boardId, ...(viewport ? { viewport } : {}) }).eq("id", boardId).select("id").single());
}
