"use client";

import { Frame, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CloudRequired, ErrorBlock, InlineError, LoadingBlock } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Label, TextInput } from "@/components/ui/fields";
import { useAsync } from "@/lib/hooks/use-async";
import { useDb } from "@/lib/hooks/use-db";
import { type Board, createBoard, deleteBoard, listBoards } from "@/lib/services/boards";

export function BoardsList() {
  const db = useDb();
  const router = useRouter();
  const boards = useAsync(() => (db ? listBoards(db) : Promise.resolve([])), [db]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!db) return <CloudRequired feature="Canvas boards" />;
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Arrange notes, pages, formulas and ideas freely. Arrows on a board are visual and don&apos;t change your knowledge graph.</p>
        <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New board</Button>
      </div>
      {boards.status === "error" && <ErrorBlock message={boards.error} onRetry={boards.reload} />}
      {boards.status === "loading" && !boards.data && <LoadingBlock rows={2} />}
      {boards.data && boards.data.length === 0 && (
        <EmptyState icon={Frame} title="No canvas boards yet" description="Create a board to map out a chapter, a project, or how concepts fit together.">
          <Button size="sm" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New board</Button>
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(boards.data ?? []).map((b) => (
          <li key={b.id} className="flex items-start gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <Link href={`/knowledge/boards/${b.id}`} className="min-w-0 flex-1">
              <p className="truncate font-medium text-navy hover:text-blue">{b.title}</p>
              <p className="text-xs text-muted">{b.nodes} item{b.nodes === 1 ? "" : "s"} · updated {new Date(b.updated_at).toLocaleDateString()}</p>
            </Link>
            <button type="button" onClick={() => setDeleting(b)} aria-label={`Delete ${b.title}`} className="rounded p-1 text-muted hover:text-danger"><Trash2 className="size-4" aria-hidden /></button>
          </li>
        ))}
      </ul>
      <InlineError message={error} />

      <Dialog open={creating} title="New canvas board" onClose={() => setCreating(false)}>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const b = await createBoard(db, name);
              router.push(`/knowledge/boards/${b.id}`);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not create the board.");
              setCreating(false);
            }
          }}
        >
          <div>
            <Label htmlFor="board-name">Name</Label>
            <TextInput id="board-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="e.g. Chapter 3: AC circuits" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
            <Button type="submit" disabled={!name.trim()}>Create</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(deleting)} title="Delete this board?" onClose={() => setDeleting(null)}>
        <p className="mb-4 text-sm text-muted">
          <strong className="text-ink">{deleting?.title}</strong> and everything placed on it will be deleted. The notes, documents and formulas themselves are not affected. This can&apos;t be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={async () => {
              try {
                await deleteBoard(db, deleting!.id);
                setDeleting(null);
                await boards.reload();
              } catch (e) {
                setDeleting(null);
                setError(e instanceof Error ? e.message : "Could not delete.");
              }
            }}
          >
            Delete board
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
