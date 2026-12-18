import type { ComponentProps } from "react";

export const inputClass =
  "w-full rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2.5 text-base text-ink placeholder:text-muted/70 focus:border-blue focus:outline-none sm:text-sm";

export function Field({ label, id, ...props }: ComponentProps<"input"> & { label: string; id: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input id={id} className={inputClass} {...props} />
    </div>
  );
}

export function FormMessage({ tone, children }: { tone: "error" | "success"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-[var(--radius-control)] px-3 py-2 text-sm ${
        tone === "error" ? "bg-danger-soft text-danger" : "bg-green-soft text-green"
      }`}
    >
      {children}
    </p>
  );
}

export function NotConfigured() {
  return (
    <FormMessage tone="error">
      Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local and
      restart the app.
    </FormMessage>
  );
}
