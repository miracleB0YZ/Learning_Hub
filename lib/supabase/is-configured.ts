import { checkSupabasePublicEnv } from "./env";

/** True when the Supabase URL and publishable key are present and valid. */
export function isSupabaseConfigured(): boolean {
  try {
    checkSupabasePublicEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    return true;
  } catch {
    return false;
  }
}
