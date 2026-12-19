"use client";

import { Frame, Waypoints } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useLocalValue } from "@/lib/hooks/use-local-value";

export type WorkspaceView = "canvas" | "graph" | "formulas" | "vocabulary";

/** Remembers the open board, so switching to the graph and back returns to it. */
export const LAST_BOARD_KEY = "learning-hub:last-board";

/** Title, the Canvas / Graph switch, and links to the two collections. */
function WorkspaceHeader({ view }: { view: WorkspaceView }) {
  const [lastBoard] = useLocalValue(LAST_BOARD_KEY);
  const primary = [
    { id: "canvas", label: "Canvas", icon: Frame, href: lastBoard && view !== "canvas" ? `/knowledge/boards/${lastBoard}` : "/knowledge/boards" },
    { id: "graph", label: "Graph", icon: Waypoints, href: "/knowledge" },
  ] as const;
  const collections = [
    { id: "formulas", label: "Formulas", href: "/knowledge/formulas" },
    { id: "vocabulary", label: "Vocabulary", href: "/knowledge/vocabulary" },
  ] as const;
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 className="sr-only text-lg font-semibold tracking-tight text-navy md:not-sr-only">Knowledge Workspace</h1>
      <nav aria-label="Knowledge Workspace" className="flex flex-1 items-center gap-1 sm:gap-3">
        <div className="flex rounded-[var(--radius-control)] border border-line bg-canvas p-0.5">
          {primary.map(({ id, label, icon: Icon, href }) => (
            <Link
              key={id}
              href={href}
              aria-current={view === id ? "page" : undefined}
              className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-sm pointer-coarse:h-10 ${view === id ? "bg-surface font-medium text-navy shadow-[var(--shadow-card)]" : "text-muted hover:text-ink"}`}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </Link>
          ))}
        </div>
        <div className="ml-auto flex">
          {collections.map(({ id, label, href }) => (
            <Link
              key={id}
              href={href}
              aria-current={view === id ? "page" : undefined}
              className={`flex h-8 items-center rounded-[var(--radius-control)] px-2 text-sm sm:px-3 pointer-coarse:h-10 ${view === id ? "font-medium text-blue" : "text-muted hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}

/** A normal scrolling page inside the workspace. */
export function WorkspacePage({ view, children }: { view: WorkspaceView; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHeader view={view} />
      <div>{children}</div>
    </div>
  );
}

/** Fills the window beside the sidebar, so a board or graph gets all the room there is. */
export function WorkspaceStage({ view, children }: { view: WorkspaceView; children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] top-14 z-10 flex flex-col bg-canvas sm:bottom-0 lg:left-64 lg:top-0">
      <div className="border-b border-line bg-surface px-3 py-2 sm:px-4">
        <WorkspaceHeader view={view} />
      </div>
      <div className="relative min-h-0 flex-1">{children}</div>
    </div>
  );
}
