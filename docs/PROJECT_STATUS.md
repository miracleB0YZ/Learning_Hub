# Project status

Last updated: 2026-12-19 (Anki deck import).

Status values: **COMPLETE** (built and verified as described), **PARTIAL**
(works, with the gaps listed), **BLOCKED** (needs the owner's action or
approval), **NOT STARTED**.

"Verified" means: automated tests passed and the feature was exercised in a
real browser (Chrome, desktop 1280×900 and phone 390×844 emulation) against a
**local** Supabase stack with synthetic data. Nothing was tested against the
production Supabase project, and no real documents were used.

## Features

| Area | Status | Notes |
|---|---|---|
| App shell, navigation, responsive layout | COMPLETE | Sidebar, drawer, phone bottom bar, global search entry (Ctrl K). Review Center and Learning Progress are in the collapsible Study Tools section. |
| Single-owner authentication | COMPLETE (code) / BLOCKED (production settings) | Sign in, password reset, sign out. Database trigger refuses a second account. Production still allows public sign-ups until the dashboard setting is turned off. |
| Subjects and learning areas | COMPLETE | Dynamic subjects, starter subjects created once, subject workspaces show real documents, notes, formulas, vocabulary, cards and counts. |
| My Library | COMPLETE | Private upload with progress, PDF-only and 50 MB checks, header check, SHA-256 duplicate warning, per-page text detection, subjects, tags, collections, search, sort, delete with confirmation. |
| Study Reader | COMPLETE | Progressive page rendering, page jump, prev/next, zoom, fit width/page, full screen, outline, in-document search with highlighted matches, resume position across devices with a "newer position on another device" prompt, scanned/image-only page notices, `?page=` deep links. Continue Reading and Recently Read on the landing page; the open book is kept while using other pages. |
| Highlights and annotations | COMPLETE | Text highlights in 4 colours with comments; area highlights for diagrams and scanned pages; page notes; bookmarks; "linked note" and "flashcard" from a highlight. Highlights can't span two pages (the reader says so). |
| Sticky notes on PDF pages | COMPLETE | Several per page, five colours, Markdown, maths and checklists, drag, resize, minimize, show/hide, a manager panel, autosave with drafts kept on the device. Each one is also a note in My Notes. |
| My Notes | COMPLETE | Markdown, KaTeX maths, Thai/Japanese/Chinese text, `[[wiki links]]` with autocomplete, backlinks, broken links shown and clickable to create, links survive renames, tags, stars, source document and page, stale-edit protection. |
| Review Center (FSRS-6) | COMPLETE | Decks, cards (basic, formula, vocabulary), FSRS-6 with 21 weights and 90% retention, next-interval preview on every grade, keyboard grading, conflict-safe submit, append-only history, stats. |
| Review management | COMPLETE | Daily dashboard, daily limits, 7/14/30-day forecast with one chart per subject, Study Ahead (practice or early review), Custom Study, backlog with Catch-Up Mode, resumable sessions, statistics, settings with time zone. |
| Anki deck import | COMPLETE (code) / BLOCKED (migration not applied) | `.apkg` decks become ordinary FSRS-6 cards, with nested decks, tags, pictures, sound and video. Preview before saving; re-import skips, updates or copies; an interrupted import can be continued or undone. Image Occlusion and whole-collection backups are refused with a reason. |
| Knowledge Workspace: Graph | COMPLETE | Built only from stored links and relationships: notes, textbooks, cited PDF pages, formulas, vocabulary, flashcards that have a source, optional subjects. Global view and local view (1 to 3 steps), search, filters by area, subject and type, unconnected items on or off, highlighting, typed relationships (add/remove), "on canvas boards" list. Checked with 1,500 synthetic notes. |
| Knowledge Workspace: Canvas | COMPLETE | Text, note, textbook, PDF page, formula, vocabulary, image and group cards; move, resize, multi-select, undo/redo, labelled connections with direction, colours, duplicate; boards can be created, renamed, duplicated and deleted. Saves only what changed and retries after a failure. Connections are visual only unless "Add to graph" is used. |
| Formulas and vocabulary | COMPLETE | LaTeX preview, readings, meanings, examples, language, source page. |
| Global search | COMPLETE | Titles and text of notes, cards, formulas, vocabulary, bookmarks, boards, documents metadata. Text inside PDFs is searched from the reader, not globally. |
| Dashboard and Learning Progress | COMPLETE | Continue reading, due reviews, recent items, connections, 30-day activity (with table view), per-subject counts. Only stored data is shown. |
| Mobile Safari (iPhone/iPad) | PARTIAL | Touch selection, safe areas and canvas memory limits are handled in code, but nothing was tested on a real Apple device. See "Manual checks". |
| Production deployment | NOT STARTED | Not authorised in this work order. |
| AI tutor, OCR, offline reading, 3D bookshelf | NOT STARTED | Out of scope by instruction. |

## Blockers that need the owner

1. ~~Apply the migrations to production~~: done. All six are recorded in
   production (checked 2026-12-19).
   **`20261219200000_anki_import.sql` is new and not applied.** Apply it before
   deploying the version with the Anki import: deck pages read the new tags column.
2. **Turn off public sign-ups** in Supabase → Authentication → Sign In /
   Providers ("Allow new users to sign up"). The production smoke test
   (`npm run test:supabase`) fails until this is done.
3. **Redirect URLs**: add `http://localhost:3000/auth/callback` (and the
   deployed URL later) under Authentication → URL Configuration, or password
   reset links won't work.
4. **Optional**: enable MFA (TOTP) for the owner; put `OWNER_EMAIL` and
   `OWNER_PASSWORD` in `.env.test.local` to run the owner part of the
   production smoke test.

## Manual checks still worth doing

- On an iPhone and iPad (Safari): select text and highlight, area-highlight
  with a finger, pinch zoom, rotate, and a 300+ page textbook.
- A real password-protected PDF and a real scanned PDF (the code paths were
  tested with generated files).
- Two real devices reading the same book, to see the "newer position" prompt.

## Known limitations

- The 2026-12-19 redesign was checked against an in-memory stand-in for
  Supabase (PGlite with the real migrations and RLS), because Docker was not
  available. The updated integration tests have not been run.
- Deleting an image card leaves its file in storage.
- The graph has no "concept" or "chapter" items because neither is stored.
- Relationships belong to whole textbooks, so adding a PDF page's connection to
  the graph links the textbook.

- Sticky notes: if the same text is changed on two devices, the reader asks
  which version to keep; for position, size and colour the last change wins.
  Subject and tags are edited in My Notes.
- Review management was also checked only against the stand-in. Two devices
  answering at the very same moment relies on a row lock that the
  single-connection stand-in can't exercise.
- Cards have no suspended state. Tags come from Anki imports and can be filtered
  on a deck's page; they can't be edited yet.
- Anki import: checked with decks exported by Anki 26.9.4 from synthetic
  content and with one real shared deck. Fields that a template shows only with
  a script can be added to the end of the answer, not to their original place. Card styling (CSS), scripts, Image
  Occlusion, text-to-speech and SVG pictures aren't carried over. CSV and
  `.colpkg` files aren't supported. An interrupted import needs the same file
  again to continue.
- Answers stored before review management have no duration; time estimates use
  the fallback in Settings until 10 answers have been timed.
- ts-fsrs counts elapsed days by UTC date, so in Bangkok its day changes at
  07:00. The app's own days follow the configured time zone.

- Books have no cover images, so Continue Reading shows a plain PDF tile.
- A highlight can't cross a page boundary.
- Search inside a PDF needs a text layer; scanned pages are skipped (no OCR).
- The signed link to a PDF lasts 6 hours; after that the reader shows "Try again".
- Next.js keeps visited pages mounted in the background. Pages reload their
  data when shown again, so very briefly an older version can flash.
