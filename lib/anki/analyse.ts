/**
 * Opens an .apkg and works out every card it would create. Nothing is saved
 * here. Runs in a worker in the browser and directly in tests.
 */
import type { SqlJsStatic } from "sql.js";
import { type CardRow, type Collection, type NoteRow, type NoteType, readCollection } from "./collection.ts";
import { type Context, htmlToMarkdown, type Issue } from "./html.ts";
import { cardText } from "../review/card-text.ts";
import { AnkiError, LIMITS } from "./limits.ts";
import { detectMedia, type MediaKind } from "./media.ts";
import { num, readProto, str } from "./proto.ts";
import { FRONT_MARK, isEmptyField, parseTemplate, renderTemplate, scriptOnlyFields } from "./template.ts";
import { openZip, readEntry, unzstd, type ZipArchive, type ZipEntry } from "./zip.ts";

/** Anki's scheduling of one card, kept as a reference and never applied. */
export interface AnkiSchedule {
  scheduler: string;
  state: "new" | "learning" | "review" | "relearning";
  suspended: boolean;
  due: string | null;
  intervalDays: number;
  easeFactor: number;
  reps: number;
  lapses: number;
  fsrs: { stability: number; difficulty: number; desiredRetention: number | null; decay: number | null } | null;
  /** [time in ms, answer 1–4, new interval (days, or negative seconds), kind, duration in ms] */
  reviews: [number, number, number, number, number][];
}

export interface AnkiCard {
  /** Anki's note GUID: the same in every export of the note. */
  guid: string;
  noteId: number;
  /** Which card of the note: the template, or the cloze number minus one. */
  ord: number;
  template: string;
  noteType: string;
  deck: string;
  tags: string[];
  front: string;
  back: string;
  /** Files in the card-media bucket this card shows. */
  media: string[];
  /** What was changed or lost while converting this card. */
  issues: (Issue | "media")[];
  schedule: AnkiSchedule | null;
  /** Fields only a script would show, ready to be added to the answer by choice. */
  extra?: Record<string, string>;
}

export interface AnkiMedia {
  /** Name in the card-media bucket: <sha-256>.<ext> */
  file: string;
  name: string;
  mime: string;
  kind: MediaKind;
  size: number;
  entry: string;
}

export interface Warning {
  code: Issue | "deck-name" | "duplicate-card" | "many-decks" | "tag" | "cloze-type";
  title: string;
  detail: string;
  count: number;
  examples: string[];
}

export interface Skipped {
  reason: string;
  count: number;
  examples: string[];
}

export interface Analysis {
  /** Identifies the package by its contents, whatever the file is called. */
  key: string;
  fileName: string;
  fileSize: number;
  format: string;
  noteCount: number;
  /** Cards that exist in the package. */
  cardCount: number;
  cards: AnkiCard[];
  decks: { name: string; cards: number }[];
  noteTypes: { name: string; notes: number; cards: number; handling: "kept" | "converted" | "unsupported"; detail: string }[];
  tags: { name: string; notes: number }[];
  /** Fields that only a script would show, and how many cards have them. */
  scriptFields: { name: string; cards: number; example: string }[];
  skipped: Skipped[];
  warnings: Warning[];
  media: AnkiMedia[];
  missingMedia: string[];
  unsupportedMedia: { name: string; reason: string }[];
  /** Files in the package that no card uses, such as fonts. */
  unusedMedia: number;
  scheduling: { scheduler: string; studied: number; reviews: number; fsrs: number };
}

export type Progress = (step: "extract" | "parse" | "convert" | "media", done: number, total: number) => void;

const ISSUES: Record<Issue, [title: string, detail: string]> = {
  script: ["Scripts were removed", "Imported code never runs. Anything a script would have drawn is missing from these cards."],
  tags: ["Tags aren't printed on the card", "The template writes the note's tags on the card. They are imported as tags instead, so the question starts with its own text."],
  embed: ["Embedded pages were removed", "Frames and plug-in content can't be imported."],
  svg: ["Drawings inside the card were removed", "SVG can contain scripts, so inline drawings aren't imported."],
  "unsafe-link": ["Unsafe links were removed", "Only web and e-mail links are kept. The link's text stays."],
  "remote-media": ["Media on other websites isn't imported", "These cards load a file from the internet instead of the package. A link is kept where possible."],
  style: ["Colours and custom styling are dropped", "Text, emphasis, lists and tables are kept. Text that Anki hid with styling becomes visible."],
  underline: ["Underlined or marked text is shown in bold", "Cards here have no underline, so the emphasis is kept as bold."],
  latex: ["LaTeX documents are kept as source text", "Formulas are converted. Full LaTeX blocks can't be drawn."],
  chemistry: ["Chemistry notation may not display", "Formulas that use \\ce or \\pu aren't supported by the formula renderer."],
  tts: ["Text-to-speech was left out", "These cards asked Anki to read text aloud. Recorded audio is imported normally."],
  hint: ["Hints moved to the answer", "Anki hides a hint until you tap it. Here it is shown with the answer so it doesn't give the question away."],
  typed: ["Typed answers became ordinary cards", "The answer is shown for you to compare. You don't type it in."],
  "missing-field": ["The card template uses a field that doesn't exist", "That part of the card is empty, as it is in Anki."],
  "unknown-filter": ["The card template uses an add-on", "The field is shown without the add-on's change."],
  "template-syntax": ["The card template has syntax that isn't supported", "Check these cards after importing; a part may be missing or in the wrong place."],
};

const EXAMPLES = 8;
const TOO_LONG = `A side is longer than ${LIMITS.sideChars.toLocaleString("en")} characters`;

const excerpt = (markdown: string) => cardText(markdown, 90);

const cleanTags = (tags: readonly string[]) => [...new Set(tags.map((t) => t.normalize("NFC").slice(0, 200).toWellFormed()))].slice(0, 100);

class Tally {
  private map = new Map<string, { count: number; examples: string[] }>();
  add(key: string, example: string) {
    const t = this.map.get(key) ?? { count: 0, examples: [] };
    t.count++;
    if (example && t.examples.length < EXAMPLES && !t.examples.includes(example)) t.examples.push(example);
    this.map.set(key, t);
  }
  list() {
    return [...this.map].map(([key, t]) => ({ key, ...t }));
  }
}

// --- The package ----------------------------------------------------------------

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const BACKUP_MESSAGE =
  "This is a backup of a whole Anki collection, not a deck. Importing it could mix every deck, note type and setting you have. In Anki, choose File → Export, pick “Anki Deck Package (.apkg)” and select one deck.";

interface Opened {
  zip: ZipArchive;
  collection: Collection;
  format: string;
  /** Media name to the file inside the package. */
  names: Map<string, ZipEntry>;
  zstd: boolean;
}

function checkName(fileName: string) {
  if (/\.colpkg$/i.test(fileName) || /^(?:collection|backup-.*)\.apkg$/i.test(fileName)) throw new AnkiError("collection", BACKUP_MESSAGE);
  if (!/\.apkg$/i.test(fileName)) throw new AnkiError("extension", "Choose an Anki deck package. Its name ends in .apkg.");
}

async function open(blob: Blob, SQL: SqlJsStatic, onProgress: Progress): Promise<Opened> {
  onProgress("extract", 0, 1);
  const zip = await openZip(blob);
  const { entries } = zip;
  const latest = entries.get("collection.anki21b");
  const db = latest ?? entries.get("collection.anki21") ?? entries.get("collection.anki2");
  const mediaEntry = entries.get("media");
  if (!db || !mediaEntry) throw new AnkiError("not-anki", "This is a ZIP file, but not an Anki deck: the card database is missing.");
  const meta = entries.get("meta");
  const version = meta ? num(readProto(await readEntry(blob, meta, 1024)), 1) : 0;
  if (version > 3) throw new AnkiError("newer", "This package was made by a newer version of Anki than this import understands. In Anki's export window, tick “Support older Anki versions” and export again.");

  const limit = LIMITS.collectionBytes;
  const packed = await readEntry(blob, db, limit);
  onProgress("parse", 0, 1);
  const collection = readCollection(latest ? unzstd(packed, "collection", limit) : packed, SQL);
  if (collection.backup) throw new AnkiError("collection", BACKUP_MESSAGE);

  const names = new Map<string, ZipEntry>();
  const listed = await readEntry(blob, mediaEntry, limit);
  const put = (name: string, entry: string) => {
    const e = entries.get(entry);
    if (name && e) names.set(name.normalize("NFC"), e);
  };
  try {
    if (latest) (readProto(unzstd(listed, "media", limit)).get(1) ?? []).forEach((m, i) => m instanceof Uint8Array && put(str(readProto(m), 1), String(i)));
    else for (const [entry, name] of Object.entries(JSON.parse(new TextDecoder().decode(listed)) as Record<string, string>)) put(String(name), entry);
  } catch (e) {
    throw e instanceof AnkiError ? e : new AnkiError("corrupt", "The list of media inside this package can't be read. Export the deck from Anki again.");
  }
  return { zip, collection, names, zstd: Boolean(latest), format: latest ? "current Anki format" : entries.has("collection.anki21") ? "older Anki format (2.1)" : "older Anki format (2.0)" };
}

// --- Cards ------------------------------------------------------------------------

function isOcclusion(t: NoteType, note: NoteRow): boolean {
  if (t.stock === 6 || /^image occlusion/i.test(t.name)) return true;
  if (t.fields.includes("Question Mask") && t.fields.includes("Original Mask")) return true;
  return [...t.templates.values()].some((x) => x.question.includes("imageOcclusion")) || note.values.some((v) => /\{\{c\d+::image-occlusion:/.test(v));
}

const ANSWER_LINE = /<hr\b[^>]*\bid\s*=\s*["']?answer\b["']?[^>]*>/i;

function scheduleOf(c: CardRow, col: Collection): AnkiSchedule | null {
  const reviews = col.reviews.get(c.id) ?? [];
  if (c.type === 0 && c.reps === 0 && !reviews.length) return null;
  // Review cards are due a number of days after the collection was made; learning cards at a time.
  const at = c.type === 2 || (c.type === 3 && c.due < 1e9) ? (col.created + c.due * 86_400) * 1000 : c.due * 1000;
  const { s, d, dr, decay } = c.data;
  return {
    scheduler: typeof s === "number" ? "FSRS" : col.scheduler,
    state: (["new", "learning", "review", "relearning"] as const)[c.type] ?? "new",
    suspended: c.queue === -1,
    due: c.type > 0 && at > 0 && at < 8.64e15 ? new Date(at).toISOString() : null,
    intervalDays: Math.max(0, c.interval),
    easeFactor: c.factor / 1000,
    reps: c.reps,
    lapses: c.lapses,
    fsrs: typeof s === "number" && typeof d === "number" ? { stability: s, difficulty: d, desiredRetention: dr ?? null, decay: decay ?? null } : null,
    reviews: reviews.slice(-500).map((r) => [r.at, r.ease, r.interval, r.kind, r.ms]),
  };
}

/** Templates and fields of the untouched built-in types, so an adapted copy counts as custom. */
const SHAPE: Record<number, [templates: number, fields: number]> = { 1: [1, 2], 2: [2, 2], 3: [2, 3], 4: [1, 2], 5: [1, 2] };
const HANDLING: Record<number, [Handling, string]> = {
  1: ["kept", "Front and back"],
  2: ["kept", "A forward and a reverse card"],
  3: ["kept", "A reverse card only where Anki made one"],
  4: ["converted", "Shown as an ordinary card; you don't type the answer"],
  5: ["kept", "One card for each cloze number"],
};
type Handling = Analysis["noteTypes"][number]["handling"];

export interface Analysed {
  analysis: Analysis;
  /** Unpacks one media file again for uploading, so they needn't all stay in memory. */
  readMedia: (m: AnkiMedia) => Promise<Uint8Array<ArrayBuffer>>;
}

export async function analysePackage(blob: Blob, fileName: string, SQL: SqlJsStatic, onProgress: Progress = () => {}): Promise<Analysed> {
  checkName(fileName);
  const { zip, collection: col, names, zstd, format } = await open(blob, SQL, onProgress);
  if (!col.cards.length) throw new AnkiError("no-cards", "This package has no cards in it.");

  const issues = new Map<Issue, Tally>();
  const extra: Warning[] = [];
  const skipped = new Tally();
  const unsupportedType = new Set<number>();
  const missing = new Set<string>();
  const used = new Map<ZipEntry, { name: string; placeholder: string }>();

  // Anki looks files up by their exact name; editors also write them percent-encoded.
  const find = (name: string): ZipEntry | undefined => {
    const n = name.normalize("NFC");
    const direct = names.get(n) ?? names.get(n.trim());
    if (direct) return direct;
    try {
      return names.get(decodeURIComponent(n).normalize("NFC"));
    } catch {
      return undefined;
    }
  };
  const media = (name: string): string | null => {
    const e = find(name);
    if (!e) {
      missing.add(name.trim());
      return null;
    }
    let u = used.get(e);
    if (!u) used.set(e, (u = { name: name.normalize("NFC").trim(), placeholder: `media:@${used.size}@` }));
    return u.placeholder;
  };

  const templates = new Map<string, { q: ReturnType<typeof parseTemplate>; a: ReturnType<typeof parseTemplate>; issues: Set<Issue> }>();
  const order = (c: CardRow) => (c.type === 0 ? c.due : (c.data.pos ?? Number.MAX_SAFE_INTEGER));
  const rows = [...col.cards].sort((a, b) => order(a) - order(b) || a.note - b.note || a.ord - b.ord);

  const scriptOnly = new Map([...col.types].map(([id, t]) => [id, scriptOnlyFields([...t.templates.values()].flatMap((x) => [x.question, x.answer]), t.fields)]));
  /** Text only: a label in words, never media. */
  const extraOf = (type: NoteType, note: NoteRow): Record<string, string> | undefined => {
    const out: [string, string][] = [];
    for (const name of scriptOnly.get(note.type) ?? []) {
      const value = note.values[type.fields.indexOf(name)] ?? "";
      if (isEmptyField(value) || /\[sound:|<(?:img|audio|video|source|object|embed)\b/i.test(value)) continue;
      const quiet: Context = { issues: new Set(), media: () => null };
      if (!htmlToMarkdown(value, quiet)) continue;
      out.push([name, htmlToMarkdown(`<b>${name.replace(/&/g, "&amp;").replace(/</g, "&lt;")}:</b> ${value}`, quiet)]);
    }
    return out.length ? Object.fromEntries(out) : undefined;
  };

  type Draft = AnkiCard & { problems: Set<Issue> };
  const drafts: Draft[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  const longNames = new Set<string>();

  for (const [i, row] of rows.entries()) {
    if (i % 250 === 0) onProgress("convert", i, rows.length);
    const note = col.notes.get(row.note);
    const type = note && col.types.get(note.type);
    if (!note || !type) {
      skipped.add("The card's note or note type is missing from the package", "");
      continue;
    }
    const label = excerpt(htmlToMarkdown(note.values.find((v) => v.trim()) ?? "", { issues: new Set(), media: () => null }));
    if (isOcclusion(type, note)) {
      unsupportedType.add(note.type);
      skipped.add("Image Occlusion: cards here can't hide part of a picture, so they would give the answer away", excerpt(htmlToMarkdown(note.values[2] ?? "", { issues: new Set(), media: () => null })) || type.name);
      continue;
    }
    const tpl = type.templates.get(type.cloze ? 0 : row.ord);
    if (!tpl) {
      skipped.add("The card's template no longer exists", label);
      continue;
    }
    const guid = note.guid.trim().slice(0, 200).toWellFormed() || `id:${note.id}`;
    const identity = `${guid}\x1f${row.ord}`;
    if (seen.has(identity)) {
      repeated++;
      continue;
    }
    seen.add(identity);

    const key = `${note.type}:${type.cloze ? 0 : row.ord}`;
    let parsed = templates.get(key);
    if (!parsed) {
      const found = new Set<Issue>();
      parsed = { q: parseTemplate(tpl.question, found), a: parseTemplate(tpl.answer, found), issues: found };
      templates.set(key, parsed);
    }

    const deck = col.decks.get(row.deck) || "Default";
    const ctx: Context = { issues: new Set(parsed.issues), media };
    const input = {
      fields: Object.fromEntries(type.fields.map((f, n) => [f, note.values[n] ?? ""])),
      special: { Tags: note.tags.join(" "), Type: type.name, Deck: deck, Subdeck: deck.split("::").at(-1)!, Card: tpl.name, CardFlag: "" },
      cloze: type.cloze ? row.ord + 1 : null,
      issues: ctx.issues,
    };
    let q = renderTemplate(parsed.q, { ...input, side: "question" });
    // A question made of nothing but the tags keeps them.
    if (ctx.issues.has("tags") && !htmlToMarkdown(q.html, { issues: new Set(), media: () => null })) {
      ctx.issues.delete("tags");
      q = renderTemplate(parsed.q, { ...input, side: "question", printTags: true });
    }
    const a = renderTemplate(parsed.a, { ...input, side: "answer" });
    // Pictures pasted as text aren't imported, and would only make the card slow to read.
    const [question, answer] = [q.html, a.html].map((h) => h.replace(/data:[^"'\s)<>]{200,}/g, "data:"));
    if (question.length > LIMITS.htmlChars || answer.length > LIMITS.htmlChars) {
      skipped.add(TOO_LONG, label);
      continue;
    }
    const front = htmlToMarkdown(question, ctx);
    if (!front) {
      skipped.add("The question is empty", label);
      continue;
    }

    // The app shows the question above the answer, so the copy in Anki's answer is left out.
    let html = answer;
    const line = ANSWER_LINE.exec(html);
    if (line) {
      const before = html.slice(0, line.index).replaceAll(FRONT_MARK, "");
      const after = html.slice(line.index + line[0].length);
      const quiet: Context = { issues: new Set(), media };
      const above = htmlToMarkdown(before, quiet);
      html = !above || above === front ? after : `${before}<hr>${after}`;
    }
    const back = htmlToMarkdown([html.replaceAll(FRONT_MARK, ""), ...q.hints].join("<br>"), ctx);

    if (front.length > LIMITS.sideChars || back.length > LIMITS.sideChars) {
      skipped.add(TOO_LONG, label);
      continue;
    }
    const tags = cleanTags(note.tags);
    drafts.push({ guid, noteId: note.id, ord: row.ord, template: type.cloze ? `${tpl.name} ${row.ord + 1}` : tpl.name, noteType: type.name, deck, tags, front, back, media: [], issues: [], schedule: scheduleOf(row, col), extra: extraOf(type, note), problems: ctx.issues });
  }

  // Read, check and name each used media file by its contents.
  const files = new Map<string, AnkiMedia>();
  const targets = new Map<string, string | null>();
  const unsupportedMedia: { name: string; reason: string }[] = [];
  const read = async (entry: ZipEntry, name: string) => {
    const raw = await readEntry(blob, entry, LIMITS.mediaBytes);
    return zstd ? unzstd(raw, name, LIMITS.mediaBytes) : raw;
  };
  let done = 0, unpacked = 0;
  for (const [entry, u] of used) {
    if (done % 20 === 0) onProgress("media", done, used.size);
    done++;
    let type: ReturnType<typeof detectMedia>;
    let data: Uint8Array<ArrayBuffer> | null = null;
    try {
      data = await read(entry, u.name);
      unpacked += data.length;
      type = detectMedia(data);
    } catch (e) {
      if (!(e instanceof AnkiError) || e.code === "unsafe") throw e;
      type = { reason: e.code === "entry-too-large" ? `larger than ${LIMITS.mediaBytes / 1024 / 1024} MB` : "the file is damaged" };
    }
    if (unpacked > LIMITS.totalBytes) throw new AnkiError("unsafe", `This package was refused because its media unpacks to more than ${LIMITS.totalBytes / 1024 / 1024} MB.`);
    if ("reason" in type || !data) {
      unsupportedMedia.push({ name: u.name, reason: "reason" in type ? type.reason : "the file is damaged" });
      targets.set(u.placeholder, null);
      continue;
    }
    const file = `${await sha256(data)}.${type.ext}`;
    targets.set(u.placeholder, file);
    if (!files.has(file)) files.set(file, { file, name: u.name, mime: type.mime, kind: type.kind, size: data.length, entry: entry.name });
  }
  onProgress("media", used.size, used.size);

  const nameOf = new Map([...used.values()].map((u) => [u.placeholder, u.name]));
  const fill = (s: string, into: Set<string>) =>
    s.replace(/!\[([^\]]*)\]\((media:@\d+@)\)/g, (_, alt, placeholder) => {
      const file = targets.get(placeholder);
      if (!file) return `*(media not available: ${nameOf.get(placeholder)!.replace(/[\\*`$~[\]<_&]/g, "\\$&")})*`;
      into.add(file);
      return `![${alt}](media:${file})`;
    });

  const cards: AnkiCard[] = [];
  const shown = new Set<string>();
  for (const { problems, ...c } of drafts) {
    const refs = new Set<string>();
    const card = { ...c, front: fill(c.front, refs), back: fill(c.back, refs), media: [] as string[] };
    card.media = [...refs];
    card.issues = [...problems, ...(/\(media not available: /.test(card.front + card.back) ? ["media" as const] : [])];
    if (card.front.length > LIMITS.sideChars || card.back.length > LIMITS.sideChars) {
      skipped.add(TOO_LONG, excerpt(card.front));
      continue;
    }
    cards.push(card);
    refs.forEach((f) => shown.add(f));
    for (const p of problems) {
      const t = issues.get(p) ?? new Tally();
      t.add("", excerpt(card.front));
      issues.set(p, t);
    }
    if (card.deck.length > 120) longNames.add(card.deck);
  }

  // --- Summary ---
  const count = <K>(keys: Iterable<K>) => {
    const m = new Map<K, number>();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const deckCards = count(cards.map((c) => c.deck));
  const roots = new Set([...deckCards.keys()].map((d) => d.split("::")[0]));
  if (roots.size > 1) extra.push({ code: "many-decks", title: `This package holds ${roots.size} separate top-level decks`, detail: "It may be an export of “All Decks”. You can keep them apart, or import everything into one deck.", count: roots.size, examples: [...roots].slice(0, EXAMPLES) });
  if (longNames.size) extra.push({ code: "deck-name", title: "Long deck names are shortened", detail: "Deck names here can have 120 characters.", count: longNames.size, examples: [...longNames].slice(0, EXAMPLES).map((d) => d.slice(0, 90)) });
  if (repeated) extra.push({ code: "duplicate-card", title: "The package repeats some cards", detail: "Each card is imported once.", count: repeated, examples: [] });
  const warnings: Warning[] = [...issues].map(([code, t]) => ({ code, title: ISSUES[code][0], detail: ISSUES[code][1], count: t.list()[0].count, examples: t.list()[0].examples }));
  // Says which information the removed scripts would have shown.
  const script = warnings.find((w) => w.code === "script");
  if (script) {
    const lost = new Set<string>();
    for (const [id, t] of col.types) {
      const only = scriptOnly.get(id)!;
      if (!only.length) continue;
      const at = only.map((f) => [f, t.fields.indexOf(f)] as const);
      for (const n of col.notes.values()) if (n.type === id) for (const [f, i] of at) if (!isEmptyField(n.values[i] ?? "")) lost.add(f);
    }
    if (lost.size) script.detail += ` Only a script shows these fields, so they are left out unless you add them under Options: ${[...lost].slice(0, 20).join(", ")}${lost.size > 20 ? " and more" : ""}.`;
  }

  const notesByType = count([...col.notes.values()].map((n) => n.type));
  const cardsByType = count(col.cards.map((c) => col.notes.get(c.note)?.type));
  const noteTypes: Analysis["noteTypes"] = [...notesByType].map(([id, notes]) => {
    const t = col.types.get(id);
    const base = { name: t?.name ?? "Unknown", notes, cards: cardsByType.get(id) ?? 0 };
    if (!t || unsupportedType.has(id)) return { ...base, handling: "unsupported", detail: "These cards will be left out" };
    const builtIn = SHAPE[t.stock]?.[0] === t.templates.size && SHAPE[t.stock][1] === t.fields.length ? HANDLING[t.stock] : undefined;
    if (builtIn) return { ...base, handling: builtIn[0], detail: builtIn[1] };
    return { ...base, handling: "converted", detail: t.cloze ? "Custom cloze type, converted from its template" : `Custom type, converted from ${t.templates.size === 1 ? "its template" : `its ${t.templates.size} templates`}` };
  });

  const scriptFields = new Map<string, { name: string; cards: number; example: string }>();
  for (const c of cards) {
    for (const [name, text] of Object.entries(c.extra ?? {})) {
      const f = scriptFields.get(name);
      if (f) f.cards++;
      else scriptFields.set(name, { name, cards: 1, example: excerpt(text).slice(name.length + 1).trim().slice(0, 40).toWellFormed() });
    }
  }

  const noteIds = new Set(cards.map((c) => c.noteId));
  return {
    analysis: {
      key: await sha256(new Uint8Array(zip.directory)),
      fileName,
      fileSize: blob.size,
      format,
      noteCount: col.notes.size,
      cardCount: col.cards.length,
      cards,
      decks: [...deckCards].map(([name, n]) => ({ name, cards: n })).sort((a, b) => a.name.localeCompare(b.name)),
      noteTypes: noteTypes.sort((a, b) => b.cards - a.cards),
      tags: [...count([...col.notes.values()].filter((n) => noteIds.has(n.id)).flatMap((n) => cleanTags(n.tags)))].map(([name, notes]) => ({ name, notes })).sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name)),
      // In the order of the note type, as the person knows them from Anki.
      scriptFields: [...new Set([...scriptOnly.values()].flat())].flatMap((name) => scriptFields.get(name) ?? []),
      skipped: skipped.list().map(({ key, count: n, examples }) => ({ reason: key, count: n, examples })),
      warnings: [...extra, ...warnings].sort((a, b) => b.count - a.count),
      media: [...files.values()].filter((f) => shown.has(f.file)),
      missingMedia: [...missing].sort(),
      unsupportedMedia,
      unusedMedia: [...names.values()].filter((e) => !used.has(e)).length,
      scheduling: {
        scheduler: col.scheduler,
        studied: col.cards.filter((c) => c.reps > 0).length,
        reviews: col.reviewCount,
        fsrs: col.cards.filter((c) => typeof c.data.s === "number" && typeof c.data.d === "number").length,
      },
    },
    readMedia: async (m) => {
      const entry = zip.entries.get(m.entry);
      if (!entry) throw new AnkiError("corrupt", `“${m.name}” is missing from the package.`);
      return read(entry, m.name);
    },
  };
}
