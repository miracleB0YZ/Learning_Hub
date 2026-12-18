"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/is-configured";
import { Field, FormMessage, NotConfigured } from "./form-parts";

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!isSupabaseConfigured()) return <NotConfigured />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    if (!email) {
      setError("Enter your email.");
      return;
    }
    setPending(true);
    setError(null);
    const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
    const { error } = await getSupabaseBrowserClient().auth.resetPasswordForEmail(email, { redirectTo });
    setPending(false);
    if (error && error.status === 429) {
      setError("Too many requests. Wait a few minutes and try again.");
      return;
    }
    // Show the same confirmation whether or not the address exists.
    setSent(true);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <h1 className="text-lg font-semibold text-navy">Reset your password</h1>
      {sent ? (
        <FormMessage tone="success">
          If that address belongs to the owner account, a reset link is on its way. Open it on this device and in this browser.
        </FormMessage>
      ) : (
        <>
          <p className="text-sm text-muted">Enter your email and we&apos;ll send you a link to choose a new password.</p>
          <Field id="email" name="email" type="email" label="Email" autoComplete="username" required autoFocus />
          {error && <FormMessage tone="error">{error}</FormMessage>}
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "Sending…" : "Send reset link"}
          </Button>
        </>
      )}
      <Link href="/sign-in" className="text-center text-sm text-blue hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}
