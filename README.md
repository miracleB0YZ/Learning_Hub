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
app/                  Routes (Next.js App Router)
  page.tsx            Dashboard
  library, reader, review, notes, knowledge, progress
  learn/[area]        Engineering and Languages environments
  subjects/[id]       Subject workspace
components/
  layout/             Responsive app shell (sidebar, drawer, bottom nav)
  ui/                 Design-system primitives
  dashboard/          Dashboard sections
  subjects/           Subject management
lib/
  subjects/           Subject types, validation, starter structure, store
  data/               Data-access layer (repository interfaces + implementations)
  navigation.ts       Navigation config
```

## Status

- Phase 1 (foundation): done. Subjects are stored in this browser only
  (localStorage) behind a `SubjectRepository` interface.
- Phase 2 (in progress): single-owner Supabase foundation.
  - One owner account. No sign-up page, public sign-ups and anonymous
    sign-ins disabled, and a database trigger that refuses any second account.
  - `lib/supabase/`: browser and server clients (publishable key only);
    `proxy.ts` refreshes the session and sends signed-out visitors to
    `/sign-in`.
  - Sign in, forgot password, reset password, sign out (this device only).
  - `supabase/migrations/`: profiles, subjects, documents, the private
    `documents` bucket, Row Level Security on every table and file, and the
    single-owner guard.
  - Subjects are stored in Supabase when it is configured, otherwise in this
    browser (local mode).

## Supabase setup (single owner)

1. Copy `.env.example` to `.env.local` and fill in the project URL and
   publishable key. Never commit `.env.local` or `.env`.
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

## Security tests

- `npm run test:db`: applies every migration to an in-process Postgres
  (PGlite) and proves, with simulated identities, that another account and
  signed-out visitors cannot read, change or create the owner's records or
  files, and that no second account can be created. No network, no real users.
- `npm run test:supabase`: production smoke test. Checks the key is
  publishable, sign-ups and anonymous sign-ins are off, and signed-out
  visitors are blocked from tables and storage. Optional owner checks run if
  `OWNER_EMAIL` and `OWNER_PASSWORD` are set in `.env.test.local`
  (git-ignored); they write and remove a temporary subject and a generated PDF.
