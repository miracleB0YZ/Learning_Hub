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

## Reading position
- Stored per document in `reading_progress` with page, offset within the page,
  zoom, fit mode, device id and the **client timestamp**.
- `save_reading_progress` (RPC) keeps the newest client timestamp
  (last writer wins by when the reading happened, not by when the request
  arrived) and clamps timestamps from the future. An older device can't
  overwrite a newer position; when the server keeps a newer one, the reader
  offers "Go to page N / Stay here". Saves are debounced (1.2 s) and flushed
  when the tab is hidden or closed.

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
