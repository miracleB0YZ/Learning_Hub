import { addDays, dayKey, dayStart } from "../review/day.ts";
import { type Db, fetchAll, must } from "./db.ts";
import { dueCounts, getReviewSettings } from "./review.ts";

export interface Overview {
  documents: number;
  notes: number;
  connections: number;
  cards: number;
  reviews: number;
  /** Started cards due by the end of today. */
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
  const [documents, notes, links, relationships, cards, reviews, due, pagesTracked] = await Promise.all([
    count(db, "documents"),
    count(db, "notes"),
    count(db, "note_links", (q) => q.not("target_note_id", "is", null)),
    count(db, "knowledge_relationships"),
    count(db, "flashcards"),
    count(db, "review_logs"),
    dueCounts(db, now),
    count(db, "reading_progress"),
  ]);
  return { documents, notes, connections: links + relationships, cards, reviews, dueNow: due.due, pagesTracked };
}

export interface ActivityDay {
  day: string; // YYYY-MM-DD in the owner's time zone
  reviews: number;
  notes: number;
  reading: number;
}

/** Daily activity for the last N days, from review logs, note edits and reading saves. */
export async function activity(db: Db, days = 30, now = new Date()): Promise<ActivityDay[]> {
  const tz = (await getReviewSettings(db)).timezone;
  const today = dayKey(now, tz);
  const since = dayStart(addDays(today, 1 - days), tz).toISOString();
  const times = (table: string, col: string) => fetchAll<Record<string, string>>((from, to) => db.from(table).select(col).gte(col, since).order(col).range(from, to)).then((r) => r.map((x) => x[col]));
  const [reviews, notes, reading] = await Promise.all([times("review_logs", "reviewed_at"), times("notes", "updated_at"), times("reading_progress", "client_updated_at")]);
  const map = new Map<string, ActivityDay>();
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    map.set(day, { day, reviews: 0, notes: 0, reading: 0 });
  }
  const add = (list: string[], k: "reviews" | "notes" | "reading") => {
    for (const at of list) { const d = map.get(dayKey(at, tz)); if (d) d[k]++; }
  };
  add(reviews, "reviews");
  add(notes, "notes");
  add(reading, "reading");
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
