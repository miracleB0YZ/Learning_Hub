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

/**
 * Values pasted into a hosting dashboard often pick up surrounding quotes,
 * spaces or a trailing newline. Remove those so a correct value is not
 * rejected for them.
 */
export function cleanEnvValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1).trim();
  return v || undefined;
}

export function checkSupabasePublicEnv(
  rawUrl: string | undefined,
  rawPublishableKey: string | undefined,
): SupabasePublicEnv {
  const url = cleanEnvValue(rawUrl);
  const publishableKey = cleanEnvValue(rawPublishableKey);
  if (!url) throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_URL is not set (.env.local locally, or the host's environment variables at build time).");
  if (!publishableKey)
    throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set (.env.local locally, or the host's environment variables at build time).");

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SupabaseConfigError(
      "NEXT_PUBLIC_SUPABASE_URL is not a valid URL. It should look like https://<project-ref>.supabase.co.",
    );
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !isLocal)
    throw new SupabaseConfigError("NEXT_PUBLIC_SUPABASE_URL must use https.");

  if (publishableKey.startsWith("sb_secret_"))
    throw new SupabaseConfigError(
      "A secret key was put in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Remove it now and rotate it in the Supabase dashboard: NEXT_PUBLIC_ values are sent to the browser.",
    );
  if (publishableKey.startsWith("eyJ"))
    throw new SupabaseConfigError(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a legacy JWT key. Use the publishable key starting with sb_publishable_ (Project Settings → API Keys).",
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
