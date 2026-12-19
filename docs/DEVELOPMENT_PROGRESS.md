# Development progress

## 2026-12-19: Anki deck import

| Task | Status | Verified by |
|---|---|---|
| Reading `.apkg` (current and both older formats) | COMPLETE | `npm run test:unit`: packages exported by Anki 26.9.4 from synthetic decks, compared with what Anki itself renders; hostile HTML, ZIP bombs, path traversal, damaged files. One real shared deck (10,654 cards, 9,924 sounds) was read, imported into the local stand-in and studied; nothing was skipped. |
| Saving, duplicates, updates, resume, undo | COMPLETE | `npm run test:services`, including 5,000 cards, a lost reply and a failure half way. |
| Migration `20261219200000_anki_import.sql` | BLOCKED: **not applied to production**, needs the owner's approval | `npm run test:db` covers access rules, batches, updates and undo. |
| Wizard, media on cards, nested decks, tags | COMPLETE | Browser at desktop size and 375×812 (emulated): import, study with sound and pictures, re-import, failure, undo. Not tested on real devices. |

## 2026-12-19: Forecast charts by subject

| Task | Status | Verified by |
|---|---|---|
| One forecast chart per subject, shared 7/14/30-day selector | COMPLETE | `npm run test:unit`, `npm run test:services`; browser at 1280 and 390 px wide with synthetic data, chart totals compared with the database. Not tested on real devices. |

## 2026-12-19: simpler sidebar and Continue Reading in the Study Reader

| Task | Status | Verified by |
|---|---|---|
| Study Tools section | COMPLETE | Browser: collapsed by default, remembered, names the current page, every old address still opens. |
| Continue Reading and Recently Read | COMPLETE | `npm run test:services`; browser: order, pages, no PDF request from the landing page. |
| Open book kept while using other pages | COMPLETE | Browser, 64 checks with two devices, a phone and a tablet (emulated): same page, zoom and scroll after My Notes and after a refresh; newer progress from another device is never overwritten. |
| Integration tests | NOT RUN | One type change; they need Docker. |

## 2026-12-19: sticky notes in the Study Reader

| Task | Status | Verified by |
|---|---|---|
| Sticky notes on PDF pages | COMPLETE | Browser, 48 desktop checks: create, edit, move, resize, minimize, colours, zoom, rotated page, autosave, outage and recovery, Exit while editing, two-device conflict, delete, highlights over and under notes. |
| Phone, landscape and tablet | COMPLETE (emulated touch) | Browser, 23 checks. Not tested on real devices. |
| Migration `20261219180000_sticky_notes.sql` | COMPLETE, applied to production 2026-12-19 | `npm run test:db` covers columns, checks, RLS, creation and deletion. |
| Integration tests | PARTIAL | `tests/integration/sticky-notes.test.ts` passes against an in-memory stand-in. Not run against a real local Supabase (needs Docker). |

## 2026-12-19: Review management

| Task | Status | Verified by |
|---|---|---|
| Limits, forecast, selection, statistics | COMPLETE | `npm run test:unit`. |
| Migration (answer time, study sessions, safer `record_review`) | COMPLETE, applied to production 2026-12-19 | `npm run test:db`, `npm run test:services`; production review rows identical before and after. |
| Study sessions | COMPLETE | Browser: practice changes nothing, early review is logged, fast clicks store one review, a lost reply can be retried, an answer from another device wins, resume. |
| Review pages | COMPLETE | Browser at 1280×800, 820×1180 and 390×844 (emulated). Not tested on real devices. |
| Integration tests | NOT RUN | Updated for the new API, but they need Docker. |

## 2026-12-19: Knowledge Workspace redesign

| Task | Status | Verified by |
|---|---|---|
| Canvas | COMPLETE | Browser: move, resize, connect, label, group, duplicate, undo, page and image cards, reload, failed save and recovery, board duplicate and delete. |
| Graph | COMPLETE | Browser: global and local view, search, filters, highlighting, 1,500 synthetic notes. |
| Canvas to graph | COMPLETE | Browser: a board connection appears in the graph only after "Add to graph". |
| Phone and tablet | COMPLETE (emulated touch) | Pan, pinch, edit, undo, item details at 390×844 and 820×1180. Not tested on real devices. |
| Image migration | COMPLETE, applied to production 2026-12-19 | `npm run test:db` covers the new checks, bucket and policies. |
| Integration tests | NOT RUN | Updated for the new saving, but they need Docker. |

## 2026-12-18: overnight work order

| Task | Status | Verified by |
|---|---|---|
| A. Audit and status documents | COMPLETE | This folder. |
| B. App foundation, global search entry | COMPLETE | Build, lint, type check; browser. |
| C. Supabase review, corrective migration | COMPLETE locally / BLOCKED for production | `20261218180000_learning_workspace.sql` applies cleanly to local Supabase (Postgres 17) and PGlite; `npm run test:db` 19/19. Not applied to production (needs approval). |
| D. Library | COMPLETE | Integration tests (upload, private file, signed URL, non-PDF rejected, search, collections, delete cascade); browser upload of a generated 30-page PDF. |
| E. Reader | COMPLETE | Browser: render, page jump, search ("chapter 3": 4 matches, image pages skipped), position saved, reload restores page 12, phone opens at the position saved on desktop. |
| F. Annotations | COMPLETE | Browser: text highlight, area highlight on an image-only page, page note, bookmark; integration tests for storage. |
| G. Notes | COMPLETE | Browser: Thai/Japanese/Chinese heading, inline and block maths, `[[` autocomplete, missing link → create, backlink shown, rename rewrites the source note. |
| H. Graph | COMPLETE | Browser: graph renders, relationship "Derived from" added and shown; unit tests for graph building, local view and layout. |
| I. Canvas | COMPLETE | Browser: text, formula and group nodes, arrow drawn, autosave, reload restores 3 nodes and 1 arrow; unit tests for conversion and duplicate. |
| J. Review | COMPLETE | Browser: card created with first deck, review shows 1m/6m/10m/8d, graded Good; unit tests confirm FSRS-6 (21 weights). |
| K. Integration | COMPLETE | Dashboard, progress, search and subject pages show real data; deep links between reader, notes, cards, graph and boards. |
| L. QA | COMPLETE | See "Checks" below. |
| M. Final audit | COMPLETE | `docs/PROJECT_STATUS.md`. |

## Checks (container, Node 26.15.1)

- `npm run test:unit`: 37 passed.
- `npm run test:db`: 19 passed.
- `npm run test:integration`: 23 passed (local Supabase).
- `npm run typecheck`, `npm run lint`, `npm run build`: passed.
- Browser checks above, in `next dev` and again in a production build
  (`next build && next start`), with no console errors.

## Bugs found and fixed during browser testing

- A dialog left open on a page that Next.js kept mounted in the background made
  the next page unclickable for text selection. Dialogs now close when hidden.
- The reader measured its width before the scroll area existed, so "fit width"
  used a fixed 800 px. It now observes the scroll area directly.
- Duplicate form ids across background pages; forms now use `useId()`.
- Canvas: the empty-board view zoomed in too far, KaTeX styles were missing,
  and arrows couldn't be drawn between two "source" handles.

## Not done

- Production migrations and dashboard settings (need the owner).
- Testing on real iPhone/iPad Safari.
- AI tutor, OCR, offline reading, 3D bookshelf (out of scope).
