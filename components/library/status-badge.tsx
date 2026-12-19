import type { DocumentStatus } from "@/lib/services/documents";

const MAP: Record<DocumentStatus, { label: string; cls: string }> = {
  uploading: { label: "Uploading", cls: "bg-blue-soft text-blue" },
  uploaded: { label: "Uploaded", cls: "bg-blue-soft text-blue" },
  processing: { label: "Processing", cls: "bg-blue-soft text-blue" },
  ready: { label: "Ready", cls: "bg-green-soft text-green" },
  failed: { label: "Problem", cls: "bg-danger-soft text-danger" },
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const s = MAP[status];
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${s.cls}`}>{s.label}</span>;
}
