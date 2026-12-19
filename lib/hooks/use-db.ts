"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/is-configured";

/** The signed-in owner's Supabase client, or null in local-only mode. */
export function useDb(): SupabaseClient | null {
  return isSupabaseConfigured() ? getSupabaseBrowserClient() : null;
}
