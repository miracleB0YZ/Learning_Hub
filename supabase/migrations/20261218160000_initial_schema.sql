-- MY LEARNING HUB · Initial schema (Phase 2 foundation)
--
-- Tables: profiles, subjects, documents. Every row belongs to exactly one
-- auth user, and Row Level Security lets a user see and change only their own
-- rows. Later phases add reading progress, annotations, notes, graph, canvas
-- and review tables in their own migrations.
--
-- Safe to run once on a fresh project. Apply with the Supabase CLI
-- (`supabase db push`) or paste into Dashboard → SQL Editor.

begin;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------

create type public.learning_area as enum ('engineering', 'languages');

create type public.document_status as enum (
  'uploading',   -- metadata row exists, bytes not yet confirmed in storage
  'uploaded',    -- bytes stored, not yet inspected
  'processing',  -- capability detection running (Phase 3)
  'ready',       -- readable
  'failed'       -- upload or processing failed; see processing_error
);

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user
-- ---------------------------------------------------------------------------

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 120),
  timezone     text not null default 'UTC' check (char_length(timezone) <= 64),
  preferences  jsonb not null default '{}'::jsonb,
  settings     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create the profile automatically when a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- subjects
-- ---------------------------------------------------------------------------

create table public.subjects (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  learning_area public.learning_area not null,
  description   text not null default '' check (char_length(description) <= 500),
  language_code text check (language_code ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- Lets child tables enforce that a subject belongs to the same user.
  unique (id, user_id)
);

create unique index subjects_user_area_name_key
  on public.subjects (user_id, learning_area, lower(name));
create index subjects_user_id_idx on public.subjects (user_id);

create trigger subjects_set_updated_at
  before update on public.subjects
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- documents: metadata only; bytes live in the private "documents" bucket
-- ---------------------------------------------------------------------------

create table public.documents (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id        uuid,
  title             text not null check (char_length(btrim(title)) between 1 and 300),
  author            text check (char_length(author) <= 300),
  description       text not null default '' check (char_length(description) <= 5000),
  -- Object key inside the bucket: "<user_id>/<document_id>.pdf"
  storage_path      text not null unique,
  original_filename text check (char_length(original_filename) <= 300),
  mime_type         text not null default 'application/pdf' check (mime_type = 'application/pdf'),
  file_size         bigint not null check (file_size > 0),
  sha256            text check (sha256 ~ '^[0-9a-f]{64}$'),
  page_count        integer check (page_count > 0),
  status            public.document_status not null default 'uploading',
  processing_error  text,
  capabilities      jsonb not null default '{}'::jsonb,
  last_accessed_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- The subject, when set, must belong to the same user. If the subject is
  -- deleted the document stays and simply becomes unassigned.
  foreign key (subject_id, user_id)
    references public.subjects (id, user_id)
    on delete set null (subject_id),
  -- Files must sit in the owner's own folder.
  check (split_part(storage_path, '/', 1) = user_id::text)
);

create index documents_user_created_idx on public.documents (user_id, created_at desc);
create index documents_user_accessed_idx on public.documents (user_id, last_accessed_at desc nulls last);
create index documents_subject_idx on public.documents (subject_id);

create trigger documents_set_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- user_id and storage_path never change after creation.
create or replace function public.documents_protect_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id <> old.user_id then
    raise exception 'documents.user_id cannot be changed';
  end if;
  if new.storage_path <> old.storage_path then
    raise exception 'documents.storage_path cannot be changed';
  end if;
  return new;
end;
$$;

create trigger documents_protect_immutable
  before update on public.documents
  for each row execute function public.documents_protect_immutable();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles  enable row level security;
alter table public.subjects  enable row level security;
alter table public.documents enable row level security;

-- Signed-out visitors get nothing, even before RLS is consulted.
revoke all on public.profiles, public.subjects, public.documents from anon;
grant select, insert, update, delete on public.subjects, public.documents to authenticated;
grant select, update on public.profiles to authenticated;

-- profiles: read and update your own row (rows are created by the trigger)
create policy "profiles: owner can read"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles: owner can update"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- subjects
create policy "subjects: owner can read"
  on public.subjects for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "subjects: owner can insert"
  on public.subjects for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "subjects: owner can update"
  on public.subjects for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "subjects: owner can delete"
  on public.subjects for delete to authenticated
  using ((select auth.uid()) = user_id);

-- documents
create policy "documents: owner can read"
  on public.documents for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "documents: owner can insert"
  on public.documents for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "documents: owner can update"
  on public.documents for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "documents: owner can delete"
  on public.documents for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Private storage bucket for PDFs
-- ---------------------------------------------------------------------------
-- 50 MB is the per-file ceiling on the Supabase Free plan. Raise it here and
-- in Project Settings → Storage if your plan allows larger files.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 52428800, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Objects are stored as "<user_id>/<file>". Each user can only touch their
-- own top-level folder. No policy grants anon anything.
create policy "documents bucket: owner can read"
  on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "documents bucket: owner can upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "documents bucket: owner can update"
  on storage.objects for update to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "documents bucket: owner can delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
