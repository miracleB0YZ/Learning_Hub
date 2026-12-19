import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dropLinkedPage, endReaderSession, startReaderSession } from "../../lib/reader/session.ts";

const KEY = "mlh:reader-session";
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  (globalThis as { window?: unknown }).window = { sessionStorage };
});

test("opening another book replaces the open book; Exit ends it", () => {
  startReaderSession("a");
  startReaderSession("b");
  assert.equal(store.get(KEY), "b");
  endReaderSession("b");
  assert.equal(store.has(KEY), false);
});

test("a late exit from an earlier book does not close the current one", () => {
  startReaderSession("b");
  endReaderSession("a");
  assert.equal(store.get(KEY), "b");
});

test("a linked page is kept until a position is saved", () => {
  startReaderSession("a", "page=7");
  assert.equal(store.get(KEY), "a?page=7");
  dropLinkedPage("b");
  assert.equal(store.get(KEY), "a?page=7");
  dropLinkedPage("a");
  assert.equal(store.get(KEY), "a");
  endReaderSession("a");
  dropLinkedPage("a");
  assert.equal(store.has(KEY), false, "a save that finishes after Exit must not reopen the book");
});

test("blocked storage is not an error", () => {
  (globalThis as { window?: unknown }).window = { get sessionStorage() { throw new Error("blocked"); } };
  assert.doesNotThrow(() => { startReaderSession("a"); endReaderSession("a"); });
});
