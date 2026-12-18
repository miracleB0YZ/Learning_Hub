import { GraduationCap } from "lucide-react";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-navy text-white">
            <GraduationCap className="size-5" aria-hidden />
          </span>
          <p className="text-sm font-semibold tracking-wide text-navy">MY LEARNING HUB</p>
          <p className="text-xs text-muted">Your Knowledge. Anywhere. Anytime.</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-[var(--shadow-card)]">
          {children}
        </div>
      </div>
    </main>
  );
}
