/** Works out what an import will do, before anything is saved. */
import type { AnkiCard, Analysis } from "./analyse.ts";
import { LIMITS } from "./limits.ts";

export interface ImportOptions {
  subjectId: string | null;
  /** tree: one deck per Anki deck, named like "Japanese::Grammar". single: one deck for everything. */
  decks: "tree" | "single";
  /** tree: new name of the top deck (or a parent for several). single: name of a new deck. */
  name: string;
  /** single: an existing deck instead of a new one. */
  deckId: string | null;
  tags: boolean;
  duplicates: "skip" | "update" | "copy";
  /** update: also replace cards that were edited here. */
  overwriteEdited: boolean;
  schedule: "none" | "reference";
  /** Fields only a script would show, added at the end of the answer. Missing in imports from before this choice. */
  fields?: string[];
}

export const sameFields = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && a.every((f) => b.includes(f));

/** The cards with the chosen script-only fields at the end of the answer, in the order of the note's fields. */
export function withFields(cards: readonly AnkiCard[], fields: readonly string[] = []): AnkiCard[] {
  if (!fields.length) return [...cards];
  const chosen = new Set(fields);
  return cards.map((c) => {
    const lines = Object.entries(c.extra ?? {}).filter(([name]) => chosen.has(name)).map(([, text]) => text);
    if (!lines.length) return c;
    const back = [c.back, ...lines].filter(Boolean).join("\n\n");
    return back.length > LIMITS.sideChars ? c : { ...c, back };
  });
}

/** The choice of fields the cards already here were imported with: the one that leaves most of them unchanged. */
export async function fieldsUsedBefore(a: Analysis, existing: readonly ExistingCard[], earlier: readonly (readonly string[] | undefined)[]): Promise<string[]> {
  if (!existing.length || !a.scriptFields.length) return [];
  const known = new Set(a.scriptFields.map((f) => f.name));
  let best: string[] = [], most = -1;
  const tried: string[][] = [];
  for (const choice of [...earlier.map((f) => (f ?? []).filter((n) => known.has(n))), []]) {
    if (tried.length >= 6 || tried.some((t) => sameFields(t, choice))) continue;
    tried.push(choice);
    const same = (await matchCards(withFields(a.cards, choice), existing)).filter((m) => m.kind === "same").length;
    if (same > most) [best, most] = [choice, same];
  }
  return best;
}

/** A card imported earlier, as returned by find_card_sources(). */
export interface ExistingCard {
  guid: string;
  ord: number;
  card_id: string;
  content_hash: string;
  source_tags: string[];
  front: string;
  back: string;
  deck_id: string;
  reps: number;
  edited: boolean;
}

export type Match =
  | { kind: "new"; card: AnkiCard }
  /** Nothing changed in Anki since the last import. */
  | { kind: "same"; card: AnkiCard; existing: ExistingCard }
  /** Changed in Anki, and not edited here. */
  | { kind: "changed"; card: AnkiCard; existing: ExistingCard }
  /** Changed in Anki and also edited here. */
  | { kind: "edited"; card: AnkiCard; existing: ExistingCard };

export const identity = (c: { guid: string; ord: number }) => `${c.guid}\x1f${c.ord}`;

/** Must give the same result as card_content_hash() in the database. */
export async function contentHash(front: string, back: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${front}\x1f${back}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("\x1f") === [...b].sort().join("\x1f");

/** Compares the package with the cards already here, by Anki's own ids and never by text. */
export async function matchCards(cards: readonly AnkiCard[], existing: readonly ExistingCard[]): Promise<Match[]> {
  const known = new Map(existing.map((e) => [identity(e), e]));
  return Promise.all(
    cards.map(async (card): Promise<Match> => {
      const e = known.get(identity(card));
      if (!e) return { kind: "new", card };
      if ((await contentHash(card.front, card.back)) === e.content_hash && sameTags(card.tags, e.source_tags)) return { kind: "same", card, existing: e };
      return { kind: e.edited && (e.front !== card.front || e.back !== card.back) ? "edited" : "changed", card, existing: e };
    }),
  );
}

export interface Plan {
  create: AnkiCard[];
  update: { card: AnkiCard; cardId: string }[];
  /** Already here and unchanged, or left alone by choice. */
  skipped: number;
  /** Cards left alone because they were edited here. */
  keptEdited: number;
}

export function makePlan(matches: readonly Match[], o: Pick<ImportOptions, "duplicates" | "overwriteEdited">): Plan {
  if (o.duplicates === "copy") return { create: matches.map((m) => m.card), update: [], skipped: 0, keptEdited: 0 };
  const plan: Plan = { create: [], update: [], skipped: 0, keptEdited: 0 };
  for (const m of matches) {
    if (m.kind === "new") plan.create.push(m.card);
    else if (o.duplicates === "update" && (m.kind === "changed" || (m.kind === "edited" && o.overwriteEdited))) plan.update.push({ card: m.card, cardId: m.existing.card_id });
    else {
      plan.skipped++;
      if (o.duplicates === "update" && m.kind === "edited") plan.keptEdited++;
    }
  }
  return plan;
}

// --- Decks -------------------------------------------------------------------

const MAX_NAME = 120;

/** Cleans a deck path and keeps it within the database limit, always in the same way. */
export function deckName(path: string): string {
  const name = path.normalize("NFC").split("::").map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join("::") || "Imported deck";
  if (name.length <= MAX_NAME) return name;
  let h = 5381;
  for (const c of name) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  const end = `… ${h.toString(36)}`;
  return name.slice(0, MAX_NAME - end.length).toWellFormed().replace(/\ufffd$/, "") + end;
}

/** The top deck they all share, or null when there are several. */
export function commonRoot(decks: readonly { name: string }[]): string | null {
  const roots = new Set(decks.map((d) => d.name.split("::")[0]));
  return roots.size === 1 ? [...roots][0] : null;
}

/** Anki deck name to the name it gets here. */
export function targetNames(decks: Analysis["decks"], o: Pick<ImportOptions, "decks" | "name">): Map<string, string> {
  const name = o.name.trim();
  if (o.decks === "single") return new Map(decks.map((d) => [d.name, deckName(name)]));
  const root = commonRoot(decks);
  return new Map(
    decks.map((d) => {
      if (!name) return [d.name, deckName(d.name)];
      const rest = root === null ? [d.name] : d.name.split("::").slice(1);
      return [d.name, deckName([name, ...rest].join("::"))];
    }),
  );
}

/** Adds the parents of nested decks, so the hierarchy is visible as in Anki. */
export function withParents(names: Iterable<string>): string[] {
  const all = new Map<string, string>();
  for (const n of names) {
    const parts = n.split("::");
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join("::");
      if (!all.has(path.toLowerCase())) all.set(path.toLowerCase(), path);
    }
  }
  return [...all.values()];
}
