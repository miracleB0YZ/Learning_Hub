"use client";

import { ArrowLeft, ArrowRight, ExternalLink, Frame, LocateFixed, Trash2, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useMemo, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button, LinkButton } from "@/components/ui/button";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import type { Graph, GraphEdge, GraphNode } from "@/lib/knowledge/graph";
import { boardsContaining } from "@/lib/services/boards";
import { createRelationship, deleteRelationship, type EntityType, RELATION_LABELS, type RelationType } from "@/lib/services/knowledge";
import { EDGE, KIND, KindMark } from "./kinds";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const ICON = "flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-canvas hover:text-ink pointer-coarse:size-11";
const ROW = "flex min-h-9 w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] px-2 py-1 text-left text-sm text-ink hover:bg-canvas pointer-coarse:min-h-11";

/** What a connection says, read from source to target. */
export function edgeText(e: GraphEdge): string {
  if (e.kind === "relationship") return e.label || "Related to";
  if (e.kind === "wiki_link") return "Links to";
  if (e.kind === "page") return "Page of";
  if (e.kind === "subject") return "Filed under";
  return e.label ? `From ${e.label} of` : "From";
}

function PanelHeader({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      <button type="button" onClick={onClose} aria-label="Close" className={`-mr-1 -mt-1 ${ICON}`}><X className="size-4" aria-hidden /></button>
    </div>
  );
}

// --- Nothing selected ---------------------------------------------------------

/** A list of what the graph shows. Also the way in for keyboards and screen readers. */
export function BrowsePanel({ graph, matches, query, onSelect }: { graph: Graph & { degree: Map<string, number> }; matches: ReadonlySet<string> | null; query: string; onSelect: (id: string) => void }) {
  const items = useMemo(() => {
    const list = matches ? graph.nodes.filter((n) => matches.has(n.id)) : graph.nodes;
    return [...list].sort((a, b) => (graph.degree.get(b.id) ?? 0) - (graph.degree.get(a.id) ?? 0) || a.label.localeCompare(b.label)).slice(0, 60);
  }, [graph, matches]);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold text-navy">{matches ? `${matches.size} ${matches.size === 1 ? "match" : "matches"} for “${query}”` : "Most connected"}</h2>
        {!matches && <p className="text-xs text-muted">{graph.nodes.length} items, {graph.edges.length} connections</p>}
      </div>
      <ul className="-mx-2">
        {items.map((n) => (
          <li key={n.id}>
            <button type="button" className={ROW} onClick={() => onSelect(n.id)}>
              <KindMark kind={n.kind} />
              <span className="min-w-0 flex-1 truncate">{n.label}</span>
              <span className="text-xs tabular-nums text-muted" aria-label={`${graph.degree.get(n.id) ?? 0} connections`}>{graph.degree.get(n.id) ?? 0}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- One item -----------------------------------------------------------------

interface NodePanelProps {
  node: GraphNode;
  graph: Graph;
  isCenter: boolean;
  onCenter: () => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onChanged: () => void;
}

export function NodePanel({ node, graph, isCenter, onCenter, onClose, onSelect, onSelectEdge, onChanged }: NodePanelProps) {
  const db = useDb()!;
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const connections = useMemo(() => graph.edges.filter((e) => e.source === node.id || e.target === node.id), [graph, node.id]);
  const onBoard = node.kind === "note" || node.kind === "document" || node.kind === "formula" || node.kind === "vocabulary";
  const boards = useAsync(() => (onBoard ? boardsContaining(db, node.kind, node.entityId) : Promise.resolve([])), [db, node.id]);
  const [adding, setAdding] = useState(false);
  const canRelate = node.kind !== "subject" && node.kind !== "page";

  return (
    <div className="flex flex-col gap-4">
      <PanelHeader onClose={onClose}>
        <p className="flex items-center gap-1.5 text-xs text-muted"><KindMark kind={node.kind} className="size-3" /> {KIND[node.kind].one}</p>
        <h2 className="mt-0.5 break-words font-semibold text-navy">{node.label}</h2>
      </PanelHeader>
      <div className="flex flex-wrap gap-2">
        <LinkButton href={node.href} size="sm"><ExternalLink className="size-3.5" aria-hidden /> Open</LinkButton>
        {!isCenter && <Button size="sm" variant="secondary" onClick={onCenter}><LocateFixed className="size-3.5" aria-hidden /> Local graph</Button>}
      </div>

      <section>
        <h3 className="text-sm font-medium text-ink">Connections <span className="font-normal text-muted">{connections.length}</span></h3>
        {connections.length === 0 && <p className="text-sm text-muted">Not connected to anything yet.</p>}
        <ul className="-mx-2">
          {connections.map((e) => {
            const out = e.source === node.id;
            const other = byId.get(out ? e.target : e.source);
            if (!other) return null;
            const Arrow = out ? ArrowRight : ArrowLeft;
            return (
              <li key={e.id} className="flex items-center">
                <button type="button" className={ROW} onClick={() => onSelect(other.id)}>
                  <KindMark kind={other.kind} />
                  <span className="min-w-0 flex-1 truncate">{other.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectEdge(e.id)}
                  aria-label={`Connection: ${edgeText(e)}, ${out ? "to" : "from"} ${other.label}`}
                  className="flex min-h-8 max-w-[45%] shrink-0 items-center gap-1 rounded-[var(--radius-control)] px-2 text-xs text-muted hover:bg-canvas hover:text-blue pointer-coarse:min-h-11"
                >
                  <Arrow className="size-3 shrink-0" aria-hidden /> <span className="truncate">{edgeText(e)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {canRelate &&
        (adding ? (
          <AddRelationship node={node} graph={graph} onCancel={() => setAdding(false)} onAdded={() => { setAdding(false); onChanged(); }} />
        ) : (
          <Button size="sm" variant="secondary" className="self-start" onClick={() => setAdding(true)}>Add relationship</Button>
        ))}

      {Boolean(boards.data?.length) && (
        <section>
          <h3 className="text-sm font-medium text-ink">On canvas boards</h3>
          <ul className="-mx-2">
            {boards.data!.map((b) => (
              <li key={b.id}><Link href={`/knowledge/boards/${b.id}`} className={ROW}><Frame className="size-3.5 shrink-0 text-muted" aria-hidden /><span className="truncate">{b.title}</span></Link></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AddRelationship({ node, graph, onCancel, onAdded }: { node: GraphNode; graph: Graph; onCancel: () => void; onAdded: () => void }) {
  const db = useDb()!;
  const uid = useId();
  const [type, setType] = useState<RelationType>("related_to");
  const [custom, setCustom] = useState("");
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<GraphNode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim().toLocaleLowerCase();
  const options = graph.nodes.filter((n) => n.id !== node.id && n.kind !== "subject" && n.kind !== "page" && (!q || n.label.toLocaleLowerCase().includes(q))).slice(0, 30);

  return (
    <form
      className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-line bg-canvas p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!target) return;
        setBusy(true);
        setError(null);
        try {
          await createRelationship(db, {
            source_type: node.kind as EntityType,
            source_id: node.entityId,
            target_type: target.kind as EntityType,
            target_id: target.entityId,
            relation_type: type,
            custom_label: custom,
          });
          onAdded();
        } catch (err) {
          const m = errorText(err, "The relationship could not be added.");
          setError(/already exists/i.test(m) ? "These two items already have this relationship." : m);
          setBusy(false);
        }
      }}
    >
      <Label htmlFor={`${uid}-type`}>This item</Label>
      <Select id={`${uid}-type`} value={type} onChange={(e) => setType(e.target.value as RelationType)}>
        {(Object.keys(RELATION_LABELS) as RelationType[]).map((r) => <option key={r} value={r}>{RELATION_LABELS[r]}</option>)}
      </Select>
      {type === "custom" && <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={80} placeholder="e.g. contradicts" aria-label="Custom relationship" />}
      {target ? (
        <button type="button" className={`${ROW} border border-line bg-surface`} onClick={() => setTarget(null)} aria-label={`${target.label}. Choose another item`}>
          <KindMark kind={target.kind} /><span className="min-w-0 flex-1 truncate">{target.label}</span><X className="size-3.5 text-muted" aria-hidden />
        </button>
      ) : (
        <>
          <TextInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find the other item" aria-label="Find the other item" />
          <ul className="max-h-44 overflow-y-auto">
            {options.map((o) => (
              <li key={o.id}><button type="button" className={ROW} onClick={() => setTarget(o)}><KindMark kind={o.kind} /><span className="truncate">{o.label}</span></button></li>
            ))}
            {!options.length && <li className="px-2 py-1 text-sm text-muted">Nothing matches.</li>}
          </ul>
        </>
      )}
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button size="sm" type="submit" disabled={busy || !target || (type === "custom" && !custom.trim())}>Add</Button>
      </div>
    </form>
  );
}

// --- One connection -------------------------------------------------------------

export function EdgePanel({ edge, graph, onClose, onSelect, onChanged }: { edge: GraphEdge; graph: Graph; onClose: () => void; onSelect: (id: string) => void; onChanged: () => void }) {
  const db = useDb()!;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = graph.nodes.find((n) => n.id === edge.source);
  const target = graph.nodes.find((n) => n.id === edge.target);
  if (!source || !target) return null;
  const end = (n: GraphNode) => (
    <button type="button" className={`${ROW} border border-line bg-surface`} onClick={() => onSelect(n.id)}><KindMark kind={n.kind} /><span className="min-w-0 break-words">{n.label}</span></button>
  );
  return (
    <div className="flex flex-col gap-4">
      <PanelHeader onClose={onClose}>
        <h2 className="font-semibold text-navy">Connection</h2>
        <p className="text-sm text-muted">{EDGE[edge.kind].meaning}</p>
      </PanelHeader>
      <div className="flex flex-col gap-1">
        {end(source)}
        <p className="px-3 py-1 text-sm font-medium text-ink">{edgeText(edge)}</p>
        {end(target)}
      </div>
      <InlineError message={error} />
      {edge.kind !== "relationship" ? (
        <p className="text-sm text-muted">{edge.kind === "wiki_link" ? "To remove it, edit the [[link]] in the note." : "This comes from the item's own details. To change it, open the item."}</p>
      ) : confirming ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink">Remove this relationship? Both items are kept.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                try {
                  await deleteRelationship(db, edge.id.replace(/^rel:/, ""));
                  onClose();
                  onChanged();
                } catch (e) {
                  setError(errorText(e, "The relationship could not be removed."));
                }
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" variant="secondary" className="self-start" onClick={() => setConfirming(true)}><Trash2 className="size-3.5" aria-hidden /> Remove relationship</Button>
      )}
    </div>
  );
}
