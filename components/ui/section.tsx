import Link from "next/link";
import type { ReactNode } from "react";

interface SectionProps {
  title: string;
  description?: string;
  action?: { href: string; label: string };
  children: ReactNode;
  className?: string;
}

/** A titled block on a page. Uses a light surface, not a heavy card. */
export function Section({ title, description, action, children, className = "" }: SectionProps) {
  return (
    <section
      className={`min-w-0 rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)] ${className}`}
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
        </div>
        {action && (
          <Link href={action.href} className="shrink-0 text-sm font-medium text-blue hover:underline">
            {action.label}
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}
