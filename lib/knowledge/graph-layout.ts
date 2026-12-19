/**
 * Force-directed layout for the knowledge graph, built on d3-force. Repulsion
 * uses a quadtree, so large graphs stay responsive. The result is repeatable:
 * the same graph always settles the same way.
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";

export interface LayoutNode extends SimulationNodeDatum {
  id: string;
  r: number;
  x: number;
  y: number;
}
export interface LayoutLink extends SimulationLinkDatum<LayoutNode> {
  id: string;
  source: LayoutNode;
  target: LayoutNode;
}
export interface Layout {
  nodes: LayoutNode[];
  links: LayoutLink[];
  byId: Map<string, LayoutNode>;
  sim: Simulation<LayoutNode, LayoutLink>;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export const nodeRadius = (degree: number) => Math.min(18, 5 + Math.sqrt(degree) * 2.2);

/**
 * Prepares a stopped simulation. Nodes already placed (`known`) keep their
 * position, and new ones start beside a placed neighbour, so filtering or
 * adding one relationship doesn't rearrange the whole picture.
 */
export function createLayout(
  nodes: readonly { id: string }[],
  edges: readonly { id: string; source: string; target: string }[],
  degree: ReadonlyMap<string, number> = new Map(),
  known: ReadonlyMap<string, { x: number; y: number }> = new Map(),
): Layout {
  const neighbour = new Map<string, { x: number; y: number }>();
  for (const e of edges) {
    const a = known.get(e.source);
    const b = known.get(e.target);
    if (a && !b) neighbour.set(e.target, a);
    if (b && !a) neighbour.set(e.source, b);
  }
  const list: LayoutNode[] = nodes.map((n, i) => {
    const near = neighbour.get(n.id);
    const ring = near ? 40 : 26 * Math.sqrt(i + 1);
    const at = known.get(n.id) ?? { x: (near?.x ?? 0) + ring * Math.cos(i * GOLDEN), y: (near?.y ?? 0) + ring * Math.sin(i * GOLDEN) };
    return { id: n.id, r: nodeRadius(degree.get(n.id) ?? 0), x: at.x, y: at.y };
  });
  const byId = new Map(list.map((n) => [n.id, n]));
  const links = edges.flatMap((e): LayoutLink[] => {
    const source = byId.get(e.source);
    const target = byId.get(e.target);
    return source && target ? [{ id: e.id, source, target }] : [];
  });
  const sim = forceSimulation<LayoutNode, LayoutLink>(list)
    .force("charge", forceManyBody<LayoutNode>().strength((n) => -220 - n.r * 16).distanceMax(700))
    .force("link", forceLink<LayoutNode, LayoutLink>(links).distance((l) => 84 + l.source.r + l.target.r))
    .force("x", forceX<LayoutNode>(0).strength(0.045))
    .force("y", forceY<LayoutNode>(0).strength(0.045))
    .force("collide", forceCollide<LayoutNode>((n) => n.r + 14))
    .stop();
  return { nodes: list, links, byId, sim };
}

/** Advances the layout until it settles, `maxTicks` is reached, or `budgetMs` runs out. */
export function settle(layout: Layout, maxTicks = 300, budgetMs = Infinity): void {
  const start = performance.now();
  for (let i = 0; i < maxTicks && layout.sim.alpha() > layout.sim.alphaMin(); i++) {
    layout.sim.tick();
    if (performance.now() - start > budgetMs) return;
  }
}
