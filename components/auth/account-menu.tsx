"use client";

import { LogOut, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/is-configured";

/** Owner's email and a sign-out button. Hidden in local-only mode. */
export function AccountMenu() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseBrowserClient();
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, [configured]);

  if (!configured) {
    return (
      <p className="px-3 text-xs text-muted">
        Local mode: data is saved in this browser only.
      </p>
    );
  }

  async function signOut() {
    setSigningOut(true);
    // "local" signs out this device only; other devices stay signed in.
    await getSupabaseBrowserClient().auth.signOut({ scope: "local" });
    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <div className="flex items-center gap-2 px-1">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-canvas text-muted">
        <UserRound className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-ink" title={email ?? undefined}>
        {email ?? "Signed in"}
      </span>
      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        className="flex size-8 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-canvas hover:text-ink disabled:opacity-50"
        aria-label="Sign out of this device"
        title="Sign out of this device"
      >
        <LogOut className="size-4" aria-hidden />
      </button>
    </div>
  );
}
