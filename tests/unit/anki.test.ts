// The Anki package reader. The fixtures were exported by Anki itself from
// synthetic decks (tests/fixtures/anki/README.md); anki-oracle.json holds the
// questions and answers Anki rendered for the same cards.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { type AnkiCard, analysePackage } from "../../lib/anki/analyse.ts";
import { htmlToMarkdown, type Issue } from "../../lib/anki/html.ts";
import { AnkiError, LIMITS } from "../../lib/anki/limits.ts";
import { detectMedia, parseMediaRef } from "../../lib/anki/media.ts";
import { contentHash, deckName, type ExistingCard, makePlan, matchCards, targetNames, withFields, withParents } from "../../lib/anki/plan.ts";
import { cardText } from "../../lib/review/card-text.ts";
import { deckTree, flatten } from "../../lib/review/deck-tree.ts";
import { wikiLinksToMarkdown } from "../../lib/notes/wiki-links.ts";
import { apkg, collection, fixture, png, SQL, zip } from "../support/make-apkg.ts";

const analyse = async (blob: Blob, name = "deck.apkg") => (await analysePackage(blob, name, SQL)).analysis;
const refused = (code: string) => (e: unknown) => e instanceof AnkiError && e.code === code;
const convert = (html: string, issues = new Set<Issue>()) => htmlToMarkdown(html, { issues, media: () => null });

/** Renders Markdown with the same plugins as the app's MarkdownView. */
const render = (md: string) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, [remarkMath, { singleDollarTextMath: true }]], rehypePlugins: [[rehypeKatex, { throwOnError: false, strict: "ignore" }]], urlTransform: (u: string) => u }, wikiLinksToMarkdown(md, () => null)));
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const squash = (s: string) => s.replace(/[\u2060\s]+/g, "");
const visible = (html: string) => squash(decode(html.replace(/<br\/?>|<\/(?:p|li|div)>/g, " ").replace(/<[^>]*>/g, "")));

interface Oracle {
  cards: { guid: string; ord: number; type: string; deck: string; q: string; a: string; tags: string[] }[];
}
const oracle: Oracle = JSON.parse(readFileSync(new URL("../fixtures/anki/anki-oracle.json", import.meta.url), "utf8"));

describe("packages exported by Anki", () => {
  for (const file of ["anki-latest.apkg", "anki-legacy.apkg"]) {
    test(`${file}: cards read the same as in Anki`, async () => {
      const a = await analyse(fixture(file));
      assert.equal(a.noteCount, 18);
      assert.equal(a.cardCount, 26);
      assert.equal(a.cards.length, 24);
      assert.deepEqual(a.skipped.map((s) => s.count), [2]);
      assert.match(a.skipped[0].reason, /^Image Occlusion/);

      let compared = 0;
      for (const o of oracle.cards) {
        const c = a.cards.find((x) => x.guid === o.guid && x.ord === o.ord);
        if (o.type === "Image Occlusion") {
          assert.equal(c, undefined);
          continue;
        }
        assert.ok(c, `${o.guid} ${o.ord}`);
        assert.equal(c.deck, o.deck);
        assert.deepEqual([...c.tags].sort(), [...o.tags].sort());
        // Cards that deliberately differ (scripts, typed answers, maths, missing media) have their own tests.
        if (c.issues.length || /anki-mathjax|\\[([]/.test(o.q + o.a)) continue;
        const anki = (html: string) => visible(html.replace(/\[anki:play:[^\]]*\]/g, "").replace(/<style[\s\S]*?<\/style>/g, ""));
        assert.equal(visible(render(c.front)), anki(o.q), "question");
        const answer = /<hr\s+id=["']?answer["']?>/.exec(o.a);
        if (answer) assert.equal(visible(render(c.back)), anki(o.a.slice(answer.index + answer[0].length)), "answer");
        else assert.equal(visible(render(c.back)), anki(o.a), "answer");
        compared++;
      }
      assert.ok(compared >= 12, `only ${compared} cards were comparable`);
    });
  }

  test("the older and the current format give the same cards", async () => {
    const strip = (c: AnkiCard) => [c.guid, c.ord, c.deck, c.front, c.back, c.tags];
    const [a, b] = await Promise.all([analyse(fixture("anki-latest.apkg")), analyse(fixture("anki-legacy.apkg"))]);
    assert.deepEqual(a.cards.map(strip), b.cards.map(strip));
    assert.notEqual(a.key, b.key);
  });

  test("each cloze number is its own card and keeps the sentence", async () => {
    const { cards } = await analyse(fixture("anki-latest.apkg"));
    const cloze = cards.filter((c) => c.noteType === "Cloze" && c.back.includes("です"));
    assert.deepEqual(cloze.map((c) => cardText(c.front)), ["私[...]学生です。[...] hidden", "私は学生[copula]。Both hidden"]);
    assert.deepEqual(cloze.map((c) => cardText(c.back)), ["私は学生です。Both hidden Topic particle", "私は学生です。Both hidden Topic particle"]);
  });

  test("pictures, sounds and special file names are found; bad ones are reported", async () => {
    const { analysis: a, readMedia } = await analysePackage(fixture("anki-latest.apkg"), "deck.apkg", SQL);
    assert.deepEqual(a.media.map((m) => [m.name, m.mime]).sort(), [["neko.wav", "audio/wav"], ["red.png", "image/png"], ["reverse.png", "image/png"], ["図 1 (a).png", "image/png"], ["音声 #1.mp3", "audio/mpeg"]].sort());
    assert.deepEqual(a.unsupportedMedia.map((m) => m.name), ["evil.svg", "fake.png"]);
    assert.ok(a.missingMedia.includes("nope.png") && a.missingMedia.includes("nope.mp3"));
    for (const m of a.media) assert.equal((await readMedia(m)).length, m.size);
    const refs = a.cards.flatMap((c) => [...(c.front + c.back).matchAll(/\]\((media:[^)]+)\)/g)].map((m) => m[1]));
    assert.ok(refs.length >= 6);
    for (const r of refs) assert.ok(a.media.some((m) => m.file === parseMediaRef(r)?.file), r);
  });

  test("optional reversed cards exist only where Anki made them", async () => {
    const { cards } = await analyse(fixture("anki-latest.apkg"));
    assert.deepEqual(cards.filter((c) => c.noteType === "Basic (optional reversed card)").map((c) => c.front), ["山", "mountain", "川"]);
  });

  test("study history is read as a reference, with its scheduler", async () => {
    const [sm2, fsrs, none] = await Promise.all(["anki-sm2.apkg", "anki-fsrs.apkg", "anki-latest.apkg"].map((f) => analyse(fixture(f))));
    assert.ok(sm2.scheduling.studied > 0 && sm2.scheduling.reviews > 0);
    assert.equal(sm2.scheduling.fsrs, 0);
    assert.deepEqual([fsrs.scheduling.studied, fsrs.scheduling.reviews, fsrs.scheduling.fsrs], [5, 5, 5]);
    assert.equal(fsrs.cards[0].schedule?.reviews[0][1], 4);
    assert.equal(fsrs.cards[5].schedule, null);
    assert.ok(none.cards.every((c) => c.schedule === null));
  });

  test("a whole-collection backup is refused, also under another name", async () => {
    for (const [file, name] of [["whole.colpkg", "whole.colpkg"], ["whole.colpkg", "my deck.apkg"], ["whole-legacy.colpkg", "my deck.apkg"], ["anki-latest.apkg", "collection.apkg"], ["anki-latest.apkg", "backup-2026-01-01.apkg"]])
      await assert.rejects(analyse(fixture(file), name), refused("collection"), `${file} as ${name}`);
    assert.ok((await analyse(fixture("all-decks.apkg"))).cards.length > 0);
  });
});

describe("templates", () => {
  const one = async (q: string, a: string, fields: Record<string, string>, opts: { cloze?: boolean; ords?: number[] } = {}) => {
    const models = { Custom: { fields: Object.keys(fields), templates: [{ q, a }], cloze: opts.cloze } };
    return analyse(apkg([{ guid: "g", model: "Custom", fields: Object.values(fields), ords: opts.ords }], { models }));
  };

  test("custom fields, conditions and text around them", async () => {
    const t = "{{#Hint}}Hint: {{Hint}}{{/Hint}}{{^Hint}}no hint{{/Hint}} {{Word}}";
    assert.equal((await one(t, "{{Word}}", { Word: "a", Hint: "" })).cards[0].front, "no hint a");
    assert.equal((await one(t, "{{Word}}", { Word: "a", Hint: "x" })).cards[0].front, "Hint: x a");
  });
  // The layout of a widely shared vocabulary deck: tags, dead buttons and labels written by a script.
  test("what only a script made useful is left out and named", async () => {
    const Deck = {
      fields: ["Word", "Kind", "Meaning", "Extra"],
      templates: [{
        q: "{{#Tags}}<span>{{Tags}}</span>{{/Tags}}<a target=_blank class=Feedback>Feedback</a><button>Play</button><a href=https://example.com>Site</a><a class=w>{{Word}}</a><script>show('{{Kind}}', '{{Word}}', '{{Extra}}')</script>",
        a: "{{FrontSide}}<hr id=answer>{{Meaning}}",
      }],
    };
    const a = await analyse(apkg([{ guid: "s1", fields: ["neko", "noun", "cat", ""], tags: " n5 animals ", model: "Deck" }], { models: { Deck } }));
    assert.equal(a.cards[0].front, "[Site](https://example.com/)neko");
    assert.equal(a.cards[0].back, "cat");
    assert.deepEqual(a.cards[0].tags, ["n5", "animals"]);
    assert.deepEqual([...a.cards[0].issues].sort(), ["script", "tags"]);
    assert.match(a.warnings.find((w) => w.code === "script")!.detail, /left out unless you add them under Options: Kind\.$/);
  });

  test("fields only a script shows can be added to the answer, as text", async () => {
    const S = { fields: ["W", "<b>Kind", "Note", "Clip"], templates: [{ q: "{{W}}<script>x('{{<b>Kind}}{{Note}}{{Clip}}')</script>", a: "{{W}} back" }] };
    const a = await analyse(apkg([
      { guid: "1", fields: ["a", "noun *x*", "<script>alert(1)</script><i onclick=x()>n</i>", "[sound:a.mp3]"], model: "S" },
      { guid: "2", fields: ["b", "", "", ""], model: "S" },
    ], { models: { S } }));
    assert.deepEqual(a.scriptFields.map((f) => [f.name, f.cards]), [["<b>Kind", 1], ["Note", 1]]);
    assert.deepEqual(withFields(a.cards, []), a.cards);
    const [one, two] = withFields(a.cards, ["Note", "<b>Kind", "gone"]);
    assert.equal(visible(render(one.back)), squash("a back <b>Kind: noun *x* Note: n"));
    assert.doesNotMatch(one.back, /alert|onclick/);
    assert.equal(two.back, a.cards[1].back);
  });

  test("a question made only of its tags keeps them", async () => {
    const a = await analyse(apkg([{ guid: "t1", fields: ["x", "y"], tags: " capital ", model: "T" }], { models: { T: { fields: ["A", "B"], templates: [{ q: "{{Tags}}", a: "{{A}}" }] } } }));
    assert.equal(a.cards[0].front, "capital");
    assert.deepEqual(a.cards[0].issues, []);
  });

  test("an answer that doesn't repeat the question is kept whole", async () => {
    const [c] = (await one("{{A}}", "{{B}} and {{A}}", { A: "one", B: "two" })).cards;
    assert.equal(c.back, "two and one");
  });
  test("a card without a question is skipped and reported, not imported blank", async () => {
    const a = await one("{{A}}", "{{B}}", { A: "", B: "two" });
    assert.equal(a.cards.length, 0);
    assert.deepEqual(a.skipped.map((s) => s.count), [1]);
  });
  test("typed answers become ordinary cards and are reported", async () => {
    const a = await one("{{A}} {{type:B}}", "{{FrontSide}}<hr id=answer>{{type:B}}", { A: "q", B: "answer" });
    assert.equal(a.cards[0].front, "q");
    assert.equal(a.cards[0].back, "answer");
    assert.ok(a.cards[0].issues.includes("typed"));
  });
  test("unknown filters and broken templates are reported on the card", async () => {
    assert.ok((await one("{{addon:A}}", "{{B}}", { A: "q", B: "a" })).cards[0].issues.includes("unknown-filter"));
    assert.ok((await one("{{A}} {{Nope}}", "{{B}}", { A: "q", B: "a" })).cards[0].issues.includes("missing-field"));
    assert.ok((await one("{{A}} {{#B}}open", "{{B}}", { A: "q", B: "a" })).cards[0].issues.includes("template-syntax"));
  });
  test("cloze numbers may skip and nest", async () => {
    const a = await one("{{cloze:T}}", "{{cloze:T}}", { T: "{{c1::a {{c3::b}}}} c" }, { cloze: true, ords: [0, 2] });
    assert.deepEqual(a.cards.map((c) => cardText(c.front)), ["[...] c", "a [...] c"]);
    assert.deepEqual(a.cards.map((c) => cardText(c.back)), ["a b c", "a b c"]);
  });
  test("Image Occlusion add-on notes are recognised too", async () => {
    const models = { "Image Occlusion Enhanced": { fields: ["ID", "Header", "Image", "Question Mask", "Original Mask"], templates: [{ q: "{{Image}}", a: "{{Image}}" }] } };
    const a = await analyse(apkg([{ guid: "g", model: "Image Occlusion Enhanced", fields: ["1", "h", "i", "q", "o"] }, { guid: "h", fields: ["a", "b"] }], { models }));
    assert.equal(a.cards.length, 1);
    assert.equal(a.skipped[0].count, 1);
  });
});

describe("HTML to Markdown", () => {
  test("formatting", () => {
    assert.equal(convert("<b>bold</b> and <i>it</i>"), "**bold** and *it*");
    assert.equal(convert("a<br>b"), "a  \nb");
    assert.equal(convert("<ul><li>one<li>two</ul>"), "- one\n- two");
    assert.match(render(convert("<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>")), /<table>.*<th>a<\/th>.*<td>2<\/td>/s);
    assert.match(render(convert(String.raw`\(x^2\) and <anki-mathjax>y_1</anki-mathjax>`)), /class="katex"/);
  });

  test("plain text survives exactly, whatever characters it has", () => {
    const pieces = ["*", "_", "`", "$", "#", "- ", "1. ", "> ", "[", "]", "(", ")", "!", "|", "~", "~~", "\\", "<", ">", "&", "&amp;", "a", "b c", "犬", "http://x.test/a_b_c", "+ ", "=", "---", ":", "[[n]]", "![", "](", "{{", "e@x.test", "[^1]", "[x] ", "\u2014", "www.x.test"];
    let seed = 42;
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const failures: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const s = Array.from({ length: 1 + pick(6) }, () => pieces[pick(pieces.length)]).join("").trim();
      const html = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const out = render(convert(html));
      if (visible(out) !== squash(s)) failures.push(`${s}  ⇒  ${out}`);
    }
    assert.deepEqual(failures.slice(0, 8), [], `${failures.length} of 4000 changed`);
  });

  test("scripts, handlers and unsafe addresses never get through", () => {
    const attacks = [
      "<script>alert(1)</script>ok",
      "<img src=x onerror=alert(1)>",
      "<svg onload=alert(1)><script>alert(1)</script></svg>",
      '<a href="javascript:alert(1)">x</a>',
      '<a href=" java\nscript:alert(1)">x</a>',
      '<a href="&#106;avascript:alert(1)">x</a>',
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<a href="vbscript:x">x</a>',
      '<a href="https://ok.test/)](javascript:alert(1))">x</a>',
      '<iframe src="https://evil.test"></iframe>',
      "<style>body{display:none}</style>",
      "&lt;script&gt;alert(1)&lt;/script&gt;",
      "[x](javascript:alert(1))",
      "![x](javascript:alert(1))",
      "<scr<script>ipt>alert(1)</script>",
      "<!--><script>alert(1)</script>-->",
      "<img src='media:../../x'>",
      "<math><mtext></p><style><img src=x onerror=alert(1)></style></mtext></math>",
      String.raw`\(\href{javascript:alert(1)}{x}\)`,
      String.raw`\(\htmlData{x=1}{x} \includegraphics{https://evil.test/a.png}\)`,
    ];
    for (const a of attacks) {
      const out = render(convert(a));
      assert.doesNotMatch(out, /<(?:script|iframe|svg|style|img|object|embed)\b/i, a);
      assert.doesNotMatch(out, /<[^>]*\son\w+\s*=/i, a);
      for (const [, url] of out.matchAll(/(?:href|src)="([^"]*)"/g)) assert.match(decode(url), /^(?:https?:|mailto:)/i, a);
    }
  });

  test("very deep nesting doesn't overflow", () => {
    const deep = "<div><b>".repeat(20_000) + "x" + "</b></div>".repeat(20_000);
    assert.match(convert(deep), /x/);
    assert.match(convert("<ul><li>".repeat(5000) + "x"), /x/);
  });

  test("unclosed markup stays fast", async () => {
    const t = performance.now();
    const hostile = ["<".repeat(100_000), "<a ".repeat(50_000), '<a "x'.repeat(50_000), "<!".repeat(50_000), "&".repeat(100_000), "[sound:".repeat(20_000), "\\(".repeat(50_000), "<!--".repeat(50_000), "[".repeat(50_000)];
    for (const s of hostile) convert(s);
    await analyse(apkg([{ guid: "g", fields: ["{{c1::".repeat(20_000), "{{c1::a}}"], model: "C" }], { models: { C: { cloze: true, fields: ["T", "B"], templates: [{ q: "{{cloze:T}}", a: "{{cloze:T}}" + "{{#T}}".repeat(5000) }] } } }));
    assert.ok(performance.now() - t < 5000, `${Math.round(performance.now() - t)} ms`);
  });

  test("addresses in the text become links and keep their own brackets", () => {
    const links = (h: string) => [...render(convert(h)).matchAll(/href="([^"]*)"/g)].map((m) => decode(m[1]));
    assert.deepEqual(links("see https://en.test/wiki/Ohm_(unit), and (http://a.test/x_y_z)."), ["https://en.test/wiki/Ohm_%28unit%29", "http://a.test/x_y_z"]);
    assert.deepEqual(links('<a href="https://b.test/?q=1&amp;r=2">https://b.test</a>'), ["https://b.test/?q=1&r=2"]);
  });

  test("pictures pasted into the text don't make a card too long", async () => {
    const a = await analyse(apkg([{ guid: "g", fields: [`q <img src="data:image/png;base64,${"A".repeat(900_000)}">`, "a"] }, { guid: "h", fields: ["x".repeat(30_000), "a"] }]));
    assert.equal(a.cards.length, 1);
    assert.match(a.skipped[0].reason, /longer than/);
  });
});

describe("unsafe and damaged archives", () => {
  const db = collection([{ guid: "g", fields: ["q", "a"] }]);
  const media = { name: "media", data: Buffer.from("{}") };
  const base = [{ name: "collection.anki2", data: db }, media];

  test("not a package", async () => {
    await assert.rejects(analyse(new Blob([])), refused("empty"));
    await assert.rejects(analyse(new Blob(["%PDF-1.7 not a zip at all"])), refused("not-zip"));
    await assert.rejects(analyse(zip([{ name: "word.xml", data: Buffer.from("x") }])), refused("not-anki"));
    await assert.rejects(analyse(zip([{ name: "collection.anki2", data: Buffer.from("not sqlite") }, media])), refused("corrupt"));
    await assert.rejects(analyse(zip(base), "deck.zip"), refused("extension"));
  });
  test("cut off or altered", async () => {
    const whole = new Uint8Array(await zip(base).arrayBuffer());
    await assert.rejects(analyse(new Blob([whole.slice(0, whole.length >> 1)])), refused("corrupt"));
    await assert.rejects(analyse(zip([{ ...base[0], crc: 1 }, media])), refused("corrupt"));
    await assert.rejects(analyse(zip([{ ...base[0], flags: 1 }, media])), refused("encrypted"));
  });
  test("paths out of the archive, and repeated names", async () => {
    for (const name of ["../evil", "..\\evil", "/etc/passwd", "C:evil", "a/b", ".."]) await assert.rejects(analyse(zip([...base, { name, data: Buffer.from("x") }])), refused("unsafe"), name);
    await assert.rejects(analyse(zip([...base, media])), refused("unsafe"));
  });
  test("ZIP bombs", async () => {
    const zeros = new Uint8Array(30 * 1024 * 1024);
    // Says it is huge.
    await assert.rejects(analyse(zip([...base, { name: "0", data: Buffer.from("x"), size: LIMITS.totalBytes }, { name: "1", data: Buffer.from("x"), size: LIMITS.totalBytes }])), refused("unsafe"));
    // Says it is small and isn't.
    await assert.rejects(analyse(zip([{ ...base[0], data: zeros, size: 1000 }, media])), refused("unsafe"));
    // One oversized picture is reported and the deck still imports.
    const a = await analyse(apkg([{ guid: "g", fields: ["<img src=big.png>q", "a"] }], { media: { "big.png": zeros } }));
    assert.match(a.unsupportedMedia[0].reason, /larger than 20 MB/);
    assert.equal(a.cards.length, 1);
  });
  test("too many files or cards", async () => {
    await assert.rejects(analyse(apkg(Array.from({ length: LIMITS.cards + 1 }, (_, i) => ({ guid: `g${i}`, fields: ["q", "a"] })))), refused("too-many-cards"));
  });
  test("file names written percent-encoded are found", async () => {
    const a = await analyse(apkg([{ guid: "g", fields: ['<img src="50%25%20it%27s.png">', "[sound:a b.png]"] }], { media: { "50% it's.png": png(1), "a b.png": png(2) } }));
    assert.deepEqual(a.missingMedia, []);
    assert.equal(a.media.length, 2);
  });
});

test("media types are read from the contents", () => {
  const b = (s: string) => Buffer.from(s.padEnd(64, "\0"), "latin1");
  const ext = (s: string) => {
    const t = detectMedia(b(s));
    return "ext" in t ? t.ext : "refused";
  };
  assert.deepEqual(
    ["\x89PNG\r\n\x1a\n", "\xff\xd8\xff\xe0", "GIF89a", "RIFF0000WEBPVP8 ", "RIFF0000WAVEfmt ", "ID3\x04", "\xff\xfb\x90", "OggS\0", "fLaC", "\0\0\0\x18ftypisom....vide", "\0\0\0\x18ftypM4A ", "\x1a\x45\xdf\xa3....webm"].map(ext),
    ["png", "jpg", "gif", "webp", "wav", "mp3", "mp3", "ogg", "flac", "mp4", "m4a", "weba"],
  );
  for (const s of ["<html><script>", "<svg xmlns=", '<?xml version="1.0"?><svg', "MZ\x90", "\xff\xf1\x50", "%PDF-1.7", "\0\0\0\x18ftypheic"]) assert.equal(ext(s), "refused", s);
  assert.equal(parseMediaRef(`media:${"a".repeat(64)}.png`)?.kind, "image");
  for (const s of ["media:x.png", `media:${"a".repeat(64)}.svg`, `media:${"a".repeat(64)}.png/../x`, "javascript:alert(1)", undefined]) assert.equal(parseMediaRef(s), null);
});

describe("what an import will do", () => {
  const card = (guid: string, front: string, tags: string[] = []) => ({ guid, ord: 0, front, back: "b", tags, deck: "D", media: [] as string[] }) as unknown as AnkiCard;
  const known = async (guid: string, front: string, now = front): Promise<ExistingCard> => ({ guid, ord: 0, card_id: guid, content_hash: await contentHash(front, "b"), source_tags: [], front: now, back: "b", deck_id: "d", reps: 3, edited: now !== front });

  test("cards are compared by Anki's ids, not their text", async () => {
    const matches = await matchCards(
      [card("new", "same"), card("same", "x"), card("changed", "v2"), card("edited", "v2"), card("mine", "v1"), card("tagged", "x", ["t"])],
      [await known("same", "x"), await known("changed", "v1"), await known("edited", "v1", "my text"), await known("mine", "v1", "my text"), await known("tagged", "x"), await known("other", "same")],
    );
    assert.deepEqual(matches.map((m) => m.kind), ["new", "same", "changed", "edited", "same", "changed"]);
    const size = (o: Parameters<typeof makePlan>[1]) => {
      const p = makePlan(matches, o);
      return [p.create.length, p.update.length, p.skipped, p.keptEdited];
    };
    assert.deepEqual(size({ duplicates: "skip", overwriteEdited: false }), [1, 0, 5, 0]);
    assert.deepEqual(size({ duplicates: "update", overwriteEdited: false }), [1, 2, 3, 1]);
    assert.deepEqual(size({ duplicates: "update", overwriteEdited: true }), [1, 3, 2, 0]);
    assert.deepEqual(size({ duplicates: "copy", overwriteEdited: false }), [6, 0, 0, 0]);
  });

  test("deck names", () => {
    const decks = ["Japanese", "Japanese::Grammar::N5"].map((name) => ({ name, cards: 1 }));
    const names = (o: Parameters<typeof targetNames>[1], d = decks) => [...targetNames(d, o).values()];
    assert.deepEqual(names({ decks: "tree", name: "" }), ["Japanese", "Japanese::Grammar::N5"]);
    assert.deepEqual(names({ decks: "tree", name: "日本語" }), ["日本語", "日本語::Grammar::N5"]);
    assert.deepEqual(names({ decks: "single", name: "All" }), ["All", "All"]);
    assert.deepEqual(names({ decks: "tree", name: "Anki" }, [...decks, { name: "Maths", cards: 1 }]), ["Anki::Japanese", "Anki::Japanese::Grammar::N5", "Anki::Maths"]);
    assert.deepEqual(withParents(["A::B::C", "a::b::D"]), ["A", "A::B", "A::B::C", "a::b::D"]);
    const long = [deckName(`${"x".repeat(200)}1`), deckName(`${"x".repeat(200)}2`)];
    assert.ok(long.every((n) => n.length <= 120) && long[0] !== long[1]);
  });

  test("nested decks are shown under their parent", () => {
    const tree = deckTree(["B", "A::x::y", "A", "C::z", "A::x"].map((name) => ({ name })));
    assert.deepEqual(tree.map((n) => n.label), ["A", "B", "C::z"]);
    assert.deepEqual(flatten(tree[0]).map((n) => [n.label, n.depth]), [["A", 0], ["x", 1], ["y", 2]]);
  });

  test("card text for lists", () => {
    assert.equal(cardText("# 妙\n\n- ### 彼が **妙**だ\n\n  ### odd\n1. ## two"), "妙 - 彼が 妙だ odd 1. two");
    const f = "a".repeat(64);
    assert.equal(cardText(`**猫** \\*not\\* ![](media:${f}.png) ![sound](media:${f}.mp3)`), "猫 *not* [picture] [audio]");
    assert.equal(cardText("a_b and 2*3*4 $x^2$"), "a_b and 234 $x^2$");
    assert.equal(cardText("See [this](https://x.test)"), "See this");
  });
});
