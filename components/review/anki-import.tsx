"use client";

import { AlertTriangle, ArrowLeft, Check, CheckCircle2, FileUp, Loader2, PackageOpen } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudRequired, ErrorBlock, InlineError } from "@/components/data/states";
import { Button, LinkButton } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import type { AnkiMedia, Analysis } from "@/lib/anki/analyse";
import { openPackage, type OpenPackage } from "@/lib/anki/client";
import { LIMITS } from "@/lib/anki/limits";
import { commonRoot, type ExistingCard, fieldsUsedBefore, type ImportOptions, makePlan, type Match, matchCards, sameFields, withFields } from "@/lib/anki/plan";
import { useDb } from "@/lib/hooks/use-db";
import { formatBytes } from "@/lib/library/pdf-validate";
import { type CardImport, earlierFields, findExisting, type ImportResult, type ImportStep, runImport, undoImport, unfinishedImports } from "@/lib/services/anki-import";
import type { Db } from "@/lib/services/db";
import { type Deck, listDecks } from "@/lib/services/review";
import { AnalysisView, ConfigureView, Count, plural, PreviewCards, SummaryTable } from "./anki-import-steps";
import { LocalMedia } from "./card-media";
import { Notice } from "./review-shell";

const STEPS = ["Select file", "Check contents", "Options", "Confirm", "Import"] as const;

interface Ready {
  pkg: OpenPackage;
  /** The package's contents, with the chosen fields on the cards. */
  analysis: Analysis;
  fields: string[];
  existing: ExistingCard[];
  decks: Deck[];
  matches: Match[];
  /** An import of this same file that was interrupted. */
  open: (CardImport & { saved: number }) | null;
}

type Phase =
  | { at: "file" }
  | { at: "reading"; name: string; size: number; stage: ReadStage; done: number; total: number }
  | { at: "analysis" | "options" | "confirm" }
  | { at: "importing"; step: ImportStep; done: number; total: number }
  | { at: "failed"; message: string }
  | { at: "done"; result: ImportResult };

type ReadStage = "read" | "extract" | "parse" | "convert" | "media" | "compare";
const READ_STAGES: [ReadStage, string][] = [
  ["extract", "Extracting the package"],
  ["parse", "Reading the collection"],
  ["convert", "Converting notes and cards"],
  ["media", "Checking pictures and sounds"],
  ["compare", "Looking for cards you already have"],
];
const IMPORT_STAGES: [ImportStep, string][] = [
  ["media", "Uploading media"],
  ["decks", "Creating decks"],
  ["cards", "Saving cards"],
  ["finish", "Checking the result"],
];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function defaultOptions(a: Analysis): ImportOptions {
  return { subjectId: null, decks: "tree", name: commonRoot(a.decks) ?? "", deckId: null, tags: true, duplicates: "skip", overwriteEdited: false, schedule: "none", fields: [] };
}

/** Puts the chosen fields on the cards and compares them with those already here. */
async function choose(pkg: OpenPackage, existing: ExistingCard[], fields: string[]) {
  const analysis = { ...pkg.analysis, cards: withFields(pkg.analysis.cards, fields) };
  return { analysis, fields, existing, matches: await matchCards(analysis.cards, existing) };
}

/** Without `fields`, an unfinished import's choice counts, then the one used for these cards before. */
async function compare(db: Db, pkg: OpenPackage, fields?: string[]): Promise<Ready> {
  const a = pkg.analysis;
  const [existing, decks, unfinished] = await Promise.all([findExisting(db, a.cards), listDecks(db), unfinishedImports(db)]);
  const open = unfinished.find((i) => i.package_key === a.key) ?? null;
  fields ??= open ? (open.options.fields ?? []) : existing.length && a.scriptFields.length ? await fieldsUsedBefore(a, existing, await earlierFields(db)) : [];
  return { pkg, decks, open, ...(await choose(pkg, existing, fields)) };
}

export function AnkiImport() {
  const db = useDb();
  const [phase, setPhase] = useState<Phase>({ at: "file" });
  const [ready, setReady] = useState<Ready | null>(null);
  const [options, setOptions] = useState<ImportOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef<OpenPackage | null>(null);
  const aborter = useRef<AbortController | null>(null);
  const running = useRef(false);
  const heading = useRef<HTMLDivElement>(null);

  const reset = useCallback(() => {
    aborter.current?.abort();
    opened.current?.close();
    opened.current = null;
    setReady(null);
    setOptions(null);
    setError(null);
    setPhase({ at: "file" });
  }, []);

  // Leaving the page frees the file's memory. A running import is left to finish.
  useEffect(
    () => () => {
      if (!running.current) reset();
    },
    [reset],
  );

  const importing = phase.at === "importing";
  useEffect(() => {
    if (!importing) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [importing]);

  const step = { file: 0, reading: 1, analysis: 1, options: 2, confirm: 3, importing: 4, failed: 4, done: 4 }[phase.at];
  useEffect(() => {
    if (step > 0) heading.current?.focus();
  }, [step]);

  const readMedia = useMediaUrls(ready?.pkg ?? null);

  if (!db) return <CloudRequired feature="Anki import" />;

  async function read(file: File) {
    reset();
    if (!/\.(?:apkg|colpkg)$/i.test(file.name)) return setError(`“${file.name}” isn't an Anki deck package. Choose a file whose name ends in .apkg.`);
    if (file.size > LIMITS.packageBytes) return setError(`This file is ${formatBytes(file.size)}. The limit is ${formatBytes(LIMITS.packageBytes)}. In Anki, export one subdeck at a time.`);
    const control = new AbortController();
    aborter.current = control;
    const base = { at: "reading" as const, name: file.name, size: file.size };
    setPhase({ ...base, stage: "read", done: 0, total: 1 });
    try {
      const pkg = await openPackage(file, ({ step: stage, done, total }) => setPhase({ ...base, stage, done, total }), control.signal);
      opened.current = pkg;
      setPhase({ ...base, stage: "compare", done: 0, total: 1 });
      const r = await compare(db!, pkg);
      if (control.signal.aborted) return;
      setReady(r);
      setOptions({ ...defaultOptions(pkg.analysis), ...r.open?.options, fields: r.fields });
      setPhase({ at: "analysis" });
    } catch (e) {
      if (control.signal.aborted) return;
      reset();
      setError(message(e, "This file could not be opened."));
    }
  }

  async function change(next: ImportOptions) {
    setOptions(next);
    if (!ready || sameFields(next.fields, options?.fields)) return;
    const { pkg, existing } = ready;
    const fields = next.fields ?? [];
    const now = await choose(pkg, existing, fields);
    setReady((r) => (r?.pkg === pkg && r.existing === existing ? { ...r, ...now } : r));
  }

  async function start() {
    if (!ready || !options || running.current) return;
    running.current = true;
    setError(null);
    setPhase({ at: "importing", step: "media", done: 0, total: 0 });
    try {
      // Compared again right before saving: cards may have been added on another device.
      const now = await compare(db!, ready.pkg, options.fields ?? []);
      setReady(now);
      const result = await runImport(db!, {
        analysis: now.analysis,
        options,
        plan: makePlan(now.matches, options),
        readMedia: ready.pkg.readMedia,
        onProgress: (s, done, total) => setPhase({ at: "importing", step: s, done, total }),
      });
      setPhase({ at: "done", result });
      opened.current?.close();
      opened.current = null;
    } catch (e) {
      setPhase({ at: "failed", message: message(e, "The import stopped.") });
      const open = await unfinishedImports(db!).catch(() => []);
      setReady((r) => r && { ...r, open: open.find((i) => i.package_key === r.pkg.analysis.key) ?? null });
    } finally {
      running.current = false;
    }
  }

  async function undo(id: string) {
    setError(null);
    try {
      await undoImport(db!, id);
      reset();
    } catch (e) {
      setError(message(e, "The import could not be undone."));
    }
  }

  const a = ready?.analysis;
  // The comparison catches up shortly after the fields change.
  const settled = sameFields(ready?.fields, options?.fields);
  return (
    <div>
      <Link href="/review" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Review Center
      </Link>
      <PageHeader title="Import from Anki" description="Turns an Anki deck into ordinary flashcards, scheduled with FSRS-6 like the rest." />
      <Stepper step={step} done={phase.at === "done"} />
      <div ref={heading} tabIndex={-1} className="flex flex-col gap-6 outline-none">
        <InlineError message={error} />

        {phase.at === "file" && <FilePicker onFile={(f) => void read(f)} />}

        {phase.at === "reading" && (
          <Section title={phase.name} description={formatBytes(phase.size)}>
            <StageList stages={READ_STAGES} at={phase.stage} done={phase.done} total={phase.total} />
            <div className="mt-4"><Button variant="secondary" size="sm" onClick={reset}>Cancel</Button></div>
          </Section>
        )}

        {ready && a && options && (phase.at === "analysis" || phase.at === "options" || phase.at === "confirm") && (
          <LocalMedia value={readMedia}>
            {ready.open && (
              <Notice tone="warn">
                <p className="flex-1">
                  <strong className="text-ink">You started importing this file on {new Date(ready.open.created_at).toLocaleDateString()}.</strong> {ready.open.saved} of {ready.open.total_cards} cards are saved. Continue with the same choices, or undo it to choose again.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setPhase({ at: "confirm" })}>Continue</Button>
                  <Button size="sm" variant="secondary" onClick={() => void undo(ready.open!.id)}>Undo it</Button>
                </div>
              </Notice>
            )}
            {phase.at === "analysis" && (
              <>
                <AnalysisView analysis={a} matches={ready.matches} />
                <Nav back={{ label: "Choose another file", onClick: reset }} next={ready.open ? undefined : { label: "Next: options", disabled: !a.cards.length, onClick: () => setPhase({ at: "options" }) }} />
              </>
            )}
            {phase.at === "options" && (
              <ConfigureView
                analysis={a}
                decks={ready.decks}
                matches={ready.matches}
                value={options}
                onChange={(o) => void change(o)}
                footer={(invalid) => <Nav back={{ label: "Back", onClick: () => setPhase({ at: "analysis" }) }} next={{ label: "Next: confirm", disabled: invalid || !settled, onClick: () => setPhase({ at: "confirm" }) }} />}
              />
            )}
            {phase.at === "confirm" && <Confirm ready={ready} options={options} onBack={() => setPhase({ at: ready.open ? "analysis" : "options" })} onStart={() => void start()} />}
          </LocalMedia>
        )}

        {phase.at === "importing" && (
          <Section title="Importing" description="Keep this tab open. If it closes, choose the same file again and the import continues where it stopped.">
            <StageList stages={IMPORT_STAGES} at={phase.step} done={phase.done} total={phase.total} />
          </Section>
        )}

        {phase.at === "failed" && (
          <>
            <ErrorBlock message={phase.message} />
            <Section title="The import isn't finished" description={ready?.open ? `${plural(ready.open.saved, "card")} of ${ready.open.total_cards} saved so far. Continuing adds only what is missing.` : "Nothing was saved."}>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void start()}>Continue the import</Button>
                {ready?.open && <Button variant="secondary" onClick={() => void undo(ready.open!.id)}>Undo what was saved</Button>}
                <LinkButton variant="ghost" href="/review">Later</LinkButton>
              </div>
              {ready?.open && <p className="mt-3 text-xs text-muted">Undoing removes the new cards and the empty decks of this import. Cards you have studied or edited since stay.</p>}
            </Section>
          </>
        )}

        {phase.at === "done" && a && <Done result={phase.result} analysis={a} onAgain={reset} />}
      </div>
    </div>
  );
}

/** Reads media out of the open package for previews, and forgets it with the package. */
function useMediaUrls(pkg: OpenPackage | null) {
  const cache = useMemo(() => ({ pkg, urls: new Map<string, Promise<string>>() }), [pkg]);
  useEffect(
    () => () => {
      for (const u of cache.urls.values()) void u.then(URL.revokeObjectURL, () => {});
      cache.urls.clear();
    },
    [cache],
  );
  return useCallback(
    async (file: string) => {
      const media: AnkiMedia | undefined = cache.pkg?.analysis.media.find((m) => m.file === file);
      if (!cache.pkg || !media) return null;
      let url = cache.urls.get(file);
      if (!url) cache.urls.set(file, (url = cache.pkg.readMedia(media).then((d) => URL.createObjectURL(new Blob([d], { type: media.mime })))));
      return url;
    },
    [cache],
  );
}

function Stepper({ step, done }: { step: number; done: boolean }) {
  return (
    <ol className="mb-6 flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label="Import steps">
      {STEPS.map((s, i) => {
        const past = i < step || done;
        return (
          <li key={s} aria-current={i === step && !done ? "step" : undefined} className={`flex items-center gap-2 ${i === step ? "font-medium text-navy" : "text-muted"}`}>
            <span className={`flex size-6 items-center justify-center rounded-full border text-xs ${past ? "border-blue bg-blue text-white" : i === step ? "border-blue text-blue" : "border-line"}`}>{past ? <Check className="size-3.5" aria-hidden /> : i + 1}</span>
            {s}
          </li>
        );
      })}
    </ol>
  );
}

function FilePicker({ onFile }: { onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
        }}
        className={`flex flex-col items-center gap-3 rounded-[var(--radius-card)] border-2 border-dashed px-4 py-10 text-center ${over ? "border-blue bg-blue-soft" : "border-line bg-surface"}`}
      >
        <FileUp className="size-7 text-blue" aria-hidden />
        <p className="text-sm text-muted">Drop an Anki deck package here, or</p>
        <Button variant="secondary" onClick={() => input.current?.click()}>Choose a file</Button>
        {/* No accept filter: phones don't know .apkg and would grey the file out. */}
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Anki deck package"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onFile(f);
          }}
        />
        <p className="text-xs text-muted">.apkg, up to {formatBytes(LIMITS.packageBytes)} and {LIMITS.cards.toLocaleString("en")} cards. It is opened on this device; only the cards and media you import are saved to your account.</p>
      </div>
      <Section title="How to export a deck from Anki">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>In Anki on your computer, choose File, then Export.</li>
          <li>As the format, pick <strong>Anki Deck Package (.apkg)</strong>. A Collection Package (.colpkg) is a backup of everything and can&apos;t be imported.</li>
          <li>Under Include, pick one deck and tick Include media.</li>
        </ol>
      </Section>
    </>
  );
}

function StageList<S extends string>({ stages, at, done, total }: { stages: [S, string][]; at: string; done: number; total: number }) {
  const current = stages.findIndex(([s]) => s === at);
  return (
    <ul className="flex flex-col gap-2 text-sm" role="status">
      {stages.map(([s, label], i) => (
        <li key={s} className={`flex items-center gap-2 ${i > current ? "text-muted" : "text-ink"}`}>
          {i < current ? <Check className="size-4 text-green" aria-hidden /> : i === current ? <Loader2 className="size-4 animate-spin text-blue" aria-hidden /> : <span className="size-4" />}
          {label}
          {i === current && total > 1 && <span className="tabular-nums text-muted">{done.toLocaleString("en")} of {total.toLocaleString("en")}</span>}
        </li>
      ))}
    </ul>
  );
}

function Nav({ back, next }: { back: { label: string; onClick: () => void }; next?: { label: string; disabled?: boolean; onClick: () => void } }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <Button variant="secondary" onClick={back.onClick}>{back.label}</Button>
      {next && <Button onClick={next.onClick} disabled={next.disabled}>{next.label}</Button>}
    </div>
  );
}

function Confirm({ ready, options, onBack, onStart }: { ready: Ready; options: ImportOptions; onBack: () => void; onStart: () => void }) {
  const a = ready.analysis;
  const plan = useMemo(() => makePlan(ready.matches, options), [ready, options]);
  const total = plan.create.length + plan.update.length;
  return (
    <>
      <SummaryTable analysis={a} decks={ready.decks} options={options} plan={plan} />
      {plan.create.length > 0 && <PreviewCards cards={plan.create} warnings={a.warnings} title="Cards to create" />}
      {total === 0 && !ready.open && (
        <Notice>
          <p>There is nothing to import: every card in this file is already here{options.duplicates === "skip" ? ", and your choice is to skip those" : ""}.</p>
        </Notice>
      )}
      <Nav
        back={{ label: "Back", onClick: onBack }}
        next={{ label: plan.update.length ? plan.create.length ? `Create ${plural(plan.create.length, "card")} and update ${plan.update.length}` : `Update ${plural(plan.update.length, "card")}` : ready.open ? "Continue the import" : `Import ${plural(plan.create.length, "card")}`, disabled: total === 0 && !ready.open, onClick: onStart }}
      />
    </>
  );
}

function Done({ result, analysis: a, onAgain }: { result: ImportResult; analysis: Analysis; onAgain: () => void }) {
  const s = result.summary;
  return (
    <Section title="Import complete">
      <p className="mb-4 flex items-center gap-2 text-sm">
        <CheckCircle2 className="size-5 shrink-0 text-green" aria-hidden />
        <span><strong>{a.fileName}</strong> is now part of your flashcards. New cards join your daily plan at your usual pace.</span>
      </p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Count label="Cards added" value={s.added} />
        {s.updated > 0 && <Count label="Cards updated" value={s.updated} />}
        <Count label="Already here, skipped" value={s.skipped} />
        <Count label="Media files" value={s.media} />
        <Count label="Decks created" value={s.decks} />
        <Count label="Not supported, left out" value={s.unsupported} />
      </dl>
      {(a.missingMedia.length > 0 || a.unsupportedMedia.length > 0 || s.keptEdited > 0) && (
        <ul className="mt-4 flex flex-col gap-1 text-sm text-muted">
          {s.keptEdited > 0 && <Warn>{plural(s.keptEdited, "card")} you edited here {s.keptEdited === 1 ? "was" : "were"} left as {s.keptEdited === 1 ? "it is" : "they are"}.</Warn>}
          {a.missingMedia.length > 0 && <Warn>{plural(a.missingMedia.length, "media file")} {a.missingMedia.length === 1 ? "was" : "were"} missing from the package.</Warn>}
          {a.unsupportedMedia.length > 0 && <Warn>{plural(a.unsupportedMedia.length, "media file")} could not be used.</Warn>}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {result.deckId && <LinkButton href={`/review/decks/${result.deckId}`}><PackageOpen className="size-4" aria-hidden /> Open the deck</LinkButton>}
        <LinkButton variant="secondary" href="/review">Review Center</LinkButton>
        <Button variant="ghost" onClick={onAgain}>Import another file</Button>
      </div>
    </Section>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return <li className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden /><span>{children}</span></li>;
}
