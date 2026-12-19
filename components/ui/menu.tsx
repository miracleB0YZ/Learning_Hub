"use client";

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

interface MenuProps {
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  align?: "start" | "end";
  side?: "top" | "bottom";
  disabled?: boolean;
  className?: string;
  children: (close: () => void) => ReactNode;
}

/** A small pop-up list of actions. Closes on Escape, an outside press, or when its page is hidden. */
export function Menu({ label, trigger, triggerClassName = "", align = "start", side = "bottom", disabled, className = "w-56", children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Next.js keeps visited pages mounted but hidden; a menu must not stay open there.
  useLayoutEffect(() => () => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    // Capture phase: the canvas stops pointer events from bubbling.
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button ref={button} type="button" aria-label={label} title={label} aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)} className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <div
          role="group"
          aria-label={label}
          className={`absolute z-30 max-h-[min(36rem,70dvh)] overflow-y-auto [scrollbar-width:thin] rounded-[var(--radius-card)] border border-line bg-surface p-1 shadow-[var(--shadow-pop)] ${side === "top" ? "bottom-full mb-2" : "top-full mt-1"} ${align === "end" ? "right-0" : "left-0"} ${className}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, onClick, tone = "default", active }: { icon?: ReactNode; children: ReactNode; onClick: () => void; tone?: "default" | "danger"; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`flex min-h-9 w-full items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1.5 text-left text-sm hover:bg-canvas pointer-coarse:min-h-11 ${tone === "danger" ? "text-danger" : active ? "font-medium text-blue" : "text-ink"}`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}
