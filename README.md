# MY LEARNING HUB

Your Knowledge. Anywhere. Anytime.

A personal learning and knowledge workspace: cloud library, study reader,
notes, knowledge graph and mind maps, and FSRS-6 spaced repetition.

## Requirements

- Node.js 26.x (Active LTS). Run `nvm use` to pick up `.nvmrc`.
- npm (the committed `package-lock.json` is the source of truth).

## Getting started

```bash
npm ci
npm run dev        # http://localhost:3000
npm run build      # production build
npm run lint
npm run typecheck
```

## Project structure

```
app/(auth)/           Sign in, forgot and reset password
app/(app)/            Signed-in pages: dashboard, library, reader, notes,
                      review, knowledge (graph, boards, formulas,
                      vocabulary), progress, search, learn, subjects
components/           UI by feature (reader/, notes/, review/, knowledge/ …)
lib/services/         Supabase data access, one module per feature
lib/review/           FSRS-6 scheduler configuration
lib/anki/             Reading Anki packages (ZIP, SQLite, templates, HTML)
lib/reader/, lib/notes/, lib/knowledge/
                      Pure logic (anchors, search, wiki links, graph, canvas)
lib/pdf/              PDF.js setup and per-page capability detection
supabase/migrations/  Schema, Row Level Security, storage policies
tests/unit, tests/db, tests/integration, tests/supabase
scripts/              PDF.js asset copy, local Supabase wrapper
docs/                 Status, decisions and progress log
```

## Status

All core features are built and tested against a local Supabase stack. See
[docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for the feature-by-feature
status, [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) for what was
verified, and [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) for why
things work the way they do.

- **My Library**: private PDF uploads (50 MB, PDF only), duplicate detection,
  per-page text detection, subjects, tags, collections, search, delete.
- **Study Reader**: progressive rendering, page jump, zoom, fit width/page,
  full screen, outline, in-document search, resume on any device with a
  conflict prompt, image-only page handling.
- **Highlights**: four colours, comments, area highlights for diagrams and
  scanned pages, page notes, bookmarks, linked notes and flashcards.
- **Sticky notes**: movable notes on PDF pages, saved with the page and listed
  in My Notes.
- **My Notes**: Markdown with KaTeX maths, [[wiki links]] with autocomplete,
  backlinks, broken-link detection, rename-safe links, tags, stars, source page.
- **Review Center**: FSRS-6 (21 weights, 90% retention), decks, cards,
  intervals on the grade buttons, append-only review history, daily limits,
  forecast, study ahead, custom study, backlog, statistics.
- **Anki import**: `.apkg` decks with subdecks, tags, cloze cards, pictures and
  sound become ordinary cards (Review Center → Import Anki).
- **Knowledge Workspace**: derived knowledge graph, typed relationships,
  canvas boards (visual unless a connection is added to the graph), formulas,
  vocabulary.
- **Search** (Ctrl K), live dashboard, Learning Progress, subject workspaces.

## Running against a local Supabase (no production data)

Needs Docker. Everything stays on your machine.

```bash
npm run supabase:start            # local stack with all migrations applied
npm run test:integration          # 23 end-to-end service tests
npm run dev:local                 # the app, pointed at the local stack
```

`dev:local` overrides `.env.local` for that one command only. Create a local owner
in the local Studio or by running the integration tests once
(`owner@local.test`, see `tests/integration/services.test.ts`).

## Supabase setup (single owner)

1. Copy `.env.example` to `.env.local` and fill in the project URL and
   publishable key. Never commit `.env.local`.
2. In the Supabase dashboard:
   - Authentication → Sign In / Providers: turn **off** "Allow new users to
     sign up", keep **Anonymous sign-ins off**, turn off manual linking, keep
     Email enabled with "Confirm email" on.
   - Authentication → Users → Add user: create the owner account (once).
   - Authentication → URL Configuration: set the Site URL and add
     `http://localhost:3000/auth/callback` (and your deployed URL's
     `/auth/callback`) to Redirect URLs, for password-reset links.
   - Recommended: enable MFA (TOTP) for the owner.
3. Apply `supabase/migrations/*.sql` in filename order (Dashboard → SQL Editor,
   or `supabase db push`). Apply the single-owner guard after the owner exists.
   The migrations only add objects or widen checks; none of them deletes or
   rewrites existing rows.

## Tests

- `npm test`: unit tests (FSRS-6 scheduling, wiki links, text anchors, PDF
  checks, reader position and search, graph, canvas) plus the database
  security tests below. No network.
- `npm run test:services`: the review services and the Anki import against a stand-in for Supabase
  (PGlite with the real migrations). No Docker. To browse the app against it, run
  `node tests/support/local-supabase.mjs 54499` and build with
  `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54499`.
- `npm run test:integration`: needs `npm run supabase:start`; refuses to run
  against anything that isn't localhost.

- `npm run test:db`: applies every migration to an in-process Postgres
  (PGlite) and proves, with simulated identities, that another account and
  signed-out visitors cannot read, change or create the owner's records or
  files, and that no second account can be created. No network, no real users.
- `npm run test:supabase`: production smoke test. Checks the key is
  publishable, sign-ups and anonymous sign-ins are off, and signed-out
  visitors are blocked from tables and storage. Optional owner checks run if
  `OWNER_EMAIL` and `OWNER_PASSWORD` are set in `.env.test.local`
  (git-ignored); they write and remove a temporary subject and a generated PDF.
