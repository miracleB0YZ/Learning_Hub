/**
 * Saves an analysed Anki package. The work is split into steps that can each
 * be repeated: media is stored under its own checksum, decks are found by
 * name, and cards are saved in all-or-nothing batches that skip what is
 * already there. An interrupted import continues from where it stopped.
 */
import type { AnkiCard, AnkiMedia, Analysis } from "../anki/analyse.ts";
import { type ExistingCard, type ImportOptions, type Plan, sameFields, targetNames, withParents } from "../anki/plan.ts";
import { currentUserId, type Db, must } from "./db.ts";
import { listDecks, newCardState } from "./review.ts";

export const CARD_MEDIA_BUCKET = "card-media";

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
  keptEdited: number;
  media: number;
  unsupported: number;
  decks: number;
}

export interface CardImport {
  id: string;
  file_name: string;
  package_key: string;
  status: "importing" | "complete" | "undone";
  options: ImportOptions;
  total_cards: number;
  deck_ids: string[];
  created_at: string;
}

const COLS = "id, file_name, package_key, status, options, total_cards, deck_ids, created_at";
const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Tries again after a lost connection. Everything it is used for is safe to repeat. */
async function retry<T>(work: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (e) {
      if (i >= 3 || !/reach the server|fetch|network|timed? ?out|connection/i.test(e instanceof Error ? e.message : "")) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

export async function findExisting(db: Db, cards: readonly AnkiCard[]): Promise<ExistingCard[]> {
  const guids = [...new Set(cards.map((c) => c.guid))];
  const out: ExistingCard[] = [];
  for (const part of chunks(guids, 500)) out.push(...(await retry(async () => must<ExistingCard[]>(await db.rpc("find_card_sources", { p_guids: part })))));
  return out;
}

/** Which script-only fields recent imports added, newest first. */
export async function earlierFields(db: Db): Promise<string[][]> {
  const rows = must<{ options: ImportOptions }[]>(await db.from("card_imports").select("options").eq("status", "complete").order("created_at", { ascending: false }).limit(50));
  return rows.map((r) => r.options.fields ?? []);
}

/** Imports that were started and not finished, with the number of cards saved so far. */
export async function unfinishedImports(db: Db): Promise<(CardImport & { saved: number })[]> {
  const rows = must<CardImport[]>(await db.from("card_imports").select(COLS).eq("status", "importing").order("created_at", { ascending: false }));
  return Promise.all(
    rows.map(async (r) => {
      const { count, error } = await db.from("card_sources").select("card_id", { count: "exact", head: true }).eq("import_id", r.id);
      if (error) throw error;
      return { ...r, saved: count ?? 0 };
    }),
  );
}

async function openImport(db: Db, a: Analysis, options: ImportOptions, total: number): Promise<CardImport> {
  const find = async () => must<CardImport | null>(await db.from("card_imports").select(COLS).eq("status", "importing").eq("package_key", a.key).maybeSingle());
  const open = await find();
  if (open) return open;
  const { data, error } = await db.from("card_imports").insert({ package_key: a.key, file_name: a.fileName.slice(0, 300).toWellFormed(), options, total_cards: total }).select(COLS).single();
  // Another tab or a double click got there first: join it.
  if (error?.code === "23505") {
    const other = await find();
    if (other) return other;
  }
  return must<CardImport>({ data, error });
}

export type ImportStep = "media" | "decks" | "cards" | "finish";

export interface ImportJob {
  analysis: Analysis;
  options: ImportOptions;
  plan: Plan;
  readMedia: (m: AnkiMedia) => Promise<Uint8Array<ArrayBuffer>>;
  onProgress?: (step: ImportStep, done: number, total: number) => void;
}

export interface ImportResult {
  importId: string;
  summary: ImportSummary;
  /** The deck to open: the top one that received cards. */
  deckId: string | null;
}

export async function runImport(db: Db, { analysis, options, plan, readMedia, onProgress = () => {} }: ImportJob): Promise<ImportResult> {
  const total = plan.create.length + plan.update.length;
  const run = await retry(() => openImport(db, analysis, options, total));
  // A continued import keeps the choices it was started with.
  const o = run.options;
  if (o.duplicates !== options.duplicates || o.decks !== options.decks || !sameFields(o.fields, options.fields)) throw new Error("This file has an unfinished import with other choices. Continue or undo that one first.");

  const written = [...plan.create, ...plan.update.map((u) => u.card)];
  const media = await uploadMedia(db, run.id, analysis, written, readMedia, (d, t) => onProgress("media", d, t));

  onProgress("decks", 0, 1);
  const deckOf = plan.create.length ? await prepareDecks(db, run, analysis, plan.create, o) : new Map<string, string>();

  let saved = 0, added = 0, updated = 0, keptEdited = plan.keptEdited;
  onProgress("cards", 0, total);
  const position = new Map(analysis.cards.map((c, i) => [c, i]));
  for (const part of batches(plan.create)) {
    const now = new Date();
    const rows = await Promise.all(
      part.map(async (c) => {
        const id = crypto.randomUUID();
        // The same first state as a card made by hand: new, with no memory or history.
        const { card, algorithm_version, parameter_set_id } = await newCardState(id, now);
        return {
          id, deck_id: deckOf.get(c.deck), subject_id: o.subjectId, front: c.front, back: c.back, tags: o.tags ? c.tags : [], position: position.get(c),
          state: card, algorithm_version, parameter_set_id,
          guid: c.guid, note_id: c.noteId, ord: c.ord, template: c.template, note_type: c.noteType, deck_name: c.deck, source_tags: c.tags,
          schedule: o.schedule === "reference" ? c.schedule : null,
        };
      }),
    );
    const r = await retry(async () => must<{ added: number }>(await db.rpc("import_cards", { p_import_id: run.id, p_cards: rows })));
    added += r.added;
    onProgress("cards", (saved += part.length), total);
  }
  for (const part of batches(plan.update.map((u) => ({ ...u.card, cardId: u.cardId })))) {
    const rows = part.map((c) => ({ card_id: c.cardId, front: c.front, back: c.back, tags: o.tags ? c.tags : null, source_tags: c.tags }));
    const r = await retry(async () => must<{ updated: number; edited: number }>(await db.rpc("update_imported_cards", { p_import_id: run.id, p_cards: rows, p_overwrite_edited: o.overwriteEdited })));
    updated += r.updated;
    keptEdited += r.edited;
    onProgress("cards", (saved += part.length), total);
  }

  onProgress("finish", 0, 1);
  // Cards an earlier, interrupted attempt saved belong to this import too.
  const { count, error } = await db.from("card_sources").select("card_id", { count: "exact", head: true }).eq("import_id", run.id);
  if (error) throw error;
  added = Math.max(added, count ?? 0);
  const summary: ImportSummary = { added, updated, skipped: Math.max(0, analysis.cards.length - added - updated), keptEdited, media, unsupported: analysis.skipped.reduce((n, s) => n + s.count, 0), decks: run.deck_ids.length };
  await retry(async () => must(await db.from("card_imports").update({ status: "complete", summary, completed_at: new Date().toISOString() }).eq("id", run.id).select("id")));
  // Pictures only the replaced versions of updated cards used.
  if (updated) await cleanUpMedia(db).catch(() => {});

  const first = [...deckOf].sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0]))[0]?.[1];
  return { importId: run.id, summary, deckId: first ?? null };
}

/** Up to 200 cards or about half a megabyte of text at a time. */
function* batches<T extends AnkiCard>(cards: readonly T[]): Generator<T[]> {
  let part: T[] = [], size = 0;
  for (const c of cards) {
    const s = c.front.length + c.back.length + 400 + (c.schedule?.reviews.length ?? 0) * 40;
    if (part.length && (part.length >= 200 || size + s > 500_000)) {
      yield part;
      part = [];
      size = 0;
    }
    part.push(c);
    size += s;
  }
  if (part.length) yield part;
}

// --- Decks -------------------------------------------------------------------

async function prepareDecks(db: Db, run: CardImport, a: Analysis, cards: readonly AnkiCard[], o: ImportOptions): Promise<Map<string, string>> {
  const used = new Set(cards.map((c) => c.deck));
  const sources = a.decks.filter((d) => used.has(d.name));
  const existing = await retry(() => listDecks(db));
  if (o.decks === "single" && o.deckId) {
    if (!existing.some((d) => d.id === o.deckId)) throw new Error("The deck you chose no longer exists. Choose another one.");
    return new Map(sources.map((d) => [d.name, o.deckId!]));
  }
  // Names are worked out from all decks, so they don't depend on which cards are left.
  const names = targetNames(a.decks, o);
  const wanted = sources.map((d) => names.get(d.name)!);
  const ids = new Map(existing.map((d) => [d.name.toLowerCase(), d.id]));
  const create = (o.decks === "tree" ? withParents(wanted) : [...new Set(wanted)]).filter((n) => !ids.has(n.toLowerCase())).map((name) => ({ id: crypto.randomUUID(), name, subject_id: o.subjectId }));
  if (create.length) {
    // Noted first, so that undoing can always find the decks.
    run.deck_ids = [...run.deck_ids, ...create.map((d) => d.id)];
    must(await db.from("card_imports").update({ deck_ids: run.deck_ids }).eq("id", run.id).select("id"));
    must(await db.from("decks").insert(create).select("id"));
    for (const d of create) ids.set(d.name.toLowerCase(), d.id);
  }
  return new Map(sources.map((d) => [d.name, ids.get(names.get(d.name)!.toLowerCase())!]));
}

// --- Media -------------------------------------------------------------------

async function uploadMedia(db: Db, importId: string, a: Analysis, cards: readonly AnkiCard[], read: ImportJob["readMedia"], onProgress: (done: number, total: number) => void): Promise<number> {
  const needed = new Set(cards.flatMap((c) => c.media));
  const files = a.media.filter((m) => needed.has(m.file));
  onProgress(0, files.length);
  if (!files.length) return 0;
  const owner = await currentUserId(db);
  const row = (m: AnkiMedia) => ({ user_id: owner, file: m.file, import_id: importId, original_name: m.name.slice(0, 500).toWellFormed(), mime_type: m.mime, file_size: m.size });
  const record = (list: AnkiMedia[]) => retry(async () => must(await db.from("card_media").upsert(list.map(row), { onConflict: "user_id,file" }).select("file")));

  const stored = new Set<string>();
  for (const part of chunks(files, 80)) {
    const rows = await retry(async () => must<{ file: string }[]>(await db.from("card_media").select("file").in("file", part.map((m) => m.file))));
    rows.forEach((r) => stored.add(r.file));
  }
  let done = stored.size;
  onProgress(done, files.length);
  // Marks files that are already here as needed, so cleaning up leaves them.
  for (const part of chunks(files.filter((m) => stored.has(m.file)), 200)) await record(part);

  const queue = files.filter((m) => !stored.has(m.file));
  let waiting: AnkiMedia[] = [];
  const flush = async () => {
    const list = waiting;
    waiting = [];
    if (list.length) await record(list);
  };
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      const file = m;
      const body = new Blob([await read(file)], { type: file.mime });
      await retry(async () => {
        const { error } = await db.storage.from(CARD_MEDIA_BUCKET).upload(`${owner}/${file.file}`, body, { contentType: file.mime, cacheControl: "31536000", upsert: false });
        // The name is the file's checksum, so an existing object is this very file.
        if (!error || /already exists|duplicate/i.test(error.message)) return;
        if (/bucket not found/i.test(error.message)) throw new Error("Card media isn't switched on yet. Apply the anki_import migration in supabase/migrations first.");
        throw new Error(`“${file.name}” could not be uploaded: ${error.message}`);
      });
      waiting.push(file);
      onProgress(++done, files.length);
      if (waiting.length >= 20) await flush();
    }
  };
  const results = await Promise.allSettled([worker(), worker(), worker(), worker()]);
  await flush();
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return files.length;
}

/** Deletes stored media that no card shows any more. */
export async function cleanUpMedia(db: Db): Promise<number> {
  const owner = await currentUserId(db);
  let removed = 0;
  for (let round = 0; round < 50; round++) {
    const files = must<string[]>(await db.rpc("unused_card_media"));
    if (!files.length) break;
    for (const part of chunks(files, 80)) {
      const { error } = await db.storage.from(CARD_MEDIA_BUCKET).remove(part.map((f) => `${owner}/${f}`));
      if (error) throw error;
      must(await db.from("card_media").delete().in("file", part).select("file"));
      removed += part.length;
    }
  }
  return removed;
}

/** Temporary links to stored media, by file name. Missing files are left out. */
export async function mediaUrls(db: Db, files: readonly string[], seconds: number): Promise<Map<string, string>> {
  const owner = await currentUserId(db);
  const { data, error } = await db.storage.from(CARD_MEDIA_BUCKET).createSignedUrls(files.map((f) => `${owner}/${f}`), seconds);
  if (error) throw error;
  return new Map((data ?? []).flatMap((d) => (d.path && d.signedUrl && !d.error ? [[d.path.slice(owner.length + 1), d.signedUrl] as const] : [])));
}

// --- Undo --------------------------------------------------------------------

/** Takes an unfinished import back. Cards that were reviewed or edited since stay. */
export async function undoImport(db: Db, id: string): Promise<{ removed: number; kept: number }> {
  let removed = 0;
  for (;;) {
    const r = await retry(async () => must<{ removed: number; kept: number; more: boolean }>(await db.rpc("undo_card_import", { p_import_id: id, p_limit: 1000 })));
    removed += r.removed;
    if (r.more) continue;
    await cleanUpMedia(db).catch(() => {});
    return { removed, kept: r.kept };
  }
}

/** What was kept of a card's life in Anki, for its history. */
export async function cardSource(db: Db, cardId: string) {
  return must<{ deck_name: string; note_type: string; template_name: string; anki_schedule: AnkiCard["schedule"] } | null>(
    await db.from("card_sources").select("deck_name, note_type, template_name, anki_schedule").eq("card_id", cardId).maybeSingle(),
  );
}
