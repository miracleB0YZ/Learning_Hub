-- MY LEARNING HUB · Anki deck import
--
-- 1. flashcards.tags: tags on cards. Existing cards get an empty list.
-- 2. card_imports: one row per import, so an interrupted one can be resumed
--    or undone and is never mistaken for a finished one.
-- 3. card_sources: where an imported card came from (Anki note GUID and card
--    number). This is what recognises a card when its deck is imported again.
--    It can also hold Anki's old schedule, for reference only.
-- 4. card_media and the private card-media bucket: pictures, sound and video.
-- 5. Functions that save cards in all-or-nothing batches.
--
-- Imported cards are ordinary flashcards with a new FSRS-6 state. Nothing here
-- changes an existing card, schedule or review. Apply this before deploying
-- the app version that uses it; the older version keeps working with it.

begin;

alter table public.flashcards
  add column tags text[] not null default '{}' check (cardinality(tags) <= 100);
create index flashcards_tags_idx on public.flashcards using gin (tags);

-- ---------------------------------------------------------------------------
-- Imports
-- ---------------------------------------------------------------------------

create table public.card_imports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- SHA-256 of the package's contents list: the same file gives the same key.
  package_key  text not null check (package_key ~ '^[0-9a-f]{64}$'),
  file_name    text not null check (char_length(file_name) between 1 and 300),
  status       text not null default 'importing' check (status in ('importing', 'complete', 'undone')),
  -- The choices made in the wizard, so that a resumed import repeats them.
  options      jsonb not null default '{}'::jsonb,
  summary      jsonb not null default '{}'::jsonb,
  total_cards  integer not null check (total_cards >= 0),
  -- Decks this import created. Undoing removes them if they are empty.
  deck_ids     uuid[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  completed_at timestamptz,
  unique (id, user_id)
);
create index card_imports_user_idx on public.card_imports (user_id, created_at desc);
-- A second click or tab joins the unfinished import instead of starting another.
create unique index card_imports_unfinished_key on public.card_imports (user_id, package_key) where status = 'importing';
create trigger card_imports_set_updated_at before update on public.card_imports
  for each row execute function public.set_updated_at();

create table public.card_sources (
  card_id       uuid primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  import_id     uuid,
  source        text not null default 'anki' check (source in ('anki')),
  note_guid     text not null check (char_length(note_guid) between 1 and 200),
  note_id       bigint,
  card_ord      integer not null check (card_ord >= 0),
  template_name text not null default '' check (char_length(template_name) <= 300),
  note_type     text not null default '' check (char_length(note_type) <= 300),
  deck_name     text not null default '' check (char_length(deck_name) <= 2000),
  source_tags   text[] not null default '{}',
  -- Hash of the front and back as imported. If the card's text no longer
  -- matches, it was edited here and isn't overwritten without asking.
  content_hash  text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  -- Empty for the normal import of a card. "Import as separate copies" uses
  -- the import's id, so repeating that import still can't add a copy twice.
  copy_key      text not null default '' check (char_length(copy_key) <= 36),
  -- Anki's own schedule and answers. Never read by the FSRS scheduler.
  anki_schedule jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (card_id, user_id) references public.flashcards (id, user_id) on delete cascade,
  foreign key (import_id, user_id) references public.card_imports (id, user_id) on delete set null (import_id)
);
create unique index card_sources_identity_key on public.card_sources (user_id, source, note_guid, card_ord, copy_key);
create index card_sources_import_idx on public.card_sources (import_id);
create trigger card_sources_set_updated_at before update on public.card_sources
  for each row execute function public.set_updated_at();

create table public.card_media (
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- "<sha-256>.<extension>"; the object in the bucket is "<user_id>/<file>".
  file          text not null check (file ~ '^[0-9a-f]{64}\.[a-z0-9]{2,4}$'),
  -- The latest import that needed this file.
  import_id     uuid,
  original_name text not null default '' check (char_length(original_name) <= 500),
  mime_type     text not null check (char_length(mime_type) <= 100),
  file_size     bigint not null check (file_size > 0),
  created_at    timestamptz not null default now(),
  primary key (user_id, file),
  foreign key (import_id, user_id) references public.card_imports (id, user_id) on delete set null (import_id)
);

select public.apply_owner_policies('public.card_imports');
select public.apply_owner_policies('public.card_sources');
select public.apply_owner_policies('public.card_media');

-- ---------------------------------------------------------------------------
-- Functions. All run with the caller's own rights, so RLS applies inside them.
-- ---------------------------------------------------------------------------

create function public.card_content_hash(p_front text, p_back text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_front || chr(31) || p_back, 'UTF8')), 'hex');
$$;

-- Cards already imported from the given Anki notes, with what is needed to
-- preview an update. One JSON value, because the API caps returned rows.
create function public.find_card_sources(p_guids text[])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'guid', s.note_guid, 'ord', s.card_ord, 'card_id', s.card_id, 'content_hash', s.content_hash, 'source_tags', s.source_tags,
           'front', f.front, 'back', f.back, 'deck_id', f.deck_id, 'reps', coalesce(r.reps, 0),
           'edited', public.card_content_hash(f.front, f.back) <> s.content_hash)), '[]'::jsonb)
    from public.card_sources s
    join public.flashcards f on f.id = s.card_id
    left join public.review_states r on r.card_id = s.card_id
   where s.user_id = (select auth.uid()) and s.source = 'anki' and s.copy_key = '' and s.note_guid = any (p_guids);
$$;

-- Saves one batch of new cards with their initial FSRS-6 states. The whole
-- batch is saved or none of it. A card that this import, or an earlier one,
-- already saved is left alone, so sending a batch again is safe.
create function public.import_cards(p_import_id uuid, p_cards jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  run public.card_imports%rowtype;
  c jsonb;
  s jsonb;
  n integer := 0;
  added integer := 0;
  copy text;
begin
  if jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) > 500 then
    raise exception 'A batch holds 1 to 500 cards.' using errcode = '22023';
  end if;
  -- Locking the import makes a second tab wait, then find the cards saved.
  select * into run from public.card_imports where id = p_import_id and user_id = uid for update;
  if not found or run.status <> 'importing' then
    raise exception 'This import is no longer open. Start again from the file.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('card-import:' || uid::text, 0));
  copy := case when run.options ->> 'duplicates' = 'copy' then run.id::text else '' end;

  for c in select value from jsonb_array_elements(p_cards) loop
    n := n + 1;
    if exists (
      select 1 from public.card_sources
       where user_id = uid and source = 'anki' and note_guid = c ->> 'guid' and card_ord = (c ->> 'ord')::integer and copy_key = copy
    ) then
      continue;
    end if;

    s := c -> 'state';
    -- An import can only create new cards: no reviews, no memory, no history.
    if (s ->> 'state')::integer is distinct from 0 or (s ->> 'reps')::integer is distinct from 0 or (s ->> 'lapses')::integer is distinct from 0
       or s ->> 'lastReviewAt' is not null or (s ->> 'stability')::double precision is distinct from 0 or (s ->> 'difficulty')::double precision is distinct from 0
       or s ->> 'cardId' is distinct from c ->> 'id' or c ->> 'algorithm_version' is distinct from 'fsrs-6' then
      raise exception 'Imported cards must start as new FSRS-6 cards.' using errcode = '22023';
    end if;

    -- One millisecond apart, so new cards keep the order they have in Anki.
    insert into public.flashcards (id, deck_id, subject_id, front, back, card_type, tags, created_at)
    values (
      (c ->> 'id')::uuid, (c ->> 'deck_id')::uuid, (c ->> 'subject_id')::uuid, c ->> 'front', c ->> 'back', 'basic',
      array(select jsonb_array_elements_text(c -> 'tags')),
      run.created_at + (c ->> 'position')::integer * interval '1 millisecond');

    insert into public.review_states (card_id, card, due, stability, difficulty, reps, lapses, fsrs_state, last_review, algorithm_version, parameter_set_id)
    values ((c ->> 'id')::uuid, s, (s ->> 'dueAt')::timestamptz, 0, 0, 0, 0, 0, null, 'fsrs-6', c ->> 'parameter_set_id');

    insert into public.card_sources (card_id, import_id, note_guid, note_id, card_ord, template_name, note_type, deck_name, source_tags, content_hash, copy_key, anki_schedule)
    values (
      (c ->> 'id')::uuid, run.id, c ->> 'guid', (c ->> 'note_id')::bigint, (c ->> 'ord')::integer, left(c ->> 'template', 300), left(c ->> 'note_type', 300), left(c ->> 'deck_name', 2000),
      array(select jsonb_array_elements_text(c -> 'source_tags')),
      public.card_content_hash(c ->> 'front', c ->> 'back'), copy, nullif(c -> 'schedule', 'null'::jsonb));
    added := added + 1;
  end loop;

  update public.card_imports set updated_at = now() where id = run.id;
  return jsonb_build_object('added', added, 'existing', n - added);
end;
$$;

-- Replaces the text of cards imported earlier. Schedules and review history
-- aren't touched. A card edited here is skipped unless p_overwrite_edited.
create function public.update_imported_cards(p_import_id uuid, p_cards jsonb, p_overwrite_edited boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c jsonb;
  cur record;
  new_hash text;
  cur_hash text;
  updated integer := 0;
  edited integer := 0;
begin
  if jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) > 500 then
    raise exception 'A batch holds 1 to 500 cards.' using errcode = '22023';
  end if;
  perform 1 from public.card_imports where id = p_import_id and user_id = uid and status = 'importing' for update;
  if not found then
    raise exception 'This import is no longer open. Start again from the file.' using errcode = '22023';
  end if;

  for c in select value from jsonb_array_elements(p_cards) loop
    select f.id, f.front, f.back, s.content_hash into cur
      from public.flashcards f join public.card_sources s on s.card_id = f.id
     where f.id = (c ->> 'card_id')::uuid and f.user_id = uid
       for update of f;
    if not found then
      continue;
    end if;
    new_hash := public.card_content_hash(c ->> 'front', c ->> 'back');
    cur_hash := public.card_content_hash(cur.front, cur.back);
    if cur_hash <> cur.content_hash and cur_hash <> new_hash and not p_overwrite_edited then
      edited := edited + 1;
      continue;
    end if;
    update public.flashcards
       set front = c ->> 'front', back = c ->> 'back',
           tags = case when jsonb_typeof(c -> 'tags') = 'array' then array(select jsonb_array_elements_text(c -> 'tags')) else tags end
     where id = cur.id;
    update public.card_sources
       set content_hash = new_hash, source_tags = array(select jsonb_array_elements_text(c -> 'source_tags'))
     where card_id = cur.id;
    updated := updated + 1;
  end loop;
  return jsonb_build_object('updated', updated, 'edited', edited);
end;
$$;

-- Takes back an unfinished import, a part at a time: call until "more" is
-- false. Only untouched cards go. A card that was reviewed or edited since
-- stays, with its history, and so does its deck.
create function public.undo_card_import(p_import_id uuid, p_limit integer default 1000)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  run public.card_imports%rowtype;
  removed integer;
  kept integer;
begin
  select * into run from public.card_imports where id = p_import_id and user_id = uid for update;
  if not found or run.status = 'complete' then
    raise exception 'Only an unfinished import can be undone.' using errcode = '22023';
  end if;

  with untouched as (
    select f.id
      from public.card_sources s
      join public.flashcards f on f.id = s.card_id
      left join public.review_states r on r.card_id = f.id
     where s.import_id = run.id and s.user_id = uid and coalesce(r.reps, 0) = 0
       and public.card_content_hash(f.front, f.back) = s.content_hash
       and not exists (select 1 from public.review_logs l where l.card_id = f.id)
     limit greatest(1, least(p_limit, 5000))
  )
  delete from public.flashcards f using untouched u where f.id = u.id;
  get diagnostics removed = row_count;
  if removed >= greatest(1, least(p_limit, 5000)) then
    return jsonb_build_object('removed', removed, 'kept', 0, 'more', true);
  end if;

  select count(*) into kept from public.card_sources where import_id = run.id and user_id = uid;
  delete from public.decks d
   where d.id = any (run.deck_ids) and d.user_id = uid
     and not exists (select 1 from public.flashcards f where f.deck_id = d.id);
  update public.card_imports set status = 'undone' where id = run.id;
  return jsonb_build_object('removed', removed, 'kept', kept, 'more', false);
end;
$$;

-- Stored media that no card shows any more. Files of an import that is still
-- running are left out, because their cards may not be saved yet.
create function public.unused_card_media()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with shown as (
    select distinct m[1] as file
      from public.flashcards f
      cross join lateral regexp_matches(f.front || ' ' || f.back, 'media:([0-9a-f]{64}\.[a-z0-9]{2,4})', 'g') as m
     where f.user_id = (select auth.uid())
  )
  select coalesce(jsonb_agg(u.file), '[]'::jsonb)
    from (
      select cm.file
        from public.card_media cm
        left join public.card_imports i on i.id = cm.import_id
       where cm.user_id = (select auth.uid()) and i.status is distinct from 'importing'
         and not exists (select 1 from shown where shown.file = cm.file)
       order by cm.file
       limit 1000
    ) u;
$$;

revoke all on function public.card_content_hash(text, text) from public, anon;
revoke all on function public.find_card_sources(text[]) from public, anon;
revoke all on function public.import_cards(uuid, jsonb) from public, anon;
revoke all on function public.update_imported_cards(uuid, jsonb, boolean) from public, anon;
revoke all on function public.undo_card_import(uuid, integer) from public, anon;
revoke all on function public.unused_card_media() from public, anon;
grant execute on function public.card_content_hash(text, text) to authenticated;
grant execute on function public.find_card_sources(text[]) to authenticated;
grant execute on function public.import_cards(uuid, jsonb) to authenticated;
grant execute on function public.update_imported_cards(uuid, jsonb, boolean) to authenticated;
grant execute on function public.undo_card_import(uuid, integer) to authenticated;
grant execute on function public.unused_card_media() to authenticated;

-- ---------------------------------------------------------------------------
-- Private storage for card media
-- ---------------------------------------------------------------------------
-- Only these types can be stored and they are served with the same type, so a
-- file can't run as a page or script. SVG is left out on purpose.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('card-media', 'card-media', false, 20971520, array[
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/mp4', 'audio/webm',
  'video/mp4', 'video/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "card media bucket: owner can read"
  on storage.objects for select to authenticated
  using (bucket_id = 'card-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "card media bucket: owner can upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'card-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "card media bucket: owner can update"
  on storage.objects for update to authenticated
  using (bucket_id = 'card-media' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'card-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "card media bucket: owner can delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'card-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
