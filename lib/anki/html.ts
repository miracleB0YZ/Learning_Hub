/**
 * Turns the HTML of an Anki card into the Markdown the app's cards use.
 *
 * This is also the sanitiser. Nothing is copied through: only the constructs
 * written out below can appear in the result, and the app never renders raw
 * HTML from a card. Scripts, styles, event handlers, frames and unsafe links
 * therefore have no way in, whatever the input looks like.
 */
import { LIMITS } from "./limits.ts";

export type Issue =
  | "script"
  | "tags"
  | "embed"
  | "unsafe-link"
  | "remote-media"
  | "style"
  | "underline"
  | "latex"
  | "chemistry"
  | "tts"
  | "hint"
  | "typed"
  | "missing-field"
  | "unknown-filter"
  | "template-syntax"
  | "svg";

export interface Context {
  issues: Set<Issue>;
  /** Returns the Markdown target for a media file, or null when it can't be used. */
  media: (filename: string) => string | null;
}

// --- Entities ---------------------------------------------------------------

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", shy: "", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f",
  copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»",
  bull: "•", middot: "·", deg: "°", plusmn: "±", times: "×", divide: "÷", frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³", micro: "µ", para: "¶", sect: "§",
  larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔", lArr: "⇐", rArr: "⇒", hArr: "⇔", infin: "∞", ne: "≠", le: "≤", ge: "≥", asymp: "≈", equiv: "≡", sum: "∑", prod: "∏", radic: "√", int: "∫", part: "∂", nabla: "∇", isin: "∈", forall: "∀", exist: "∃", cap: "∩", cup: "∪", sub: "⊂", sup: "⊃", minus: "−", prime: "′",
  euro: "€", pound: "£", yen: "¥", cent: "¢", iexcl: "¡", iquest: "¿", ordf: "ª", ordm: "º",
  szlig: "ß", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", eth: "ð", thorn: "þ", oelig: "œ", OElig: "Œ",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigma: "σ", sigmaf: "ς", tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};
const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", cedil: "\u0327", caron: "\u030c" };

export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,15}));?/g, (all, dec, hex, name) => {
    if (dec || hex) {
      const n = dec ? Number(dec) : parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\ufffd";
    }
    if (Object.hasOwn(NAMED, name) && (all.endsWith(";") || ["amp", "lt", "gt", "quot", "nbsp"].includes(name))) return NAMED[name];
    const accent = /^([A-Za-z])(grave|acute|circ|tilde|uml|cedil|caron)$/.exec(name);
    return accent && all.endsWith(";") ? (accent[1] + ACCENTS[accent[2]]).normalize("NFC") : all;
  });
}

/** Removes all markup. The result is text that still has to be escaped. */
export function stripTags(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^'"<>])*>/g, "");
}

// --- Parsing ----------------------------------------------------------------

interface El {
  tag: string;
  attrs: Record<string, string>;
  children: (El | string)[];
}

const VOID = new Set(["br", "img", "hr", "input", "source", "wbr", "col", "link", "meta", "embed", "area", "base", "track", "param"]);

/** Dropped with everything inside; the value is what gets reported. */
const DROP: Record<string, Issue | null> = {
  script: "script", iframe: "embed", object: "embed", embed: "embed", applet: "embed", frame: "embed", svg: "svg",
  style: null, canvas: null, noscript: null, template: null, head: null, title: null, link: null, meta: null, base: null, select: null, input: null, textarea: null,
};

const BLOCK = new Set([
  "p", "div", "section", "article", "header", "footer", "main", "aside", "nav", "center", "form", "fieldset", "figure", "figcaption", "address", "details", "summary", "dl", "dt", "dd",
  "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "blockquote", "pre", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "body", "html",
]);

/** Opening one of these ends an open one of the listed kinds, as in browsers. */
const ENDS: Record<string, string[]> = { li: ["li"], p: ["p"], tr: ["tr"], td: ["td", "th"], th: ["td", "th"], dt: ["dt", "dd"], dd: ["dt", "dd"], rt: ["rt", "rp"], rp: ["rt", "rp"] };
/** But never one outside the nearest of these. */
const SCOPE: Record<string, string[]> = { li: ["ul", "ol"], tr: ["table"], td: ["tr"], th: ["tr"], rt: ["ruby"], rp: ["ruby"], dt: ["dl"], dd: ["dl"], p: ["td", "th", "li", "div", "blockquote"] };

// An unquoted "<" ends the attempt, so a long run of unclosed tags stays fast.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<![^<>]*>|<\?[^<>]*>|<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>/g;

function parse(html: string, issues: Set<Issue>): El {
  const root: El = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  let at = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(html); m; m = TOKEN.exec(html)) {
    if (m.index > at) stack[stack.length - 1].children.push(html.slice(at, m.index));
    at = TOKEN.lastIndex;
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (/(?:^|[\s"'/])on\w+\s*=/i.test(m[3])) issues.add("script");
    if (m[1]) {
      const i = stack.findLastIndex((e) => e.tag === tag);
      if (i > 0) stack.length = i;
      continue;
    }
    if (Object.hasOwn(DROP, tag)) {
      const issue = DROP[tag];
      if (issue) issues.add(issue);
      if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) {
        const close = new RegExp(`</${tag}\\s*>`, "gi");
        close.lastIndex = at;
        at = close.exec(html) ? close.lastIndex : html.length;
        TOKEN.lastIndex = at;
      }
      continue;
    }
    if (ENDS[tag]) {
      const scope = stack.findLastIndex((e) => SCOPE[tag].includes(e.tag));
      const i = stack.findIndex((e, n) => n > Math.max(0, scope) && ENDS[tag].includes(e.tag));
      if (i > 0) stack.length = i;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      const name = a[1].toLowerCase();
      if (!Object.hasOwn(attrs, name)) attrs[name] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
    }
    const el: El = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(el);
    // Past the depth limit, the contents simply join the parent.
    if (!VOID.has(tag) && stack.length < LIMITS.htmlDepth) stack.push(el);
  }
  if (at < html.length) stack[stack.length - 1].children.push(html.slice(at));
  return root;
}

// --- Maths ------------------------------------------------------------------

/** Private-use characters mark places in the text; the input is cleared of them first. */
const OPEN = "\ue000";
const CLOSE = "\ue001";
const clearMarks = (s: string) => s.replace(/[\ue000-\ue00f]/g, "");

interface Formula {
  tex: string;
  block: boolean;
}

/** Takes formulas out of the HTML first, because their text isn't HTML or Markdown. */
function liftMaths(html: string, issues: Set<Issue>): { html: string; maths: Formula[] } {
  const maths: Formula[] = [];
  const put = (inner: string, block: boolean) => {
    const tex = decodeEntities(stripTags(inner.replace(/<br\s*\/?>|<\/(?:div|p)>/gi, "\n"))).trim();
    if (!tex) return "";
    if (/\\(?:ce|pu)\s*\{/.test(tex)) issues.add("chemistry");
    maths.push({ tex, block });
    return `${OPEN}${maths.length - 1}${CLOSE}`;
  };
  const out = html
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, s: string) => put(s, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, s: string) => put(s, false))
    .replace(/\[\$\$\]([\s\S]+?)\[\/\$\$\]/g, (_, s: string) => put(s, true))
    .replace(/\[\$\]([\s\S]+?)\[\/\$\]/g, (_, s: string) => put(s, false))
    .replace(/\[latex\]([\s\S]+?)\[\/latex\]/gi, (_, s: string) => {
      const simple = /^\s*(\$\$?|\\begin\{(?:equation|displaymath)\*?\})([^$]+?)(?:\$\$?|\\end\{(?:equation|displaymath)\*?\})\s*$/.exec(decodeEntities(stripTags(s)));
      if (simple) return put(simple[2], simple[1] !== "$");
      issues.add("latex");
      return s;
    });
  return { html: out, maths };
}

// --- Writing Markdown ---------------------------------------------------------

interface Style {
  b: boolean;
  i: boolean;
  s: boolean;
  code: boolean;
  href: string | null;
}
interface Run extends Style {
  text: string;
  /** Already Markdown (a picture, a formula): written as it is. */
  raw: boolean;
}
type Line = Run[];
type Block =
  | { kind: "text"; lines: Line[] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "heading"; level: number; line: Line }
  | { kind: "table"; rows: Block[][][] }
  | { kind: "raw"; text: string };

const PLAIN: Style = { b: false, i: false, s: false, code: false, href: null };

/** An invisible joiner that lets ** and * work next to Thai, Japanese and Chinese punctuation. */
export const JOINER = "\u2060";

const SUPERSCRIPT: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ" };
const SUBSCRIPT: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎" };

function textOf(el: El): string {
  return el.children.map((c) => (typeof c === "string" ? decodeEntities(c) : c.tag === "br" ? "\n" : textOf(c))).join("");
}

const URL_IN_TEXT = /(?<![A-Za-z0-9@./])(?:https?:\/\/|www\.)[A-Za-z0-9][A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]*/gi;

/**
 * Escapes everything Markdown, [[wiki links]] and $maths$ would otherwise act
 * on. A web address in the text becomes a link of its own: left bare, the
 * renderer would pull the following escapes into the address.
 */
export function escapeMarkdown(s: string, insideLink = false): string {
  if (insideLink) return linkText(s);
  let out = "";
  let at = 0;
  for (const m of s.matchAll(URL_IN_TEXT)) {
    let url = m[0].replace(/[.,:;!?'*_~)\]]+$/, "");
    // Keep closing brackets that belong to the address, as in /wiki/Ohm_(unit).
    while (url.length < m[0].length && m[0][url.length] === ")" && url.split("(").length > url.split(")").length) url += ")";
    const href = safeHref(/^www\./i.test(url) ? `http://${url}` : url);
    if (!href) continue;
    out += `${notPicture(escapeText(s.slice(at, m.index)))}[${linkText(url)}](${href})`;
    at = m.index + url.length;
  }
  return out + escapeText(s.slice(at));
}

const linkText = (s: string) => escapeText(s).replace(/(?<!\\)[[\]]/g, "\\$&");

/** A "!" right before a link would turn it into a picture. */
const notPicture = (before: string) => before.replace(/!$/, "\\!");

function escapeText(s: string): string {
  return s
    .replace(/[\\*`$~]/g, "\\$&")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/\[(?=\[|\^|[^\]\n]*\](?:\(|\[|:))|(?<=\[)\[/g, "\\[")
    .replace(/<(?=[A-Za-z/!?])/g, "\\<")
    .replace(/&(?=#?\w+;)/g, "\\&");
}

/** At the start of a line, plain text must not turn into a list, quote, heading, table or rule. */
function escapeLineStart(s: string): string {
  return s.replace(/^(?:([#>|=:-]|\+(?=\s|$))|(\d{1,9})([.)])(?=\s|$))/, (_, mark, digits, dot) => (mark ? `\\${mark}` : `${digits}\\${dot}`));
}

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isPunct = (c: string | undefined) => c !== undefined && /[\p{P}\p{S}]/u.test(c);

function writeLine(line: Line): string {
  // Join neighbours with the same look, so **a****b** never appears.
  const runs: Run[] = [];
  for (const r of line) {
    const p = runs.at(-1);
    if (p && !p.raw && !r.raw && p.b === r.b && p.i === r.i && p.s === r.s && p.code === r.code && p.href === r.href) p.text += r.text;
    else if (r.text) runs.push({ ...r });
  }
  let out = "";
  let styledBefore = false;
  runs.forEach((r, n) => {
    let body = r.raw ? r.text : r.text.replace(/\s+/g, " ");
    const lead = /^\s/.test(body) ? " " : "";
    const trail = /\s$/.test(body) ? " " : "";
    body = body.trim();
    if (!body) {
      out += " ";
      styledBefore = false;
      return;
    }
    let text = body;
    if (!r.raw && r.code) {
      const fence = "`".repeat(Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
      const pad = body.startsWith("`") || body.endsWith("`") ? " " : "";
      text = `${fence}${pad}${body}${pad}${fence}`;
    } else if (!r.raw) text = escapeMarkdown(body, Boolean(r.href));
    if (r.href) {
      text = `[${text}](${r.href})`;
      if (!lead) out = notPicture(out);
    }
    const marks = r.raw ? "" : `${r.s ? "~~" : ""}${r.b ? "**" : ""}${r.i ? "*" : ""}`;
    if (marks) {
      const before = lead ? " " : out.at(-1);
      const after = trail ? " " : runs[n + 1]?.text[0];
      const open = isPunct(text[0]) && !isSpace(before) && !isPunct(before) ? JOINER : "";
      const close = isPunct(text.at(-1)) && !isSpace(after) && !isPunct(after) ? JOINER : "";
      text = `${marks}${open}${text}${close}${[...marks].reverse().join("")}`;
    }
    const styled = Boolean(marks || r.code);
    if (styled && styledBefore && !lead) out += JOINER;
    out += lead + text + trail;
    styledBefore = styled && !trail;
  });
  return out.replace(/ {2,}/g, " ").trim();
}

function writeText(lines: Line[]): string {
  const paragraphs: string[][] = [[]];
  for (const l of lines) {
    const s = writeLine(l);
    if (s) paragraphs.at(-1)!.push(l.find((r) => r.text.trim())?.raw ? s : escapeLineStart(s));
    else if (paragraphs.at(-1)!.length) paragraphs.push([]);
  }
  return paragraphs.filter((p) => p.length).map((p) => p.join("  \n")).join("\n\n");
}

const indent = (s: string, by: string) => s.split("\n").map((l, i) => (i && l ? by + l : l)).join("\n");

function writeBlock(b: Block): string {
  switch (b.kind) {
    case "text":
      return writeText(b.lines);
    case "raw":
      return b.text;
    case "heading": {
      const s = writeLine(b.line);
      return s && `${"#".repeat(b.level)} ${s}`;
    }
    case "quote":
      return writeBlocks(b.blocks).split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");
    case "list":
      return b.items
        .map((item, i) => {
          const mark = b.ordered ? `${b.start + i}. ` : "- ";
          return mark + indent(writeBlocks(item), " ".repeat(mark.length));
        })
        .join("\n");
    case "table": {
      const width = Math.max(...b.rows.map((r) => r.length));
      // A table used only for layout reads better as plain text.
      if (b.rows.length === 1 || width === 1) return b.rows.flatMap((r) => r.map(writeBlocks)).filter(Boolean).join("\n\n");
      const cell = (c: Block[] | undefined) => writeBlocks(c ?? []).replace(/\s*\n\s*/g, " ").replace(/(?<!\\)\|/g, "\\|");
      const row = (r: Block[][]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i])).join(" | ")} |`;
      return [row(b.rows[0]), `|${" --- |".repeat(width)}`, ...b.rows.slice(1).map(row)].join("\n");
    }
  }
}

const writeBlocks = (blocks: Block[]): string => blocks.map(writeBlock).filter(Boolean).join("\n\n");

// --- Conversion -----------------------------------------------------------------

/** Only web and mail links; everything that could end the Markdown link is percent-encoded. */
function safeHref(href: string): string | null {
  const s = href.replace(/[\u0000-\u0020]+/g, "");
  if (!/^(?:https?:\/\/|mailto:)/i.test(s)) return null;
  try {
    return new URL(s).href.replace(/[()<>\\[\]`$|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch {
    return null;
  }
}

/** Collects the blocks of one container: the card itself, a list item, a table cell. */
class Writer {
  private readonly ctx: Context;
  private readonly maths: Formula[];
  private blocks: Block[] = [];
  private lines: Line[] = [[]];

  constructor(ctx: Context, maths: Formula[]) {
    this.ctx = ctx;
    this.maths = maths;
  }

  static blocksOf(ctx: Context, maths: Formula[], nodes: (El | string)[], style: Style): Block[] {
    const w = new Writer(ctx, maths);
    w.walk(nodes, style);
    w.flush();
    return w.blocks;
  }

  private inner(nodes: (El | string)[], style: Style) {
    return Writer.blocksOf(this.ctx, this.maths, nodes, style);
  }

  private put(style: Style, text: string, raw = false) {
    if (text) this.lines[this.lines.length - 1].push({ ...style, text, raw });
  }

  private flush() {
    if (this.lines.some((l) => l.length)) this.blocks.push({ kind: "text", lines: this.lines });
    this.lines = [[]];
  }

  private newLine() {
    if (this.lines[this.lines.length - 1].some((r) => r.text.trim())) this.lines.push([]);
  }

  private text(s: string, style: Style) {
    for (const part of s.split(/(\ue000\d+\ue001)/)) {
      const m = /^\ue000(\d+)\ue001$/.exec(part);
      if (!m) {
        this.sounds(decodeEntities(part).normalize("NFC"), style);
        continue;
      }
      const f = this.maths[Number(m[1])];
      // A double bracket inside a formula would be read as a link to a note.
      const tex = f.tex.replace(/\[(?=\[)/g, "[ ").replace(/\](?=\])/g, "] ").replace(/(?<!\\)\$/g, "\\$");
      if (f.block) {
        this.flush();
        this.blocks.push({ kind: "raw", text: `$$\n${tex.replace(/\n\s*\n/g, "\n")}\n$$` });
      } else this.put(PLAIN, `$${tex.replace(/\s+/g, " ")}$`, true);
    }
  }

  private sounds(s: string, style: Style) {
    for (const part of s.split(/(\[sound:[^\]\n]{1,500}\])/i)) {
      const m = /^\[sound:([^\]\n]{1,500})\]$/i.exec(part);
      if (m) this.media(m[1], "sound");
      else if (/\[\/?anki:/i.test(part)) {
        this.ctx.issues.add("tts");
        this.put(style, part.replace(/\[\/?anki:[^\]]*\]/gi, ""));
      } else this.put(style, part);
    }
  }

  private media(name: string, alt: string) {
    if (/^\s*(?:\/\/|[a-z][a-z0-9+.-]+:)/i.test(name)) {
      this.ctx.issues.add("remote-media");
      const href = safeHref(name.trim().replace(/^\/\//, "https://"));
      this.put({ ...PLAIN, i: true, href }, href ? "media on another site" : "media not available");
      return;
    }
    const target = this.ctx.media(name);
    if (target) this.put(PLAIN, `![${alt.replace(/[^\p{L}\p{N} ,.'-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200)}](${target})`, true);
    else this.put({ ...PLAIN, i: true }, `(media not available: ${name.trim().slice(0, 200)})`);
  }

  private styleOf(n: El, style: Style): Style {
    const css = n.attrs.style ?? "";
    const next = { ...style };
    if (n.tag === "b" || n.tag === "strong" || /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(css)) next.b = true;
    if (/^(?:i|em|cite|dfn|var)$/.test(n.tag) || /font-style\s*:\s*italic/i.test(css)) next.i = true;
    if (/^(?:s|strike|del)$/.test(n.tag) || /line-through/i.test(css)) next.s = true;
    if (/^(?:code|kbd|samp|tt)$/.test(n.tag)) next.code = true;
    if (/^(?:u|ins|mark)$/.test(n.tag) || /text-decoration[^;]*underline/i.test(css)) {
      // Often marks the word a card asks about, so the emphasis is kept.
      next.b = true;
      this.ctx.issues.add("underline");
    }
    if (n.attrs.color || n.attrs.bgcolor || /(?:^|[;\s])(?:color|background|background-color|display|visibility)\s*:/i.test(css)) this.ctx.issues.add("style");
    return next;
  }

  private walk(list: (El | string)[], style: Style) {
    for (const n of list) {
      if (typeof n === "string") this.text(n, style);
      else this.element(n, this.styleOf(n, style));
    }
  }

  private element(n: El, style: Style) {
    switch (n.tag) {
      case "br":
        this.lines.push([]);
        return;
      case "hr":
        this.flush();
        this.blocks.push({ kind: "raw", text: "---" });
        return;
      case "img":
        if (n.attrs.src) this.media(n.attrs.src, n.attrs.alt ?? "");
        return;
      case "audio":
      case "video":
      case "source": {
        const nested = n.children.find((c): c is El => typeof c !== "string" && c.tag === "source" && Boolean(c.attrs.src));
        const src = n.attrs.src || nested?.attrs.src;
        if (src) this.media(src, n.tag === "video" ? "video" : "sound");
        return;
      }
      case "a": {
        const href = n.attrs.href ? safeHref(n.attrs.href) : null;
        if (n.attrs.href && !href && !n.attrs.href.startsWith("#")) this.ctx.issues.add("unsafe-link");
        this.walk(n.children, { ...style, href: href ?? style.href });
        return;
      }
      case "sup":
      case "sub": {
        const t = textOf(n).trim();
        const small = n.tag === "sup" ? SUPERSCRIPT : SUBSCRIPT;
        if (!t || t.includes(OPEN)) this.walk(n.children, style);
        else if ([...t].every((c) => small[c])) this.put(style, [...t].map((c) => small[c]).join(""));
        else this.put(style, `${n.tag === "sup" ? "^" : "_"}${t.length > 1 ? `(${t})` : t}`);
        return;
      }
      case "ruby": {
        const readings = n.children.filter((c): c is El => typeof c !== "string" && c.tag === "rt");
        this.walk(n.children.filter((c) => typeof c === "string" || (c.tag !== "rt" && c.tag !== "rp")), style);
        const reading = readings.map(textOf).join("").trim();
        if (reading) this.put(style, `(${reading})`);
        return;
      }
      case "ul":
      case "ol": {
        this.flush();
        const items = n.children
          .filter((c) => typeof c !== "string" || c.trim())
          .map((c) => this.inner(typeof c !== "string" && c.tag === "li" ? c.children : [c], style))
          .filter((b) => writeBlocks(b));
        const start = Number.parseInt(n.attrs.start ?? "1", 10);
        if (items.length) this.blocks.push({ kind: "list", ordered: n.tag === "ol", start: start >= 0 && start < 1e6 ? start : 1, items });
        return;
      }
      case "blockquote": {
        this.flush();
        const blocks = this.inner(n.children, style);
        if (blocks.length) this.blocks.push({ kind: "quote", blocks });
        return;
      }
      case "pre": {
        this.flush();
        const code = textOf(n).replace(/\ue000(\d+)\ue001/g, (_, i) => this.maths[Number(i)].tex).replace(/^\n|\s+$/g, "");
        const fence = "`".repeat(Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
        if (code) this.blocks.push({ kind: "raw", text: `${fence}\n${code}\n${fence}` });
        return;
      }
      case "table": {
        this.flush();
        const rows = this.rows(n, style).filter((r) => r.some((c) => c.length));
        if (rows.length) this.blocks.push({ kind: "table", rows });
        return;
      }
      case "p":
        this.flush();
        this.walk(n.children, style);
        this.flush();
        return;
    }
    if (/^h[1-6]$/.test(n.tag)) {
      this.flush();
      for (const b of this.inner(n.children, style))
        this.blocks.push(b.kind === "text" ? { kind: "heading", level: Math.min(3, Number(n.tag[1])), line: b.lines.flatMap((l) => [...l, { ...PLAIN, text: " ", raw: false }]) } : b);
    } else if (BLOCK.has(n.tag)) {
      this.newLine();
      this.walk(n.children, style);
      this.newLine();
    } else this.walk(n.children, style);
  }

  private rows(table: El, style: Style): Block[][][] {
    return table.children.flatMap((c) => {
      if (typeof c === "string") return c.trim() ? [[this.inner([c], style)]] : [];
      if (c.tag === "tr") return [c.children.filter((x): x is El => typeof x !== "string").map((x) => this.inner(x.tag === "td" || x.tag === "th" ? x.children : [x], style))];
      if (/^(?:thead|tbody|tfoot)$/.test(c.tag)) return this.rows(c, style);
      return [[this.inner([c], style)]];
    });
  }
}

export function htmlToMarkdown(source: string, ctx: Context): string {
  const { html, maths } = liftMaths(clearMarks(source), ctx.issues);
  return writeBlocks(Writer.blocksOf(ctx, maths, parse(html, ctx.issues).children, PLAIN)).normalize("NFC").trim();
}
