import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
  compact?: boolean;
}

/** Explains why an area is empty and what the user can do next. */
export function EmptyState({ icon: Icon, title, description, children, compact }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-line bg-canvas/60 text-center ${
        compact ? "px-4 py-6" : "px-6 py-12"
      }`}
    >
      <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-blue-soft text-blue">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 max-w-md text-sm text-muted">{description}</p>
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
