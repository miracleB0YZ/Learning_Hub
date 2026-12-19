import { type Db, must } from "./db.ts";

export interface Overview {
  documents: number;
  notes: number;
  connections: number;
  cards: number;
  reviews: number;
  dueNow: number;
  pagesTracked: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST filter builders are generic per table
async function count(db: Db, table: string, filter?: (q: any) => any): Promise<number> {
  let q = db.from(table).select("*", { count: "exact", head: true });
  if (filter) q = filter(q);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/** Counts of real stored records only. Nothing is estimated. */
export async function overview(db: Db, now = new Date()): Promise<Overview> {
  const [documents, notes, links, relationships, cards, reviews, dueNow, pagesTracked] = await Promise.all([
    count(db, "documents"),
    count(db, "notes"),
    count(db, "note_links", (q) => q.not("target_note_id", "is", null)),
    count(db, "knowledge_relationships"),
    count(db, "flashcards"),
    count(db, "review_logs"),
    count(db, "review_states", (q) => q.lte("due", now.toISOString())),
    count(db, "reading_progress"),
  ]);
  return { documents, notes, connections: links + relationships, cards, reviews, dueNow, pagesTracked };
}

export interface ActivityDay {
  day: string; // YYYY-MM-DD in local time
  reviews: number;
  notes: number;
  reading: number;
}

/** Daily activity for the last N days, from review logs, note edits and reading saves. */
export async function activity(db: Db, days = 30, now = new Date()): Promise<ActivityDay[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const [reviews, notes, reading] = await Promise.all([
    db.from("review_logs").select("reviewed_at").gte("reviewed_at", since).limit(20000),
    db.from("notes").select("updated_at").gte("updated_at", since).limit(20000),
    db.from("reading_progress").select("client_updated_at").gte("client_updated_at", since).limit(20000),
  ]);
  const key = (iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const map = new Map<string, ActivityDay>();
  for (let i = days - 1; i >= 0; i--) {
    const k = key(new Date(now.getTime() - i * 86_400_000).toISOString());
    map.set(k, { day: k, reviews: 0, notes: 0, reading: 0 });
  }
  for (const r of must(reviews) as { reviewed_at: string }[]) { const d = map.get(key(r.reviewed_at)); if (d) d.reviews++; }
  for (const n of must(notes) as { updated_at: string }[]) { const d = map.get(key(n.updated_at)); if (d) d.notes++; }
  for (const r of must(reading) as { client_updated_at: string }[]) { const d = map.get(key(r.client_updated_at)); if (d) d.reading++; }
  return [...map.values()];
}

export interface SubjectActivity {
  subject_id: string;
  documents: number;
  notes: number;
  cards: number;
}

export async function subjectCounts(db: Db): Promise<Map<string, SubjectActivity>> {
  const [docs, notes, cards] = await Promise.all([
    db.from("documents").select("subject_id").not("subject_id", "is", null),
    db.from("notes").select("subject_id").not("subject_id", "is", null),
    db.from("flashcards").select("subject_id").not("subject_id", "is", null),
  ]);
  const map = new Map<string, SubjectActivity>();
  const get = (id: string) => map.get(id) ?? (map.set(id, { subject_id: id, documents: 0, notes: 0, cards: 0 }), map.get(id)!);
  for (const r of must(docs) as { subject_id: string }[]) get(r.subject_id).documents++;
  for (const r of must(notes) as { subject_id: string }[]) get(r.subject_id).notes++;
  for (const r of must(cards) as { subject_id: string }[]) get(r.subject_id).cards++;
  return map;
}
