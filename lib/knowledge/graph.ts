/**
 * The knowledge graph is derived, never stored: nodes are real items (notes,
 * documents, cited pages, formulas, vocabulary, flashcards, subjects) and
 * edges come only from stored connections between them. Canvas connections are
 * not part of it.
 */
import { cardText } from "../review/card-text.ts";

export type GraphNodeKind = "note" | "document" | "page" | "formula" | "vocabulary" | "flashcard" | "subject";
export type GraphEdgeKind = "wiki_link" | "relationship" | "source" | "page" | "subject";

export interface GraphNode {
  id: string; // `${kind}:${entityId}`
  kind: GraphNodeKind;
  entityId: string;
  label: string;
  href: string;
  subjectId: string | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label?: string;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphInput {
  notes: { id: string; title: string; document_id: string | null; page: number | null; subject_id: string | null }[];
  noteLinks: { source_note_id: string; target_note_id: string | null }[];
  documents: { id: string; title: string; subject_id: string | null }[];
  formulas: { id: string; title: string; subject_id: string | null; document_id: string | null; page?: number | null }[];
  vocabulary: { id: string; term: string; subject_id: string | null; document_id: string | null; page?: number | null }[];
  flashcards: { id: string; front: string; deck_id: string; subject_id?: string | null; note_id?: string | null; source_document_id?: string | null; source_page?: number | null }[];
  subjects: { id: string; name: string; learning_area?: string }[];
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
    case "page":
      return `/reader/${id}?page=${extra?.page ?? 1}`;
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

/**
 * `includePages` shows each cited PDF page as its own node between an item and
 * its document. Only pages that something cites appear.
 */
export function buildGraph(input: GraphInput, opts: { includeSubjects?: boolean; includePages?: boolean } = {}): Graph {
  const nodes = new Map<string, GraphNode>();
  const add = (kind: GraphNodeKind, id: string, label: string, subjectId: string | null, href = hrefFor(kind, id)) =>
    nodes.set(nodeKey(kind, id), { id: nodeKey(kind, id), kind, entityId: id, label: label.trim() || "(untitled)", href, subjectId });

  for (const n of input.notes) add("note", n.id, n.title, n.subject_id);
  for (const d of input.documents) add("document", d.id, d.title, d.subject_id);
  for (const f of input.formulas) add("formula", f.id, f.title, f.subject_id);
  for (const v of input.vocabulary) add("vocabulary", v.id, v.term, v.subject_id);
  for (const c of input.flashcards) add("flashcard", c.id, cardText(c.front, 60), c.subject_id ?? null, hrefFor("flashcard", c.id, { deckId: c.deck_id }));
  if (opts.includeSubjects) for (const s of input.subjects) add("subject", s.id, s.name, s.id);

  const edges = new Map<string, GraphEdge>();
  const link = (source: string, target: string, kind: GraphEdgeKind, label?: string, id?: string) => {
    if (source === target || !nodes.has(source) || !nodes.has(target)) return;
    const key = id ?? `${kind}:${[source, target].sort().join("|")}`;
    if (!edges.has(key)) edges.set(key, { id: key, source, target, kind, label });
  };
  const cite = (from: string, documentId: string | null | undefined, page: number | null | undefined) => {
    const doc = documentId ? nodes.get(nodeKey("document", documentId)) : undefined;
    if (!doc) return;
    if (!page || !opts.includePages) return link(from, doc.id, "source", page ? `p. ${page}` : undefined);
    const pageId = `${doc.entityId}:${page}`;
    if (!nodes.has(nodeKey("page", pageId))) add("page", pageId, `${doc.label}, p. ${page}`, doc.subjectId, hrefFor("page", doc.entityId, { page }));
    link(from, nodeKey("page", pageId), "source");
    link(nodeKey("page", pageId), doc.id, "page");
  };

  for (const l of input.noteLinks) if (l.target_note_id) link(nodeKey("note", l.source_note_id), nodeKey("note", l.target_note_id), "wiki_link");
  for (const r of input.relationships)
    link(nodeKey(r.source_type, r.source_id), nodeKey(r.target_type, r.target_id), "relationship", r.relation_type === "custom" ? (r.custom_label ?? "") : input.relationLabels[r.relation_type], `rel:${r.id}`);
  for (const n of input.notes) cite(nodeKey("note", n.id), n.document_id, n.page);
  for (const f of input.formulas) cite(nodeKey("formula", f.id), f.document_id, f.page);
  for (const v of input.vocabulary) cite(nodeKey("vocabulary", v.id), v.document_id, v.page);
  for (const c of input.flashcards) {
    if (c.note_id) link(nodeKey("flashcard", c.id), nodeKey("note", c.note_id), "source");
    cite(nodeKey("flashcard", c.id), c.source_document_id, c.source_page);
  }
  if (opts.includeSubjects)
    for (const n of [...nodes.values()])
      if (n.subjectId && n.kind !== "subject" && n.kind !== "page") link(n.id, nodeKey("subject", n.subjectId), "subject");
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Nodes within `depth` steps of `center`, with the edges between them. */
export function localGraph(g: Graph, center: string, depth = 1): Graph {
  const adj = new Map<string, string[]>();
  const push = (a: string, b: string) => {
    const list = adj.get(a);
    if (list) list.push(b);
    else adj.set(a, [b]);
  };
  for (const e of g.edges) {
    push(e.source, e.target);
    push(e.target, e.source);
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

export interface GraphFilter {
  hiddenKinds?: ReadonlySet<GraphNodeKind>;
  subjectId?: string | null;
  /** Subjects of the chosen learning area; null means every area. */
  areaSubjectIds?: ReadonlySet<string> | null;
  hideIsolated?: boolean;
  local?: { center: string; depth: number } | null;
}

/** What the graph view shows. The centre of a local graph is always kept. */
export function filterGraph(g: Graph, f: GraphFilter): Graph & { degree: Map<string, number> } {
  const center = f.local?.center;
  let nodes = g.nodes.filter(
    (n) =>
      n.id === center ||
      (!f.hiddenKinds?.has(n.kind) &&
        (!f.subjectId || n.subjectId === f.subjectId) &&
        (!f.areaSubjectIds || (n.subjectId !== null && f.areaSubjectIds.has(n.subjectId)))),
  );
  const ids = new Set(nodes.map((n) => n.id));
  let edges = g.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  if (f.local && ids.has(f.local.center)) ({ nodes, edges } = localGraph({ nodes, edges }, f.local.center, f.local.depth));
  const degree = new Map<string, number>();
  for (const e of edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  if (f.hideIsolated) nodes = nodes.filter((n) => degree.has(n.id) || n.id === center);
  return { nodes, edges, degree };
}
