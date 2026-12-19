import type { NextRequest } from "next/server";
import { updateSupabaseSession } from "@/lib/supabase/proxy-session";

export function proxy(request: NextRequest) {
  return updateSupabaseSession(request);
}

export const config = {
  // Skip static assets and images.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|pdfjs/|sqljs/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
