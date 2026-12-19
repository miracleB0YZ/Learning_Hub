"use client";

import { List, Maximize, Minus, NotebookPen, Plus, Search, SlidersHorizontal } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useMemo, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, LoadingBlock } from "@/components/data/states";
import { GraphCanvas, type GraphCanvasHandle } from "@/components/knowledge/graph/graph-canvas";
import { KIND, KindMark } from "@/components/knowledge/graph/kinds";
import { BrowsePanel, EdgePanel, NodePanel } from "@/components/knowledge/graph/panels";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, Select } from "@/components/ui/fields";
import { Menu } from "@/components/ui/menu";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { buildGraph, filterGraph, type GraphNodeKind } from "@/lib/knowledge/graph";
import { loadGraphInput } from "@/lib/services/graph";
import { LEARNING_AREAS } from "@/lib/subjects/types";

const KINDS = Object.keys(KIND) as GraphNodeKind[];

interface Filters {
  hidden: GraphNodeKind[];
  area: string;
  subjectId: string;
  isolated: boolean;
}
// Subjects connect almost everything, so they start switched off.
const DEFAULTS: Filters = { hidden: ["subject"], area: "", subjectId: "", isolated: true };

function parseFilters(raw: string | null): Filters {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Filters> | null;
    if (!v) return DEFAULTS;
    return {
      hidden: Array.isArray(v.hidden) ? v.hidden.filter((k) => KINDS.includes(k)) : DEFAULTS.hidden,
      area: typeof v.area === "string" ? v.area : "",
      subjectId: typeof v.subjectId === "string" ? v.subjectId : "",
      isolated: v.isolated !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

const SQUARE = "flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 pointer-coarse:size-11";
const FLOAT = "rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)]";

export function GraphView() {
  const db = useDb();
  const router = useRouter();
  const uid = useId();
  const focus = useSearchParams().get("focus");
  const data = useAsync(() => (db ? loadGraphInput(db) : Promise.resolve(null)), [db]);
  const [savedFilters, saveFilters] = useLocalValue("learning-hub:graph-filters");
  const filters = useMemo(() => parseFilters(savedFilters), [savedFilters]);
  const setFilters = (patch: Partial<Filters>) => saveFilters(JSON.stringify({ ...filters, ...patch }));

  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(focus);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [center, setCenter] = useState<string | null>(focus);
  const [depth, setDepth] = useState(1);
  const [browsing, setBrowsing] = useState(false);
  const view = useRef<GraphCanvasHandle>(null);

  // A "Show in graph" link opens the local graph around that item.
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) {
      setSelectedId(focus);
      setCenter(focus);
      setEdgeId(null);
    }
  }

  const includePages = !filters.hidden.includes("page");
  const includeSubjects = !filters.hidden.includes("subject");
  const full = useMemo(() => (data.data ? buildGraph(data.data, { includePages, includeSubjects }) : null), [data.data, includePages, includeSubjects]);
  const localCenter = center && full?.nodes.some((n) => n.id === center) ? center : null;
  const shown = useMemo(() => {
    if (!full || !data.data) return null;
    return filterGraph(full, {
      hiddenKinds: new Set(filters.hidden),
      subjectId: filters.subjectId || null,
      areaSubjectIds: filters.area ? new Set(data.data.subjects.filter((s) => s.learning_area === filters.area).map((s) => s.id)) : null,
      hideIsolated: !filters.isolated,
      local: localCenter ? { center: localCenter, depth } : null,
    });
  }, [full, data.data, filters, localCenter, depth]);

  const q = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => (q && shown ? new Set(shown.nodes.filter((n) => n.label.toLocaleLowerCase().includes(q)).map((n) => n.id)) : null), [q, shown]);

  if (!db) return <div className="p-6"><CloudRequired feature="The knowledge graph" /></div>;
  if (data.status === "error" && !data.data) return <div className="p-6"><ErrorBlock message={data.error} onRetry={data.reload} /></div>;
  if (!data.data || !full || !shown) return <div className="p-6"><LoadingBlock rows={3} /></div>;
  if (full.nodes.length === 0)
    return (
      <div className="p-6">
        <EmptyState
          icon={NotebookPen}
          title="Your knowledge graph is empty"
          description="It grows as you study. Link notes with [[title]], take notes from a textbook page, or add a relationship between two items."
        >
          <LinkButton href="/notes/new" size="sm">Write a note</LinkButton>
        </EmptyState>
      </div>
    );

  const selected = selectedId ? full.nodes.find((n) => n.id === selectedId) : undefined;
  const edge = edgeId ? full.edges.find((e) => e.id === edgeId) : undefined;
  const select = (id: string | null) => {
    setSelectedId(id);
    setEdgeId(null);
    setBrowsing(false);
  };
  const reveal = (id: string) => {
    select(id);
    view.current?.center(id);
  };
  const close = () => {
    select(null);
  };
  const subjects = data.data.subjects.filter((s) => !filters.area || s.learning_area === filters.area);
  const present = new Set(full.nodes.map((n) => n.kind));
  const active = (filters.area ? 1 : 0) + (filters.subjectId ? 1 : 0) + (filters.isolated ? 0 : 1) + filters.hidden.filter((k) => k !== "subject").length;
  const tab = (on: boolean) => `h-8 rounded-md px-3 text-sm pointer-coarse:h-10 ${on ? "bg-blue-soft font-medium text-blue" : "text-muted hover:text-ink"} disabled:opacity-50`;
  const panelOpen = Boolean(selected || edge || browsing);

  return (
    <div className="absolute inset-0 flex flex-col lg:flex-row">
      <div className="relative min-h-0 flex-1">
        <GraphCanvas
          ref={view}
          graph={shown}
          selectedId={edge ? null : selectedId}
          selectedEdgeId={edgeId}
          matches={matches}
          onSelect={select}
          onSelectEdge={(id) => {
            setEdgeId(id);
            setBrowsing(false);
          }}
          onOpen={(n) => router.push(n.href)}
          label={`${localCenter ? "Local" : "Global"} knowledge graph with ${shown.nodes.length} items and ${shown.edges.length} connections. The list beside it has the same items.`}
        />

        <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-start gap-2 *:pointer-events-auto">
          <div className={`flex p-0.5 ${FLOAT}`} role="group" aria-label="Graph scope">
            <button type="button" aria-pressed={!localCenter} className={tab(!localCenter)} onClick={() => setCenter(null)}>Global</button>
            <button
              type="button"
              aria-pressed={Boolean(localCenter)}
              disabled={!localCenter && !selected}
              title={!localCenter && !selected ? "Select an item first" : undefined}
              className={tab(Boolean(localCenter))}
              onClick={() => selected && setCenter(selected.id)}
            >
              Local
            </button>
            {localCenter && (
              <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} aria-label="How far the local graph reaches" className="h-8 rounded-md bg-transparent px-1 text-sm text-muted pointer-coarse:h-10">
                <option value={1}>1 step</option>
                <option value={2}>2 steps</option>
                <option value={3}>3 steps</option>
              </select>
            )}
          </div>
          <form
            className="relative order-last basis-full sm:order-none sm:max-w-64 sm:flex-1 sm:basis-44"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              const first = shown.nodes.find((n) => matches?.has(n.id));
              if (first) reveal(first.id);
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find an item"
              aria-label="Find an item in the graph"
              className={`h-9 w-full pl-9 pr-3 text-base outline-none focus:border-blue sm:text-sm pointer-coarse:h-11 ${FLOAT}`}
            />
          </form>
          <Menu
            label="Filters"
            align="end"
            className="w-64"
            trigger={<><SlidersHorizontal className="size-4" aria-hidden /><span className="hidden sm:inline">Filters</span>{active > 0 && <span className="rounded-full bg-blue px-1.5 text-xs text-white">{active}</span>}</>}
            triggerClassName={`flex h-9 items-center gap-2 px-3 text-sm text-ink hover:bg-canvas pointer-coarse:h-11 ${FLOAT}`}
          >
            {() => (
              <div className="flex flex-col gap-3 p-2">
                <div>
                  <Label htmlFor={`${uid}-area`}>Learning area</Label>
                  <Select id={`${uid}-area`} value={filters.area} onChange={(e) => setFilters({ area: e.target.value, subjectId: "" })}>
                    <option value="">All areas</option>
                    {LEARNING_AREAS.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor={`${uid}-subject`}>Subject</Label>
                  <Select id={`${uid}-subject`} value={filters.subjectId} onChange={(e) => setFilters({ subjectId: e.target.value })}>
                    <option value="">All subjects</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </div>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium">Show</legend>
                  {KINDS.map((k) => (
                    <label key={k} className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-10">
                      <input
                        type="checkbox"
                        checked={!filters.hidden.includes(k)}
                        onChange={(e) => setFilters({ hidden: e.target.checked ? filters.hidden.filter((h) => h !== k) : [...filters.hidden, k] })}
                      />
                      <KindMark kind={k} /> {KIND[k].many}
                    </label>
                  ))}
                  <label className="mt-1 flex min-h-8 items-center gap-2 border-t border-line pt-1 text-sm pointer-coarse:min-h-10">
                    <input type="checkbox" checked={filters.isolated} onChange={(e) => setFilters({ isolated: e.target.checked })} /> Items with no connections
                  </label>
                </fieldset>
                {active > 0 && <button type="button" className="self-start text-sm text-blue hover:underline" onClick={() => saveFilters(null)}>Reset filters</button>}
              </div>
            )}
          </Menu>
          <button type="button" aria-label="List items" title="List items" onClick={() => { setSelectedId(null); setEdgeId(null); setBrowsing(true); }} className={`lg:hidden ${SQUARE} ${FLOAT}`}>
            <List className="size-4" aria-hidden />
          </button>
        </div>

        {shown.nodes.length === 0 && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted">No items match these filters.</p>
        )}

        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
          <ul className="hidden flex-wrap gap-x-3 gap-y-1 rounded-[var(--radius-control)] bg-canvas/80 px-2 py-1 text-xs text-muted sm:flex" aria-label="Legend">
            {KINDS.filter((k) => present.has(k) && !filters.hidden.includes(k)).map((k) => <li key={k} className="flex items-center gap-1"><KindMark kind={k} className="size-3" /> {KIND[k].many}</li>)}
          </ul>
          <div className={`pointer-events-auto ml-auto flex overflow-hidden ${FLOAT}`} role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom out" className={SQUARE} onClick={() => view.current?.zoom(1 / 1.3)}><Minus className="size-4" aria-hidden /></button>
            <button type="button" aria-label="Fit the graph to the screen" className={SQUARE} onClick={() => view.current?.fit()}><Maximize className="size-4" aria-hidden /></button>
            <button type="button" aria-label="Zoom in" className={SQUARE} onClick={() => view.current?.zoom(1.3)}><Plus className="size-4" aria-hidden /></button>
          </div>
        </div>
      </div>

      <aside
        aria-label="Details"
        className={`${panelOpen ? "max-h-[50%]" : "hidden"} overflow-y-auto border-t border-line bg-surface p-4 lg:block lg:max-h-none lg:w-80 lg:shrink-0 lg:border-l lg:border-t-0`}
      >
        {edge ? (
          <EdgePanel key={edge.id} edge={edge} graph={full} onClose={close} onSelect={reveal} onChanged={() => void data.reload()} />
        ) : selected ? (
          <NodePanel
            key={selected.id}
            node={selected}
            graph={full}
            isCenter={selected.id === localCenter}
            onCenter={() => setCenter(selected.id)}
            onClose={close}
            onSelect={reveal}
            onSelectEdge={setEdgeId}
            onChanged={() => void data.reload()}
          />
        ) : (
          <BrowsePanel graph={shown} matches={matches} query={query.trim()} onSelect={reveal} />
        )}
      </aside>
    </div>
  );
}
