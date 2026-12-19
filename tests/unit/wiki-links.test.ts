import assert from "node:assert/strict";
import { test } from "node:test";
import { linkQueryAt, linkTargets, parseWikiLinks, renameLinks, wikiLinksToMarkdown } from "../../lib/notes/wiki-links.ts";

test("parses links with and without aliases, in any script", () => {
  const md = "See [[Ohm's Law]] and [[キルヒホッフの法則|Kirchhoff]] and [[กฎของโอห์ม]].";
  const links = parseWikiLinks(md);
  assert.deepEqual(links.map((l) => [l.title, l.alias]), [
    ["Ohm's Law", undefined],
    ["キルヒホッフの法則", "Kirchhoff"],
    ["กฎของโอห์ม", undefined],
  ]);
});

test("ignores links inside code", () => {
  assert.deepEqual(linkTargets("`[[not a link]]`\n```\n[[nor this]]\n```\n[[Real]]"), ["Real"]);
});

test("deduplicates targets case-insensitively", () => {
  assert.deepEqual(linkTargets("[[Ohm's Law]] [[ohm's law]] [[Power]]"), ["Ohm's Law", "Power"]);
});

test("rename rewrites matching links and keeps aliases", () => {
  const md = "[[Ohm's Law]], [[ohm's law|V=IR]], [[Other]]";
  assert.equal(renameLinks(md, "Ohm's Law", "Ohm's law (DC)"), "[[Ohm's law (DC)]], [[Ohm's law (DC)|V=IR]], [[Other]]");
});

test("renders resolved and broken links", () => {
  const out = wikiLinksToMarkdown("[[A]] [[B|bee]]", (t) => (t === "A" ? "id-a" : null));
  assert.equal(out, '[A](/notes/id-a) [bee](/notes/new?title=B "missing")');
});

test("finds the link being typed for autocomplete", () => {
  assert.deepEqual(linkQueryAt("text [[Oh", 9), { query: "Oh", start: 5 });
  assert.equal(linkQueryAt("[[Done]] after", 14), null);
});
