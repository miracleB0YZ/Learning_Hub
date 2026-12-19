"use client";

import "@xyflow/react/dist/style.css";

import { Background, Controls, type Edge, Handle, MarkerType, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { BookOpen, Box, ExternalLink, FileText, Languages, Layers, NotebookPen, Sigma, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useMemo, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, TextInput } from "@/components/ui/fields";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { forceLayout, type GraphEdge, type GraphNode, type GraphNodeKind, localGraph } from "@/lib/knowledge/graph";
import { loadGraph } from "@/lib/services/graph";
import { createRelationship, deleteRelationship, type EntityType, RELATION_LABELS, type RelationType } from "@/lib/services/knowledge";

const KIND: Record<GraphNodeKind, { label: string; icon: typeof FileText; color: string; bg: string }> = {
  note: { label: "Notes", icon: NotebookPen, color: "#2563EB", bg: "#EFF4FF" },
  document: { label: "Documents", icon: BookOpen, color: "#173253", bg: "#E8EEF6" },
  formula: { label: "Formulas", icon: Sigma, color: "#16A34A", bg: "#EDF8F1" },
  vocabulary: { label: "Vocabulary", icon: Languages, color: "#B45309", bg: "#FEF6E7" },
  flashcard: { label: "Flashcards", icon: Layers, color: "#7C3AED", bg: "#F4EFFE" },
  subject: { label: "Subjects", icon: Box, color: "#667085", bg: "#F2F4F7" },
};
const EDGE_STYLE: Record<GraphEdge["kind"], React.CSSProperties> = {
  wiki_link: { stroke: "#2563EB", strokeWidth: 1.5 },
  relationship: { stroke: "#173253", strokeWidth: 1.75 },
  source: { stroke: "#98A2B3", strokeWidth: 1.25, strokeDasharray: "4 4" },
  subject: { stroke: "#D0D5DD", strokeWidth: 1 },
};

type EntityNode = Node<{ node: GraphNode; dim: boolean; degree: number }, "entity">;

const EntityNodeView = memo(function EntityNodeView({ data, selected }: NodeProps<EntityNode>) {
  const k = KIND[data.node.kind];
  const Icon = k.icon;
  return (
    <div
      className={`flex max-w-56 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs shadow-sm transition-opacity ${selected ? "ring-2 ring-blue" : ""}`}
      style={{ borderColor: k.color, background: k.bg, color: "#172033", opacity: data.dim ? 0.25 : 1, fontSize: data.degree > 4 ? 13 : 12 }}
      title={data.node.label}
    >
      <Handle type="target" position={Position.Top} className="!size-1 !border-0 !bg-transparent" />
      <Icon className="size-3.5 shrink-0" style={{ color: k.color }} aria-hidden />
      <span className="truncate">{data.node.label}</span>
      <Handle type="source" position={Position.Bottom} className="!size-1 !border-0 !bg-transparent" />
    </div>
  );
});
const nodeTypes = { entity: EntityNodeView };

export function GraphView() {
  return (
    <ReactFlowProvider>
      <GraphInner />
    </ReactFlowProvider>
  );
}

function GraphInner() {
  const db = useDb();
  const router = useRouter();
  const flow = useReactFlow();
  const [includeSubjects, setIncludeSubjects] = useState(false);
  const graph = useAsync(() => (db ? loadGraph(db, { includeSubjects }) : Promise.resolve(null)), [db, includeSubjects]);
  const [hidden, setHidden] = useState<Set<GraphNodeKind>>(new Set());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [local, setLocal] = useState<0 | 1 | 2>(0);
  const [showIsolated, setShowIsolated] = useState(true);

  const view = useMemo(() => {
    if (!graph.data) return null;
    let nodes = graph.data.nodes.filter((n) => !hidden.has(n.kind));
    const ids = new Set(nodes.map((n) => n.id));
    let edges = graph.data.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    if (local && selected && ids.has(selected)) ({ nodes, edges } = localGraph({ nodes, edges }, selected, local));
    const degree = new Map<string, number>();
    for (const e of edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
    if (!showIsolated) nodes = nodes.filter((n) => degree.has(n.id) || n.id === selected);
    return { nodes, edges, degree };
  }, [graph.data, hidden, local, selected, showIsolated]);

  // Layout depends on structure only, so selection and search don't move nodes.
  const layoutKey = view ? `${view.nodes.map((n) => n.id).join(",")}#${view.edges.length}` : "";
  const positions = useMemo(
    () => (view ? forceLayout(view.nodes, view.edges, view.nodes.length > 400 ? 80 : view.nodes.length > 150 ? 160 : 300) : new Map()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey],
  );

  const q = query.trim().toLocaleLowerCase();
  const flowNodes: EntityNode[] = useMemo(
    () =>
      (view?.nodes ?? []).map((n) => ({
        id: n.id,
        type: "entity" as const,
        position: positions.get(n.id) ?? { x: 0, y: 0 },
        data: { node: n, dim: Boolean(q) && !n.label.toLocaleLowerCase().includes(q), degree: view?.degree.get(n.id) ?? 0 },
        selected: n.id === selected,
        connectable: false,
      })),
    [view, positions, q, selected],
  );
  const flowEdges: Edge[] = useMemo(
    () =>
      (view?.edges ?? []).map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.kind === "relationship" ? e.label : undefined,
        style: { ...EDGE_STYLE[e.kind], opacity: selected && e.source !== selected && e.target !== selected ? 0.35 : 1 },
        markerEnd: e.kind === "relationship" ? { type: MarkerType.ArrowClosed, color: "#173253", width: 16, height: 16 } : undefined,
        labelStyle: { fontSize: 10, fill: "#667085" },
        labelBgStyle: { fill: "#FAFBFC" },
        selectable: false,
      })),
    [view, selected],
  );

  if (!db) return <CloudRequired feature="Knowledge Workspace" />;
  if (graph.status === "error") return <ErrorBlock message={graph.error} onRetry={graph.reload} />;
  if (graph.status === "loading" && !graph.data) return <LoadingBlock rows={3} />;
  if (graph.data && graph.data.nodes.length === 0)
    return (
      <EmptyState
        icon={NotebookPen}
        title="Your knowledge graph is empty"
        description="The graph shows only real connections: [[links]] between notes, notes taken from a document, formulas and vocabulary from a source, and relationships you add. It grows as you study."
      >
        <Link href="/notes/new" className="text-sm text-blue hover:underline">Write a note</Link>
      </EmptyState>
    );

  const sel = selected ? graph.data?.nodes.find((n) => n.id === selected) : null;
  const matches = q ? (view?.nodes ?? []).filter((n) => n.label.toLocaleLowerCase().includes(q)) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="min-w-48 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            const m = matches[0];
            if (m) {
              setSelected(m.id);
              const p = positions.get(m.id);
              if (p) void flow.setCenter(p.x, p.y, { zoom: 1.4, duration: 400 });
            }
          }}
        >
          <TextInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find in graph (Enter to jump)" aria-label="Find in graph" />
        </form>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show types">
          {(Object.keys(KIND) as GraphNodeKind[])
            .filter((k) => k !== "subject")
            .map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={!hidden.has(k)}
                onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                className={`rounded-full border px-2.5 py-1 text-xs ${hidden.has(k) ? "border-line text-muted line-through" : "border-transparent"}`}
                style={hidden.has(k) ? undefined : { background: KIND[k].bg, color: KIND[k].color }}
              >
                {KIND[k].label}
              </button>
            ))}
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={includeSubjects} onChange={(e) => setIncludeSubjects(e.target.checked)} /> Subjects
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={showIsolated} onChange={(e) => setShowIsolated(e.target.checked)} /> Unconnected
          </label>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_18rem]">
        <div className="h-[62vh] min-h-96 overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            fitView
            minZoom={0.1}
            maxZoom={2.5}
            nodesConnectable={false}
            nodesDraggable={false}
            onNodeClick={(_, n) => setSelected(n.id)}
            onNodeDoubleClick={(_, n) => router.push((n.data as EntityNode["data"]).node.href)}
            onPaneClick={() => setSelected(null)}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={null}
          >
            <Background gap={24} color="#E5E7EB" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <aside className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm">
          {!sel ? (
            <>
              <p className="font-medium text-navy">How to read this graph</p>
              <ul className="flex flex-col gap-1.5 text-muted">
                <li><span className="font-medium text-blue">Blue lines</span> are [[links]] between notes.</li>
                <li><span className="font-medium text-navy">Arrows</span> are relationships you added, such as “Derived from”.</li>
                <li>Dashed lines connect items to the document they came from.</li>
                <li>Click an item to see its connections; double-click to open it.</li>
              </ul>
              <p className="text-xs text-muted">
                {view?.nodes.length ?? 0} items · {view?.edges.length ?? 0} connections. Arrows drawn on canvas boards are not part of this graph.
              </p>
            </>
          ) : (
            <SelectedPanel
              node={sel}
              graph={graph.data!}
              local={local}
              onLocal={setLocal}
              onClose={() => { setSelected(null); setLocal(0); }}
              onSelect={setSelected}
              onChanged={() => void graph.reload()}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

function SelectedPanel({
  node,
  graph,
  local,
  onLocal,
  onClose,
  onSelect,
  onChanged,
}: {
  node: GraphNode;
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  local: 0 | 1 | 2;
  onLocal: (d: 0 | 1 | 2) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onChanged: () => void;
}) {
  const db = useDb()!;
  const [relType, setRelType] = useState<RelationType>("related_to");
  const [custom, setCustom] = useState("");
  const [target, setTarget] = useState("");
  const [targetQuery, setTargetQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const connections = graph.edges.filter((e) => e.source === node.id || e.target === node.id);
  const candidates = graph.nodes
    .filter((n) => n.id !== node.id && n.kind !== "subject" && (!targetQuery.trim() || n.label.toLocaleLowerCase().includes(targetQuery.trim().toLocaleLowerCase())))
    .slice(0, 50);
  const Icon = KIND[node.kind].icon;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" style={{ color: KIND[node.kind].color }} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">{node.label}</p>
          <p className="text-xs text-muted">{KIND[node.kind].label.replace(/s$/, "")}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-muted hover:bg-canvas"><X className="size-4" aria-hidden /></button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={node.href} className="inline-flex items-center gap-1 text-blue hover:underline"><ExternalLink className="size-3.5" aria-hidden /> Open</Link>
        <label className="ml-auto flex items-center gap-1 text-xs text-muted">
          Local view
          <select value={local} onChange={(e) => onLocal(Number(e.target.value) as 0 | 1 | 2)} className="rounded border border-line px-1 py-0.5 text-xs">
            <option value={0}>Off</option>
            <option value={1}>1 step</option>
            <option value={2}>2 steps</option>
          </select>
        </label>
      </div>
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Connections ({connections.length})</p>
        {connections.length === 0 && <p className="text-muted">Not connected to anything yet.</p>}
        <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
          {connections.map((e) => {
            const other = byId.get(e.source === node.id ? e.target : e.source);
            if (!other) return null;
            const kindLabel = e.kind === "wiki_link" ? "link" : e.kind === "source" ? "source" : e.kind === "subject" ? "subject" : (e.label ?? "related");
            return (
              <li key={e.id} className="flex items-center gap-2">
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-blue" onClick={() => onSelect(other.id)}>
                  <span className="text-xs text-muted">{e.kind === "relationship" && e.source !== node.id ? "← " : ""}{kindLabel}{e.kind === "relationship" && e.source === node.id ? " →" : ""}</span> {other.label}
                </button>
                {e.kind === "relationship" && (
                  <button
                    type="button"
                    aria-label="Remove relationship"
                    className="rounded p-0.5 text-muted hover:text-danger"
                    onClick={async () => {
                      try {
                        await deleteRelationship(db, e.id.replace(/^rel:/, ""));
                        onChanged();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not remove.");
                      }
                    }}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {node.kind !== "subject" && (
        <form
          className="flex flex-col gap-2 border-t border-line pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const t = byId.get(target);
            if (!t) return setError("Choose what to connect to.");
            try {
              await createRelationship(db, {
                source_type: node.kind as EntityType,
                source_id: node.entityId,
                target_type: t.kind as EntityType,
                target_id: t.entityId,
                relation_type: relType,
                custom_label: custom,
              });
              setTarget("");
              setTargetQuery("");
              setError(null);
              onChanged();
            } catch (err) {
              const m = err instanceof Error ? err.message : "Could not connect.";
              setError(/duplicate|unique/i.test(m) ? "These two items already have this relationship." : m);
            }
          }}
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Add relationship</p>
          <Select value={relType} onChange={(e) => setRelType(e.target.value as RelationType)} aria-label="Relationship">
            {(Object.keys(RELATION_LABELS) as RelationType[]).map((r) => (
              <option key={r} value={r}>{RELATION_LABELS[r]}</option>
            ))}
          </Select>
          {relType === "custom" && <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Label, e.g. contradicts" aria-label="Custom label" />}
          <TextInput value={targetQuery} onChange={(e) => setTargetQuery(e.target.value)} placeholder="Search items" aria-label="Search items to connect" />
          <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Connect to" size={Math.min(6, Math.max(2, candidates.length))}>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>{KIND[c.kind].label.replace(/s$/, "")}: {c.label}</option>
            ))}
          </Select>
          <InlineError message={error} />
          <Button type="submit" size="sm" disabled={!target}>Connect</Button>
        </form>
      )}
    </div>
  );
}
