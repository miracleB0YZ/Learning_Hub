// Builds small Anki packages by hand, for cases Anki itself won't export:
// damaged, hostile or very large ones. Synthetic data only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, crc32 } from "node:zlib";
import initSqlJs from "sql.js";

export const SQL = await initSqlJs();
export const fixture = (name: string) => new Blob([readFileSync(join(fileURLToPath(new URL("../fixtures/anki/", import.meta.url)), name))]);

export interface ZipFile {
  name: string;
  data: Uint8Array;
  /** Lies in the directory, for tests. */
  size?: number;
  crc?: number;
  flags?: number;
  store?: boolean;
}

export function zip(files: ZipFile[]): Blob {
  const local: Buffer[] = [], dir: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), packed = f.store ? Buffer.from(f.data) : deflateRawSync(f.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(f.store ? 0 : 8, 8);
    h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(f.flags ?? 0x800, 8);
    c.writeUInt16LE(f.store ? 0 : 8, 10);
    c.writeUInt32LE(f.crc ?? crc32(f.data), 16);
    c.writeUInt32LE(packed.length, 20);
    c.writeUInt32LE(f.size ?? f.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    local.push(h, name, packed);
    dir.push(c, name);
    offset += 30 + name.length + packed.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(d.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Blob([Buffer.concat([...local, d, end])]);
}

export interface Note {
  guid: string;
  fields: string[];
  tags?: string;
  deck?: string;
  model?: string;
  /** Card numbers Anki made; one card by default. */
  ords?: number[];
}

export interface Model {
  fields: string[];
  templates: { name?: string; q: string; a: string }[];
  cloze?: boolean;
}

const BASIC: Model = { fields: ["Front", "Back"], templates: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}<hr id=answer>{{Back}}" }] };

/** The older collection layout (schema 11), which every Anki version can read. */
export function collection(notes: Note[], models: Record<string, Model> = {}): Uint8Array {
  const db = new SQL.Database();
  db.run(`create table col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text);
    create table notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer, csum integer, flags integer, data text);
    create table cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
    create table revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);`);
  const all: Record<string, Model> = { Basic: BASIC, ...models };
  const ids = Object.keys(all);
  const decks = [...new Set(notes.map((n) => n.deck ?? "Test"))];
  const modelJson = Object.fromEntries(ids.map((name, i) => [1000 + i, { name, type: all[name].cloze ? 1 : 0, flds: all[name].fields.map((f, ord) => ({ name: f, ord })), tmpls: all[name].templates.map((t, ord) => ({ name: t.name ?? `Card ${ord + 1}`, ord, qfmt: t.q, afmt: t.a })) }]));
  const deckJson = Object.fromEntries(decks.map((name, i) => [2000 + i, { name }]));
  db.run("insert into col values (1, 1700000000, 0, 0, 11, 0, 0, 0, ?, ?, ?, '{}', '{}')", [JSON.stringify({ nextPos: 1, schedVer: 2 }), JSON.stringify(modelJson), JSON.stringify(deckJson)]);
  let card = 1;
  db.run("begin");
  notes.forEach((n, i) => {
    db.run("insert into notes values (?, ?, ?, 0, 0, ?, ?, 0, 0, 0, '')", [i + 1, n.guid, 1000 + ids.indexOf(n.model ?? "Basic"), n.tags ?? "", n.fields.join("\x1f")]);
    for (const ord of n.ords ?? [0]) db.run("insert into cards values (?, ?, ?, ?, 0, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')", [card++, i + 1, 2000 + decks.indexOf(n.deck ?? "Test"), ord, i + 1]);
  });
  db.run("commit");
  const out = db.export();
  db.close();
  return out;
}

export function apkg(notes: Note[], { models, media = {} }: { models?: Record<string, Model>; media?: Record<string, Uint8Array> } = {}): Blob {
  const names = Object.keys(media);
  return zip([
    { name: "collection.anki2", data: collection(notes, models) },
    { name: "media", data: Buffer.from(JSON.stringify(Object.fromEntries(names.map((n, i) => [i, n])))) },
    ...names.map((n, i) => ({ name: String(i), data: media[n] })),
  ]);
}

/** A valid 1×1 PNG; different `seed`s give different files. */
export function png(seed = 0): Uint8Array {
  const base = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const text = Buffer.from(`tEXtseed\0${seed}`), chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(text), text.length + 4);
  return Buffer.concat([base.subarray(0, -12), chunk, base.subarray(-12)]);
}
