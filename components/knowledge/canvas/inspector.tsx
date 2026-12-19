"use client";

import { ArrowLeft, ArrowLeftRight, ArrowRight, Copy, ExternalLink, Group, Minus, Palette, Pencil, Spline, Trash2, Waypoints } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Menu } from "@/components/ui/menu";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { entityOf, promotable } from "@/lib/knowledge/canvas";
import type { CanvasColor, EdgeDirection } from "@/lib/services/boards";
import { RELATION_LABELS, relationshipsFor } from "@/lib/services/knowledge";
import { type CEdge, type CNode, COLORS, NODE_LABEL, sourceHref } from "./types";

const ICON_BUTTON =
  "flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-ink hover:bg-canvas disabled:opacity-40 aria-pressed:bg-blue-soft aria-pressed:text-blue pointer-coarse:size-11";

export function IconButton({ label, onClick, disabled, pressed, children }: { label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} className={ICON_BUTTON}>
      {children}
    </button>
  );
}

const Divider = () => <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />;
const BAR = "flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-0.5 rounded-[var(--radius-card)] border border-line bg-surface p-1 shadow-[var(--shadow-pop)]";

interface NodeProps {
  nodes: CNode[];
  editable: boolean;
  onEdit: (id: string) => void;
  onColor: (c: CanvasColor) => void;
  onPage: (id: string, page: number) => void;
  onGroup: () => void;
  onConnect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Actions for the selected cards. Appears only while something is selected. */
export function NodeInspector({ nodes, editable, onEdit, onColor, onPage, onGroup, onConnect, onDuplicate, onDelete }: NodeProps) {
  const one = nodes.length === 1 ? nodes[0] : null;
  const href = one ? sourceHref(one.type, one.data) : null;
  const entity = one ? entityOf(one) : null;
  return (
    <div className={BAR} role="toolbar" aria-label="Selected items">
      <span className={`px-2 text-xs font-medium text-muted ${one ? "max-sm:sr-only" : ""}`}>{one ? NODE_LABEL[one.type ?? "text"] : `${nodes.length} selected`}</span>
      {one && href && (
        <Link href={href} className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm text-blue hover:bg-canvas pointer-coarse:h-11">
          <ExternalLink className="size-4" aria-hidden /> Open
        </Link>
      )}
      {entity && (
        <Link href={`/knowledge?focus=${entity.type}:${entity.id}`} aria-label="Show in graph" title="Show in graph" className={ICON_BUTTON}>
          <Waypoints className="size-4" aria-hidden />
        </Link>
      )}
      {editable && (
        <>
          {one?.type === "page" && (
            <label className="flex items-center gap-1 px-1 text-xs text-muted">
              Page
              <input
                type="number"
                min={1}
                value={one.data.refPage ?? 1}
                onChange={(e) => onPage(one.id, Math.max(1, Math.floor(Number(e.target.value)) || 1))}
                className="h-8 w-16 rounded-[var(--radius-control)] border border-line px-2 text-base text-ink sm:text-sm"
              />
            </label>
          )}
          {one?.type === "text" && <IconButton label="Edit text" onClick={() => onEdit(one.id)}><Pencil className="size-4" aria-hidden /></IconButton>}
          <Divider />
          <Menu label="Colour" trigger={<Palette className="size-4" aria-hidden />} triggerClassName={ICON_BUTTON} className="w-max">
            {(close) => (
              <div className="flex gap-1 p-1">
                {(Object.keys(COLORS) as CanvasColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={COLORS[c].label}
                    title={COLORS[c].label}
                    aria-pressed={nodes.every((n) => n.data.color === c)}
                    onClick={() => { onColor(c); close(); }}
                    className="size-7 rounded-full border-2 aria-pressed:ring-2 aria-pressed:ring-blue pointer-coarse:size-9"
                    style={{ background: COLORS[c].bg, borderColor: COLORS[c].border }}
                  />
                ))}
              </div>
            )}
          </Menu>
          {nodes.length === 2 && <IconButton label="Connect these two" onClick={onConnect}><Spline className="size-4" aria-hidden /></IconButton>}
          {nodes.some((n) => n.type !== "group") && <IconButton label="Group selection" onClick={onGroup}><Group className="size-4" aria-hidden /></IconButton>}
          <IconButton label="Duplicate" onClick={onDuplicate}><Copy className="size-4" aria-hidden /></IconButton>
          <IconButton label={one?.type === "group" ? "Delete group, keep its items" : "Delete"} onClick={onDelete}><Trash2 className="size-4" aria-hidden /></IconButton>
        </>
      )}
    </div>
  );
}

const DIRECTIONS: { id: EdgeDirection; label: string; icon: typeof ArrowRight }[] = [
  { id: "forward", label: "Arrow at the end", icon: ArrowRight },
  { id: "backward", label: "Arrow at the start", icon: ArrowLeft },
  { id: "both", label: "Arrows at both ends", icon: ArrowLeftRight },
  { id: "none", label: "No arrows", icon: Minus },
];

interface EdgeProps {
  edge: CEdge;
  nodes: CNode[];
  editable: boolean;
  /** Changes when a relationship was added, so the status is read again. */
  revision: number;
  onCheckpoint: () => void;
  onChange: (patch: { label?: string; direction?: EdgeDirection }) => void;
  onPromote: () => void;
  onDelete: () => void;
}

/** Actions for the selected connection, including turning it into a relationship. */
export function EdgeInspector({ edge, nodes, editable, revision, onCheckpoint, onChange, onPromote, onDelete }: EdgeProps) {
  const db = useDb()!;
  const can = promotable(edge, nodes);
  const a = can.ok ? can.source : null;
  const b = can.ok ? can.target : null;
  const existing = useAsync(async () => {
    if (!a || !b) return [];
    const rows = await relationshipsFor(db, a.type, a.id);
    return rows
      .filter((r) => (r.source_type === b.type && r.source_id === b.id) || (r.target_type === b.type && r.target_id === b.id))
      .map((r) => (r.relation_type === "custom" ? (r.custom_label ?? "Custom") : RELATION_LABELS[r.relation_type]));
  }, [db, a?.type, a?.id, b?.type, b?.id, revision]);

  return (
    <div className={`${BAR} max-w-[min(40rem,calc(100vw-1rem))]`} role="toolbar" aria-label="Selected connection">
      <input
        value={edge.data?.label ?? ""}
        readOnly={!editable}
        onFocus={onCheckpoint}
        onChange={(e) => onChange({ label: e.target.value.slice(0, 200) })}
        placeholder="Label"
        aria-label="Connection label"
        className="h-8 w-36 rounded-[var(--radius-control)] border border-line px-2 text-base outline-none focus:border-blue sm:text-sm pointer-coarse:h-11"
      />
      {editable && (
        <>
          <div className="flex" role="group" aria-label="Direction">
            {DIRECTIONS.map(({ id, label, icon: Icon }) => (
              <IconButton key={id} label={label} pressed={(edge.data?.direction ?? "forward") === id} onClick={() => { onCheckpoint(); onChange({ direction: id }); }}>
                <Icon className="size-4" aria-hidden />
              </IconButton>
            ))}
          </div>
          <Divider />
        </>
      )}
      <button
        type="button"
        onClick={onPromote}
        disabled={!can.ok}
        title={can.ok ? undefined : can.reason}
        className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm text-blue hover:bg-canvas disabled:text-muted disabled:opacity-60 pointer-coarse:h-11"
      >
        <Waypoints className="size-4" aria-hidden /> Add to graph
      </button>
      {editable && <IconButton label="Delete connection" onClick={onDelete}><Trash2 className="size-4" aria-hidden /></IconButton>}
      <p className="w-full px-2 pb-1 text-xs text-muted">
        {!can.ok ? can.reason : existing.data?.length ? `In your knowledge graph: ${existing.data.join(", ")}` : "Only on this board. It is not part of your knowledge graph."}
      </p>
    </div>
  );
}
