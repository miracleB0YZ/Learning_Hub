import assert from "node:assert/strict";
import { test } from "node:test";
import { createLayout, settle } from "../../lib/knowledge/graph-layout.ts";
import { buildGraph, filterGraph, type GraphInput, localGraph } from "../../lib/knowledge/graph.ts";

const input: GraphInput = {
  notes: [
    { id: "n1", title: "Ohm's law", document_id: "d1", page: 12, subject_id: "s1" },
    { id: "n2", title: "Kirchhoff", document_id: null, page: null, subject_id: "s1" },
    { id: "n3", title: "Isolated", document_id: null, page: null, subject_id: null },
  ],
  noteLinks: [
    { source_note_id: "n1", target_note_id: "n2" },
    { source_note_id: "n2", target_note_id: "n1" },
    { source_note_id: "n1", target_note_id: null },
  ],
  documents: [{ id: "d1", title: "Circuits textbook", subject_id: "s1" }],
  formulas: [{ id: "f1", title: "Power", subject_id: null, document_id: null }],
  vocabulary: [],
  flashcards: [],
  subjects: [{ id: "s1", name: "Electrical Engineering" }],
  relationships: [
    { id: "r1", source_type: "formula", source_id: "f1", target_type: "note", target_id: "n1", relation_type: "derived_from", custom_label: null },
    { id: "r2", source_type: "note", source_id: "n1", target_type: "note", target_id: "missing", relation_type: "related_to", custom_label: null },
  ],
  relationLabels: { derived_from: "Derived from", related_to: "Related to" },
};

test("graph contains only real items and real connections", () => {
  const g = buildGraph(input);
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["document:d1", "formula:f1", "note:n1", "note:n2", "note:n3"]);
  // n1<->n2 links collapse into one edge; dangling links and relationships to missing items are dropped.
  assert.equal(g.edges.filter((e) => e.kind === "wiki_link").length, 1);
  assert.equal(g.edges.filter((e) => e.kind === "relationship").length, 1);
  assert.equal(g.edges.find((e) => e.kind === "relationship")!.label, "Derived from");
  assert.equal(g.edges.find((e) => e.kind === "source")!.label, "p. 12");
  assert.equal(g.nodes.find((n) => n.id === "document:d1")!.href, "/library/d1");
});

test("subjects are optional nodes", () => {
  const g = buildGraph(input, { includeSubjects: true });
  assert.ok(g.nodes.some((n) => n.id === "subject:s1"));
  assert.equal(g.edges.filter((e) => e.kind === "subject").length, 3);
});

test("local graph keeps neighbours up to the given depth", () => {
  const g = buildGraph(input);
  assert.deepEqual(localGraph(g, "note:n2", 1).nodes.map((n) => n.id).sort(), ["note:n1", "note:n2"]);
  assert.deepEqual(localGraph(g, "note:n2", 2).nodes.map((n) => n.id).sort(), ["document:d1", "formula:f1", "note:n1", "note:n2"]);
});

test("layout is deterministic and keeps connected nodes closer than unrelated ones", () => {
  const g = buildGraph(input);
  const run = () => {
    const l = createLayout(g.nodes, g.edges);
    settle(l);
    return new Map(l.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  };
  const a = run();
  assert.deepEqual([...a], [...run()]);
  const dist = (x: string, y: string) => Math.hypot(a.get(x)!.x - a.get(y)!.x, a.get(x)!.y - a.get(y)!.y);
  assert.ok(dist("note:n1", "note:n2") < dist("note:n2", "note:n3"));
  for (const p of a.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

test("cited pages appear between an item and its document, and only when cited", () => {
  const g = buildGraph(input, { includePages: true });
  const page = g.nodes.find((n) => n.kind === "page")!;
  assert.equal(g.nodes.filter((n) => n.kind === "page").length, 1);
  assert.equal(page.href, "/reader/d1?page=12");
  assert.ok(g.edges.some((e) => e.kind === "source" && e.source === "note:n1" && e.target === page.id));
  assert.ok(g.edges.some((e) => e.kind === "page" && e.source === page.id && e.target === "document:d1"));
  assert.ok(!g.edges.some((e) => e.source === "note:n1" && e.target === "document:d1"));
});

test("flashcards connect to the note and document they came from", () => {
  const g = buildGraph({ ...input, flashcards: [{ id: "c1", front: "Ohm?", deck_id: "k", note_id: "n1", source_document_id: "d1", source_page: 12 }] });
  assert.deepEqual(g.edges.filter((e) => e.source === "flashcard:c1").map((e) => e.target).sort(), ["document:d1", "note:n1"]);
});

test("filters by subject, learning area, type and isolation", () => {
  const g = buildGraph(input);
  const ids = (f: Parameters<typeof filterGraph>[1]) => filterGraph(g, f).nodes.map((n) => n.id).sort();
  assert.deepEqual(ids({ subjectId: "s1" }), ["document:d1", "note:n1", "note:n2"]);
  assert.deepEqual(ids({ areaSubjectIds: new Set() }), []);
  assert.deepEqual(ids({ hiddenKinds: new Set(["note"]) }), ["document:d1", "formula:f1"]);
  assert.deepEqual(ids({ hideIsolated: true }), ["document:d1", "formula:f1", "note:n1", "note:n2"]);
  // The centre of a local graph stays even when a filter would hide it.
  assert.deepEqual(ids({ local: { center: "note:n3", depth: 1 }, subjectId: "s1" }), ["note:n3"]);
});

test("placed nodes stay put when the graph is laid out again", () => {
  const g = buildGraph(input);
  const l = createLayout(g.nodes, g.edges, new Map(), new Map([["note:n1", { x: 500, y: -40 }]]));
  assert.deepEqual([l.byId.get("note:n1")!.x, l.byId.get("note:n1")!.y], [500, -40]);
  const near = l.byId.get("note:n2")!;
  assert.ok(Math.hypot(near.x - 500, near.y + 40) < 60);
});
