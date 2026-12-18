"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/is-configured";
import { Field, FormMessage, NotConfigured } from "./form-parts";

const MIN_LENGTH = 12;

export function ResetPasswordForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!isSupabaseConfigured()) return <NotConfigured />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    if (password.length < MIN_LENGTH) {
      setError(`Use at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setPending(true);
    setError(null);
    const { error } = await getSupabaseBrowserClient().auth.updateUser({ password });
    if (error) {
      setPending(false);
      setError(
        error.code === "same_password"
          ? "Choose a password you haven't used for this account."
          : error.code === "weak_password"
            ? "That password is too weak. Try a longer one."
            : "Your reset link has expired. Request a new one.",
      );
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <h1 className="text-lg font-semibold text-navy">Choose a new password</h1>
      <Field id="password" name="password" type="password" label="New password" autoComplete="new-password" minLength={MIN_LENGTH} required autoFocus />
      <Field id="confirm" name="confirm" type="password" label="Confirm new password" autoComplete="new-password" required />
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Saving…" : "Save password"}
      </Button>
    </form>
  );
}
