"use client";

import { useId, useState } from "react";
import { InlineError } from "@/components/data/states";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label, TextInput } from "@/components/ui/fields";
import { useDb } from "@/lib/hooks/use-db";
import { type Board, createBoard, deleteBoard, renameBoard } from "@/lib/services/boards";

export type BoardDialog = { kind: "create" } | { kind: "rename" | "delete"; board: Pick<Board, "id" | "title"> };

interface Props {
  dialog: BoardDialog | null;
  onClose: () => void;
  onCreated: (board: Board) => void;
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Create, rename and delete, shared by the board list and the open board. */
export function BoardDialogs({ dialog, onClose, onCreated, onRenamed, onDeleted }: Props) {
  const title = dialog?.kind === "create" ? "New board" : dialog?.kind === "rename" ? "Rename board" : "Delete this board?";
  return (
    <Dialog open={Boolean(dialog)} title={title} onClose={onClose}>
      {dialog?.kind === "delete" && <DeleteForm board={dialog.board} onClose={onClose} onDeleted={onDeleted} />}
      {(dialog?.kind === "create" || dialog?.kind === "rename") && (
        <NameForm board={dialog.kind === "rename" ? dialog.board : null} onClose={onClose} onCreated={onCreated} onRenamed={onRenamed} />
      )}
    </Dialog>
  );
}

function NameForm({ board, onClose, onCreated, onRenamed }: { board: Pick<Board, "id" | "title"> | null } & Pick<Props, "onClose" | "onCreated" | "onRenamed">) {
  const db = useDb()!;
  const uid = useId();
  const [name, setName] = useState(board?.title ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          if (board) {
            await renameBoard(db, board.id, name);
            onRenamed(board.id, name.trim());
          } else onCreated(await createBoard(db, name));
          onClose();
        } catch (err) {
          setError(message(err, "The board could not be saved."));
          setBusy(false);
        }
      }}
    >
      <div>
        <Label htmlFor={`${uid}-name`}>Name</Label>
        <TextInput id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoFocus placeholder="e.g. Chapter 3: AC circuits" />
      </div>
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={busy || !name.trim()}>{board ? "Rename" : "Create board"}</Button>
      </div>
    </form>
  );
}

function DeleteForm({ board, onClose, onDeleted }: { board: Pick<Board, "id" | "title"> } & Pick<Props, "onClose" | "onDeleted">) {
  const db = useDb()!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        <strong className="text-ink">{board.title}</strong>, its text cards and its connections will be deleted. The notes, textbooks, formulas and vocabulary shown on it are kept. This can&apos;t be undone.
      </p>
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button
          variant="danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await deleteBoard(db, board.id);
              onDeleted(board.id);
              onClose();
            } catch (e) {
              setError(message(e, "The board could not be deleted."));
              setBusy(false);
            }
          }}
        >
          Delete board
        </Button>
      </div>
    </div>
  );
}
