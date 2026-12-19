"use client";

import "@xyflow/react/dist/style.css";
import "katex/dist/katex.min.css";

import {
  addEdge,
  Background,
  type Connection,
  ConnectionMode,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  MiniMap,
  type Node,
  NodeResizer,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Viewport,
} from "@xyflow/react";
import katex from "katex";
import { ArrowLeft, BookOpen, Copy, FileText, Frame, Languages, Maximize2, NotebookPen, Sigma, StickyNote, Trash2, Type } from "lucide-react";
import Link from "next/link";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { Button, LinkButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { useAsync, useDebouncedCallback } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { type CanvasNodeData, DEFAULT_SIZE, duplicate, type FlowNodeLike, flowToRows, rowsToFlow } from "@/lib/knowledge/canvas";
import { type Board, type CanvasColor, type CanvasNodeType, type EdgeDirection, loadBoard, renameBoard, saveBoard } from "@/lib/services/boards";
import { listDocuments } from "@/lib/services/documents";
import { listFormulas, listVocabulary } from "@/lib/services/knowledge";
import { noteTitles } from "@/lib/services/notes";

type CNode = Node<CanvasNodeData, CanvasNodeType>;
type CEdge = Edge<{ direction: EdgeDirection; label: string }>;

const COLORS: Record<CanvasColor, { bg: string; border: string; label: string }> = {
  default: { bg: "#FFFFFF", border: "#E5E7EB", label: "White" },
  blue: { bg: "#EFF4FF", border: "#93B4F5", label: "Blue" },
  green: { bg: "#EDF8F1", border: "#86CFA0", label: "Green" },
  yellow: { bg: "#FEF9E7", border: "#F2D675", label: "Yellow" },
  pink: { bg: "#FDF0F7", border: "#F0A6CC", label: "Pink" },
  purple: { bg: "#F4EFFE", border: "#C4B0F5", label: "Purple" },
  gray: { bg: "#F2F4F7", border: "#D0D5DD", label: "Gray" },
};

/** Titles of referenced items, looked up live so renames show up on boards. */
interface Lookup {
  notes: Map<string, string>;
  documents: Map<string, string>;
  formulas: Map<string, { title: string; latex: string }>;
  vocabulary: Map<string, { term: string; reading: string; meaning: string }>;
}
const LookupContext = createContext<Lookup | null>(null);

function useCanvasNodeText(id: string) {
  const { updateNodeData } = useReactFlow<CNode, CEdge>();
  return useCallback((text: string) => updateNodeData(id, { text }), [id, updateNodeData]);
}

function Shell({ id, data, selected, children, minW = 120, minH = 60 }: { id: string; data: CanvasNodeData; selected: boolean; children: React.ReactNode; minW?: number; minH?: number }) {
  const c = COLORS[data.color] ?? COLORS.default;
  return (
    <>
      <NodeResizer isVisible={selected} minWidth={minW} minHeight={minH} color="#2563EB" />
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
        <Handle key={p} id={p} type="source" position={p} className="!size-2.5 !border-2 !border-white !bg-blue" />
      ))}
      <div className="h-full w-full overflow-hidden rounded-[10px] border shadow-sm" style={{ background: c.bg, borderColor: selected ? "#2563EB" : c.border }} data-node-id={id}>
        {children}
      </div>
    </>
  );
}

const TextNode = memo(function TextNode({ id, data, selected }: NodeProps<CNode>) {
  const setText = useCanvasNodeText(id);
  return (
    <Shell id={id} data={data} selected={selected}>
      <textarea
        className="nodrag h-full w-full resize-none bg-transparent p-3 text-sm text-ink outline-none"
        value={data.text}
        placeholder="Type an idea…"
        onChange={(e) => setText(e.target.value)}
        aria-label="Text"
      />
    </Shell>
  );
});

function RefCard({ icon: Icon, title, subtitle, href, missing }: { icon: typeof FileText; title: string; subtitle?: string; href?: string; missing?: boolean }) {
  return (
    <div className="flex h-full flex-col gap-1 p-3">
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0 text-blue" aria-hidden />
        <p className={`line-clamp-3 text-sm font-medium ${missing ? "text-muted line-through" : "text-ink"}`}>{title}</p>
      </div>
      {subtitle && <p className="line-clamp-2 text-xs text-muted">{subtitle}</p>}
      {href && !missing && (
        <Link href={href} className="nodrag mt-auto self-start text-xs text-blue hover:underline">Open</Link>
      )}
      {missing && <p className="mt-auto text-xs text-muted">This item was deleted.</p>}
    </div>
  );
}

const NoteNode = memo(function NoteNode({ id, data, selected }: NodeProps<CNode>) {
  const lookup = useContext(LookupContext);
  const title = lookup?.notes.get(data.refId ?? "");
  return (
    <Shell id={id} data={data} selected={selected}>
      <RefCard icon={NotebookPen} title={title ?? data.text ?? "Note"} subtitle="Note" href={`/notes/${data.refId}`} missing={lookup ? !title : false} />
    </Shell>
  );
});

const DocumentNode = memo(function DocumentNode({ id, data, selected, type }: NodeProps<CNode>) {
  const lookup = useContext(LookupContext);
  const title = lookup?.documents.get(data.refId ?? "");
  const page = type === "page" ? data.refPage : null;
  return (
    <Shell id={id} data={data} selected={selected}>
      <RefCard
        icon={page ? FileText : BookOpen}
        title={title ?? data.text ?? "Document"}
        subtitle={page ? `Page ${page}` : "Document"}
        href={page ? `/reader/${data.refId}?page=${page}` : `/library/${data.refId}`}
        missing={lookup ? !title : false}
      />
    </Shell>
  );
});

const FormulaNode = memo(function FormulaNode({ id, data, selected }: NodeProps<CNode>) {
  const lookup = useContext(LookupContext);
  const f = lookup?.formulas.get(data.refId ?? "");
  const html = useMemo(() => (f ? katex.renderToString(f.latex, { throwOnError: false, displayMode: true }) : ""), [f]);
  return (
    <Shell id={id} data={data} selected={selected}>
      <div className="flex h-full flex-col p-3">
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <Sigma className="size-4 text-green" aria-hidden /> {f?.title ?? data.text ?? "Formula"}
        </div>
        {f ? <div className="overflow-hidden text-sm" dangerouslySetInnerHTML={{ __html: html }} /> : lookup && <p className="text-xs text-muted">This formula was deleted.</p>}
      </div>
    </Shell>
  );
});

const VocabularyNode = memo(function VocabularyNode({ id, data, selected }: NodeProps<CNode>) {
  const lookup = useContext(LookupContext);
  const v = lookup?.vocabulary.get(data.refId ?? "");
  return (
    <Shell id={id} data={data} selected={selected}>
      <div className="flex h-full flex-col gap-0.5 p-3">
        <div className="flex items-center gap-2"><Languages className="size-4 text-[#B45309]" aria-hidden /><span className="text-base font-medium">{v?.term ?? data.text}</span></div>
        {v?.reading && <p className="text-xs text-muted">{v.reading}</p>}
        {v?.meaning && <p className="line-clamp-2 text-sm">{v.meaning}</p>}
        {!v && lookup && <p className="text-xs text-muted">This entry was deleted.</p>}
      </div>
    </Shell>
  );
});

const GroupNode = memo(function GroupNode({ id, data, selected }: NodeProps<CNode>) {
  const setText = useCanvasNodeText(id);
  const c = COLORS[data.color] ?? COLORS.default;
  return (
    <>
      <NodeResizer isVisible={selected} minWidth={200} minHeight={140} color="#2563EB" />
      <div className="h-full w-full rounded-[14px] border-2 border-dashed" style={{ background: `${c.bg}aa`, borderColor: selected ? "#2563EB" : c.border }}>
        <input
          className="nodrag m-2 w-[calc(100%-1rem)] bg-transparent text-sm font-semibold text-navy outline-none"
          value={data.text}
          placeholder="Group name"
          onChange={(e) => setText(e.target.value)}
          aria-label="Group name"
        />
      </div>
    </>
  );
});

const nodeTypes = { text: TextNode, note: NoteNode, document: DocumentNode, page: DocumentNode, formula: FormulaNode, vocabulary: VocabularyNode, group: GroupNode };

function edgeVisual(e: CEdge): CEdge {
  const dir = e.data?.direction ?? "forward";
  const marker = { type: MarkerType.ArrowClosed, color: "#173253", width: 18, height: 18 };
  return {
    ...e,
    label: e.data?.label || undefined,
    markerEnd: dir === "forward" || dir === "both" ? marker : undefined,
    markerStart: dir === "backward" || dir === "both" ? marker : undefined,
    style: { stroke: "#173253", strokeWidth: 1.5 },
    labelStyle: { fontSize: 12, fill: "#172033" },
    labelBgStyle: { fill: "#FFFFFF" },
    labelBgPadding: [6, 3],
  };
}

export function CanvasEditor({ boardId }: { boardId: string }) {
  const db = useDb();
  const data = useAsync(async () => {
    if (!db) return null;
    const [board, notes, docs, formulas, vocab] = await Promise.all([loadBoard(db, boardId), noteTitles(db), listDocuments(db, { sort: "title" }), listFormulas(db), listVocabulary(db)]);
    return {
      board,
      lookup: {
        notes: new Map(notes.map((n) => [n.id, n.title])),
        documents: new Map(docs.map((d) => [d.id, d.title])),
        formulas: new Map(formulas.map((f) => [f.id, { title: f.title, latex: f.latex }])),
        vocabulary: new Map(vocab.map((v) => [v.id, { term: v.term, reading: v.reading, meaning: v.meaning }])),
      } satisfies Lookup,
      pickers: { notes, docs, formulas, vocab },
    };
  }, [db, boardId]);

  if (!db) return <CloudRequired feature="Canvas boards" />;
  if (data.status === "error") return <ErrorBlock message={data.error} onRetry={data.reload} />;
  if (data.status === "loading" && !data.data) return <LoadingBlock rows={3} />;
  if (!data.data?.board)
    return (
      <EmptyState icon={Frame} title="Board not found" description="It may have been deleted.">
        <LinkButton href="/knowledge/boards" size="sm">All boards</LinkButton>
      </EmptyState>
    );
  return (
    <LookupContext.Provider value={data.data.lookup}>
      <ReactFlowProvider>
        <Editor key={data.data.board.board.id} loaded={data.data.board} pickers={data.data.pickers} />
      </ReactFlowProvider>
    </LookupContext.Provider>
  );
}

type Pickers = {
  notes: { id: string; title: string }[];
  docs: { id: string; title: string; page_count: number | null }[];
  formulas: { id: string; title: string }[];
  vocab: { id: string; term: string }[];
};

function Editor({ loaded, pickers }: { loaded: NonNullable<Awaited<ReturnType<typeof loadBoard>>>; pickers: Pickers }) {
  const db = useDb()!;
  const flow = useReactFlow<CNode, CEdge>();
  const initial = useMemo(() => rowsToFlow(loaded.nodes, loaded.edges), [loaded]);
  const [nodes, setNodes, onNodesChange] = useNodesState<CNode>(initial.nodes as CNode[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CEdge>((initial.edges as CEdge[]).map(edgeVisual));
  const [board, setBoard] = useState<Board>(loaded.board);
  const [title, setTitle] = useState(loaded.board.title);
  const [status, setStatus] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [picker, setPicker] = useState<null | "note" | "document" | "page" | "formula" | "vocabulary">(null);
  const [edgeEdit, setEdgeEdit] = useState<CEdge | null>(null);
  const viewport = useRef<Viewport | null>(loaded.board.viewport);
  const first = useRef(true);
  const canvasRef = useRef<HTMLDivElement>(null);

  const persist = useCallback(async () => {
    setStatus("saving");
    try {
      const rows = flowToRows(board.id, flow.getNodes() as unknown as FlowNodeLike[], flow.getEdges() as never);
      await saveBoard(db, board.id, { ...rows, viewport: viewport.current });
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, [board.id, db, flow]);
  const save = useDebouncedCallback(persist, 1000);

  // Save after any change to nodes or edges (not on first render).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setStatus("unsaved");
    save.call();
  }, [nodes, edges, save]);

  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);

  function centerPosition() {
    const r = canvasRef.current?.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
    // Cascade new items so they don't land exactly on top of each other.
    const i = flow.getNodes().length % 6;
    return { x: p.x - 120 + (i % 3) * 250 - 250, y: p.y - 60 + Math.floor(i / 3) * 140 - 70 };
  }

  function addNode(type: CanvasNodeType, extra: Partial<CanvasNodeData> = {}) {
    const size = DEFAULT_SIZE[type];
    const node: CNode = {
      id: crypto.randomUUID(),
      type,
      position: centerPosition(),
      width: size.width,
      height: size.height,
      ...(type === "group" ? { style: { zIndex: -1 } } : {}),
      data: { text: "", color: type === "group" ? "gray" : "default", refType: null, refId: null, refPage: null, ...extra },
      selected: true,
    };
    setNodes((ns) => (type === "group" ? [node, ...ns.map((n) => ({ ...n, selected: false }))] : [...ns.map((n) => ({ ...n, selected: false })), node]));
  }

  const onConnect = useCallback(
    (c: Connection) => setEdges((es) => addEdge(edgeVisual({ ...c, id: crypto.randomUUID(), data: { direction: "forward", label: "" } } as CEdge), es)),
    [setEdges],
  );

  function setColor(color: CanvasColor) {
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, data: { ...n.data, color } } : n)));
  }

  function duplicateSelection() {
    const ids = new Set(selectedNodes.map((n) => n.id));
    if (!ids.size) return;
    const d = duplicate(nodes as unknown as FlowNodeLike[], edges as never, ids, () => crypto.randomUUID());
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...(d.nodes as CNode[]).map((n) => ({ ...n, selected: !n.parentId || !ids.has(n.parentId) }))].sort((a, b) => Number(Boolean(a.parentId)) - Number(Boolean(b.parentId))));
    setEdges((es) => [...es, ...(d.edges as CEdge[]).map(edgeVisual)]);
  }

  function deleteSelection() {
    void flow.deleteElements({ nodes: selectedNodes, edges: selectedEdges });
  }

  // Dropping a node inside a group makes it part of the group; dragging it out releases it.
  const onNodeDragStop = useCallback(
    (_: unknown, node: CNode) => {
      if (node.type === "group") return;
      const groups = flow.getIntersectingNodes(node).filter((n) => n.type === "group" && n.id !== node.id);
      const target = groups[groups.length - 1];
      const abs = flow.getInternalNode(node.id)?.internals.positionAbsolute ?? node.position;
      if (target && node.parentId !== target.id) {
        const gp = flow.getInternalNode(target.id)?.internals.positionAbsolute ?? target.position;
        setNodes((ns) => {
          const updated = ns.map((n) => (n.id === node.id ? { ...n, parentId: target.id, extent: "parent" as const, position: { x: abs.x - gp.x, y: abs.y - gp.y } } : n));
          return updated.sort((a, b) => Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)));
        });
      } else if (!target && node.parentId) {
        setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, parentId: undefined, extent: undefined, position: abs } : n)));
      }
    },
    [flow, setNodes],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/knowledge/boards" className="flex size-9 items-center justify-center rounded text-muted hover:bg-canvas" aria-label="All boards">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={async () => {
            if (title.trim() && title !== board.title) {
              try {
                await renameBoard(db, board.id, title);
                setBoard({ ...board, title: title.trim() });
              } catch {
                setTitle(board.title);
              }
            }
          }}
          aria-label="Board name"
          className="min-w-0 flex-1 bg-transparent text-xl font-semibold text-navy outline-none"
        />
        <span className="text-xs text-muted" role="status" aria-live="polite">
          {status === "saving" ? "Saving…" : status === "unsaved" ? "Unsaved changes" : status === "error" ? "Not saved, retrying on next change" : "All changes saved"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-[var(--radius-card)] border border-line bg-surface p-1.5" role="toolbar" aria-label="Canvas tools">
        <Tool label="Text" onClick={() => addNode("text")}><Type className="size-4" aria-hidden /></Tool>
        <Tool label="Note" onClick={() => setPicker("note")}><NotebookPen className="size-4" aria-hidden /></Tool>
        <Tool label="Document" onClick={() => setPicker("document")}><BookOpen className="size-4" aria-hidden /></Tool>
        <Tool label="Page" onClick={() => setPicker("page")}><FileText className="size-4" aria-hidden /></Tool>
        <Tool label="Formula" onClick={() => setPicker("formula")}><Sigma className="size-4" aria-hidden /></Tool>
        <Tool label="Vocabulary" onClick={() => setPicker("vocabulary")}><Languages className="size-4" aria-hidden /></Tool>
        <Tool label="Group" onClick={() => addNode("group", { text: "Group" })}><Frame className="size-4" aria-hidden /></Tool>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <div className="flex items-center gap-1" role="group" aria-label="Colour">
          {(Object.keys(COLORS) as CanvasColor[]).map((c) => (
            <button
              key={c}
              type="button"
              disabled={!selectedNodes.length}
              onClick={() => setColor(c)}
              className="size-6 rounded-full border disabled:opacity-30"
              style={{ background: COLORS[c].bg, borderColor: COLORS[c].border }}
              aria-label={`Colour: ${COLORS[c].label}`}
              title={COLORS[c].label}
            />
          ))}
        </div>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <Tool label="Duplicate" onClick={duplicateSelection} disabled={!selectedNodes.length}><Copy className="size-4" aria-hidden /></Tool>
        <Tool label="Edit arrow" onClick={() => setEdgeEdit(selectedEdges[0] ?? null)} disabled={selectedEdges.length !== 1}><StickyNote className="size-4" aria-hidden /></Tool>
        <Tool label="Delete selection" onClick={deleteSelection} disabled={!selectedNodes.length && !selectedEdges.length}><Trash2 className="size-4" aria-hidden /></Tool>
        <Tool label="Fit to screen" onClick={() => void flow.fitView({ padding: 0.2, duration: 300, maxZoom: 1.2 })}><Maximize2 className="size-4" aria-hidden /></Tool>
      </div>

      <div ref={canvasRef} className="h-[68vh] min-h-96 overflow-hidden rounded-[var(--radius-card)] border border-line bg-[#FAFBFC]">
        <ReactFlow<CNode, CEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStop={onNodeDragStop}
          onEdgeDoubleClick={(_, e) => setEdgeEdit(e)}
          onMoveEnd={(_, v) => {
            viewport.current = v;
            save.call();
          }}
          defaultViewport={loaded.board.viewport ?? { x: 40, y: 40, zoom: 1 }}
          fitView={!loaded.board.viewport && initial.nodes.length > 0}
          fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
          minZoom={0.1}
          maxZoom={3}
          deleteKeyCode={["Backspace", "Delete"]}
          multiSelectionKeyCode={["Meta", "Control", "Shift"]}
          proOptions={{ hideAttribution: true }}
          connectionRadius={30}
          connectionMode={ConnectionMode.Loose}
        >
          <Background gap={20} color="#E5E7EB" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable className="!hidden sm:!block" nodeColor={(n) => COLORS[(n.data as CanvasNodeData).color]?.border ?? "#E5E7EB"} />
          {nodes.length === 0 && (
            <Panel position="top-center">
              <p className="mt-16 rounded-[var(--radius-card)] border border-line bg-surface px-4 py-3 text-sm text-muted shadow-sm">
                Add text, notes, pages or formulas from the toolbar. Drag from a blue dot to draw an arrow. Arrows here are visual only.
              </p>
            </Panel>
          )}
        </ReactFlow>
      </div>

      <PickerDialog
        kind={picker}
        pickers={pickers}
        onClose={() => setPicker(null)}
        onPick={(kind, refId, text, page) => {
          setPicker(null);
          const refType = kind === "page" ? "document" : kind;
          addNode(kind, { refType: refType as CanvasNodeData["refType"], refId, text, refPage: page ?? null });
        }}
      />

      <Dialog open={Boolean(edgeEdit)} title="Arrow" onClose={() => setEdgeEdit(null)}>
        {edgeEdit && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const next = { direction: f.get("direction") as EdgeDirection, label: String(f.get("label") ?? "").slice(0, 200) };
              setEdges((es) => es.map((x) => (x.id === edgeEdit.id ? edgeVisual({ ...x, data: next }) : x)));
              setEdgeEdit(null);
            }}
          >
            <div>
              <Label htmlFor="edge-label" hint="optional">Label</Label>
              <TextInput id="edge-label" name="label" defaultValue={edgeEdit.data?.label ?? ""} autoFocus placeholder="e.g. leads to" />
            </div>
            <div>
              <Label htmlFor="edge-dir">Direction</Label>
              <Select id="edge-dir" name="direction" defaultValue={edgeEdit.data?.direction ?? "forward"}>
                <option value="forward">Arrow at the end</option>
                <option value="backward">Arrow at the start</option>
                <option value="both">Both ends</option>
                <option value="none">No arrows</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEdgeEdit(null)}>Cancel</Button>
              <Button type="submit">Apply</Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

function Tool({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex h-8 items-center gap-1.5 rounded px-2 text-xs text-ink hover:bg-canvas disabled:opacity-40"
    >
      {children}
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

function PickerDialog({
  kind,
  pickers,
  onClose,
  onPick,
}: {
  kind: null | "note" | "document" | "page" | "formula" | "vocabulary";
  pickers: Pickers;
  onClose: () => void;
  onPick: (kind: "note" | "document" | "page" | "formula" | "vocabulary", id: string, text: string, page?: number) => void;
}) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState("1");
  const items =
    kind === "note"
      ? pickers.notes.map((n) => ({ id: n.id, label: n.title }))
      : kind === "document" || kind === "page"
        ? pickers.docs.map((d) => ({ id: d.id, label: d.title }))
        : kind === "formula"
          ? pickers.formulas.map((f) => ({ id: f.id, label: f.title }))
          : kind === "vocabulary"
            ? pickers.vocab.map((v) => ({ id: v.id, label: v.term }))
            : [];
  const shown = items.filter((i) => i.label.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())).slice(0, 100);
  const titles = { note: "Add a note", document: "Add a document", page: "Add a document page", formula: "Add a formula", vocabulary: "Add vocabulary" };
  const empty = { note: "/notes/new", document: "/library", page: "/library", formula: "/knowledge/formulas", vocabulary: "/knowledge/vocabulary" };
  return (
    <Dialog open={Boolean(kind)} title={kind ? titles[kind] : ""} onClose={onClose}>
      {kind && (
        <div className="flex flex-col gap-3">
          {items.length === 0 ? (
            <p className="text-sm text-muted">
              Nothing to add yet. <Link className="text-blue hover:underline" href={empty[kind]}>Create one first</Link>.
            </p>
          ) : (
            <>
              <TextInput type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search" autoFocus />
              {kind === "page" && (
                <div>
                  <Label htmlFor="picker-page">Page</Label>
                  <TextInput id="picker-page" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} />
                </div>
              )}
              <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
                {shown.map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-canvas"
                      onClick={() => onPick(kind, i.id, i.label, kind === "page" ? Math.max(1, Number(page) || 1) : undefined)}
                    >
                      {i.label}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
