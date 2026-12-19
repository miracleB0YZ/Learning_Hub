# Technical decisions

## Platform
- **Next.js 16 (App Router) with `cacheComponents`**, React 19, TypeScript
  strict, Tailwind 4, Lucide. Node 26. Visited pages stay mounted (hidden) by
  Next.js, so dialogs close themselves when hidden and form ids use `useId()`.
- **Data access is client-side through Supabase with RLS** (`lib/services/*`).
  Every query runs as the signed-in owner; the database enforces ownership.
  The server never holds a privileged key; only the publishable key is used.
- `proxy.ts` refreshes the session, sends signed-out visitors to `/sign-in`,
  and in production fails closed (503) if Supabase isn't configured, unless
  `ALLOW_LOCAL_MODE=true`.

## Security model
- **Single owner, still authenticated.** Sign-ups off, anonymous off, and a
  trigger on `auth.users` refuses any second account.
- **RLS on every table** with `(select auth.uid()) = user_id` policies.
  Child tables use composite foreign keys `(id, user_id)` so a row can never
  point at another user's data even if a policy were wrong.
- **Private storage bucket** `documents`, PDF only, 50 MB, files under
  `<user_id>/`. The reader uses short-lived signed URLs (6 h).
- PDF.js runs with `isEvalSupported: false` and no XFA; links in PDFs open in
  a new tab with `noopener`. Notes never render raw HTML.

## Library order
- My Library opens sorted by title, A–Z (`lib/library/sort.ts`). Another choice
  is remembered on the device; picking "Title: A–Z" goes back to the default.
- Sorting runs in the browser on every matching book, because one Postgres
  collation can't order Thai, Japanese and Chinese each by their own rules.
- Mixed libraries list English and other scripts first, then Thai, Japanese and
  Chinese. Titles with kana are Japanese; titles in Chinese characters alone
  follow their subject's language, or else count as Chinese.

## Reading position
- Stored per document in `reading_progress` with page, offset within the page,
  zoom, fit mode, device id and the **client timestamp**.
- `save_reading_progress` (RPC) keeps the newest client timestamp
  (last writer wins by when the reading happened, not by when the request
  arrived) and clamps timestamps from the future. An older device can't
  overwrite a newer position; when the server keeps a newer one, the reader
  offers "Go to page N / Stay here". Saves are debounced (1.2 s) and flushed
  when the tab is hidden or closed.

## Open book, last read and recently read
- **Open book** (`lib/reader/session.ts`): the book open in this tab, in
  `sessionStorage`. The Study Reader menu item leads to it. It survives a
  refresh; Exit, deleting the book or closing the tab ends it. Other tabs and
  devices can't change it.
- **Last read and Recently Read** (`recentReading`): documents by
  `last_accessed_at`, newest first, with their `reading_progress` row. The
  first is Continue Reading, the next five are Recently Read.
- Opening a book updates only `last_accessed_at` (`markOpened`). Saving the
  position again on opening could undo a page another device saved meanwhile.
- `/reader` itself never opens a PDF, so browser Back always works there.

## Annotations
- Highlights store the selected text, 32 characters before and after, the
  character offsets in the page's text layer, and rectangles as **fractions of
  the page**. Fractions are independent of zoom and screen size; the quote
  lets a highlight be found again if offsets drift.
- Area highlights and page notes don't depend on text, so they work on
  scanned pages.

## Sticky notes
- A sticky note is an ordinary `notes` row (text, title, links, search) plus
  an `annotations` row of kind `sticky_note` (page, colour, box, minimized),
  joined by `notes.annotation_id`. Making it standalone deletes only the
  annotation; deleting the note deletes both (trigger).
- The box is stored as fractions of the page **as displayed**. Cards have a
  minimum readable size on screen and are pushed inside the page when shown;
  that never changes what is stored.
- An untitled note gets a unique stored title; `annotations.auto_title` keeps
  it, so "untitled" means the two are equal.
- Text is saved over the version it was based on, never over a newer one.
  "Saved" is shown only after the server confirmed. Until then a draft stays
  in this browser's storage.
- Sharing a page creates no graph relationship. Only `[[links]]` and
  "Connect to…" do.

## Notes and links
- Links are written as `[[Title]]` but stored in `note_links` with the target
  **note id**. Renaming a note rewrites `[[Old]]` in every note that links to
  it. Links typed before the target exists resolve when it's created.
- Titles are unique per owner (case-insensitive) so links are unambiguous.

## Spaced repetition
- **ts-fsrs 6 with FSRS-6 explicitly** (`version: "FSRS-6"`, 21 weights,
  asserted at start-up), desired retention 0.9, fuzz off, learning steps
  1m/10m, relearning 10m. The FSRS-7 default is never used.
- Each state records `algorithm_version` and `parameter_set_id` so a future
  change of parameters is traceable. Reviews are written by one RPC that
  checks the expected repetition count (a second device can't double-grade).
  `review_logs` is append-only (no update/delete policies).
- Every answer has an id made in the browser. Sending it again after a lost
  reply returns the stored result instead of logging a second review.
- **Workload figures are computed on read** (`lib/review/`), never stored. The
  forecast only reads due dates and can't change a card.
- **Forecast charts are one per subject, each with its own scale.** The list comes
  from the cards, never from code. A card counts under its own subject, or else
  its deck's, so subject totals add up to the overall total.
- **A day is midnight to midnight in the configured time zone** (default
  Asia/Bangkok). Overdue means due before today; new cards are never "due".
- **Limits hide cards, they never reschedule them.** A card already answered
  today is never held back. Overdue, Catch-Up and custom sessions ignore the
  review limit, and say so.
- **Practice writes nothing to a card or its history. Early review** is a normal
  ts-fsrs review with today's date; the library accounts for the short interval.
- **Retention** counts the first answer of the day on cards in the Review state
  that were due. Early reviews are left out because they are easier.
- A card answered Again returns in the same session once its step has passed.

## Anki import
- **The package is opened in the browser, in a worker** (`lib/anki/`), and never
  uploaded. Only converted cards and the media they use are saved. SQLite is
  read with sql.js, newer packages are unpacked with fzstd; the ZIP reader is
  ours, so every limit is enforced on the bytes actually read (`limits.ts`).
- **HTML is converted to Markdown, not cleaned.** Only constructs the converter
  writes itself can appear, and cards never render raw HTML, so scripts and
  handlers have no way in. Templates follow Anki's rules; anything that can't
  be reproduced is reported on the affected cards.
- **Cards are recognised by Anki's note GUID and card number**, never by text
  (`card_sources`). A hash of the imported text tells whether a card was edited
  here; an edited card is replaced only after a separate confirmation.
- **Imported cards always start as new FSRS-6 cards**, with the same first state
  as a card made by hand; the database refuses anything else. Continuing Anki's
  schedule was rejected: exports round stability and difficulty, and the values
  depend on the owner's own Anki parameters. It can be kept as a reference.
- **Saving is in batches of up to 200 cards, each all or nothing**, and every step can
  be repeated. An import stays "unfinished" until its last batch is saved.
  Undoing never removes a card that was studied or edited.
- **Nested decks stay ordinary decks** named `Japanese::Grammar`; the hierarchy is
  only how the Review Center shows and studies them.
- **Media is named by its SHA-256** in the private `card-media` bucket, with its type
  read from the contents. Cards refer to it as `media:<file>`, and signed links
  are made when a card is shown.

## Knowledge
- **The knowledge graph is derived, never stored**: notes, documents,
  formulas, vocabulary (and flashcards when related) as nodes; wiki links,
  typed relationships, "came from" source links and optional subjects as
  edges. Deleting an item removes its relationships (trigger).
- **Canvas boards are visual only.** Connections on a board never create
  relationships by themselves; "Add to graph" does it explicitly. Boards
  reference items by id, so renames show up on boards.
- **Boards save differences, not the whole board** (`diffBoard`,
  `saveBoardChanges`): one save at a time, additions before deletions, retried
  after a failure. Another device's cards are never removed by a save.
- Cards in a group are not confined to it; dropping a card in or out of a group
  changes its membership. Deleting a group keeps its cards.
- On touch screens only selected cards can be dragged, so swiping and pinching
  over cards moves the view. Phones open boards in viewing mode.
- Canvas images live in the private `canvas-images` bucket under the owner's
  folder and are shown through signed links.
- Graph layout uses `d3-force` (`lib/knowledge/graph-layout.ts`), starting from
  fixed positions so the same graph settles the same way. It is drawn on a 2D
  canvas, so React doesn't re-render while it moves.

## Testing
- Unit tests run TypeScript directly with `node --test` (no build step).
- Database security tests run every migration in PGlite with simulated users.
- Integration tests run against a local Supabase in Docker and refuse any
  non-localhost URL. Synthetic PDFs are generated with pdf-lib.
