-- Minimal stand-ins for the parts of Supabase the migrations rely on:
-- the anon/authenticated roles, auth.users, auth.uid() and storage.
-- auth.uid() reads the simulated identity from request.jwt.claim.sub, which
-- is how PostgREST passes the signed-in user to Postgres.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema storage;
grant usage on schema public, storage, auth to anon, authenticated;

create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;

create table storage.buckets (
  id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null
);
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant execute on function storage.foldername(text) to anon, authenticated;
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated;
