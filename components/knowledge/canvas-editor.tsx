"use client";

import "@xyflow/react/dist/style.css";
import "katex/dist/katex.min.css";

import {
  addEdge,
  Background,
  type Connection,
  ConnectionMode,
  Controls,
  type EdgeChangeset,
  MarkerType,
  MiniMap,
  type NodeChangeset,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Viewport,
} from "@xyflow/react";
import { BookOpen, BoxSelect, Check, FileText, Frame, Hand, ImagePlus, Languages, NotebookPen, Pencil, Plus, Redo2, Sigma, Type, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { BoardSwitcher } from "@/components/knowledge/canvas/board-switcher";
import { EdgeInspector, IconButton, NodeInspector } from "@/components/knowledge/canvas/inspector";
import { nodeTypes } from "@/components/knowledge/canvas/nodes";
import { PromoteDialog, type Promotion } from "@/components/knowledge/canvas/promote-dialog";
import { type PickerKind, SourcePicker } from "@/components/knowledge/canvas/source-picker";
import { CanvasContext, type CanvasContextValue, type CEdge, type CNode, COLORS } from "@/components/knowledge/canvas/types";
import { LAST_BOARD_KEY } from "@/components/knowledge/workspace";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useAsync, useDebouncedCallback } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { useMedia } from "@/lib/hooks/use-media";
import {
  type CanvasNodeData,
  DEFAULT_SIZE,
  diffBoard,
  duplicate,
  flowToRows,
  groupNodes,
  groupsFirst,
  hasChanges,
  promotable,
  removeNodes,
  rowsToFlow,
  settleIntoGroups,
  sidesBetween,
  snapshot,
} from "@/lib/knowledge/canvas";
import { type CanvasNodeRow, type CanvasNodeType, type EdgeDirection, loadBoard, saveBoardChanges } from "@/lib/services/boards";
import { emptyLookup, IMAGE_ACCEPT, loadSources, type SourceLookup, type SourceRefs, uploadImage } from "@/lib/services/canvas-sources";
import { noteTitles } from "@/lib/services/notes";

const INK = "#475467";
/** Leaves room for the board name above and the tools below. */
const FIT = { padding: { top: "64px", bottom: "72px", x: "24px" }, maxZoom: 1.2 } as const;
const noRefs = (): SourceRefs => ({ note: [], document: [], formula: [], vocabulary: [], image: [] });

function edgeVisual(e: CEdge): CEdge {
  const dir = e.data?.direction ?? "forward";
  const marker = { type: MarkerType.ArrowClosed, color: INK, width: 18, height: 18 };
  return {
    ...e,
    label: e.data?.label || undefined,
    markerEnd: dir === "forward" || dir === "both" ? marker : undefined,
    markerStart: dir === "backward" || dir === "both" ? marker : undefined,
    interactionWidth: 28,
    labelStyle: { fontSize: 12, fill: "#172033" },
    labelBgStyle: { fill: "#FFFFFF" },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 4,
  };
}

function refsOf(nodes: readonly Pick<CanvasNodeRow, "ref_type" | "ref_id" | "style">[]): SourceRefs {
  const ids = (type: CanvasNodeRow["ref_type"]) => [...new Set(nodes.filter((n) => n.ref_type === type && n.ref_id).map((n) => n.ref_id!))];
  const images = nodes.map((n) => n.style?.image).filter((p): p is string => typeof p === "string");
  return { note: ids("note"), document: ids("document"), formula: ids("formula"), vocabulary: ids("vocabulary"), image: [...new Set(images)] };
}

const mergeSources = (a: SourceLookup, b: SourceLookup): SourceLookup => ({
  note: { ...a.note, ...b.note },
  document: { ...a.document, ...b.document },
  formula: { ...a.formula, ...b.formula },
  vocabulary: { ...a.vocabulary, ...b.vocabulary },
  image: { ...a.image, ...b.image },
});

const held = new WeakMap<CNode, CNode>();
/** Remembers its result, so a card that didn't change isn't drawn again. */
function heldUnlessSelected(node: CNode): CNode {
  if (node.selected) return node;
  let copy = held.get(node);
  if (!copy) held.set(node, (copy = { ...node, draggable: false }));
  return copy;
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadBoard>>> & { sources: SourceLookup; titles: { id: string; title: string }[]; startedAt: number };

export function CanvasEditor({ boardId }: { boardId: string }) {
  const db = useDb();
  const [lastBoard, setLastBoard] = useLocalValue(LAST_BOARD_KEY);
  const data = useAsync(async (): Promise<Loaded | null> => {
    if (!db) return null;
    const startedAt = performance.now();
    const [board, titles] = await Promise.all([loadBoard(db, boardId), noteTitles(db)]);
    if (!board) return null;
    return { ...board, titles, sources: await loadSources(db, refsOf(board.nodes)), startedAt };
  }, [db, boardId]);

  const found = data.data?.board.id;
  useEffect(() => {
    if (found) setLastBoard(found);
    else if (data.status === "ready" && lastBoard === boardId) setLastBoard(null);
  }, [found, data.status, lastBoard, boardId, setLastBoard]);

  if (!db) return <div className="p-6"><CloudRequired feature="Canvas boards" /></div>;
  if (data.status === "error" && !data.data) return <div className="p-6"><ErrorBlock message={data.error} onRetry={data.reload} /></div>;
  if (data.status === "loading" && !data.data) return <div className="p-6"><LoadingBlock rows={3} /></div>;
  if (!data.data)
    return (
      <div className="p-6">
        <EmptyState icon={Frame} title="Board not found" description="It may have been deleted.">
          <LinkButton href="/knowledge/boards" size="sm">All boards</LinkButton>
        </EmptyState>
      </div>
    );
  return (
    <ReactFlowProvider key={data.data.board.id}>
      <Editor loaded={data.data} reload={data.reload} />
    </ReactFlowProvider>
  );
}

type SaveStatus = "saved" | "saving" | "unsaved" | "error";
const RETRY_MS = 8000;
const HISTORY = 60;

interface Moment {
  nodes: CNode[];
  edges: CEdge[];
}

const ADD: { kind: PickerKind; label: string; icon: typeof FileText }[] = [
  { kind: "note", label: "Note", icon: NotebookPen },
  { kind: "document", label: "Textbook", icon: BookOpen },
  { kind: "page", label: "PDF page", icon: FileText },
  { kind: "formula", label: "Formula", icon: Sigma },
  { kind: "vocabulary", label: "Vocabulary", icon: Languages },
];

function Editor({ loaded, reload }: { loaded: Loaded; reload: () => Promise<void> }) {
  const db = useDb()!;
  const router = useRouter();
  const flow = useReactFlow<CNode, CEdge>();
  const phone = useMedia("(max-width: 639px)");
  const touchScreen = useMedia("(pointer: coarse)");

  const initial = useMemo(() => {
    const f = rowsToFlow(loaded.nodes, loaded.edges);
    return { nodes: f.nodes as CNode[], edges: (f.edges as CEdge[]).map(edgeVisual) };
  }, [loaded]);
  const [nodes, setNodes, onNodesChange] = useNodesState<CNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CEdge>(initial.edges);
  const [added, setAdded] = useState<SourceLookup>(emptyLookup);
  const sources = useMemo(() => mergeSources(added, loaded.sources), [added, loaded.sources]);

  const [title, setTitle] = useState(loaded.board.title);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  // Phones start in viewing mode, so scrolling around can't move cards by accident.
  const [editMode, setEditMode] = useState<boolean | null>(null);
  const editable = editMode ?? !phone;
  const [selecting, setSelecting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerKind | null>(null);
  const [promotion, setPromotion] = useState<Promotion | null>(null);
  const [promoted, setPromoted] = useState(0);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const past = useRef<{ undo: Moment[]; redo: Moment[] }>({ undo: [], redo: [] });
  const stage = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The newest state, readable from timers and event handlers.
  const latest = useRef<Moment>({ nodes, edges });
  useLayoutEffect(() => {
    latest.current = { nodes, edges };
  }, [nodes, edges]);

  // On touch screens only selected cards move. Swiping or pinching on any other
  // card moves the view, as it does on empty space.
  const shownNodes = useMemo(() => (touchScreen ? nodes.map(heldUnlessSelected) : nodes), [touchScreen, nodes]);

  // --- Saving ---------------------------------------------------------------

  const boardId = loaded.board.id;
  const [firstSnapshot] = useState(() => snapshot(flowToRows(boardId, initial.nodes, initial.edges)));
  const saved = useRef(firstSnapshot);
  const viewport = useRef<{ value: Viewport | null; dirty: boolean }>({ value: loaded.board.viewport, dirty: false });
  const edits = useRef({ count: 0, savedCount: 0, lastSavedAt: 0 });
  const queue = useRef<Promise<void>>(Promise.resolve());

  const saveNow = useCallback(async () => {
    const count = edits.current.count;
    const rows = flowToRows(boardId, latest.current.nodes, latest.current.edges);
    const changes = diffBoard(saved.current, rows);
    const moved = viewport.current.dirty ? viewport.current.value : null;
    if (hasChanges(changes) || moved) {
      setStatus("saving");
      viewport.current.dirty = false;
      try {
        await saveBoardChanges(db, boardId, changes, moved ?? undefined);
      } catch (e) {
        if (moved) viewport.current.dirty = true;
        setProblem(e instanceof Error ? e.message : "The board could not be saved.");
        setStatus("error");
        return;
      }
      saved.current = snapshot(rows);
      edits.current.lastSavedAt = performance.now();
    }
    edits.current.savedCount = count;
    setProblem(null);
    setStatus(edits.current.count === count ? "saved" : "unsaved");
  }, [boardId, db]);

  // One save at a time: an older save can never finish after a newer one.
  const enqueueSave = useCallback(() => {
    queue.current = queue.current.then(saveNow);
  }, [saveNow]);
  const { call: saveSoon, flush } = useDebouncedCallback(enqueueSave, 900);
  const saveAndWait = useCallback(async () => {
    flush();
    await queue.current;
  }, [flush]);

  const touch = useCallback(() => {
    edits.current.count++;
    setStatus((s) => (s === "error" ? s : "unsaved"));
    saveSoon();
  }, [saveSoon]);

  useEffect(() => {
    if (status !== "error") return;
    const timer = setTimeout(enqueueSave, RETRY_MS);
    window.addEventListener("online", enqueueSave);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", enqueueSave);
    };
  }, [status, enqueueSave]);

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flush();
    const onLeave = (e: BeforeUnloadEvent) => {
      if (edits.current.count === edits.current.savedCount) return;
      flush();
      e.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [flush]);

  // Returning to a board reads it again. Take the stored version only when
  // nothing here is waiting to be saved and it was read after our last save.
  const applied = useRef(loaded);
  useEffect(() => {
    if (applied.current === loaded) return;
    applied.current = loaded;
    const { count, savedCount, lastSavedAt } = edits.current;
    if (count !== savedCount || loaded.startedAt < lastSavedAt) return;
    saved.current = snapshot(flowToRows(boardId, initial.nodes, initial.edges));
    past.current = { undo: [], redo: [] };
    setHistory({ undo: 0, redo: 0 });
    setNodes(initial.nodes);
    setEdges(initial.edges);
    setTitle(loaded.board.title);
  }, [loaded, initial, boardId, setNodes, setEdges]);

  // --- Undo -----------------------------------------------------------------

  const syncHistory = useCallback(() => setHistory({ undo: past.current.undo.length, redo: past.current.redo.length }), []);
  const checkpoint = useCallback(() => {
    const { undo } = past.current;
    const top = undo[undo.length - 1];
    if (top && top.nodes === latest.current.nodes && top.edges === latest.current.edges) return;
    past.current = { undo: [...undo.slice(1 - HISTORY), latest.current], redo: [] };
    syncHistory();
  }, [syncHistory]);

  const step = useCallback(
    (from: "undo" | "redo") => {
      const moment = past.current[from].pop();
      if (!moment) return;
      past.current[from === "undo" ? "redo" : "undo"].push(latest.current);
      setEditingId(null);
      setNodes(moment.nodes);
      setEdges(moment.edges);
      syncHistory();
      touch();
    },
    [setNodes, setEdges, syncHistory, touch],
  );

  // --- Editing --------------------------------------------------------------

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<CNode>) => {
      onNodesChange(changes);
      // Selecting and measuring are not edits.
      if (changes.toArray().some((c) => c.type !== "select" && (c.type !== "dimensions" || c.resizing !== undefined))) touch();
    },
    [onNodesChange, touch],
  );
  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<CEdge>) => {
      onEdgesChange(changes);
      if (changes.toArray().some((c) => c.type !== "select")) touch();
    },
    [onEdgesChange, touch],
  );

  const setText = useCallback(
    (id: string, text: string) => {
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, text } } : n)));
      touch();
    },
    [setNodes, touch],
  );
  const startEditing = useCallback(
    (id: string) => {
      checkpoint();
      setEditingId(id);
    },
    [checkpoint],
  );
  const stopEditing = useCallback(() => setEditingId(null), []);

  const context = useMemo<CanvasContextValue>(
    () => ({ sources, titles: loaded.titles, editable, editingId, startEditing, stopEditing, setText, checkpoint }),
    [sources, loaded.titles, editable, editingId, startEditing, stopEditing, setText, checkpoint],
  );

  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);
  const selectedIds = () => new Set(latest.current.nodes.filter((n) => n.selected).map((n) => n.id));

  function centerOfView() {
    const r = stage.current?.getBoundingClientRect();
    const at = flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
    const rects = latest.current.nodes.filter((n) => n.type !== "group").map((n) => flow.getInternalNode(n.id)).filter((n) => n !== undefined);
    const taken = (p: { x: number; y: number }) =>
      rects.some(({ internals: { positionAbsolute: o }, width = 0, height = 0 }) => Math.abs(o.x + width / 2 - p.x) < 30 && Math.abs(o.y + height / 2 - p.y) < 30);
    // Step aside when something already sits there, so new cards don't stack up.
    while (taken(at)) {
      at.x += 32;
      at.y += 32;
    }
    return at;
  }

  function addNode(type: CanvasNodeType, data: Partial<CanvasNodeData> = {}, at = centerOfView(), size = DEFAULT_SIZE[type]): string {
    checkpoint();
    const id = crypto.randomUUID();
    const node: CNode = {
      id,
      type,
      position: { x: at.x - size.width / 2, y: at.y - size.height / 2 },
      width: size.width,
      height: size.height,
      ...(type === "group" ? { style: { zIndex: -1 } } : {}),
      data: { text: "", color: type === "group" ? "gray" : "default", refType: null, refId: null, refPage: null, style: {}, ...data },
      selected: true,
    };
    setNodes((ns) => settleIntoGroups(groupsFirst([...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), node]), new Set([id])));
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)));
    touch();
    return id;
  }

  const addText = (at?: { x: number; y: number }) => setEditingId(addNode("text", {}, at));

  async function addImage(file: File | undefined, at?: { x: number; y: number }) {
    if (!file) return;
    setProblem(null);
    try {
      const bitmap = await createImageBitmap(file).catch(() => null);
      const path = await uploadImage(db, file);
      const found = await loadSources(db, { ...noRefs(), image: [path] });
      setAdded((a) => mergeSources(a, found));
      const scale = bitmap ? Math.min(1, 360 / Math.max(bitmap.width, bitmap.height)) : 1;
      const size = bitmap ? { width: Math.max(60, Math.round(bitmap.width * scale)), height: Math.max(60, Math.round(bitmap.height * scale)) } : DEFAULT_SIZE.image;
      addNode("image", { text: file.name.slice(0, 200), style: { image: path } }, at, size);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The image could not be added.");
    }
  }

  const connect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      checkpoint();
      setEdges((es) => addEdge(edgeVisual({ ...c, id: crypto.randomUUID(), data: { direction: "forward", label: "" } }), es));
      touch();
    },
    [checkpoint, setEdges, touch],
  );

  function connectSelection() {
    const [a, b] = selectedNodes;
    const sides = sidesBetween(nodes, a.id, b.id);
    connect({ source: a.id, target: b.id, sourceHandle: sides.source, targetHandle: sides.target });
  }

  function change(update: (nodes: CNode[]) => CNode[]) {
    checkpoint();
    setNodes(update);
    touch();
  }

  function patchEdge(id: string, patch: { label?: string; direction?: EdgeDirection }) {
    setEdges((es) => es.map((e) => (e.id === id ? edgeVisual({ ...e, data: { direction: "forward", label: "", ...e.data, ...patch } }) : e)));
    touch();
  }

  function duplicateSelection() {
    const ids = selectedIds();
    if (!ids.size) return;
    const copy = duplicate(latest.current.nodes, latest.current.edges, ids, () => crypto.randomUUID());
    change((ns) => groupsFirst([...ns.map((n) => ({ ...n, selected: false })), ...(copy.nodes as CNode[]).map((n) => ({ ...n, selected: true }))]));
    setEdges((es) => [...es, ...(copy.edges as CEdge[]).map((e) => edgeVisual({ ...e, selected: false }))]);
  }

  function deleteSelection() {
    const ids = selectedIds();
    const gone = new Set(latest.current.edges.filter((e) => e.selected || ids.has(e.source) || ids.has(e.target)).map((e) => e.id));
    if (!ids.size && !gone.size) return;
    change((ns) => removeNodes(ns, ids));
    setEdges((es) => es.filter((e) => !gone.has(e.id)));
  }

  // Listens on the window because focus falls back to the page when a focused
  // toolbar button goes away, and the shortcuts must still work then.
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t !== document.body && !stage.current?.contains(t)) return;
    if (!editable || t.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if (key === "delete" || key === "backspace") run(deleteSelection);
    else if (mod && key === "z") run(() => step(e.shiftKey ? "redo" : "undo"));
    else if (mod && key === "y") run(() => step("redo"));
    else if (mod && key === "d") run(duplicateSelection);
    else if (mod && key === "a") run(() => setNodes((ns) => ns.map((n) => ({ ...n, selected: true }))));
    else if (key === "enter" && selectedNodes.length === 1 && selectedNodes[0].type === "text" && !t.closest("button, a")) run(() => startEditing(selectedNodes[0].id));
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  function titleOf(n: CNode | undefined): string {
    const id = n?.data.refId ?? "";
    switch (n?.data.refType) {
      case "note":
        return sources.note[id]?.title ?? n.data.text;
      case "document":
        return sources.document[id]?.title ?? n.data.text;
      case "formula":
        return sources.formula[id]?.title ?? n.data.text;
      case "vocabulary":
        return sources.vocabulary[id]?.term ?? n.data.text;
      default:
        return n?.data.text ?? "";
    }
  }

  function openPromotion(e: CEdge) {
    const p = promotable(e, nodes);
    if (!p.ok) return;
    const a = nodes.find((n) => n.id === e.source);
    const b = nodes.find((n) => n.id === e.target);
    const [from, to] = e.data?.direction === "backward" ? [b, a] : [a, b];
    setPromotion({ source: p.source, target: p.target, sourceTitle: titleOf(from), targetTitle: titleOf(to), label: e.data?.label ?? "", involvesPage: a?.type === "page" || b?.type === "page" });
  }

  const edge = selectedEdges.length === 1 && !selectedNodes.length ? selectedEdges[0] : null;

  return (
    <CanvasContext.Provider value={context}>
      <div
        ref={stage}
        className={`canvas-stage absolute inset-0 ${editable ? "" : "canvas-viewing"}`}
        onDoubleClick={(e) => {
          if (editable && (e.target as HTMLElement).classList.contains("react-flow__pane")) addText(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }}
        onDragOver={(e) => {
          if (editable && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!editable || !e.dataTransfer.files.length) return;
          e.preventDefault();
          void addImage(e.dataTransfer.files[0], flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }}
      >
        <ReactFlow<CNode, CEdge>
          nodes={shownNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          forceColorMode="light"
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={connect}
          onNodeDragStart={checkpoint}
          onSelectionDragStart={checkpoint}
          onNodeDragStop={(_, __, moved) => setNodes((ns) => settleIntoGroups(ns, new Set(moved.map((n) => n.id))))}
          onSelectionDragStop={(_, moved) => setNodes((ns) => settleIntoGroups(ns, new Set(moved.map((n) => n.id))))}
          onMoveEnd={(event, v) => {
            // Only moves made by hand, and not a phone's narrow view of a desktop board.
            if (!event || phone) return;
            viewport.current = { value: v, dirty: true };
            saveSoon();
          }}
          defaultViewport={loaded.board.viewport ?? { x: 40, y: 40, zoom: 1 }}
          fitView={initial.nodes.length > 0 && (phone || !loaded.board.viewport)}
          fitViewOptions={FIT}
          minZoom={0.1}
          maxZoom={3}
          nodesDraggable={editable}
          nodesConnectable={editable}
          elementsSelectable
          panOnDrag={selecting ? [1, 2] : true}
          selectionOnDrag={selecting}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={["Meta", "Control", "Shift"]}
          deleteKeyCode={null}
          zoomOnDoubleClick={false}
          onlyRenderVisibleElements={nodes.length > 150}
          connectionRadius={36}
          connectionMode={ConnectionMode.Loose}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} size={1.5} color="#D0D5DD" />
          <Controls showInteractive={false} position="bottom-left" className={phone && editable ? "!mb-20" : ""} fitViewOptions={{ ...FIT, duration: 300 }} />
          {nodes.length > 0 && <MiniMap pannable zoomable className="!hidden xl:!block" nodeColor={(n) => COLORS[(n.data as CanvasNodeData).color]?.border ?? "#D0D5DD"} />}

          <Panel position="top-left" className="!m-2 flex max-w-[calc(100vw-1rem)] items-center gap-2">
            <BoardSwitcher board={{ id: boardId, title }} onRenamed={setTitle} onOpen={(id) => router.push(id ? `/knowledge/boards/${id}` : "/knowledge/boards")} beforeCopy={saveAndWait} />
            <SaveState status={status} />
            {phone && (
              <button
                type="button"
                onClick={() => setEditMode(!editable)}
                className="flex h-11 items-center gap-1.5 rounded-[var(--radius-card)] border border-line bg-surface px-3 text-sm text-ink shadow-[var(--shadow-card)]"
              >
                {editable ? <Check className="size-4" aria-hidden /> : <Pencil className="size-4" aria-hidden />} {editable ? "Done" : "Edit"}
              </button>
            )}
          </Panel>

          {problem && (
            <Panel position="top-center" className="!mt-32 w-[min(28rem,calc(100vw-1rem))]">
              <ErrorBlock message={status === "error" ? `Not saved yet. ${problem}` : problem} onRetry={status === "error" ? enqueueSave : undefined} />
            </Panel>
          )}

          {(selectedNodes.length > 0 || edge) && (
            <Panel position="top-center" className="!mt-14 w-max max-w-[calc(100vw-1rem)]">
              {edge ? (
                <EdgeInspector
                  key={edge.id}
                  edge={edge}
                  nodes={nodes}
                  editable={editable}
                  revision={promoted}
                  onCheckpoint={checkpoint}
                  onChange={(patch) => patchEdge(edge.id, patch)}
                  onPromote={() => openPromotion(edge)}
                  onDelete={deleteSelection}
                />
              ) : (
                <NodeInspector
                  nodes={selectedNodes}
                  editable={editable}
                  onEdit={startEditing}
                  onColor={(color) => change((ns) => ns.map((n) => (n.selected ? { ...n, data: { ...n.data, color } } : n)))}
                  onPage={(id, refPage) => change((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, refPage } } : n)))}
                  onGroup={() => {
                    const id = crypto.randomUUID();
                    const ids = selectedIds();
                    change((ns) => groupNodes(ns, ids, id).map((n) => ({ ...n, selected: n.id === id })));
                  }}
                  onConnect={connectSelection}
                  onDuplicate={duplicateSelection}
                  onDelete={deleteSelection}
                />
              )}
            </Panel>
          )}

          {editable && (
            <Panel position="bottom-center" className="!mb-3">
              <div className="flex items-center gap-0.5 rounded-[var(--radius-card)] border border-line bg-surface p-1 shadow-[var(--shadow-pop)]" role="toolbar" aria-label="Canvas tools">
                <IconButton label="Move around" pressed={!selecting} onClick={() => setSelecting(false)}><Hand className="size-4" aria-hidden /></IconButton>
                <IconButton label="Select an area" pressed={selecting} onClick={() => setSelecting(true)}><BoxSelect className="size-4" aria-hidden /></IconButton>
                <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                <IconButton label="Add text card" onClick={() => addText()}><Type className="size-4" aria-hidden /></IconButton>
                <Menu
                  label="Add from your knowledge"
                  side="top"
                  className="w-48"
                  trigger={<><Plus className="size-4" aria-hidden /> Add</>}
                  triggerClassName="flex h-8 items-center gap-1 rounded-[var(--radius-control)] bg-navy px-3 text-sm font-medium text-white hover:bg-navy-soft pointer-coarse:h-11"
                >
                  {(close) => (
                    <>
                      {ADD.map(({ kind, label, icon: Icon }) => (
                        <MenuItem key={kind} icon={<Icon className="size-4 text-muted" aria-hidden />} onClick={() => { close(); setPicker(kind); }}>{label}</MenuItem>
                      ))}
                      <MenuItem icon={<ImagePlus className="size-4 text-muted" aria-hidden />} onClick={() => { close(); fileInput.current?.click(); }}>Image</MenuItem>
                    </>
                  )}
                </Menu>
                <IconButton label="Add group" onClick={() => void addNode("group", { text: "Group" })}><Frame className="size-4" aria-hidden /></IconButton>
                <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                <IconButton label="Undo" disabled={!history.undo} onClick={() => step("undo")}><Undo2 className="size-4" aria-hidden /></IconButton>
                <IconButton label="Redo" disabled={!history.redo} onClick={() => step("redo")}><Redo2 className="size-4" aria-hidden /></IconButton>
              </div>
            </Panel>
          )}

          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <p className="max-w-sm text-center text-sm text-muted">
                {editable ? "Double-click anywhere to write, or use Add to place a note, textbook page or formula. Drag from the edge of a card to connect it." : "This board is empty. Choose Edit to add to it."}
              </p>
            </div>
          )}
        </ReactFlow>

        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_ACCEPT}
          hidden
          onChange={(e) => {
            void addImage(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      <SourcePicker
        kind={picker}
        onClose={() => setPicker(null)}
        onPick={async (kind, option, page) => {
          setPicker(null);
          const refType = kind === "page" ? "document" : kind;
          try {
            const found = await loadSources(db, { ...noRefs(), [refType]: [option.id] });
            setAdded((a) => mergeSources(a, found));
          } catch {
            void reload();
          }
          addNode(kind, { refType, refId: option.id, refPage: page, text: option.label });
        }}
      />
      <PromoteDialog promotion={promotion} onClose={() => setPromotion(null)} onSaved={() => setPromoted((n) => n + 1)} />
    </CanvasContext.Provider>
  );
}

function SaveState({ status }: { status: SaveStatus }) {
  const text = { saved: "Saved", saving: "Saving…", unsaved: "Saving soon…", error: "Not saved" }[status];
  return (
    <span role="status" aria-live="polite" className={`rounded-full bg-surface/90 px-2 py-0.5 text-xs ${status === "error" ? "text-danger" : "text-muted"}`}>
      {text}
    </span>
  );
}
