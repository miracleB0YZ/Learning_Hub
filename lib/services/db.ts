import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

export type Db = SupabaseClient;

/** Turns PostgREST errors into messages a person can act on. */
export function friendlyError(error: PostgrestError | { message: string; code?: string }): Error {
  const code = "code" in error ? error.code : undefined;
  if (code === "23505") return new Error("Something with this name already exists.");
  if (code === "42501") return new Error("You are signed out or don't have access. Sign in again.");
  // Messages written by our own database functions.
  if (code === "22023") return new Error(error.message);
  if (code === "23503") return new Error("A linked item no longer exists. Refresh and try again.");
  if (code === "23514") return new Error("Some values are out of range or too long.");
  if (code === "PGRST205" || code === "42P01" || code === "PGRST202" || code === "PGRST204" || code === "42703")
    return new Error("The database is missing recent changes. Apply the migrations in supabase/migrations.");
  if (/Failed to fetch|NetworkError|fetch failed/i.test(error.message))
    return new Error("Can't reach the server. Check your connection; your changes have not been saved yet.");
  return new Error(error.message);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function must<T = any>(res: { data: unknown; error: PostgrestError | null }): T {
  if (res.error) throw friendlyError(res.error);
  return res.data as T;
}

const PAGE = 1000;

/** Reads every row of a query. The API returns at most 1000 rows per request. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const rows = must(await page(out.length, out.length + PAGE - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** Escapes % and _ for ilike patterns. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Normalises a free-text tag list. */
export function cleanTags(tags: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const t of tags) {
    const v = t.normalize("NFC").trim().replace(/^#/, "").replace(/\s+/g, "-").slice(0, 40);
    if (v) out.set(v.toLocaleLowerCase(), v);
  }
  return [...out.values()].slice(0, 50);
}

export async function currentUserId(db: Db): Promise<string> {
  const { data } = await db.auth.getUser();
  if (!data.user) throw new Error("You are signed out. Sign in again.");
  return data.user.id;
}
