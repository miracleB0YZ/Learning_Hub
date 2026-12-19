/**
 * Reads the SQLite collection inside a package. Anki has used two layouts:
 * schema 11 keeps decks and note types as JSON in one row, newer ones use
 * tables with Protocol Buffers settings.
 */
import type { Database, SqlJsStatic, SqlValue } from "sql.js";
import { AnkiError, LIMITS } from "./limits.ts";
import { num, readProto, str } from "./proto.ts";

export interface NoteType {
  name: string;
  cloze: boolean;
  /** Anki's built-in type this came from: 1–4 Basic variants, 5 Cloze, 6 Image Occlusion, 0 unknown. */
  stock: number;
  fields: string[];
  templates: Map<number, { name: string; question: string; answer: string }>;
}

export interface NoteRow {
  id: number;
  guid: string;
  type: number;
  tags: string[];
  values: string[];
}

export interface CardRow {
  id: number;
  note: number;
  deck: number;
  ord: number;
  /** Anki's own scheduling columns, kept only as a reference. */
  type: number;
  queue: number;
  due: number;
  interval: number;
  factor: number;
  reps: number;
  lapses: number;
  data: { s?: number; d?: number; dr?: number; decay?: number; lrt?: number; pos?: number };
}

export interface Review {
  at: number;
  ease: number;
  interval: number;
  kind: number;
  ms: number;
}

export interface Collection {
  /** Seconds; review due dates count days from here. */
  created: number;
  schema: number;
  scheduler: string;
  decks: Map<number, string>;
  types: Map<number, NoteType>;
  notes: Map<number, NoteRow>;
  cards: CardRow[];
  reviews: Map<number, Review[]>;
  reviewCount: number;
  /** A backup of a whole collection, recognised by settings a deck export doesn't carry. */
  backup: boolean;
}

const damaged = () => new AnkiError("corrupt", "The card database inside this package can't be read. Export the deck from Anki again.");

/**
 * Anki sorts names with its own rule, which this SQLite doesn't know. Reading
 * needs no sorting, so the schema text is pointed at a built-in rule of the
 * same length.
 */
function replaceCollation(db: Uint8Array) {
  const from = new TextEncoder().encode("COLLATE unicase"), to = new TextEncoder().encode("COLLATE nocase ");
  for (let i = db.indexOf(from[0]); i >= 0; i = db.indexOf(from[0], i + 1)) {
    if (from.every((b, n) => db[i + n] === b)) db.set(to, i);
  }
}

const json = (v: SqlValue): Record<string, unknown> => {
  try {
    const x: unknown = JSON.parse(String(v || "{}"));
    return x && typeof x === "object" ? (x as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const text = (v: unknown) => (typeof v === "string" ? v : "");
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The app's database can't store the null character. */
const clean = (v: SqlValue) => String(v ?? "").replaceAll("\0", "");

type RawModel = { name?: string; type?: number; originalStockKind?: number; flds?: { name?: string; ord?: number }[]; tmpls?: { name?: string; ord?: number; qfmt?: string; afmt?: string }[] };

export function readCollection(data: Uint8Array, SQL: SqlJsStatic): Collection {
  if (new TextDecoder("latin1").decode(data.subarray(0, 15)) !== "SQLite format 3") throw damaged();
  replaceCollation(data);
  const db: Database = new SQL.Database(data);
  const each = (sql: string, row: (r: SqlValue[]) => void) => {
    const q = db.prepare(sql);
    try {
      while (q.step()) row(q.get());
    } finally {
      q.free();
    }
  };
  try {
    db.run("pragma trusted_schema = off; pragma query_only = on");
    const tables = new Set<string>();
    each("select name from sqlite_master where type = 'table'", (r) => tables.add(String(r[0])));
    if (!["col", "notes", "cards"].every((t) => tables.has(t))) throw damaged();

    let col: SqlValue[] | null = null;
    each("select crt, ver, ls, conf, models, decks from col limit 1", (r) => (col ??= r));
    if (!col) throw damaged();
    const [crt, ver, lastSync, conf, models, deckJson] = col as SqlValue[];
    const modern = tables.has("notetypes");

    const config = new Map<string, unknown>(Object.entries(json(conf)));
    if (tables.has("config")) {
      each("select key, val from config", ([k, v]) => {
        try {
          config.set(String(k), JSON.parse(v instanceof Uint8Array ? new TextDecoder().decode(v) : String(v)));
        } catch {
          // A setting that can't be read isn't needed for the import.
        }
      });
    }

    const types = new Map<number, NoteType>();
    const decks = new Map<number, string>();
    if (modern) {
      each("select id, name, config from notetypes", ([id, name, blob]) => {
        const c = readProto(blob as Uint8Array);
        types.set(Number(id), { name: String(name), cloze: num(c, 1) === 1, stock: num(c, 9), fields: [], templates: new Map() });
      });
      each("select ntid, name from fields order by ntid, ord", ([id, name]) => types.get(Number(id))?.fields.push(String(name)));
      each("select ntid, ord, name, config from templates", ([id, ord, name, blob]) => {
        const c = readProto(blob as Uint8Array);
        types.get(Number(id))?.templates.set(Number(ord), { name: String(name), question: str(c, 1), answer: str(c, 2) });
      });
      each("select id, name from decks", ([id, name]) => decks.set(Number(id), String(name).replaceAll("\x1f", "::")));
    } else {
      for (const [id, raw] of Object.entries(json(models))) {
        const m = raw as RawModel;
        const byOrd = <T extends { ord?: number }>(list: T[] | undefined) => (Array.isArray(list) ? list : []).map((x, i) => ({ x, ord: int(x.ord ?? i) })).sort((a, b) => a.ord - b.ord);
        types.set(Number(id), {
          name: text(m.name),
          cloze: m.type === 1,
          stock: int(m.originalStockKind),
          fields: byOrd(m.flds).map(({ x }) => text(x.name)),
          templates: new Map(byOrd(m.tmpls).map(({ x, ord }) => [ord, { name: text(x.name), question: text(x.qfmt), answer: text(x.afmt) }])),
        });
      }
      for (const [id, raw] of Object.entries(json(deckJson))) decks.set(Number(id), text((raw as { name?: string }).name));
    }

    let cardCount = 0;
    each("select count(*) from cards", (r) => (cardCount = Number(r[0])));
    if (cardCount > LIMITS.cards) {
      throw new AnkiError("too-many-cards", `This package holds ${cardCount.toLocaleString("en")} cards. The limit is ${LIMITS.cards.toLocaleString("en")} in one import. In Anki, export one subdeck at a time.`);
    }

    const notes = new Map<number, NoteRow>();
    each("select id, guid, mid, tags, flds from notes where id in (select nid from cards)", ([id, guid, mid, tags, flds]) => {
      notes.set(Number(id), { id: Number(id), guid: clean(guid), type: Number(mid), tags: clean(tags).split(/[\s\u3000]+/).filter(Boolean), values: clean(flds).split("\x1f") });
    });

    const cards: CardRow[] = [];
    // Cards in a filtered deck remember their own deck in odid.
    each("select id, nid, case when odid <> 0 then odid else did end, ord, type, queue, case when odid <> 0 then odue else due end, ivl, factor, reps, lapses, data from cards", (r) => {
      const n = r.map((v) => Number(v));
      cards.push({ id: n[0], note: n[1], deck: n[2], ord: n[3], type: n[4], queue: n[5], due: n[6], interval: n[7], factor: n[8], reps: n[9], lapses: n[10], data: json(r[11]) as CardRow["data"] });
    });

    const reviews = new Map<number, Review[]>();
    let reviewCount = 0;
    if (tables.has("revlog")) {
      each("select cid, id, ease, ivl, type, time from revlog where cid in (select id from cards) order by id", (r) => {
        const [cid, at, ease, interval, kind, ms] = r.map(Number);
        reviewCount++;
        const list = reviews.get(cid);
        if (list) list.push({ at, ease, interval, kind, ms });
        else reviews.set(cid, [{ at, ease, interval, kind, ms }]);
      });
    }

    const personal = [...config.keys()].some((k) => /^_(?:deck|nt)_/.test(k) || k === "rollover" || k === "localOffset");
    const version = int(config.get("schedVer")) || 1;
    return {
      created: int(crt),
      schema: int(ver),
      scheduler: config.get("sched2021") ? "Anki scheduler v3" : `Anki scheduler v${version}`,
      decks,
      types,
      notes,
      cards,
      reviews,
      reviewCount,
      backup: int(lastSync) > 0 || (personal && int(config.get("nextPos")) > 1),
    };
  } catch (e) {
    throw e instanceof AnkiError ? e : damaged();
  } finally {
    db.close();
  }
}
