import type { ComponentProps, ReactNode } from "react";

export const controlClass =
  "w-full rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2 text-base text-ink placeholder:text-muted/70 focus:border-blue focus:outline-none disabled:opacity-60 sm:text-sm";

export function Label({ htmlFor, children, hint }: { htmlFor: string; children: ReactNode; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
      {children} {hint && <span className="font-normal text-muted">({hint})</span>}
    </label>
  );
}

export function TextInput(props: ComponentProps<"input">) {
  return <input {...props} className={`${controlClass} ${props.className ?? ""}`} />;
}

export function TextArea(props: ComponentProps<"textarea">) {
  return <textarea {...props} className={`${controlClass} ${props.className ?? ""}`} />;
}

export function Select(props: ComponentProps<"select">) {
  return <select {...props} className={`${controlClass} ${props.className ?? ""}`} />;
}

export function Chip({ children, onRemove, tone = "neutral" }: { children: ReactNode; onRemove?: () => void; tone?: "neutral" | "blue" | "green" }) {
  const tones = { neutral: "bg-canvas text-muted border-line", blue: "bg-blue-soft text-navy border-blue/20", green: "bg-green-soft text-green border-green/20" };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${tones[tone]}`}>
      {children}
      {onRemove && (
        <button type="button" onClick={onRemove} className="-mr-0.5 rounded-full px-1 hover:bg-ink/10" aria-label="Remove">
          ×
        </button>
      )}
    </span>
  );
}
