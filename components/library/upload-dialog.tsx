"use client";

import { CheckCircle2, FileUp, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { InlineError } from "@/components/data/states";
import { SubjectSelect } from "@/components/subjects/subject-select";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label, TextInput } from "@/components/ui/fields";
import { formatBytes, titleFromFilename } from "@/lib/library/pdf-validate";
import { preflight, type UploadProgress, uploadPdf } from "@/lib/library/upload";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DocumentRecord } from "@/lib/services/documents";

interface Item {
  key: string;
  file: File;
  title: string;
  status: "checking" | "ready" | "invalid" | "uploading" | "processing" | "done" | "failed";
  fraction: number;
  message?: string;
  prepared?: { data: ArrayBuffer; sha: string };
  duplicate?: DocumentRecord | null;
  documentId?: string;
}

export function UploadDialog({ db, open, onClose, onUploaded, defaultSubjectId = null }: { db: SupabaseClient; open: boolean; onClose: () => void; onUploaded: () => void; defaultSubjectId?: string | null }) {
  const [items, setItems] = useState<Item[]>([]);
  const [subjectId, setSubjectId] = useState<string | null>(defaultSubjectId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const patch = (key: string, p: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  async function addFiles(files: FileList | File[]) {
    const added: Item[] = [...files].map((file) => ({ key: crypto.randomUUID(), file, title: titleFromFilename(file.name), status: "checking", fraction: 0 }));
    setItems((list) => [...list, ...added]);
    for (const item of added) {
      try {
        const r = await preflight(db, item.file);
        if (r.ok) patch(item.key, { status: "ready", prepared: { data: r.data, sha: r.sha }, duplicate: r.duplicate });
        else patch(item.key, { status: "invalid", message: r.reason });
      } catch (e) {
        patch(item.key, { status: "invalid", message: e instanceof Error ? e.message : "Could not read the file." });
      }
    }
  }

  async function startUpload() {
    setBusy(true);
    setError(null);
    let anyDone = false;
    for (const item of items.filter((i) => i.status === "ready")) {
      try {
        const doc = await uploadPdf(db, item.file, item.prepared!, { title: item.title, subject_id: subjectId }, (p: UploadProgress) =>
          patch(item.key, { status: p.phase === "checking" ? "uploading" : p.phase, fraction: p.fraction, message: p.message }),
        );
        patch(item.key, { status: "done", documentId: doc.id, message: undefined });
        anyDone = true;
      } catch (e) {
        patch(item.key, { status: "failed", message: e instanceof Error ? e.message : "Upload failed." });
      }
    }
    setBusy(false);
    if (anyDone) onUploaded();
  }

  function close() {
    if (busy) return;
    setItems([]);
    setError(null);
    onClose();
  }

  const ready = items.filter((i) => i.status === "ready").length;

  return (
    <Dialog open={open} title="Upload PDFs" onClose={close}>
      <div className="flex flex-col gap-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void addFiles(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed px-4 py-6 text-center ${dragOver ? "border-blue bg-blue-soft" : "border-line bg-canvas"}`}
        >
          <FileUp className="size-6 text-blue" aria-hidden />
          <p className="text-sm text-muted">Drop PDF files here, or</p>
          <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
            Choose files
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <p className="text-xs text-muted">PDF only, up to 50 MB each. Files are stored privately in your account.</p>
        </div>

        <div>
          <Label htmlFor="upload-subject">Subject for these files</Label>
          <SubjectSelect id="upload-subject" value={subjectId} onChange={setSubjectId} />
        </div>

        {items.length > 0 && (
          <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {items.map((item) => (
              <li key={item.key} className="rounded-[var(--radius-control)] border border-line p-3">
                <div className="flex items-center gap-2">
                  <StatusIcon status={item.status} />
                  {item.status === "ready" ? (
                    <TextInput aria-label="Title" value={item.title} onChange={(e) => patch(item.key, { title: e.target.value })} className="py-1" />
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
                  )}
                  <span className="shrink-0 text-xs text-muted">{formatBytes(item.file.size)}</span>
                </div>
                {(item.status === "uploading" || item.status === "processing") && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuenow={Math.round(item.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-blue transition-[width]" style={{ width: `${Math.round(item.fraction * 100)}%` }} />
                  </div>
                )}
                {item.message && <p className={`mt-1 text-xs ${item.status === "invalid" || item.status === "failed" ? "text-danger" : "text-muted"}`}>{item.message}</p>}
                {item.duplicate && item.status === "ready" && (
                  <p className="mt-1 text-xs text-muted">
                    You already have this exact file as{" "}
                    <Link className="text-blue hover:underline" href={`/library/${item.duplicate.id}`}>
                      {item.duplicate.title}
                    </Link>
                    . Uploading again creates a second copy.
                  </p>
                )}
                {item.status === "done" && item.documentId && (
                  <Link href={`/reader/${item.documentId}`} className="mt-1 inline-block text-xs font-medium text-blue hover:underline">
                    Open in Study Reader
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}

        <InlineError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>
            {items.some((i) => i.status === "done") ? "Close" : "Cancel"}
          </Button>
          <Button onClick={startUpload} disabled={busy || ready === 0}>
            {busy ? "Uploading…" : ready > 1 ? `Upload ${ready} files` : "Upload"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function StatusIcon({ status }: { status: Item["status"] }) {
  if (status === "done") return <CheckCircle2 className="size-4 shrink-0 text-green" aria-label="Uploaded" />;
  if (status === "invalid" || status === "failed") return <XCircle className="size-4 shrink-0 text-danger" aria-label="Failed" />;
  if (status === "ready") return <FileUp className="size-4 shrink-0 text-muted" aria-label="Ready" />;
  return <Loader2 className="size-4 shrink-0 animate-spin text-blue" aria-label="Working" />;
}
