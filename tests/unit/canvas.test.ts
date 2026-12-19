import assert from "node:assert/strict";
import { test } from "node:test";
import { copyRows, diffBoard, duplicate, flowToRows, groupNodes, hasChanges, promotable, removeNodes, rowsToFlow, settleIntoGroups, snapshot } from "../../lib/knowledge/canvas.ts";
import type { CanvasEdgeRow, CanvasNodeRow } from "../../lib/services/boards.ts";

const base = { board_id: "b", ref_type: null, ref_id: null, ref_page: null, text: "", width: null, height: null, color: null, parent_id: null } as const;
const rows: CanvasNodeRow[] = [
  { ...base, id: "child", node_type: "text", text: "Ohm", x: 10, y: 20, parent_id: "group" },
  { ...base, id: "group", node_type: "group", text: "Circuits", x: 0, y: 0, width: 500, height: 300 },
  { ...base, id: "note", node_type: "note", ref_type: "note", ref_id: "n1", x: 600, y: 0 },
  { ...base, id: "page", node_type: "page", ref_type: "document", ref_id: "d1", ref_page: 12, x: 600, y: 200 },
];
const edges: CanvasEdgeRow[] = [
  { id: "e1", board_id: "b", source_node_id: "child", target_node_id: "note", label: "explains", direction: "both" },
  { id: "e2", board_id: "b", source_node_id: "note", target_node_id: "gone", label: "", direction: "forward" },
];

test("rows become flow nodes with parents first and dangling edges dropped", () => {
  const f = rowsToFlow(rows, edges);
  assert.equal(f.nodes[0].id, "group");
  const child = f.nodes.find((n) => n.id === "child")!;
  assert.equal(child.parentId, "group");
  assert.equal(child.width, 220);
  assert.deepEqual(f.edges.map((e) => e.id), ["e1"]);
});

test("flow nodes round-trip back to the same rows", () => {
  const f = rowsToFlow(rows, edges);
  const back = flowToRows("b", f.nodes, f.edges);
  const page = back.nodes.find((n) => n.id === "page")!;
  assert.equal(page.ref_page, 12);
  assert.equal(page.ref_type, "document");
  const group = back.nodes.find((n) => n.id === "group")!;
  assert.equal(group.ref_id, null);
  assert.equal(group.width, 500);
  assert.equal(back.edges[0].direction, "both");
  assert.equal(back.edges[0].label, "explains");
});

test("duplicating a group copies its children and the edges between copied nodes", () => {
  const f = rowsToFlow(rows, [...edges, { id: "e3", board_id: "b", source_node_id: "child", target_node_id: "group", label: "", direction: "none" }]);
  let i = 0;
  const d = duplicate(f.nodes, f.edges, new Set(["group"]), () => `new${++i}`);
  assert.equal(d.nodes.length, 2);
  const g = d.nodes.find((n) => n.type === "group")!;
  const c = d.nodes.find((n) => n.type === "text")!;
  assert.equal(c.parentId, g.id);
  assert.deepEqual(c.position, { x: 10, y: 20 });
  assert.deepEqual(g.position, { x: 32, y: 32 });
  assert.equal(d.edges.length, 1);
});

test("connection sides are kept, and chosen from positions when an old board has none", () => {
  const f = rowsToFlow(rows, [edges[0], { ...edges[0], id: "e9", style: { sourceSide: "top", targetSide: "bottom", extra: 1 } }]);
  assert.deepEqual([f.edges[0].sourceHandle, f.edges[0].targetHandle], ["right", "left"]);
  assert.deepEqual([f.edges[1].sourceHandle, f.edges[1].targetHandle], ["top", "bottom"]);
  assert.deepEqual(flowToRows("b", f.nodes, f.edges).edges[1].style, { sourceSide: "top", targetSide: "bottom", extra: 1 });
});

test("only real changes are saved, and rows from another device are never reported as deleted", () => {
  const f = rowsToFlow(rows, edges);
  const saved = snapshot(flowToRows("b", f.nodes, f.edges));
  assert.equal(hasChanges(diffBoard(saved, flowToRows("b", f.nodes, f.edges))), false);

  const moved = f.nodes.filter((n) => n.id !== "page").map((n) => (n.id === "note" ? { ...n, position: { x: 1, y: 2 } } : n));
  const d = diffBoard(saved, flowToRows("b", moved, f.edges));
  assert.deepEqual(d.nodes.map((n) => n.id), ["note"]);
  assert.deepEqual(d.deletedNodeIds, ["page"]);
  assert.deepEqual(d.edges, []);
  assert.deepEqual(d.deletedEdgeIds, []);
});

test("dragging a card out of a group releases it, and into a group adds it", () => {
  const f = rowsToFlow(rows, edges);
  const out = settleIntoGroups(f.nodes.map((n) => (n.id === "child" ? { ...n, position: { x: 900, y: 900 } } : n)), new Set(["child"]));
  const child = out.find((n) => n.id === "child")!;
  assert.equal(child.parentId, undefined);
  assert.deepEqual(child.position, { x: 900, y: 900 });
  const into = settleIntoGroups(f.nodes.map((n) => (n.id === "note" ? { ...n, position: { x: 100, y: 100 } } : n)), new Set(["note"]));
  assert.equal(into.find((n) => n.id === "note")!.parentId, "group");
});

test("grouping a selection and deleting the group leaves the cards where they were", () => {
  const f = rowsToFlow(rows, edges);
  const grouped = groupNodes(f.nodes, new Set(["note", "page"]), "g2");
  assert.equal(grouped.find((n) => n.id === "page")!.parentId, "g2");
  assert.ok(grouped.findIndex((n) => n.id === "g2") < grouped.findIndex((n) => n.id === "page"));
  const back = removeNodes(grouped, new Set(["g2"]));
  assert.deepEqual(back.find((n) => n.id === "page")!.position, { x: 600, y: 200 });
  assert.equal(back.some((n) => n.id === "g2"), false);
});

test("images keep their storage path and have no source record", () => {
  const image: CanvasNodeRow = { ...base, id: "i", node_type: "image", x: 0, y: 0, style: { image: "u/a.png" } };
  const back = flowToRows("b", rowsToFlow([image], []).nodes, []).nodes[0];
  assert.equal(back.ref_id, null);
  assert.deepEqual(back.style, { image: "u/a.png" });
});

test("copying a board gives new ids but the same source records", () => {
  let i = 0;
  const c = copyRows("b2", { nodes: rows, edges: [edges[0]] }, () => `new${++i}`);
  assert.ok(c.nodes.every((n) => n.board_id === "b2" && n.id.startsWith("new")));
  const group = c.nodes.find((n) => n.node_type === "group")!;
  assert.equal(c.nodes.find((n) => n.node_type === "text")!.parent_id, group.id);
  assert.deepEqual(c.nodes.map((n) => n.ref_id), rows.map((n) => n.ref_id));
  assert.equal(c.edges[0].target_node_id, c.nodes.find((n) => n.node_type === "note")!.id);
});

test("a connection can be promoted only between two different saved items", () => {
  const f = rowsToFlow(rows, []);
  const edge = (source: string, target: string, direction: "forward" | "backward" = "forward") => ({ id: "x", source, target, data: { direction, label: "" } });
  assert.deepEqual(promotable(edge("note", "page"), f.nodes), { ok: true, source: { type: "note", id: "n1" }, target: { type: "document", id: "d1" } });
  assert.deepEqual(promotable(edge("note", "page", "backward"), f.nodes), { ok: true, source: { type: "document", id: "d1" }, target: { type: "note", id: "n1" } });
  assert.equal(promotable(edge("child", "note"), f.nodes).ok, false);
  assert.equal(promotable(edge("note", "note"), f.nodes).ok, false);
});
