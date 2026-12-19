/**
 * The sticky notes of one open book: local edits, autosave and conflicts.
 *
 * Every edit is applied here at once and kept as a draft on this device until
 * the server confirms it. "Saved" means confirmed. Text is only written over
 * the version it was based on; if another device changed it, both versions are
 * kept until the owner chooses. Position, size, colour and minimized state are
 * last-writer-wins.
 */
import type { NormalizedRect } from "./anchors.ts";
import type { StickyColor } from "./sticky.ts";

export interface Sticky {
  /** The annotation that holds the place on the page. */
  id: string;
  /** The note that holds the text. */
  noteId: string;
  page: number;
  color: StickyColor;
  rect: NormalizedRect;
  collapsed: boolean;
  /** Empty when the note has no title of its own. */
  title: string;
  /** What an untitled note is called in My Notes. */
  autoTitle: string;
  content: string;
  updatedAt: string;
}

export type StickyText = Pick<Sticky, "title" | "content">;
export type StickyPlace = Pick<Sticky, "color" | "rect" | "collapsed">;

export interface StickyApi {
  list(): Promise<Sticky[]>;
  /** Safe to repeat with the same ids. */
  create(s: Sticky): Promise<Sticky>;
  /** Saves over `base` only. Otherwise returns what is stored now, or null if the note is gone. */
  saveText(s: Sticky, base: Sticky): Promise<{ saved: Sticky } | { conflict: Sticky | null }>;
  /** False when the note is no longer on the page. */
  savePlace(id: string, place: StickyPlace): Promise<boolean>;
  remove(s: Sticky): Promise<void>;
  detach(s: Sticky): Promise<void>;
}

export interface StickyDraft {
  local: Sticky;
  base: Sticky | null;
}

export interface StickyDrafts {
  load(): StickyDraft[];
  save(d: StickyDraft): void;
  remove(id: string): void;
}

export interface StickyEntry {
  local: Sticky;
  /** The last version the server confirmed; null until the note is created there. */
  base: Sticky | null;
  phase: "idle" | "saving" | "error" | "conflict";
  error: string | null;
  /** In a conflict: the other device's version, or null if it was removed there. */
  remote: Sticky | null;
}

export type StickyStatus = "saving" | "saved" | "error" | "conflict";

const tidyTitle = (t: string) => t.normalize("NFC").trim().replace(/\s+/g, " ");
const sameText = (a: StickyText, b: StickyText) => tidyTitle(a.title) === tidyTitle(b.title) && a.content.normalize("NFC") === b.content.normalize("NFC");
const samePlace = (a: StickyPlace, b: StickyPlace) =>
  a.color === b.color && a.collapsed === b.collapsed && a.rect.x === b.rect.x && a.rect.y === b.rect.y && a.rect.w === b.rect.w && a.rect.h === b.rect.h;
const textOf = (s: Sticky): StickyText => ({ title: s.title, content: s.content });
const placeOf = (s: Sticky): StickyPlace => ({ color: s.color, rect: s.rect, collapsed: s.collapsed });

export const isDirty = (e: StickyEntry) => !e.base || !sameText(e.local, e.base) || !samePlace(e.local, e.base);

export function statusOf(e: StickyEntry): StickyStatus {
  if (e.phase === "conflict" || e.phase === "error") return e.phase;
  return e.phase === "saving" || isDirty(e) ? "saving" : "saved";
}

const RETRY_MS = [4_000, 10_000, 30_000, 60_000, 60_000];

export class StickyStore {
  private api: StickyApi;
  private drafts: StickyDrafts;
  private delay: number;
  private entries = new Map<string, StickyEntry>();
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private busy = new Map<string, Promise<void>>();
  private tries = new Map<string, number>();
  /** Text last sent, in case the answer is lost after the server stored it. */
  private sent = new Map<string, StickyText>();
  private removed = new Set<string>();
  private touched = new Map<string, number>();
  private clock = 0;
  private allCache: StickyEntry[] | null = null;
  private pageCache = new Map<number, StickyEntry[]>();

  constructor(api: StickyApi, drafts: StickyDrafts, delay = 900) {
    this.api = api;
    this.drafts = drafts;
    this.delay = delay;
    for (const d of drafts.load()) this.entries.set(d.local.id, { local: d.local, base: d.base, phase: "idle", error: null, remote: null });
  }

  // --- reading ---

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  get = (id: string | null): StickyEntry | null => (id ? (this.entries.get(id) ?? null) : null);

  /** Every note in reading order. The array only changes when a note does. */
  all = (): StickyEntry[] =>
    (this.allCache ??= [...this.entries.values()].sort((a, b) => a.local.page - b.local.page || a.local.rect.y - b.local.rect.y || a.local.id.localeCompare(b.local.id)));

  onPage = (page: number): StickyEntry[] => {
    let list = this.pageCache.get(page);
    if (!list) this.pageCache.set(page, (list = [...this.entries.values()].filter((e) => e.local.page === page)));
    return list;
  };

  hasUnsaved = () => this.all().some((e) => isDirty(e));

  // --- changing ---

  add(s: Sticky) {
    this.put(s.id, { local: s, base: null, phase: "idle", error: null, remote: null });
    void this.flush(s.id);
  }

  editText(id: string, patch: Partial<StickyText>) {
    this.edit(id, patch, this.delay);
  }

  place(id: string, patch: Partial<StickyPlace>) {
    this.edit(id, patch, 0);
  }

  private edit(id: string, patch: Partial<Sticky>, delay: number) {
    const e = this.entries.get(id);
    if (!e) return;
    this.tries.delete(id);
    this.put(id, { ...e, local: { ...e.local, ...patch }, phase: e.phase === "error" ? "idle" : e.phase });
    if (e.phase !== "conflict") this.schedule(id, delay);
  }

  /** Settles a conflict. Nothing is overwritten before this is called. */
  resolve(id: string, keep: "mine" | "theirs") {
    const e = this.entries.get(id);
    if (!e || e.phase !== "conflict") return;
    if (keep === "theirs" && !e.remote) return this.drop(id);
    const local = keep === "theirs" ? e.remote! : e.local;
    this.put(id, { local, base: e.remote, phase: "idle", error: null, remote: null });
    if (keep === "mine") void this.flush(id);
  }

  /** Deletes the note and its text. */
  async remove(id: string) {
    await this.takeAway(id, (s) => this.api.remove(s));
  }

  /** Takes the note off the page and leaves it in My Notes, with the same id and text. */
  async detach(id: string) {
    await this.flush(id);
    const e = this.entries.get(id);
    if (e && isDirty(e)) throw new Error("This note has changes that aren't saved yet. Try again once it says Saved.");
    await this.takeAway(id, (s) => this.api.detach(s));
  }

  private async takeAway(id: string, act: (s: Sticky) => Promise<void>) {
    this.cancel(id);
    this.removed.add(id);
    while (this.busy.has(id)) await this.busy.get(id);
    const e = this.entries.get(id);
    if (!e) return;
    try {
      // A first save that failed may still have reached the server, so always ask.
      await act(e.local);
      this.drop(id);
    } catch (err) {
      this.removed.delete(id);
      if (isDirty(e)) this.schedule(id, this.delay);
      throw err;
    }
  }

  // --- saving ---

  /** Saves a note now and waits for the answer. */
  async flush(id: string): Promise<void> {
    this.cancel(id);
    while (this.busy.has(id)) await this.busy.get(id);
    const e = this.entries.get(id);
    if (!e || this.removed.has(id) || e.phase === "conflict" || !isDirty(e)) return;
    const run = this.save(id).finally(() => this.busy.delete(id));
    this.busy.set(id, run);
    await run;
    const after = this.entries.get(id);
    // Edited while the save was on its way.
    if (after?.phase === "idle" && isDirty(after) && !this.timers.has(id)) this.schedule(id, this.delay);
  }

  flushAll = () => Promise.all([...this.entries.keys()].map((id) => this.flush(id))).then(() => undefined);

  private async save(id: string) {
    this.patch(id, { phase: "saving", error: null });
    try {
      if (!this.entries.get(id)!.base) {
        const local = this.entries.get(id)!.local;
        this.confirm(id, await this.api.create(local));
      }
      const e = this.entries.get(id)!;
      if (!samePlace(e.local, e.base!)) {
        const place = placeOf(e.local);
        if (!(await this.api.savePlace(id, place))) return this.patch(id, { phase: "conflict", remote: null });
        this.confirm(id, { ...this.entries.get(id)!.base!, ...place });
      }
      await this.saveText(id);
      this.tries.delete(id);
      if (this.entries.get(id)?.phase === "saving") this.patch(id, { phase: "idle" });
    } catch (err) {
      const n = this.tries.get(id) ?? 0;
      this.tries.set(id, n + 1);
      this.patch(id, { phase: "error", error: err instanceof Error ? err.message : "The note couldn't be saved." });
      if (n < RETRY_MS.length) this.schedule(id, RETRY_MS[n]);
    }
  }

  private async saveText(id: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { local, base } = this.entries.get(id)!;
      if (sameText(local, base!)) return;
      const before = this.sent.get(id);
      this.sent.set(id, textOf(local));
      let r;
      try {
        r = await this.api.saveText(local, base!);
      } catch (err) {
        // A title that is refused (for example, already in use) must not hold back the text.
        const only = { ...local, title: base!.title };
        if (tidyTitle(local.title) !== base!.title && !sameText(only, base!)) {
          const part = await this.api.saveText(only, base!).catch(() => null);
          if (part && "saved" in part) this.confirm(id, part.saved);
        }
        throw err;
      }
      if ("saved" in r) return this.confirm(id, { ...this.entries.get(id)!.base!, ...textOf(r.saved), autoTitle: r.saved.autoTitle, updatedAt: r.saved.updatedAt });
      const theirs = r.conflict;
      // Same text as before, or our own earlier save: nothing of theirs would be lost.
      if (theirs && (sameText(theirs, base!) || (before && sameText(theirs, before)))) {
        this.patch(id, { base: { ...base!, ...textOf(theirs), updatedAt: theirs.updatedAt } });
        continue;
      }
      return this.patch(id, { phase: "conflict", remote: theirs });
    }
    throw new Error("The note keeps changing on another device. Try again.");
  }

  // --- loading ---

  /** Reads the server's notes and merges them in without losing unsaved edits. */
  async load() {
    const started = this.clock;
    const list = await this.api.list();
    const seen = new Set<string>();
    for (const r of list) {
      seen.add(r.id);
      if (this.removed.has(r.id) || this.busy.has(r.id) || (this.touched.get(r.id) ?? 0) > started) continue;
      const e = this.entries.get(r.id);
      if (!e) {
        this.put(r.id, { local: r, base: r, phase: "idle", error: null, remote: null });
        continue;
      }
      const textKept = !sameText(e.local, e.base ?? r) || !e.base;
      const placeKept = !e.base || !samePlace(e.local, e.base);
      const local = { ...r, ...(textKept ? textOf(e.local) : {}), ...(placeKept ? placeOf(e.local) : {}) };
      const clash = Boolean(e.base) && textKept && !sameText(r, e.base!) && !sameText(r, e.local);
      this.put(r.id, clash ? { ...e, local, phase: "conflict", remote: r } : { local, base: r, phase: "idle", error: null, remote: null });
    }
    for (const [id, e] of [...this.entries]) {
      if (seen.has(id) || !e.base || this.busy.has(id) || (this.touched.get(id) ?? 0) > started) continue;
      // Removed on another device. Unsaved text is never thrown away without asking.
      if (sameText(e.local, e.base)) this.drop(id);
      else this.put(id, { ...e, phase: "conflict", remote: null });
    }
    for (const [id, e] of this.entries) if (e.phase !== "conflict" && isDirty(e) && !this.busy.has(id)) this.schedule(id, 0);
  }

  /** Stops timers after sending what is pending. */
  stop() {
    void this.flushAll();
    for (const id of [...this.timers.keys()]) this.cancel(id);
  }

  // --- internals ---

  private confirm(id: string, base: Sticky) {
    const e = this.entries.get(id);
    if (!e) return;
    this.put(id, { ...e, base, local: { ...e.local, autoTitle: base.autoTitle, updatedAt: base.updatedAt } });
  }

  private patch(id: string, p: Partial<StickyEntry>) {
    const e = this.entries.get(id);
    if (e) this.put(id, { ...e, ...p });
  }

  private put(id: string, e: StickyEntry) {
    this.entries.set(id, e);
    if (isDirty(e)) this.drafts.save({ local: e.local, base: e.base });
    else this.drafts.remove(id);
    this.changed(id, e.local.page);
  }

  private drop(id: string) {
    const page = this.entries.get(id)?.local.page;
    this.cancel(id);
    this.entries.delete(id);
    this.sent.delete(id);
    this.drafts.remove(id);
    if (page !== undefined) this.changed(id, page);
  }

  private changed(id: string, page: number) {
    this.touched.set(id, ++this.clock);
    this.allCache = null;
    this.pageCache.delete(page);
    for (const fn of [...this.listeners]) fn();
  }

  private schedule(id: string, ms: number) {
    this.cancel(id);
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.flush(id);
      }, ms),
    );
  }

  private cancel(id: string) {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }
}
