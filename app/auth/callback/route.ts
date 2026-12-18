import { type NextRequest, NextResponse } from "next/server";
import { safeNextPath } from "@/lib/auth/routes";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Handles links from Supabase emails (password recovery, email change).
 * Exchanges the one-time code for a session, then continues to `next`.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await getSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, origin));
  }

  const url = new URL("/sign-in", origin);
  url.searchParams.set("error", "link");
  return NextResponse.redirect(url);
}
