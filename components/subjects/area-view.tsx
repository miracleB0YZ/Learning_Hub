"use client";

import { AlertTriangle, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { subjectActions, useSubjectsInArea } from "@/lib/subjects/subjects-store";
import { getLearningArea, type LearningAreaId, type Subject } from "@/lib/subjects/types";
import { SubjectForm } from "./subject-form";

type DialogState = { mode: "closed" } | { mode: "create" } | { mode: "edit"; subject: Subject } | { mode: "delete"; subject: Subject };


export function AreaView({ areaId }: { areaId: LearningAreaId }) {
  const area = getLearningArea(areaId);
  const state = useSubjectsInArea(areaId);
  const [dialog, setDialog] = useState<DialogState>({ mode: "closed" });
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const close = () => {
    setDialog({ mode: "closed" });
    setDeleteError(null);
  };
  const tone = area.accent === "blue" ? "bg-blue-soft text-blue" : "bg-green-soft text-green";

  return (
    <div>
      <PageHeader
        eyebrow="Learning area"
        title={area.name}
        description={area.description}
        actions={
          <Button onClick={() => setDialog({ mode: "create" })}>
            <Plus className="size-4" aria-hidden /> Add subject
          </Button>
        }
      />

      {state.status === "loading" && (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading subjects">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-28 animate-pulse rounded-[var(--radius-card)] border border-line bg-surface" />
          ))}
        </ul>
      )}

      {state.status === "error" && (
        <div role="alert" className="flex items-start gap-3 rounded-[var(--radius-card)] bg-danger-soft p-4 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{state.message} Your saved data has not been changed.</p>
        </div>
      )}

      {state.status === "ready" && state.subjects.length === 0 && (
        <EmptyState
          icon={FolderPlus}
          title={`No ${area.name.toLowerCase()} subjects yet`}
          description="Add a subject to group its textbooks, notes, flashcards, and knowledge connections in one workspace."
        >
          <Button onClick={() => setDialog({ mode: "create" })}>
            <Plus className="size-4" aria-hidden /> Add your first subject
          </Button>
        </EmptyState>
      )}

      {state.status === "ready" && state.subjects.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {state.subjects.map((subject) => (
            <li
              key={subject.id}
              className="group relative flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)] transition-colors hover:border-blue/40"
            >
              <div className="flex items-start gap-3">
                <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${tone}`} aria-hidden>
                  {[...subject.name][0]}
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/subjects/${subject.id}`}
                    className="font-medium text-ink after:absolute after:inset-0 hover:text-blue"
                    lang={subject.languageCode}
                  >
                    {subject.name}
                  </Link>
                  {subject.description && (
                    <p className="mt-0.5 line-clamp-2 text-sm text-muted">{subject.description}</p>
                  )}
                </div>
              </div>
              <div className="relative z-10 mt-auto flex justify-end gap-1 pt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Edit ${subject.name}`}
                  onClick={() => setDialog({ mode: "edit", subject })}
                >
                  <Pencil className="size-3.5" aria-hidden /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${subject.name}`}
                  onClick={() => setDialog({ mode: "delete", subject })}
                >
                  <Trash2 className="size-3.5" aria-hidden /> Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={dialog.mode === "create" || dialog.mode === "edit"} title={dialog.mode === "edit" ? "Edit subject" : "Add subject"} onClose={close}>
        {(dialog.mode === "create" || dialog.mode === "edit") && (
          <SubjectForm
            initial={dialog.mode === "edit" ? dialog.subject : undefined}
            defaultArea={areaId}
            onCancel={close}
            onSubmit={async (input) => {
              if (dialog.mode === "edit") await subjectActions.update(dialog.subject.id, input);
              else await subjectActions.create(input);
              close();
            }}
          />
        )}
      </Dialog>

      <Dialog open={dialog.mode === "delete"} title="Delete subject?" onClose={close}>
        {dialog.mode === "delete" && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">
              <strong className="text-ink">{dialog.subject.name}</strong> will be removed. Documents, notes, and cards are not
              deleted with it; in later phases they will simply become unassigned.
            </p>
            {deleteError && <p role="alert" className="text-sm text-danger">{deleteError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>Cancel</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  try {
                    await subjectActions.remove(dialog.subject.id);
                    close();
                  } catch (error) {
                    setDeleteError(error instanceof Error ? error.message : "Could not delete the subject.");
                  }
                }}
              >
                Delete subject
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
