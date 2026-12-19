/**
 * Renders Anki card templates: {{Field}}, {{filter:Field}}, {{#Field}}…{{/Field}},
 * {{^Field}}…{{/Field}} and cloze deletions. Follows Anki's own rules, and
 * reports anything it can't reproduce instead of guessing.
 */
import { type Issue, stripTags } from "./html.ts";

type Node = { text: string } | { field: string; filters: string[] } | { section: string; negated: boolean; children: Node[] };

/** Marks where {{FrontSide}} stood, so the answer can be separated from the question. */
export const FRONT_MARK = "\ue002";

export function parseTemplate(source: string, issues: Set<Issue>): Node[] {
  let text = source.replace(/<!--[\s\S]*?-->/g, "");
  // Buttons that only a script gives a purpose. Their label is part of the template, never of a note.
  if (/<script\b/i.test(text)) text = text.replace(/<(a|button)\b(?![^<>]*\bhref\b)[^<>]*>[^<{]*<\/\1\s*>/gi, "");
  if (/\{\{=.*?=\}\}/.test(text)) issues.add("template-syntax");
  const root: Node[] = [];
  const stack: { name: string; children: Node[] }[] = [{ name: "", children: root }];
  let at = 0;
  for (const m of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const into = stack[stack.length - 1].children;
    if (m.index > at) into.push({ text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    const tag = m[1].trim();
    if (/^[#^]/.test(tag)) {
      if (stack.length > 50) {
        issues.add("template-syntax");
        break;
      }
      const node = { section: tag.slice(1).trim(), negated: tag[0] === "^", children: [] as Node[] };
      into.push(node);
      stack.push({ name: node.section, children: node.children });
    } else if (tag.startsWith("/")) {
      if (stack.length > 1 && stack[stack.length - 1].name === tag.slice(1).trim()) stack.pop();
      else issues.add("template-syntax");
    } else if (!tag.startsWith("!")) {
      const parts = tag.split(":");
      into.push({ field: parts.pop()!.trim(), filters: parts.map((f) => f.trim()).reverse() });
    }
  }
  if (at < text.length) stack[stack.length - 1].children.push({ text: text.slice(at) });
  if (stack.length > 1) issues.add("template-syntax");
  return root;
}

/** Names of the fields a template shows only through a script, which never runs here. */
export function scriptOnlyFields(sources: readonly string[], fields: readonly string[]): string[] {
  const names = (s: string) => new Set([...s.matchAll(/\{\{[#^]?([^{}]*)\}\}/g)].map((m) => m[1].split(":").at(-1)!.trim()));
  const scripts = /<script\b[\s\S]*?(?:<\/script\s*>|$)/gi;
  const all = sources.join("\n").replace(/<!--[\s\S]*?-->/g, "");
  const inside = names((all.match(scripts) ?? []).join("\n"));
  const outside = names(all.replace(scripts, ""));
  return fields.filter((f) => inside.has(f) && !outside.has(f));
}

export const isEmptyField = (s: string) => /^(?:\s|<\/?(?:br|div)\s?\/?>)*$/i.test(s);

// --- Cloze --------------------------------------------------------------------

type ClozeNode = string | { indices: number[]; hint: string | null; children: ClozeNode[] };

export function parseCloze(text: string): ClozeNode[] {
  const root: ClozeNode[] = [];
  const stack: { indices: number[]; children: ClozeNode[]; raw: string }[] = [];
  const into = () => stack.at(-1)?.children ?? root;
  let at = 0;
  for (const m of text.matchAll(/\{\{c(\d+(?:,\d+)*)::|\}\}/g)) {
    if (m.index > at) into().push(text.slice(at, m.index));
    at = m.index + m[0].length;
    // Deeper nesting than anyone writes is read as text.
    if (m[1] && stack.length < 20) stack.push({ indices: m[1].split(",").map(Number), children: [], raw: m[0] });
    else if (m[1] || !stack.length) into().push(m[0]);
    else {
      const open = stack.pop()!;
      let hint: string | null = null;
      // The hint is what follows "::" right before the closing braces.
      const last = open.children.at(-1);
      if (typeof last === "string" && last.includes("::")) {
        const cut = last.indexOf("::");
        hint = last.slice(cut + 2);
        open.children[open.children.length - 1] = last.slice(0, cut);
      }
      into().push({ indices: open.indices, hint, children: open.children });
    }
  }
  if (at < text.length) into().push(text.slice(at));
  // An unclosed deletion is ordinary text.
  while (stack.length) {
    const open = stack.pop()!;
    into().push(open.raw, ...open.children);
  }
  return root;
}

function indicesOf(nodes: ClozeNode[]): Set<number> {
  const out = new Set<number>();
  for (const n of nodes) {
    if (typeof n === "string") continue;
    n.indices.forEach((i) => out.add(i));
    indicesOf(n.children).forEach((i) => out.add(i));
  }
  return out;
}

export function renderCloze(text: string, index: number, side: "question" | "answer", only = false): string {
  const nodes = parseCloze(text);
  if (!indicesOf(nodes).has(index)) return "";
  const picked: string[] = [];
  let maths = false;
  const write = (list: ClozeNode[]): string =>
    list
      .map((n) => {
        if (typeof n === "string") {
          for (const m of n.matchAll(/\\[([\])]/g)) maths = m[0] === "\\(" || m[0] === "\\[";
          return n;
        }
        const active = n.indices.includes(index);
        const inside = maths;
        if (active && side === "question") {
          if (inside) return n.hint ? `[\\text{${stripTags(n.hint)}}]` : "[\\ldots]";
          return `<b>[${n.hint || "..."}]</b>`;
        }
        const body = write(n.children);
        if (active) picked.push(body);
        // Bold can't reach around block elements or formulas.
        return active && !inside && body.trim() && !/<(?:div|p|ul|ol|table|pre|h\d)\b|\\[([]/i.test(body) ? `<b>${body}</b>` : body;
      })
      .join("");
  const full = write(nodes);
  return only ? picked.join(", ") : full;
}

// --- Filters -------------------------------------------------------------------

function readings(s: string, to: (base: string, reading: string) => string): string {
  return s.replace(/&nbsp;/g, " ").replace(/ ?([^ >]+?)\[(.+?)\]/g, (all, base, reading) => (reading.startsWith("sound:") ? all : to(base, reading)));
}

export interface RenderInput {
  fields: Record<string, string>;
  /** Tags, Type, Deck, Subdeck, Card and CardFlag. */
  special: Record<string, string>;
  cloze: number | null;
  side: "question" | "answer";
  issues: Set<Issue>;
  /** Writes {{Tags}} on the card. Off by default: tags are imported as tags. */
  printTags?: boolean;
}

export function renderTemplate(nodes: Node[], input: RenderInput): { html: string; hints: string[] } {
  const { fields, special, cloze, side, issues } = input;
  const hints: string[] = [];
  const has = (name: string) => Object.hasOwn(fields, name);

  const value = (n: { field: string; filters: string[] }): string => {
    if (n.field === "FrontSide" && side === "answer") return FRONT_MARK;
    if (!has(n.field)) {
      if (n.field === "Tags" && special.Tags && !input.printTags) {
        issues.add("tags");
        return "";
      }
      if (Object.hasOwn(special, n.field)) return special[n.field];
      issues.add("missing-field");
      return "";
    }
    let s = fields[n.field];
    if (n.filters.includes("type")) {
      issues.add("typed");
      // The question shows an empty box; the answer shows what should have been typed.
      if (side === "question") return "";
      return n.filters.includes("cloze") && cloze !== null ? renderCloze(s, cloze, "answer", true) : s;
    }
    for (const f of n.filters) {
      if (f === "cloze") s = cloze === null ? "" : renderCloze(s, cloze, side);
      else if (f === "cloze-only") s = cloze === null ? "" : renderCloze(s, cloze, "answer", true);
      else if (f === "text") s = stripTags(s);
      else if (f === "furigana") s = readings(s, (b, r) => `<ruby>${b}<rt>${r}</rt></ruby>`);
      else if (f === "kana") s = readings(s, (_, r) => r);
      else if (f === "kanji") s = readings(s, (b) => b);
      else if (f === "hint") {
        if (isEmptyField(s)) return "";
        issues.add("hint");
        s = `<b>${n.field}:</b> ${s}`;
        // A hint is hidden until asked for, so it must not stand on the question.
        if (side === "question") {
          hints.push(s);
          return "";
        }
      } else if (/^tts(?:[\s-]|$)/.test(f)) {
        issues.add("tts");
        return "";
      } else issues.add("unknown-filter");
    }
    return s;
  };

  const truthy = (name: string): boolean => {
    if (has(name)) return !isEmptyField(fields[name]);
    const c = /^c(\d+)$/.exec(name);
    if (c) return cloze === Number(c[1]);
    if (name === "FrontSide") return side === "answer";
    if (Object.hasOwn(special, name)) return Boolean(special[name]);
    issues.add("missing-field");
    return false;
  };

  const write = (list: Node[]): string =>
    list
      .map((n) => {
        if ("text" in n) return n.text;
        if ("field" in n) return value(n);
        return truthy(n.section) !== n.negated ? write(n.children) : "";
      })
      .join("");
  return { html: write(nodes), hints };
}
