import assert from "node:assert/strict";
import { test } from "node:test";
import { type DocumentSort, parseDocumentSort, sortDocuments, type SortableDocument } from "../../lib/library/sort.ts";
import { listDocuments } from "../../lib/services/documents.ts";
import type { Db } from "../../lib/services/db.ts";

let n = 0;
const doc = (title: string | null, extra: Partial<SortableDocument> = {}): SortableDocument => ({
  id: String(++n).padStart(6, "0"),
  title,
  author: null,
  subject_id: null,
  created_at: "2026-01-01T00:00:00Z",
  last_accessed_at: null,
  ...extra,
});
const titles = (docs: SortableDocument[], sort: DocumentSort = "title", languageOf?: (id: string | null) => string | undefined) =>
  sortDocuments(docs, sort, languageOf).map((d) => d.title);
/** Sorting must reach the expected order from any starting order. */
function expectOrder(expected: string[], languageOf?: (id: string | null) => string | undefined, make = (t: string) => doc(t)) {
  const docs = expected.map(make);
  for (const start of [docs, [...docs].reverse(), [...docs.slice(2), ...docs.slice(0, 2)]]) assert.deepEqual(titles(start, "title", languageOf), expected);
}

test("the default is title A–Z, also for unknown saved values; a chosen order is kept", () => {
  assert.equal(parseDocumentSort(null), "title");
  assert.equal(parseDocumentSort("nonsense"), "title");
  for (const s of ["title", "title-desc", "created", "accessed", "author"]) assert.equal(parseDocumentSort(s), s);
});

test("English: A–Z without regard to capitals, spaces word by word", () => {
  expectOrder(["algebra", "Biology", "calculus", "Data Mining", "Database", "Éclair", "Zoology"]);
});

test("Thai: ก–ฮ, with leading vowels sorted under their consonant", () => {
  expectOrder(["กฎหมาย", "การบัญชี", "เกษตร", "ไก่", "ขนม", "คณิตศาสตร์", "เคมี", "ฟิสิกส์", "ภาษาไทย", "เศรษฐศาสตร์", "ฮอร์โมน"]);
});

test("Japanese: kana order, hiragana and katakana together", () => {
  expectOrder(["あいさつ", "カメラの本", "きもの", "サッカー入門", "たべもの", "ナルト", "わたし"]);
});

test("Simplified Chinese: pinyin order", () => {
  expectOrder(["阿拉伯语", "北京", "电路", "化学", "数学", "物理", "中文"]);
});

test("a title in Chinese characters alone follows its subject's language", () => {
  const languageOf = (id: string | null) => (id === "jp" ? "ja" : undefined);
  const make = (t: string) => doc(t, { subject_id: t === "熱力学" ? "jp" : null });
  expectOrder(["熱力学", "中文"], languageOf, make);
  assert.deepEqual(titles([doc("中文"), doc("日本語の文法")]), ["日本語の文法", "中文"]);
});

test("mixed languages keep one consistent order", () => {
  expectOrder(["3D Printing", "Circuits", "Python 入門", "Физика", "ฟิสิกส์", "เรขาคณิต", "ひらがな", "日本語の文法", "数学"]);
});

test("numbers use natural order in every language", () => {
  expectOrder(["Book 1", "Book 2", "Book 10", "Book 100"]);
  expectOrder(["เล่ม 2", "เล่ม 10"]);
  expectOrder(["第2課の本", "第10課の本"]);
  expectOrder(["第2章", "第10章"]);
});

test("punctuation, spacing, symbols and missing titles are handled", () => {
  expectOrder(["!!!", "  Algebra", "“Biology”", "(Chemistry)", "Data  Mining", "Data Mining 2"]);
  const docs = [doc(null), doc("B"), doc("   "), doc("A")];
  assert.deepEqual(titles(docs).slice(0, 2), ["A", "B"]);
  assert.deepEqual(titles(docs, "title-desc").slice(0, 2), ["B", "A"]);
});

test("Z–A is the reverse, and equal titles keep the same order on every device", () => {
  const all = ["Algebra", "Book 2", "Book 10", "ฟิสิกส์", "かな", "数学"];
  assert.deepEqual(titles(all.map((t) => doc(t)), "title-desc"), [...all].reverse());
  const same = [doc("Same"), doc("SAME"), doc("same")];
  for (const sort of ["title", "title-desc", "created", "accessed", "author"] as const)
    assert.deepEqual(sortDocuments([...same].reverse(), sort).map((d) => d.id), same.map((d) => d.id));
});

test("recently added, recently opened and author", () => {
  const a = doc("A", { created_at: "2026-01-01T00:00:00Z", last_accessed_at: "2026-03-01T00:00:00+00:00", author: "Zed" });
  const b = doc("B", { created_at: "2026-02-01T00:00:00Z", author: "adams" });
  const c = doc("C", { created_at: "2026-01-15T00:00:00Z", last_accessed_at: "2026-04-01T00:00:00+00:00" });
  assert.deepEqual(titles([a, b, c], "created"), ["B", "C", "A"]);
  assert.deepEqual(titles([a, b, c], "accessed"), ["C", "A", "B"]);
  assert.deepEqual(titles([a, b, c], "author"), ["B", "A", "C"]);
});

test("sorting changes no record", () => {
  const docs = Object.freeze([doc("“b”  x"), doc("a")].map((d) => Object.freeze(d)));
  const before = structuredClone(docs);
  const sorted = sortDocuments(docs, "title");
  assert.deepEqual(docs, before);
  assert.ok(sorted.every((d) => docs.includes(d)));
});

test("10,000 mixed titles sort quickly", () => {
  const words = ["Circuit", "ฟิสิกส์", "日本語の本", "数学", "เคมี", "Book"];
  const docs = Array.from({ length: 10_000 }, (_, i) => doc(`${words[i % 6]} ${(i * 7919) % 10_000}`));
  const t = performance.now();
  sortDocuments(docs, "title");
  const ms = performance.now() - t;
  assert.ok(ms < 1500, `took ${Math.round(ms)} ms`);
});

/** Enough of the Supabase query builder to serve rows the way the API does: 1000 at most. */
function fakeDb(tables: Record<string, Record<string, unknown>[]>, requests: string[] = []): Db {
  return {
    from(table: string) {
      let rows = tables[table];
      let range: [number, number] = [0, 999];
      const q = {
        select: () => q,
        contains: () => q,
        or: () => q,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
        in: (c: string, v: unknown[]) => {
          assert.ok(v.length <= 100, "too many ids for one address");
          rows = rows.filter((r) => v.includes(r[c]));
          return q;
        },
        order: (c: string) => ((rows = [...rows].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1))), q),
        range: (from: number, to: number) => ((range = [from, Math.min(to, from + 999)]), q),
        then: (done: (r: unknown) => unknown) => {
          requests.push(table);
          return Promise.resolve({ data: rows.slice(range[0], range[1] + 1), error: null }).then(done);
        },
      };
      return q;
    },
  } as unknown as Db;
}

test("the whole library is sorted, past the API's 1000 rows, with subject and collection filters", async () => {
  const documents = Array.from({ length: 2300 }, (_, i) => ({ ...doc(`Book ${2300 - i}`), subject_id: i % 2 ? "s" : null }));
  const document_collections = documents.slice(0, 1200).map((d) => ({ collection_id: "c", document_id: d.id }));
  const db = fakeDb({ documents, document_collections });
  const all = await listDocuments(db, { sort: "title" });
  assert.equal(all.length, 2300);
  assert.deepEqual([all[0].title, all[1].title, all[2299].title], ["Book 1", "Book 2", "Book 2300"]);
  const bySubject = await listDocuments(db, { sort: "title", subjectId: "s" });
  assert.equal(bySubject.length, 1150);
  assert.equal(bySubject[0].title, "Book 1");
  const inCollection = await listDocuments(db, { sort: "title", collectionId: "c" });
  assert.equal(inCollection.length, 1200);
  assert.deepEqual([inCollection[0].title, inCollection[1199].title], ["Book 1101", "Book 2300"]);
  assert.deepEqual(await listDocuments(db, { collectionId: "empty" }), []);
});
