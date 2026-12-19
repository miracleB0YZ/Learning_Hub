"use client";

import { ChevronDown, Copy, Frame, LayoutGrid, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { type BoardDialog, BoardDialogs } from "@/components/knowledge/board-dialogs";
import { LAST_BOARD_KEY } from "@/components/knowledge/workspace";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { useLocalValue } from "@/lib/hooks/use-local-value";
import { type Board, duplicateBoard, listBoards } from "@/lib/services/boards";

interface Props {
  board: Pick<Board, "id" | "title">;
  onRenamed: (title: string) => void;
  /** Opens a board, or the list of all boards for null. */
  onOpen: (id: string | null) => void;
  /** Finishes saving, so a copy includes the latest edits. */
  beforeCopy: () => Promise<void>;
}

/** Board name, a list of other boards, and board actions. */
export function BoardSwitcher({ board, onRenamed, onOpen, beforeCopy }: Props) {
  const db = useDb()!;
  const [dialog, setDialog] = useState<BoardDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setLastBoard] = useLocalValue(LAST_BOARD_KEY);

  async function duplicate() {
    setError(null);
    try {
      await beforeCopy();
      onOpen((await duplicateBoard(db, board.id)).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The board could not be duplicated.");
    }
  }

  return (
    <>
      <Menu
        label="Boards"
        className="w-64"
        trigger={
          <>
            <Frame className="size-4 shrink-0 text-blue" aria-hidden />
            <span className="truncate">{board.title}</span>
            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
          </>
        }
        triggerClassName="flex h-9 max-w-[min(18rem,50vw)] items-center gap-2 rounded-[var(--radius-card)] border border-line bg-surface px-3 text-sm font-medium text-navy shadow-[var(--shadow-card)] hover:bg-canvas pointer-coarse:h-11"
      >
        {(close) => (
          <>
            <OtherBoards current={board.id} onOpen={(id) => { close(); onOpen(id); }} />
            <MenuItem icon={<LayoutGrid className="size-4 text-muted" aria-hidden />} onClick={() => { close(); onOpen(null); }}>All boards</MenuItem>
            <MenuItem icon={<Plus className="size-4 text-muted" aria-hidden />} onClick={() => { close(); setDialog({ kind: "create" }); }}>New board</MenuItem>
            <div className="my-1 h-px bg-line" />
            <MenuItem icon={<Pencil className="size-4 text-muted" aria-hidden />} onClick={() => { close(); setDialog({ kind: "rename", board }); }}>Rename</MenuItem>
            <MenuItem icon={<Copy className="size-4 text-muted" aria-hidden />} onClick={() => { close(); void duplicate(); }}>Duplicate</MenuItem>
            <MenuItem tone="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => { close(); setDialog({ kind: "delete", board }); }}>Delete</MenuItem>
          </>
        )}
      </Menu>
      {error && <span role="alert" className="rounded bg-danger-soft px-2 py-1 text-xs text-danger">{error}</span>}
      <BoardDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        onCreated={(b) => onOpen(b.id)}
        onRenamed={(_, title) => onRenamed(title)}
        onDeleted={() => {
          setLastBoard(null);
          onOpen(null);
        }}
      />
    </>
  );
}

function OtherBoards({ current, onOpen }: { current: string; onOpen: (id: string) => void }) {
  const db = useDb()!;
  const boards = useAsync(() => listBoards(db), [db]);
  const others = (boards.data ?? []).filter((b) => b.id !== current).slice(0, 8);
  if (!others.length) return null;
  return (
    <>
      {others.map((b) => (
        <MenuItem key={b.id} icon={<Frame className="size-4 text-muted" aria-hidden />} onClick={() => onOpen(b.id)}>{b.title}</MenuItem>
      ))}
      <div className="my-1 h-px bg-line" />
    </>
  );
}
