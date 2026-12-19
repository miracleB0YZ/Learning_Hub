/**
 * The knowledge graph is derived, never stored: nodes are real items (notes,
 * documents, formulas, vocabulary, flashcards, subjects) and edges come only
 * from real connections between them. Canvas arrows are not part of it.
 */

export type GraphNodeKind = "note" | "document" | "formula" | "vocabulary" | "flashcard" | "subject";
export type GraphEdgeKind = "wiki_link" | "relationship" | "source" | "subject";

export interface GraphNode {
  id: string; // `${kind}:${entityId}`
  kind: GraphNodeKind;
  entityId: string;
  label: string;
  href: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label?: string;
}

export interface GraphInput {
  notes: { id: string; title: string; document_id: string | null; page: number | null; subject_id: string | null }[];
  noteLinks: { source_note_id: string; target_note_id: string | null }[];
  documents: { id: string; title: string; subject_id: string | null }[];
  formulas: { id: string; title: string; subject_id: string | null; document_id: string | null }[];
  vocabulary: { id: string; term: string; subject_id: string | null; document_id: string | null }[];
  flashcards: { id: string; front: string; deck_id: string }[];
  subjects: { id: string; name: string }[];
  relationships: { id: string; source_type: string; source_id: string; target_type: string; target_id: string; relation_type: string; custom_label: string | null }[];
  relationLabels: Record<string, string>;
}

export const nodeKey = (kind: string, id: string) => `${kind}:${id}`;

export function hrefFor(kind: GraphNodeKind, id: string, extra?: { deckId?: string; page?: number | null }): string {
  switch (kind) {
    case "note":
      return `/notes/${id}`;
    case "document":
      return `/library/${id}`;
    case "formula":
      return `/knowledge/formulas#${id}`;
    case "vocabulary":
      return `/knowledge/vocabulary#${id}`;
    case "flashcard":
      return extra?.deckId ? `/review/decks/${extra.deckId}` : "/review";
    case "subject":
      return `/subjects/${id}`;
  }
}

export function buildGraph(input: GraphInput, opts: { includeSubjects?: boolean } = {}): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes = new Map<string, GraphNode>();
  const add = (kind: GraphNodeKind, id: string, label: string, href = hrefFor(kind, id)) =>
    nodes.set(nodeKey(kind, id), { id: nodeKey(kind, id), kind, entityId: id, label: label.trim() || "(untitled)", href });

  for (const n of input.notes) add("note", n.id, n.title);
  for (const d of input.documents) add("document", d.id, d.title);
  for (const f of input.formulas) add("formula", f.id, f.title);
  for (const v of input.vocabulary) add("vocabulary", v.id, v.term);
  for (const c of input.flashcards) add("flashcard", c.id, c.front.slice(0, 60), hrefFor("flashcard", c.id, { deckId: c.deck_id }));
  if (opts.includeSubjects) for (const s of input.subjects) add("subject", s.id, s.name);

  const edges = new Map<string, GraphEdge>();
  const link = (source: string, target: string, kind: GraphEdgeKind, label?: string, id?: string) => {
    if (source === target || !nodes.has(source) || !nodes.has(target)) return;
    const key = id ?? `${kind}:${[source, target].sort().join("|")}`;
    if (!edges.has(key)) edges.set(key, { id: key, source, target, kind, label });
  };

  for (const l of input.noteLinks) if (l.target_note_id) link(nodeKey("note", l.source_note_id), nodeKey("note", l.target_note_id), "wiki_link");
  for (const r of input.relationships)
    link(nodeKey(r.source_type, r.source_id), nodeKey(r.target_type, r.target_id), "relationship", r.relation_type === "custom" ? (r.custom_label ?? "") : input.relationLabels[r.relation_type], `rel:${r.id}`);
  for (const n of input.notes) if (n.document_id) link(nodeKey("note", n.id), nodeKey("document", n.document_id), "source", n.page ? `p. ${n.page}` : undefined);
  for (const f of input.formulas) if (f.document_id) link(nodeKey("formula", f.id), nodeKey("document", f.document_id), "source");
  for (const v of input.vocabulary) if (v.document_id) link(nodeKey("vocabulary", v.id), nodeKey("document", v.document_id), "source");
  if (opts.includeSubjects) {
    const withSubject = [
      ...input.notes.map((n) => ["note", n.id, n.subject_id] as const),
      ...input.documents.map((d) => ["document", d.id, d.subject_id] as const),
      ...input.formulas.map((f) => ["formula", f.id, f.subject_id] as const),
      ...input.vocabulary.map((v) => ["vocabulary", v.id, v.subject_id] as const),
    ];
    for (const [kind, id, sid] of withSubject) if (sid) link(nodeKey(kind, id), nodeKey("subject", sid), "subject");
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Nodes within `depth` steps of `center`, with the edges between them. */
export function localGraph<G extends { nodes: GraphNode[]; edges: GraphEdge[] }>(g: G, center: string, depth = 1): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const adj = new Map<string, string[]>();
  for (const e of g.edges) {
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    adj.set(e.target, [...(adj.get(e.target) ?? []), e.source]);
  }
  const keep = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const n of frontier)
      for (const m of adj.get(n) ?? [])
        if (!keep.has(m)) {
          keep.add(m);
          next.push(m);
        }
    frontier = next;
  }
  return { nodes: g.nodes.filter((n) => keep.has(n.id)), edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
}

/**
 * Deterministic force-directed layout (repulsion + springs + gravity).
 * Isolated nodes settle in a ring around the connected ones.
 */
export function forceLayout(nodes: readonly { id: string }[], edges: readonly { source: string; target: string }[], iterations = 300): Map<string, { x: number; y: number }> {
  const n = nodes.length;
  const pos = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  const golden = Math.PI * (3 - Math.sqrt(5));
  nodes.forEach((node, i) => {
    const r = 60 * Math.sqrt(i + 1);
    pos.set(node.id, { x: r * Math.cos(i * golden), y: r * Math.sin(i * golden), vx: 0, vy: 0 });
  });
  const list = [...pos.values()];
  const springs = edges.map((e) => [pos.get(e.source), pos.get(e.target)] as const).filter(([a, b]) => a && b) as [typeof list[0], typeof list[0]][];
  const REPULSION = 9000;
  const SPRING = 0.02;
  const LENGTH = 140;
  const GRAVITY = 0.004;
  for (let it = 0; it < iterations; it++) {
    const cooling = 1 - it / iterations;
    for (let i = 0; i < n; i++) {
      const a = list[i];
      for (let j = i + 1; j < n; j++) {
        const b = list[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = (i % 7) - 3 || 1;
          dy = (j % 5) - 2 || 1;
          d2 = dx * dx + dy * dy;
        }
        if (d2 > 640000) continue;
        const f = REPULSION / d2;
        const d = Math.sqrt(d2);
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f;
        b.vy -= (dy / d) * f;
      }
    }
    for (const [a, b] of springs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = SPRING * (d - LENGTH);
      a.vx += (dx / d) * f;
      a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f;
      b.vy -= (dy / d) * f;
    }
    for (const p of list) {
      p.vx -= p.x * GRAVITY;
      p.vy -= p.y * GRAVITY;
      const max = 30 * cooling + 1;
      p.x += Math.max(-max, Math.min(max, p.vx));
      p.y += Math.max(-max, Math.min(max, p.vy));
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
  }
  return new Map([...pos].map(([id, p]) => [id, { x: Math.round(p.x), y: Math.round(p.y) }]));
}
