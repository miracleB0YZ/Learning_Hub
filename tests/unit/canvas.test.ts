import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicate, flowToRows, rowsToFlow } from "../../lib/knowledge/canvas.ts";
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
  assert.equal(child.extent, "parent");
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
