"use client";

import { type ReactNode, useId, useMemo, useState } from "react";
import { MarkdownView } from "@/components/notes/markdown-view";
import { SubjectSelect, useSubjectName } from "@/components/subjects/subject-select";
import { Button } from "@/components/ui/button";
import { Label, Select, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/section";
import type { AnkiCard, Analysis } from "@/lib/anki/analyse";
import { commonRoot, type ImportOptions, type Match, type Plan, targetNames, withParents } from "@/lib/anki/plan";
import type { Deck } from "@/lib/services/review";
import { DataTable } from "./review-shell";

export const plural = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

export function Count({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-[var(--radius-control)] border border-line p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums text-navy">{typeof value === "number" ? value.toLocaleString("en") : value}</dd>
    </div>
  );
}

const ofKind = (a: Analysis, kind: string) => a.media.filter((m) => m.kind === kind).length;
const skippedCards = (a: Analysis) => a.skipped.reduce((n, s) => n + s.count, 0);

// --- Analysis ------------------------------------------------------------------

export function AnalysisView({ analysis: a, matches }: { analysis: Analysis; matches: readonly Match[] }) {
  const here = matches.filter((m) => m.kind !== "new").length;
  const left = skippedCards(a);
  return (
    <>
      <Section title={commonRoot(a.decks) ?? a.fileName} description={`${a.fileName}, ${a.format}`}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Count label="Notes" value={a.noteCount} />
          <Count label="Cards" value={a.cardCount} />
          <Count label="Can be imported" value={a.cards.length} />
          <Count label="Already here" value={here} />
          <Count label="Pictures" value={ofKind(a, "image")} />
          <Count label="Sounds" value={ofKind(a, "audio")} />
          <Count label="Videos" value={ofKind(a, "video")} />
          <Count label="Tags" value={a.tags.length} />
        </dl>
        {!a.cards.length && <p className="mt-4 text-sm text-danger">None of the cards in this package can be imported.</p>}
      </Section>

      {left > 0 && (
        <Section title={`${plural(left, "card")} can't be imported`} description="If you continue, these are left out. They stay in Anki.">
          <ul className="flex flex-col gap-3 text-sm">
            {a.skipped.map((s) => (
              <li key={s.reason}>
                <p><strong>{s.count}</strong> · {s.reason}.</p>
                <Examples items={s.examples} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {a.warnings.length > 0 && (
        <Section title="What will look different">
          <ul className="flex flex-col gap-3 text-sm">
            {a.warnings.map((w) => (
              <li key={w.code}>
                <p><strong>{w.title}</strong> <span className="text-muted">({w.code === "many-decks" || w.code === "deck-name" ? plural(w.count, "deck") : plural(w.count, "card")})</span></p>
                <p className="text-muted">{w.detail}</p>
                <Examples items={w.examples} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {a.missingMedia.length + a.unsupportedMedia.length > 0 && (
        <Section title="Media that can't be imported" description="The cards are still imported and show the file's name in its place.">
          <ul className="max-h-56 overflow-y-auto text-sm">
            {a.missingMedia.map((m) => <li key={`m${m}`} className="break-all py-0.5"><strong className="font-medium">{m}</strong> <span className="text-muted">is missing from the package</span></li>)}
            {a.unsupportedMedia.map((m) => <li key={`u${m.name}`} className="break-all py-0.5"><strong className="font-medium">{m.name}</strong> <span className="text-muted">{m.reason}</span></li>)}
          </ul>
        </Section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Decks">
          <div className="max-h-64 overflow-y-auto"><DataTable caption="Decks in the package" head={["Deck", "Cards"]} rows={a.decks.map((d) => [d.name, d.cards])} /></div>
        </Section>
        <Section title="Note types">
          <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto text-sm">
            {a.noteTypes.map((t) => (
              <li key={t.name} className="flex justify-between gap-3">
                <span><span className="font-medium">{t.name}</span><span className={`block text-xs ${t.handling === "unsupported" ? "text-danger" : "text-muted"}`}>{t.handling === "unsupported" ? "Not supported. " : ""}{t.detail}</span></span>
                <span className="shrink-0 text-muted">{plural(t.cards, "card")}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      {a.tags.length > 0 && (
        <Section title="Tags">
          <p className="max-h-32 overflow-y-auto text-sm text-muted">{a.tags.map((t) => `${t.name} (${t.notes})`).join(", ")}</p>
        </Section>
      )}
      {a.cards.length > 0 && <PreviewCards cards={a.cards} warnings={a.warnings} title="Preview" />}
    </>
  );
}

function Examples({ items }: { items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <details className="mt-1 text-muted">
      <summary className="cursor-pointer text-blue">Examples</summary>
      <ul className="mt-1 list-disc pl-5">{items.map((e, i) => <li key={i} className="break-words">{e}</li>)}</ul>
    </details>
  );
}

const PAGE = 5;

/** The converted cards as they will look, with their own pictures and sounds. */
export function PreviewCards({ cards, warnings, title }: { cards: readonly AnkiCard[]; warnings: Analysis["warnings"]; title: string }) {
  const uid = useId();
  const [only, setOnly] = useState("");
  const [page, setPage] = useState(0);
  const shown = useMemo(() => (only ? cards.filter((c) => (c.issues as string[]).includes(only)) : cards), [cards, only]);
  const present = useMemo(() => new Set<string>(cards.flatMap((c) => c.issues)), [cards]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  return (
    <Section title={title} description="Exactly what will be saved.">
      {present.size > 0 && (
        <div className="mb-4 max-w-md">
          <Label htmlFor={uid}>Show</Label>
          <Select id={uid} value={only} onChange={(e) => { setOnly(e.target.value); setPage(0); }}>
            <option value="">All cards</option>
            {warnings.filter((w) => present.has(w.code)).map((w) => <option key={w.code} value={w.code}>{w.title} ({w.count})</option>)}
            {present.has("media") && <option value="media">Media is missing or can&apos;t be used</option>}
          </Select>
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {shown.slice(page * PAGE, (page + 1) * PAGE).map((c) => (
          <li key={`${c.guid}:${c.ord}`} className="rounded-[var(--radius-control)] border border-line p-3 text-sm">
            <MarkdownView content={c.front} titles={[]} />
            <div className="mt-3 border-t border-line pt-3"><MarkdownView content={c.back || "*(empty)*"} titles={[]} /></div>
            <p className="mt-3 text-xs text-muted">{c.deck} · {c.noteType}, {c.template}{c.tags.length ? ` · ${c.tags.join(", ")}` : ""}</p>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm text-muted">
          <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>{page * PAGE + 1} to {Math.min(shown.length, (page + 1) * PAGE)} of {shown.length.toLocaleString("en")}</span>
          <Button size="sm" variant="secondary" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </Section>
  );
}

// --- Options --------------------------------------------------------------------

function Choice({ name, checked, onChange, title, children, disabled }: { name: string; checked: boolean; onChange?: () => void; title: ReactNode; children?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`flex gap-3 rounded-[var(--radius-control)] border p-3 text-sm ${checked ? "border-blue bg-blue-soft" : "border-line"} ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="mt-0.5 size-4 shrink-0 accent-blue" />
      <span><span className="font-medium">{title}</span>{children && <span className="block text-muted">{children}</span>}</span>
    </label>
  );
}

export function ConfigureView({ analysis: a, decks, matches, value: o, onChange, footer }: { analysis: Analysis; decks: readonly Deck[]; matches: readonly Match[]; value: ImportOptions; onChange: (o: ImportOptions) => void; footer: (invalid: boolean) => ReactNode }) {
  const uid = useId();
  const set = (change: Partial<ImportOptions>) => onChange({ ...o, ...change });
  const root = commonRoot(a.decks);
  const count = (kind: Match["kind"]) => matches.filter((m) => m.kind === kind).length;
  const [same, changed, edited] = [count("same"), count("changed"), count("edited")];
  const here = same + changed + edited;
  const invalid = o.decks === "single" && !o.deckId && !o.name.trim();

  return (
    <>
      <Section title="Decks" description="Nothing in your existing decks is replaced or removed.">
        <div className="mb-4 max-w-sm">
          <Label htmlFor={`${uid}-subject`}>Subject</Label>
          <SubjectSelect id={`${uid}-subject`} value={o.subjectId} onChange={(subjectId) => set({ subjectId })} />
        </div>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Deck structure">
          <Choice name={`${uid}-decks`} checked={o.decks === "tree"} onChange={() => set({ decks: "tree", deckId: null, name: root ?? "" })} title={a.decks.length === 1 ? "Keep the Anki deck" : `Keep the ${a.decks.length} Anki decks`}>
            Subdecks stay under their parent deck.
          </Choice>
          <Choice name={`${uid}-decks`} checked={o.decks === "single"} onChange={() => set({ decks: "single", name: root?.split("::")[0] ?? a.fileName.replace(/\.apkg$/i, "") })} title="Put all cards in one deck">
            Choose one of your decks or name a new one.
          </Choice>
        </div>
        <div className="mt-4 grid max-w-2xl gap-4 sm:grid-cols-2">
          {o.decks === "single" && (
            <div>
              <Label htmlFor={`${uid}-deck`}>Deck</Label>
              <Select id={`${uid}-deck`} value={o.deckId ?? ""} onChange={(e) => set({ deckId: e.target.value || null })}>
                <option value="">New deck…</option>
                {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
          )}
          {!(o.decks === "single" && o.deckId) && (
            <div>
              <Label htmlFor={`${uid}-name`} hint={o.decks === "tree" && root === null ? "optional" : undefined}>{o.decks === "single" ? "Name of the new deck" : root === null ? "Put them all under" : "Name of the top deck"}</Label>
              <TextInput id={`${uid}-name`} value={o.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} placeholder={root ?? ""} />
            </div>
          )}
        </div>
        <DeckTargets analysis={a} decks={decks} options={o} />
        {a.tags.length > 0 && (
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={o.tags} onChange={(e) => set({ tags: e.target.checked })} className="size-4 accent-blue" /> Import {plural(a.tags.length, "tag")}
          </label>
        )}
      </Section>

      {a.scriptFields.length > 0 && (
        <Section title="Fields only a script shows" description="In Anki, a script writes these on the card. Scripts never run here, but you can add the fields to the end of the answer.">
          <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {a.scriptFields.map((f) => (
              <li key={f.name}>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={o.fields?.includes(f.name) ?? false}
                    onChange={(e) => set({ fields: e.target.checked ? [...(o.fields ?? []), f.name] : (o.fields ?? []).filter((n) => n !== f.name) })}
                    className="mt-0.5 size-4 shrink-0 accent-blue"
                  />
                  <span className="min-w-0 break-words"><span className="font-medium">{f.name}</span> <span className="text-muted">on {plural(f.cards, "card")}, for example “{f.example}”</span></span>
                </label>
              </li>
            ))}
          </ul>
          {here > 0 && <p className="mt-3 text-sm text-muted">This choice also changes the cards you already have. To apply it to them, choose the update option below; your schedule and review history stay.</p>}
        </Section>
      )}

      <Section title="Cards you already have" description="Cards are recognised by Anki's own ids, so a card with the same text from another deck isn't mistaken for a duplicate.">
        {here === 0 ? (
          <p className="text-sm text-muted">None of these cards were imported before. If you import this deck again later, they will be recognised.</p>
        ) : (
          <>
            <p className="mb-3 text-sm">{plural(here, "card")} from this file {here === 1 ? "is" : "are"} already here: {same.toLocaleString("en")} unchanged, {changed.toLocaleString("en")} different in this file{edited ? `, ${edited} different and also edited here` : ""}.</p>
            <div className="flex flex-col gap-2" role="radiogroup" aria-label="Cards you already have">
              <Choice name={`${uid}-dup`} checked={o.duplicates === "skip"} onChange={() => set({ duplicates: "skip", overwriteEdited: false })} title="Skip them">Only new cards are added.</Choice>
              <Choice name={`${uid}-dup`} checked={o.duplicates === "update"} onChange={() => set({ duplicates: "update" })} title="Update the ones that are different">Replaces their text and media. Your schedule and review history stay as they are.</Choice>
              <Choice name={`${uid}-dup`} checked={o.duplicates === "copy"} onChange={() => set({ duplicates: "copy", overwriteEdited: false })} title="Import everything again as separate copies">Adds {plural(a.cards.length, "new card")}, and you will study both versions.</Choice>
            </div>
            {o.duplicates === "update" && (
              <>
                {edited > 0 && (
                  <label className="mt-3 flex items-start gap-2 rounded-[var(--radius-control)] border border-amber-300 bg-amber-50 p-3 text-sm">
                    <input type="checkbox" checked={o.overwriteEdited} onChange={(e) => set({ overwriteEdited: e.target.checked })} className="mt-0.5 size-4 accent-blue" />
                    <span>Also replace the {plural(edited, "card")} I edited here. My own changes to {edited === 1 ? "it" : "them"} will be lost.</span>
                  </label>
                )}
                <Changes matches={matches} withEdited={o.overwriteEdited} />
              </>
            )}
          </>
        )}
      </Section>

      <Section title="Schedule" description="Every imported card starts as a new FSRS-6 card. Your FSRS settings don't change.">
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Schedule">
          <Choice name={`${uid}-sched`} checked={o.schedule === "none"} onChange={() => set({ schedule: "none" })} title="Import the content only" />
          <Choice name={`${uid}-sched`} checked={o.schedule === "reference"} disabled={a.scheduling.studied === 0} onChange={() => set({ schedule: "reference" })} title="Also keep the Anki schedule as a reference">
            {a.scheduling.studied === 0
              ? "This package holds no study history. In Anki, tick “Include scheduling information” when you export to add it."
              : `Shown in the card's history and never used for scheduling. ${plural(a.scheduling.studied, "card")} with ${plural(a.scheduling.reviews, "answer")}, ${a.scheduling.fsrs ? "scheduled with FSRS" : a.scheduling.scheduler}.`}
          </Choice>
          <Choice name={`${uid}-sched`} checked={false} disabled title="Continue the Anki schedule here">
            Not available. Anki exports rounded memory values that depend on your personal Anki parameters, so they can&apos;t be carried over without changing them.
          </Choice>
        </div>
      </Section>
      {footer(invalid)}
    </>
  );
}

function DeckTargets({ analysis: a, decks, options: o }: { analysis: Analysis; decks: readonly Deck[]; options: ImportOptions }) {
  if (o.decks === "single") return null;
  const have = new Set(decks.map((d) => d.name.toLowerCase()));
  const names = withParents(new Set(targetNames(a.decks, o).values()));
  const used = names.filter((n) => have.has(n.toLowerCase())).length;
  return (
    <div className="mt-4 text-sm">
      {used > 0 && <p className="mb-1">You already have {used === 1 ? "a deck" : `${used} decks`} with {used === 1 ? "this name" : "these names"}. The cards are added to {used === 1 ? "it" : "them"}.</p>}
      <ul className="max-h-40 overflow-y-auto text-muted">
        {names.map((n) => <li key={n}>{n} <span className="text-xs">{have.has(n.toLowerCase()) ? "(existing deck)" : "(new)"}</span></li>)}
      </ul>
    </div>
  );
}

function Changes({ matches, withEdited }: { matches: readonly Match[]; withEdited: boolean }) {
  const list = matches.filter((m) => m.kind === "changed" || (withEdited && m.kind === "edited")) as Extract<Match, { kind: "changed" | "edited" }>[];
  if (!list.length) return <p className="mt-3 text-sm text-muted">No card needs an update.</p>;
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-sm font-medium">What will change{list.length > 20 ? ` (first 20 of ${list.length})` : ""}</h3>
      <ul className="flex max-h-96 flex-col gap-3 overflow-y-auto">
        {list.slice(0, 20).map(({ card, existing: e }) => (
          <li key={e.card_id} className="grid gap-3 rounded-[var(--radius-control)] border border-line p-3 text-sm sm:grid-cols-2">
            <Side title="Now" front={e.front} back={e.back} />
            <Side title="After the update" front={card.front} back={card.back} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Side({ title, front, back }: { title: string; front: string; back: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-medium text-muted">{title}</p>
      <MarkdownView content={front} titles={[]} />
      <div className="mt-2 border-t border-line pt-2"><MarkdownView content={back || "*(empty)*"} titles={[]} /></div>
    </div>
  );
}

// --- Summary --------------------------------------------------------------------

export function SummaryTable({ analysis: a, decks, options: o, plan }: { analysis: Analysis; decks: readonly Deck[]; options: ImportOptions; plan: Plan }) {
  const subject = useSubjectName();
  const files = new Set([...plan.create, ...plan.update.map((u) => u.card)].flatMap((c) => c.media));
  const media = a.media.filter((m) => files.has(m.file));
  const kind = (k: string) => media.filter((m) => m.kind === k).length;
  const target = o.decks === "single" ? (decks.find((d) => d.id === o.deckId)?.name ?? o.name.trim()) : [...new Set([...targetNames(a.decks, o).values()].map((n) => n.split("::")[0]))].join(", ");
  const unusable = a.missingMedia.length + a.unsupportedMedia.length;
  const rows: [string, ReactNode][] = [
    ["Deck", `${target}${o.decks === "tree" && a.decks.length > 1 ? `, with ${a.decks.length} Anki decks` : ""}`],
    ["Subject", subject(o.subjectId) ?? "No subject"],
    ["Notes", new Set(plan.create.map((c) => c.guid)).size],
    ["Cards to create", plan.create.length],
    ...(plan.update.length ? [["Cards to update", plan.update.length] as [string, ReactNode]] : []),
    ["Already here, skipped", plan.skipped],
    ...(plan.keptEdited ? [["Kept because you edited them", plan.keptEdited] as [string, ReactNode]] : []),
    ["Not supported, left out", skippedCards(a)],
    ["Pictures, sounds, videos", `${kind("image")}, ${kind("audio")}, ${kind("video")}`],
    ["Media missing or not usable", unusable],
    ...(o.fields?.length ? [["Fields added to the answer", o.fields.join(", ")] as [string, ReactNode]] : []),
    ["Tags", o.tags ? "Imported" : "Not imported"],
    ["Schedule", o.schedule === "reference" ? "All cards start new; the Anki schedule is kept as a reference" : "All cards start new with FSRS-6"],
  ];
  return (
    <Section title="Ready to import" description="Nothing has been saved yet.">
      <dl className="text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 border-t border-line py-2 first:border-t-0">
            <dt className="text-muted">{k}</dt>
            <dd className="min-w-0 break-words text-right font-medium">{typeof v === "number" ? v.toLocaleString("en") : v}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
