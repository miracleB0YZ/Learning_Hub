# Project status

Last updated: 2026-12-18 (overnight work order).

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
| App shell, navigation, responsive layout | COMPLETE | Sidebar, drawer, phone bottom bar, global search entry (Ctrl K). |
| Single-owner authentication | COMPLETE (code) / BLOCKED (production settings) | Sign in, password reset, sign out. Database trigger refuses a second account. Production still allows public sign-ups until the dashboard setting is turned off. |
| Subjects and learning areas | COMPLETE | Dynamic subjects, starter subjects created once, subject workspaces show real documents, notes, formulas, vocabulary, cards and counts. |
| My Library | COMPLETE | Private upload with progress, PDF-only and 50 MB checks, header check, SHA-256 duplicate warning, per-page text detection, subjects, tags, collections, search, sort, delete with confirmation. |
| Study Reader | COMPLETE | Progressive page rendering, page jump, prev/next, zoom, fit width/page, full screen, outline, in-document search with highlighted matches, resume position across devices with a "newer position on another device" prompt, scanned/image-only page notices, `?page=` deep links. |
| Highlights and annotations | COMPLETE | Text highlights in 4 colours with comments; area highlights for diagrams and scanned pages; page notes; bookmarks; "linked note" and "flashcard" from a highlight. Highlights can't span two pages (the reader says so). |
| My Notes | COMPLETE | Markdown, KaTeX maths, Thai/Japanese/Chinese text, `[[wiki links]]` with autocomplete, backlinks, broken links shown and clickable to create, links survive renames, tags, stars, source document and page, stale-edit protection. |
| Review Center (FSRS-6) | COMPLETE | Decks, cards (basic, formula, vocabulary), FSRS-6 with 21 weights and 90% retention, next-interval preview on every grade, keyboard grading, conflict-safe submit, append-only history, stats. |
| Knowledge graph | COMPLETE | Derived only from real links; filters, find, local view (1–2 steps), typed relationships (add/remove). Layout is computed in the browser; tested with tens of items, not thousands. |
| Canvas boards | COMPLETE | Text, note, document, page, formula, vocabulary and group nodes; resize; colours; labelled arrows with direction; duplicate; delete; fit; autosave; reload restores everything. Arrows are visual only. |
| Formulas and vocabulary | COMPLETE | LaTeX preview, readings, meanings, examples, language, source page. |
| Global search | COMPLETE | Titles and text of notes, cards, formulas, vocabulary, bookmarks, boards, documents metadata. Text inside PDFs is searched from the reader, not globally. |
| Dashboard and Learning Progress | COMPLETE | Continue reading, due reviews, recent items, connections, 30-day activity (with table view), per-subject counts. Only stored data is shown. |
| Mobile Safari (iPhone/iPad) | PARTIAL | Touch selection, safe areas and canvas memory limits are handled in code, but nothing was tested on a real Apple device. See "Manual checks". |
| Production deployment | NOT STARTED | Not authorised in this work order. |
| AI tutor, OCR, offline reading, 3D bookshelf | NOT STARTED | Out of scope by instruction. |

## Blockers that need the owner

1. **Apply migrations 2 and 3 to production** (`20261218170000_single_owner_guard.sql`,
   `20261218180000_learning_workspace.sql`). Both only add objects. Not applied
   because the work order forbids changing production without approval.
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

- A highlight can't cross a page boundary.
- Search inside a PDF needs a text layer; scanned pages are skipped (no OCR).
- The signed link to a PDF lasts 6 hours; after that the reader shows "Try again".
- Next.js keeps visited pages mounted in the background. Pages reload their
  data when shown again, so very briefly an older version can flash.
