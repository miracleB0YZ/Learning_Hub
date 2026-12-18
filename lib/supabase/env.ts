/**
 * Public Supabase configuration. Only the project URL and the *publishable*
 * key may be used here: both are safe to ship to the browser because every
 * table and bucket is protected by Row Level Security.
 *
 * Secret keys (sb_secret_…) and the legacy service_role key must never be
 * read by this module or prefixed with NEXT_PUBLIC_.
 */
export interface SupabasePublicEnv {
  url: string;
  publishableKey: string;
}

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

export function checkSupabasePublicEnv(
  url: string | undefined,
  publishableKey: string | undefined,
): SupabasePublicEnv {
  if (!url) throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_URL is not set in .env.local.");
  if (!publishableKey)
    throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set in .env.local.");

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_URL is not a valid URL.");
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !isLocal)
    throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_URL must use https.");

  if (publishableKey.startsWith("sb_secret_"))
    throw new SupabaseConfigError(
      "A secret key was put in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Remove it now and rotate it in the Supabase dashboard: NEXT_PUBLIC_ values are sent to the browser.",
    );
  if (!publishableKey.startsWith("sb_publishable_"))
    throw new SupabaseConfigError(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY should be a publishable key starting with sb_publishable_ (Project Settings → API Keys).",
    );

  return { url: parsed.origin, publishableKey };
}

/**
 * Next.js inlines NEXT_PUBLIC_ variables only when they are referenced
 * literally, so read them here by name.
 */
export function getSupabasePublicEnv(): SupabasePublicEnv {
  return checkSupabasePublicEnv(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
