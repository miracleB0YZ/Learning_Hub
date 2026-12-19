"use client";

import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import type { Graph, GraphEdge, GraphNode } from "@/lib/knowledge/graph";
import { createLayout, type Layout, type LayoutNode, settle } from "@/lib/knowledge/graph-layout";
import { EDGE, KIND, traceShape } from "./kinds";

export interface GraphCanvasHandle {
  fit: () => void;
  zoom: (factor: number) => void;
  center: (id: string) => void;
}

interface Props {
  graph: Graph & { degree: Map<string, number> };
  selectedId: string | null;
  selectedEdgeId: string | null;
  /** Ids that match the search, or null when nothing is being searched for. */
  matches: ReadonlySet<string> | null;
  onSelect: (id: string | null) => void;
  onSelectEdge: (id: string) => void;
  onOpen: (node: GraphNode) => void;
  label: string;
  ref?: Ref<GraphCanvasHandle>;
}

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 4;
const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
const FONT = "Inter, system-ui, 'Noto Sans Thai', sans-serif";

/** Kept while the page is hidden, so coming back shows the same picture. */
interface Memory {
  positions: Map<string, { x: number; y: number }>;
  view: { x: number; y: number; k: number } | null;
  shown: string;
}

interface DrawEdge {
  edge: GraphEdge;
  a: LayoutNode;
  b: LayoutNode;
}

/**
 * Draws the graph on one <canvas> outside React: moving, zooming and hovering
 * repaint pixels instead of re-rendering elements, so thousands of items stay
 * smooth. React only hands over new data and receives selections.
 */
class Renderer {
  private ctx: CanvasRenderingContext2D;
  private layout: Layout = createLayout([], []);
  private nodes = new Map<string, GraphNode>();
  private edges: DrawEdge[] = [];
  private neighbours = new Map<string, Set<string>>();
  private view: { x: number; y: number; k: number };
  private size = { w: 0, h: 0 };
  private frame = 0;
  private hover: string | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: { kind: "pan" | "node" | "pinch"; moved: boolean; node?: LayoutNode; startX: number; startY: number; distance: number } | null = null;
  private lastTap = { id: "", at: 0 };
  private fitted: boolean;
  private lastFrame = 0;
  private still: boolean;
  private cleanup: () => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private props: { current: Props },
    private memory: Memory,
  ) {
    this.view = memory.view ?? { x: 0, y: 0, k: 1 };
    this.fitted = memory.view !== null;
    this.ctx = canvas.getContext("2d")!;
    this.still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const resize = new ResizeObserver(() => this.resize());
    resize.observe(canvas);
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn, options);
      return () => canvas.removeEventListener(type, fn, options);
    };
    const off = [
      on("pointerdown", (e) => this.down(e)),
      on("pointermove", (e) => this.move(e)),
      on("pointerup", (e) => this.up(e)),
      on("pointercancel", (e) => this.up(e, true)),
      on("pointerleave", () => this.setHover(null)),
      on("wheel", (e) => this.wheel(e), { passive: false }),
    ];
    this.cleanup = () => {
      resize.disconnect();
      off.forEach((fn) => fn());
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    };
  }

  destroy() {
    this.remember();
    this.memory.view = this.view;
    this.cleanup();
  }

  setGraph(graph: Props["graph"]) {
    this.remember();
    const known = this.memory.positions;
    const fresh = graph.nodes.filter((n) => !known.has(n.id)).length;
    this.nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    this.layout = createLayout(graph.nodes, graph.edges, graph.degree, known);
    this.edges = [];
    this.neighbours = new Map(graph.nodes.map((n) => [n.id, new Set<string>()]));
    for (const edge of graph.edges) {
      const a = this.layout.byId.get(edge.source);
      const b = this.layout.byId.get(edge.target);
      if (!a || !b) continue;
      this.edges.push({ edge, a, b });
      this.neighbours.get(a.id)!.add(b.id);
      this.neighbours.get(b.id)!.add(a.id);
    }
    if (this.hover && !this.nodes.has(this.hover)) this.hover = null;
    // A mostly new picture is arranged before it is shown; a small change eases in.
    if (this.still) settle(this.layout, 300, 1500);
    else if (fresh > graph.nodes.length / 2) settle(this.layout, 220, 180);
    else this.layout.sim.alpha(fresh ? 0.4 : 0.15);
    // Fit again only when different items are shown, not when a connection is added.
    const shown = graph.nodes.map((n) => n.id).join();
    if (shown !== this.memory.shown) this.fitted = false;
    this.memory.shown = shown;
    this.paint();
  }

  private remember() {
    for (const n of this.layout.nodes) this.memory.positions.set(n.id, { x: n.x, y: n.y });
  }

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.size = { w, h };
    this.draw();
    this.paint();
  }

  /** Asks for a repaint on the next frame, and keeps going while the layout is moving. */
  paint() {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      // Slow devices take several layout steps a frame, so settling takes the same time everywhere.
      const steps = Math.min(8, Math.max(1, Math.round((now - this.lastFrame) / 16)));
      this.lastFrame = now;
      const { sim } = this.layout;
      const moving = !this.still && sim.alpha() > sim.alphaMin();
      if (moving) settle(this.layout, steps, 12);
      // Keep everything in view until the layout rests or the user moves the view.
      if (!this.fitted && this.size.w && this.nodes.size) {
        this.fit();
        this.fitted = !moving;
      }
      this.draw();
      if (moving) this.paint();
    });
  }

  fit() {
    const list = this.layout.nodes;
    if (!list.length || !this.size.w) return;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const n of list) {
      x0 = Math.min(x0, n.x - n.r);
      y0 = Math.min(y0, n.y - n.r);
      x1 = Math.max(x1, n.x + n.r);
      y1 = Math.max(y1, n.y + n.r);
    }
    // Room for names, which reach past their items.
    const pad = Math.min(110, this.size.w * 0.14);
    const k = Math.min(1.6, clampZoom(Math.min((this.size.w - pad * 2) / Math.max(1, x1 - x0), (this.size.h - pad * 2) / Math.max(1, y1 - y0))));
    this.view = { k, x: this.size.w / 2 - ((x0 + x1) / 2) * k, y: this.size.h / 2 - ((y0 + y1) / 2) * k };
    this.paint();
  }

  zoomAt(factor: number, x = this.size.w / 2, y = this.size.h / 2) {
    const k = clampZoom(this.view.k * factor);
    const f = k / this.view.k;
    this.view = { k, x: x - (x - this.view.x) * f, y: y - (y - this.view.y) * f };
    this.fitted = true;
    this.paint();
  }

  center(id: string) {
    const n = this.layout.byId.get(id);
    if (!n) return;
    const k = Math.max(this.view.k, 1.1);
    this.view = { k, x: this.size.w / 2 - n.x * k, y: this.size.h / 2 - n.y * k };
    this.fitted = true;
    this.paint();
  }

  // --- Pointer input ----------------------------------------------------------

  private at(e: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private toWorld(p: { x: number; y: number }) {
    return { x: (p.x - this.view.x) / this.view.k, y: (p.y - this.view.y) / this.view.k };
  }

  private nodeAt(p: { x: number; y: number }, touch: boolean): LayoutNode | null {
    const w = this.toWorld(p);
    const slack = (touch ? 14 : 5) / this.view.k;
    let best: LayoutNode | null = null;
    let bestD = Infinity;
    for (const n of this.layout.nodes) {
      const d = Math.hypot(n.x - w.x, n.y - w.y) - n.r;
      if (d < slack && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  }

  private edgeAt(p: { x: number; y: number }, touch: boolean): GraphEdge | null {
    const w = this.toWorld(p);
    let best: GraphEdge | null = null;
    let bestD = (touch ? 14 : 6) / this.view.k;
    for (const { edge, a, b } of this.edges) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((w.x - a.x) * dx + (w.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a.x + dx * t - w.x, a.y + dy * t - w.y);
      if (d < bestD) {
        best = edge;
        bestD = d;
      }
    }
    return best;
  }

  private setHover(id: string | null) {
    if (id === this.hover) return;
    this.hover = id;
    this.canvas.style.cursor = id ? "pointer" : "grab";
    this.paint();
  }

  private spread() {
    const [a, b] = [...this.pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private down(e: PointerEvent) {
    if (e.button !== 0) return;
    const p = this.at(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      this.release();
      const s = this.spread();
      this.gesture = { kind: "pinch", moved: true, startX: s.x, startY: s.y, distance: s.distance };
      return;
    }
    if (this.pointers.size > 2) return;
    const node = this.nodeAt(p, e.pointerType === "touch");
    // On touch screens a drag always moves the view; nodes are only tapped.
    const drag = node && e.pointerType !== "touch";
    this.gesture = { kind: drag ? "node" : "pan", moved: false, node: node ?? undefined, startX: p.x, startY: p.y, distance: 0 };
  }

  private move(e: PointerEvent) {
    const p = this.at(e);
    const last = this.pointers.get(e.pointerId);
    if (!last || !this.gesture) {
      if (e.pointerType !== "touch") this.setHover(this.nodeAt(p, false)?.id ?? null);
      return;
    }
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;
    if (g.kind === "pinch") {
      if (this.pointers.size < 2) return;
      const s = this.spread();
      this.view.x += s.x - g.startX;
      this.view.y += s.y - g.startY;
      this.zoomAt(s.distance / g.distance, s.x, s.y);
      Object.assign(g, { distance: s.distance, startX: s.x, startY: s.y });
      return;
    }
    if (!g.moved && Math.hypot(p.x - g.startX, p.y - g.startY) < 5) return;
    g.moved = true;
    this.fitted = true;
    if (g.kind === "node" && g.node) {
      const w = this.toWorld(p);
      g.node.fx = w.x;
      g.node.fy = w.y;
      if (this.still) Object.assign(g.node, w);
      else this.layout.sim.alpha(Math.max(this.layout.sim.alpha(), 0.25));
    } else {
      this.view.x += p.x - last.x;
      this.view.y += p.y - last.y;
    }
    this.paint();
  }

  private release() {
    const n = this.gesture?.node;
    if (n) {
      n.fx = null;
      n.fy = null;
    }
  }

  private up(e: PointerEvent, cancelled = false) {
    const p = this.at(e);
    const g = this.gesture;
    if (!this.pointers.delete(e.pointerId) || !g) return;
    this.release();
    if (g.kind === "pinch") {
      const rest = [...this.pointers.values()][0];
      this.gesture = rest ? { kind: "pan", moved: true, startX: rest.x, startY: rest.y, distance: 0 } : null;
      return;
    }
    this.gesture = null;
    if (g.moved || cancelled) return;
    const { onSelect, onSelectEdge, onOpen } = this.props.current;
    if (g.node) {
      const now = performance.now();
      const again = this.lastTap.id === g.node.id && now - this.lastTap.at < 400;
      this.lastTap = { id: g.node.id, at: again ? 0 : now };
      const node = this.nodes.get(g.node.id);
      if (again && node) onOpen(node);
      else onSelect(g.node.id);
      return;
    }
    const edge = this.edgeAt(p, e.pointerType === "touch");
    if (edge) onSelectEdge(edge.id);
    else onSelect(null);
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const p = this.at(e);
    const unit = e.deltaMode === 1 ? 16 : 1;
    this.zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y);
  }

  // --- Drawing ----------------------------------------------------------------

  private draw() {
    const { ctx, view, size } = this;
    const { selectedId, selectedEdgeId, matches } = this.props.current;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);

    const focusEdge = selectedEdgeId ? this.edges.find((e) => e.edge.id === selectedEdgeId) : undefined;
    const focus = this.hover ?? (selectedId && this.nodes.has(selectedId) ? selectedId : null);
    const near = focus ? this.neighbours.get(focus) : undefined;
    const lit = (id: string) => {
      if (focus) return id === focus || near!.has(id);
      if (focusEdge) return id === focusEdge.a.id || id === focusEdge.b.id;
      return matches ? matches.has(id) : true;
    };
    const quiet = Boolean(focus || focusEdge || matches);
    const pad = 60 / view.k;
    const box = { x0: -view.x / view.k - pad, y0: -view.y / view.k - pad, x1: (size.w - view.x) / view.k + pad, y1: (size.h - view.y) / view.k + pad };

    for (const { edge, a, b } of this.edges) {
      if (Math.max(a.x, b.x) < box.x0 || Math.min(a.x, b.x) > box.x1 || Math.max(a.y, b.y) < box.y0 || Math.min(a.y, b.y) > box.y1) continue;
      const strong = edge.id === selectedEdgeId || (focus !== null && (a.id === focus || b.id === focus));
      const style = EDGE[edge.kind];
      ctx.globalAlpha = strong ? 1 : quiet ? 0.12 : 0.75;
      ctx.strokeStyle = strong ? "#2563EB" : style.color;
      ctx.lineWidth = (strong ? style.width + 0.75 : style.width) / Math.min(1.4, Math.max(0.5, view.k));
      ctx.setLineDash(style.dash);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (edge.kind === "relationship") this.arrow(a, b, strong ? "#2563EB" : style.color);
      if (edge.label && (strong || (edge.kind === "relationship" && !quiet && view.k > 1))) this.edgeLabel(a, b, edge.label);
    }

    for (const n of this.layout.nodes) {
      if (n.x < box.x0 || n.x > box.x1 || n.y < box.y0 || n.y > box.y1) continue;
      const node = this.nodes.get(n.id)!;
      const kind = KIND[node.kind];
      const on = lit(n.id);
      ctx.globalAlpha = on ? 1 : 0.15;
      if (n.id === selectedId) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r * 1.3 + 5 / view.k, 0, Math.PI * 2);
        ctx.strokeStyle = "#2563EB";
        ctx.lineWidth = 2 / view.k;
        ctx.stroke();
      }
      traceShape(ctx, kind.shape, n.x, n.y, n.r);
      if (kind.shape === "ring") {
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = kind.color;
        ctx.lineWidth = Math.max(2, n.r * 0.4);
        ctx.stroke();
      } else {
        ctx.fillStyle = kind.color;
        ctx.fill();
      }
    }

    // Names fade in as you zoom; well-connected and highlighted items keep theirs.
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const px = Math.min(13, Math.max(11, 12 * Math.sqrt(view.k))) / view.k;
    ctx.font = `500 ${px}px ${FONT}`;
    ctx.lineJoin = "round";
    const few = this.layout.nodes.length <= 40;
    // Bigger items claim their space first. A name that would cover another moves
    // above its item, and is left out if that is taken too.
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const rank = (n: LayoutNode) => (n.id === focus || n.id === selectedId ? 1000 : 0) + n.r;
    for (const n of [...this.layout.nodes].sort((a, b) => rank(b) - rank(a))) {
      if (n.x < box.x0 || n.x > box.x1 || n.y < box.y0 || n.y > box.y1) continue;
      const on = lit(n.id);
      const called = quiet && on;
      const byZoom = Math.min(1, Math.max(0, (view.k - 0.55 + (n.r - 5) * 0.06) / 0.3));
      const alpha = called || few ? 1 : byZoom;
      if (alpha < 0.05 || (quiet && !on)) continue;
      const text = this.nodes.get(n.id)!.label;
      const short = text.length > 34 && n.id !== focus ? `${text.slice(0, 32).trimEnd()}…` : text;
      const half = ctx.measureText(short).width / 2 + 2 / view.k;
      const spot = (y: number) => ({ x0: n.x - half, x1: n.x + half, y0: y, y1: y + px * 1.15 });
      const free = (s: ReturnType<typeof spot>) => !placed.some((p) => s.x0 < p.x1 && s.x1 > p.x0 && s.y0 < p.y1 && s.y1 > p.y0);
      const gap = n.r * 1.2 + 4 / view.k;
      const under = spot(n.y + gap);
      const over = spot(n.y - gap - px * 1.15);
      const at = free(under) ? under : free(over) ? over : called ? under : null;
      if (!at) continue;
      placed.push(at);
      const y = at.y0;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#FAFBFC";
      ctx.lineWidth = 3.5 / view.k;
      ctx.strokeText(short, n.x, y);
      ctx.fillStyle = "#172033";
      ctx.fillText(short, n.x, y);
    }
    ctx.globalAlpha = 1;
  }

  private arrow(a: LayoutNode, b: LayoutNode, color: string) {
    const { ctx, view } = this;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const tipX = b.x - Math.cos(angle) * (b.r * 1.2 + 2);
    const tipY = b.y - Math.sin(angle) * (b.r * 1.2 + 2);
    const s = 8 / Math.min(1.4, Math.max(0.6, view.k));
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - Math.cos(angle - 0.42) * s, tipY - Math.sin(angle - 0.42) * s);
    ctx.lineTo(tipX - Math.cos(angle + 0.42) * s, tipY - Math.sin(angle + 0.42) * s);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  private edgeLabel(a: LayoutNode, b: LayoutNode, text: string) {
    const { ctx, view } = this;
    ctx.font = `500 ${11 / view.k}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    ctx.strokeStyle = "#FAFBFC";
    ctx.lineJoin = "round";
    ctx.lineWidth = 5 / view.k;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = "#475467";
    ctx.fillText(text, x, y);
  }
}

export function GraphCanvas(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const current = useRef(props);
  const memory = useRef<Memory>({ positions: new Map(), view: null, shown: "" });
  const { graph, selectedId, selectedEdgeId, matches, label, ref } = props;

  useEffect(() => {
    current.current = props;
  });

  // Leaving the page hides it and stops all drawing; returning starts again here.
  useEffect(() => {
    const r = new Renderer(canvas.current!, current, memory.current);
    renderer.current = r;
    return () => {
      r.destroy();
      renderer.current = null;
    };
  }, []);

  useEffect(() => {
    renderer.current?.setGraph(graph);
  }, [graph]);

  useEffect(() => {
    renderer.current?.paint();
  }, [selectedId, selectedEdgeId, matches]);

  useImperativeHandle(
    ref,
    () => ({
      fit: () => renderer.current?.fit(),
      zoom: (factor) => renderer.current?.zoomAt(factor),
      center: (id) => renderer.current?.center(id),
    }),
    [],
  );

  return <canvas ref={canvas} role="img" aria-label={label} className="absolute inset-0 h-full w-full cursor-grab touch-none" />;
}
