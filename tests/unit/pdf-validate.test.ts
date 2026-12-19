import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPdfHeader, checkPdfSize, sha256Hex, titleFromFilename } from "../../lib/library/pdf-validate.ts";

const enc = (s: string) => new TextEncoder().encode(s);

test("accepts real PDF signatures and rejects renamed files", () => {
  assert.deepEqual(checkPdfHeader(enc("%PDF-1.7\n...")), { ok: true });
  assert.deepEqual(checkPdfHeader(enc("\uFEFF junk %PDF-1.4")), { ok: true });
  assert.equal(checkPdfHeader(enc("PK\u0003\u0004 a zip renamed to .pdf")).ok, false);
  assert.equal(checkPdfHeader(enc("<html>")).ok, false);
});

test("enforces the 50 MB bucket limit", () => {
  assert.equal(checkPdfSize(50 * 1024 * 1024).ok, true);
  assert.equal(checkPdfSize(50 * 1024 * 1024 + 1).ok, false);
  assert.equal(checkPdfSize(0).ok, false);
});

test("derives a readable title", () => {
  assert.equal(titleFromFilename("Circuit_Analysis_3rd.pdf"), "Circuit Analysis 3rd");
  assert.equal(titleFromFilename("日本語の文法.PDF"), "日本語の文法");
});

test("sha256", async () => {
  assert.equal(await sha256Hex(enc("abc").buffer as ArrayBuffer), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
