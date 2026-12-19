"use client";

import { Copy, Frame, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { type BoardDialog, BoardDialogs } from "@/components/knowledge/board-dialogs";
import { LAST_BOARD_KEY } from "@/components/knowledge/workspace";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { duplicateBoard, listBoards } from "@/lib/services/boards";

export function BoardsList() {
  const db = useDb();
  const router = useRouter();
  const boards = useAsync(() => (db ? listBoards(db) : Promise.resolve([])), [db]);
  const [lastBoard, setLastBoard] = useLocalValue(LAST_BOARD_KEY);
  const [dialog, setDialog] = useState<BoardDialog | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!db) return <CloudRequired feature="Canvas boards" />;

  async function duplicate(id: string) {
    setError(null);
    try {
      await duplicateBoard(db!, id);
      await boards.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The board could not be duplicated.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-navy">Canvas boards</h2>
          <p className="text-sm text-muted">Arrange notes, textbook pages, formulas and ideas the way you think about them.</p>
        </div>
        <Button onClick={() => setDialog({ kind: "create" })}><Plus className="size-4" aria-hidden /> New board</Button>
      </div>
      <InlineError message={error} />
      {boards.status === "error" && <ErrorBlock message={boards.error} onRetry={boards.reload} />}
      {boards.status === "loading" && !boards.data && <LoadingBlock rows={2} />}
      {boards.data?.length === 0 && (
        <EmptyState icon={Frame} title="No boards yet" description="Create a board to map out a chapter, a project, or how ideas fit together.">
          <Button size="sm" onClick={() => setDialog({ kind: "create" })}><Plus className="size-4" aria-hidden /> New board</Button>
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(boards.data ?? []).map((b) => (
          <li key={b.id} className="flex items-start gap-1 rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)] hover:border-blue/40">
            <Link href={`/knowledge/boards/${b.id}`} className="min-w-0 flex-1 p-4">
              <p className="truncate font-medium text-navy">{b.title}</p>
              <p className="text-sm text-muted">{b.nodes === 1 ? "1 item" : `${b.nodes} items`}, updated {new Date(b.updated_at).toLocaleDateString()}</p>
            </Link>
            <div className="p-2">
              <Menu
                label={`Actions for ${b.title}`}
                align="end"
                className="w-44"
                trigger={<MoreHorizontal className="size-4" aria-hidden />}
                triggerClassName="flex size-9 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-canvas hover:text-ink pointer-coarse:size-11"
              >
                {(close) => (
                  <>
                    <MenuItem icon={<Pencil className="size-4 text-muted" aria-hidden />} onClick={() => { close(); setDialog({ kind: "rename", board: b }); }}>Rename</MenuItem>
                    <MenuItem icon={<Copy className="size-4 text-muted" aria-hidden />} onClick={() => { close(); void duplicate(b.id); }}>Duplicate</MenuItem>
                    <MenuItem tone="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => { close(); setDialog({ kind: "delete", board: b }); }}>Delete</MenuItem>
                  </>
                )}
              </Menu>
            </div>
          </li>
        ))}
      </ul>
      <BoardDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        onCreated={(b) => router.push(`/knowledge/boards/${b.id}`)}
        onRenamed={() => void boards.reload()}
        onDeleted={(id) => {
          if (id === lastBoard) setLastBoard(null);
          void boards.reload();
        }}
      />
    </div>
  );
}
