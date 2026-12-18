/** Routes reachable without signing in. Everything else requires the owner. */
export const PUBLIC_PATHS = ["/sign-in", "/forgot-password", "/auth/callback"] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Only allow redirects back to a path inside this app, never to another
 * origin (prevents open redirects through ?next=).
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
