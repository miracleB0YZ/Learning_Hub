-- MY LEARNING HUB · Learning workspace schema
--
-- Adds: collections and tags for the library, reading progress (with a
-- cross-device conflict policy), bookmarks, annotations, notes with wiki
-- links, formulas, vocabulary, semantic knowledge relationships, mind-map
-- boards (nodes and edges), and the FSRS-6 review system.
--
-- Every table is owned by one auth user and protected by RLS: the owner can
-- only see and change their own rows. Child tables reference their parent
-- through (id, user_id) composite keys, so a row can never point at another
-- account's data even if a policy were wrong.
--
-- Additive only: no existing table, column or row is dropped or rewritten.

begin;

-- ---------------------------------------------------------------------------
-- Helper: standard owner-only RLS policies for a table with a user_id column
-- ---------------------------------------------------------------------------

create or replace function public.apply_owner_policies(tbl regclass, allow_update boolean default true, allow_delete boolean default true)
returns void
language plpgsql
set search_path = ''
as $$
declare
  t text := tbl::text;
  n text := replace(tbl::text, 'public.', '');
begin
  execute format('alter table %s enable row level security', t);
  execute format('revoke all on %s from anon', t);
  execute format('grant select, insert%s%s on %s to authenticated',
    case when allow_update then ', update' else '' end,
    case when allow_delete then ', delete' else '' end, t);
  execute format('create policy %I on %s for select to authenticated using ((select auth.uid()) = user_id)', n || ': owner can read', t);
  execute format('create policy %I on %s for insert to authenticated with check ((select auth.uid()) = user_id)', n || ': owner can insert', t);
  if allow_update then
    execute format('create policy %I on %s for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', n || ': owner can update', t);
  end if;
  if allow_delete then
    execute format('create policy %I on %s for delete to authenticated using ((select auth.uid()) = user_id)', n || ': owner can delete', t);
  end if;
end;
$$;

revoke all on function public.apply_owner_policies(regclass, boolean, boolean) from public, anon, authenticated;

-- Composite keys so children can reference (id, user_id).
alter table public.documents add constraint documents_id_user_id_key unique (id, user_id);

-- ---------------------------------------------------------------------------
-- Library: tags and collections
-- ---------------------------------------------------------------------------

alter table public.documents
  add column tags text[] not null default '{}'
    check (cardinality(tags) <= 50);

create index documents_tags_idx on public.documents using gin (tags);

create table public.collections (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id)
);
create unique index collections_user_name_key on public.collections (user_id, lower(name));
create trigger collections_set_updated_at before update on public.collections
  for each row execute function public.set_updated_at();

create table public.document_collections (
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  document_id   uuid not null,
  collection_id uuid not null,
  added_at      timestamptz not null default now(),
  primary key (document_id, collection_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete cascade,
  foreign key (collection_id, user_id) references public.collections (id, user_id) on delete cascade
);
create index document_collections_collection_idx on public.document_collections (collection_id);

-- ---------------------------------------------------------------------------
-- Reading progress (one row per document)
-- ---------------------------------------------------------------------------
-- Conflict policy: every save carries the client's timestamp of the reading
-- action. A save only wins if it is newer than what is stored, so a device
-- that was offline or left open on an old page can never overwrite newer
-- progress from another device. See save_reading_progress().

create table public.reading_progress (
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  document_id       uuid not null,
  page              integer not null check (page >= 1),
  page_offset       real not null default 0 check (page_offset >= 0 and page_offset <= 1),
  zoom              real check (zoom > 0 and zoom <= 10),
  fit_mode          text check (fit_mode in ('width', 'page', 'custom')),
  device_id         text check (char_length(device_id) <= 64),
  client_updated_at timestamptz not null,
  updated_at        timestamptz not null default now(),
  primary key (document_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete cascade
);
create index reading_progress_user_recent_idx on public.reading_progress (user_id, client_updated_at desc);

create or replace function public.save_reading_progress(
  p_document_id uuid,
  p_page integer,
  p_page_offset real,
  p_zoom real,
  p_fit_mode text,
  p_device_id text,
  p_client_updated_at timestamptz
)
returns public.reading_progress
language plpgsql
security invoker
set search_path = ''
as $$
declare
  result public.reading_progress;
begin
  -- Reject timestamps from the future (clock skew) beyond a small margin.
  if p_client_updated_at > now() + interval '5 minutes' then
    p_client_updated_at := now();
  end if;

  insert into public.reading_progress as rp
    (document_id, page, page_offset, zoom, fit_mode, device_id, client_updated_at)
  values
    (p_document_id, p_page, greatest(0, least(1, p_page_offset)), p_zoom, p_fit_mode, p_device_id, p_client_updated_at)
  on conflict (document_id) do update
    set page = excluded.page,
        page_offset = excluded.page_offset,
        zoom = excluded.zoom,
        fit_mode = excluded.fit_mode,
        device_id = excluded.device_id,
        client_updated_at = excluded.client_updated_at,
        updated_at = now()
    where rp.client_updated_at < excluded.client_updated_at;

  update public.documents
     set last_accessed_at = greatest(coalesce(last_accessed_at, p_client_updated_at), p_client_updated_at)
   where id = p_document_id;

  -- Always return the stored (winning) row so the caller can tell if a newer
  -- position from another device exists.
  select * into result from public.reading_progress where document_id = p_document_id;
  return result;
end;
$$;

revoke all on function public.save_reading_progress(uuid, integer, real, real, text, text, timestamptz) from public, anon;
grant execute on function public.save_reading_progress(uuid, integer, real, real, text, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Bookmarks and annotations
-- ---------------------------------------------------------------------------

create table public.bookmarks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  document_id uuid not null,
  page        integer not null check (page >= 1),
  title       text not null default '' check (char_length(title) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete cascade
);
create index bookmarks_document_page_idx on public.bookmarks (document_id, page);
create trigger bookmarks_set_updated_at before update on public.bookmarks
  for each row execute function public.set_updated_at();

create type public.annotation_kind as enum ('highlight', 'area', 'page_note');

create table public.annotations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  document_id   uuid not null,
  page          integer not null check (page >= 1),
  kind          public.annotation_kind not null,
  color         text not null default 'yellow' check (color in ('yellow', 'green', 'blue', 'pink')),
  selected_text text check (char_length(selected_text) <= 10000),
  -- { exact, prefix, suffix, start, end } in the page's text content
  text_anchor   jsonb,
  -- [{ x, y, w, h }] as fractions (0..1) of the page box, independent of zoom
  rects         jsonb not null default '[]'::jsonb check (jsonb_typeof(rects) = 'array'),
  note          text not null default '' check (char_length(note) <= 20000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, user_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete cascade,
  check (kind <> 'highlight' or (selected_text is not null and text_anchor is not null)),
  check (kind <> 'area' or jsonb_array_length(rects) > 0)
);
create index annotations_document_page_idx on public.annotations (document_id, page);
create trigger annotations_set_updated_at before update on public.annotations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Notes, wiki links, formulas, vocabulary
-- ---------------------------------------------------------------------------

create table public.notes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id    uuid,
  title         text not null check (char_length(btrim(title)) between 1 and 200),
  content       text not null default '' check (char_length(content) <= 500000),
  format        text not null default 'markdown' check (format in ('markdown')),
  tags          text[] not null default '{}' check (cardinality(tags) <= 50),
  is_bookmarked boolean not null default false,
  -- Optional source: a document, a page, or a highlight in it. `page` is
  -- only meaningful while document_id is set (it is ignored otherwise).
  document_id   uuid,
  page          integer check (page >= 1),
  annotation_id uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete set null (document_id),
  foreign key (annotation_id, user_id) references public.annotations (id, user_id) on delete set null (annotation_id)
);
-- Titles are unique per owner so [[Title]] links are never ambiguous.
create unique index notes_user_title_key on public.notes (user_id, lower(title));
create index notes_user_updated_idx on public.notes (user_id, updated_at desc);
create index notes_document_idx on public.notes (document_id, page);
create index notes_tags_idx on public.notes using gin (tags);
create trigger notes_set_updated_at before update on public.notes
  for each row execute function public.set_updated_at();

-- One row per [[link]] in a note. target_note_id is the stable identity of
-- the link; target_title keeps what was typed so a missing note can be
-- reported as a broken link and created later.
create table public.note_links (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_note_id uuid not null,
  target_note_id uuid,
  target_title   text not null check (char_length(target_title) between 1 and 200),
  created_at     timestamptz not null default now(),
  foreign key (source_note_id, user_id) references public.notes (id, user_id) on delete cascade,
  foreign key (target_note_id, user_id) references public.notes (id, user_id) on delete set null (target_note_id)
);
create index note_links_source_idx on public.note_links (source_note_id);
create index note_links_target_idx on public.note_links (target_note_id);

create table public.formulas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id  uuid,
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  latex       text not null check (char_length(latex) between 1 and 5000),
  description text not null default '' check (char_length(description) <= 10000),
  document_id uuid,
  page        integer check (page >= 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete set null (document_id)
);
create index formulas_user_idx on public.formulas (user_id, updated_at desc);
create trigger formulas_set_updated_at before update on public.formulas
  for each row execute function public.set_updated_at();

create table public.vocabulary (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id    uuid,
  term          text not null check (char_length(btrim(term)) between 1 and 200),
  reading       text not null default '' check (char_length(reading) <= 200),
  meaning       text not null default '' check (char_length(meaning) <= 2000),
  example       text not null default '' check (char_length(example) <= 5000),
  language_code text check (language_code ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  document_id   uuid,
  page          integer check (page >= 1),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete set null (document_id)
);
create index vocabulary_user_idx on public.vocabulary (user_id, updated_at desc);
create trigger vocabulary_set_updated_at before update on public.vocabulary
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Semantic knowledge relationships (explicit, user-created)
-- ---------------------------------------------------------------------------

create table public.knowledge_relationships (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_type   text not null check (source_type in ('note', 'document', 'formula', 'vocabulary', 'flashcard', 'subject')),
  source_id     uuid not null,
  target_type   text not null check (target_type in ('note', 'document', 'formula', 'vocabulary', 'flashcard', 'subject')),
  target_id     uuid not null,
  relation_type text not null check (relation_type in
    ('related_to', 'explains', 'derived_from', 'example_of', 'prerequisite_for', 'part_of', 'references', 'custom')),
  custom_label  text check (char_length(custom_label) <= 80),
  created_at    timestamptz not null default now(),
  check (relation_type <> 'custom' or custom_label is not null),
  check (not (source_type = target_type and source_id = target_id))
);
create unique index knowledge_relationships_unique_key
  on public.knowledge_relationships (user_id, source_type, source_id, target_type, target_id, relation_type, coalesce(custom_label, ''));
create index knowledge_relationships_source_idx on public.knowledge_relationships (source_type, source_id);
create index knowledge_relationships_target_idx on public.knowledge_relationships (target_type, target_id);

-- Remove relationships that point at a record when it is deleted, so the
-- graph never shows dangling references.
create or replace function public.delete_entity_relationships()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.knowledge_relationships
   where user_id = old.user_id
     and ((source_type = tg_argv[0] and source_id = old.id) or (target_type = tg_argv[0] and target_id = old.id));
  return old;
end;
$$;
revoke all on function public.delete_entity_relationships() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Mind map boards (visual only: edges here are NOT semantic relationships)
-- ---------------------------------------------------------------------------

create table public.boards (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 2000),
  subject_id  uuid,
  viewport    jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id)
);
create index boards_user_updated_idx on public.boards (user_id, updated_at desc);
create trigger boards_set_updated_at before update on public.boards
  for each row execute function public.set_updated_at();

create table public.canvas_nodes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  board_id   uuid not null,
  node_type  text not null check (node_type in ('text', 'note', 'document', 'page', 'formula', 'vocabulary', 'group')),
  ref_type   text check (ref_type in ('note', 'document', 'formula', 'vocabulary')),
  ref_id     uuid,
  ref_page   integer check (ref_page >= 1),
  text       text not null default '' check (char_length(text) <= 20000),
  x          double precision not null default 0,
  y          double precision not null default 0,
  width      double precision check (width > 0 and width <= 10000),
  height     double precision check (height > 0 and height <= 10000),
  color      text check (color in ('default', 'blue', 'green', 'yellow', 'pink', 'purple', 'gray')),
  parent_id  uuid,
  style      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (id, board_id),
  foreign key (board_id, user_id) references public.boards (id, user_id) on delete cascade,
  foreign key (parent_id, board_id) references public.canvas_nodes (id, board_id) on delete set null (parent_id),
  check ((node_type in ('text', 'group')) = (ref_id is null)),
  check (node_type <> 'page' or ref_page is not null)
);
create index canvas_nodes_board_idx on public.canvas_nodes (board_id);
create index canvas_nodes_ref_idx on public.canvas_nodes (ref_type, ref_id);
create trigger canvas_nodes_set_updated_at before update on public.canvas_nodes
  for each row execute function public.set_updated_at();

create type public.edge_direction as enum ('forward', 'backward', 'both', 'none');

create table public.canvas_edges (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  board_id       uuid not null,
  source_node_id uuid not null,
  target_node_id uuid not null,
  label          text not null default '' check (char_length(label) <= 200),
  direction      public.edge_direction not null default 'forward',
  style          jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  foreign key (board_id, user_id) references public.boards (id, user_id) on delete cascade,
  foreign key (source_node_id, board_id) references public.canvas_nodes (id, board_id) on delete cascade,
  foreign key (target_node_id, board_id) references public.canvas_nodes (id, board_id) on delete cascade
);
create index canvas_edges_board_idx on public.canvas_edges (board_id);

-- ---------------------------------------------------------------------------
-- Review system (FSRS-6)
-- ---------------------------------------------------------------------------

create table public.decks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  subject_id  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id)
);
create unique index decks_user_name_key on public.decks (user_id, lower(name));
create trigger decks_set_updated_at before update on public.decks
  for each row execute function public.set_updated_at();

create table public.flashcards (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  deck_id            uuid not null,
  subject_id         uuid,
  source_document_id uuid,
  source_page        integer check (source_page >= 1),
  note_id            uuid,
  front              text not null check (char_length(btrim(front)) between 1 and 20000),
  back               text not null check (char_length(back) <= 20000),
  card_type          text not null default 'basic' check (card_type in ('basic', 'vocabulary', 'formula')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, user_id),
  foreign key (deck_id, user_id) references public.decks (id, user_id) on delete cascade,
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id),
  foreign key (source_document_id, user_id) references public.documents (id, user_id) on delete set null (source_document_id),
  foreign key (note_id, user_id) references public.notes (id, user_id) on delete set null (note_id)
);
create index flashcards_deck_idx on public.flashcards (deck_id);
create trigger flashcards_set_updated_at before update on public.flashcards
  for each row execute function public.set_updated_at();

-- Current scheduling state, one row per card. `card` is the ts-fsrs Card
-- object as JSON; the scalar columns mirror it for querying.
create table public.review_states (
  card_id           uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card              jsonb not null,
  due               timestamptz not null,
  stability         double precision not null,
  difficulty        double precision not null,
  reps              integer not null default 0 check (reps >= 0),
  lapses            integer not null default 0 check (lapses >= 0),
  fsrs_state        smallint not null check (fsrs_state between 0 and 3),
  last_review       timestamptz,
  algorithm_version text not null default 'fsrs-6',
  parameter_set_id  text not null,
  updated_at        timestamptz not null default now(),
  foreign key (card_id, user_id) references public.flashcards (id, user_id) on delete cascade
);
create index review_states_due_idx on public.review_states (user_id, due);

-- Immutable history of every review. Card deletion keeps the history
-- (card_id becomes null) so statistics stay truthful.
create table public.review_logs (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_id           uuid references public.flashcards (id) on delete set null,
  rating            smallint not null check (rating between 1 and 4),
  reviewed_at       timestamptz not null,
  previous_state    jsonb not null,
  resulting_state   jsonb not null,
  scheduled_days    double precision not null,
  elapsed_days      double precision not null,
  elapsed_ms        bigint not null check (elapsed_ms >= 0),
  algorithm_version text not null,
  parameter_set_id  text not null,
  created_at        timestamptz not null default now()
);
create index review_logs_user_reviewed_idx on public.review_logs (user_id, reviewed_at desc);
create index review_logs_card_idx on public.review_logs (card_id, reviewed_at);

-- Records one review atomically: appends the log and moves the card state,
-- but only if the card was not reviewed elsewhere in the meantime
-- (p_expected_reps must match the stored reps). Returns false on conflict.
create or replace function public.record_review(
  p_card_id uuid,
  p_rating smallint,
  p_reviewed_at timestamptz,
  p_expected_reps integer,
  p_previous_state jsonb,
  p_next_card jsonb,
  p_due timestamptz,
  p_stability double precision,
  p_difficulty double precision,
  p_reps integer,
  p_lapses integer,
  p_fsrs_state smallint,
  p_scheduled_days double precision,
  p_elapsed_days double precision,
  p_elapsed_ms bigint,
  p_algorithm_version text,
  p_parameter_set_id text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_reps integer;
begin
  select reps into current_reps from public.review_states where card_id = p_card_id for update;

  if found and current_reps <> p_expected_reps then
    return false;
  end if;
  if not found and p_expected_reps <> 0 then
    return false;
  end if;

  insert into public.review_logs
    (card_id, rating, reviewed_at, previous_state, resulting_state, scheduled_days, elapsed_days, elapsed_ms, algorithm_version, parameter_set_id)
  values
    (p_card_id, p_rating, p_reviewed_at, p_previous_state, p_next_card, p_scheduled_days, p_elapsed_days, p_elapsed_ms, p_algorithm_version, p_parameter_set_id);

  insert into public.review_states as rs
    (card_id, card, due, stability, difficulty, reps, lapses, fsrs_state, last_review, algorithm_version, parameter_set_id, updated_at)
  values
    (p_card_id, p_next_card, p_due, p_stability, p_difficulty, p_reps, p_lapses, p_fsrs_state, p_reviewed_at, p_algorithm_version, p_parameter_set_id, now())
  on conflict (card_id) do update
    set card = excluded.card, due = excluded.due, stability = excluded.stability, difficulty = excluded.difficulty,
        reps = excluded.reps, lapses = excluded.lapses, fsrs_state = excluded.fsrs_state, last_review = excluded.last_review,
        algorithm_version = excluded.algorithm_version, parameter_set_id = excluded.parameter_set_id, updated_at = now();

  return true;
end;
$$;

revoke all on function public.record_review(uuid, smallint, timestamptz, integer, jsonb, jsonb, timestamptz, double precision, double precision, integer, integer, smallint, double precision, double precision, bigint, text, text) from public, anon;
grant execute on function public.record_review(uuid, smallint, timestamptz, integer, jsonb, jsonb, timestamptz, double precision, double precision, integer, integer, smallint, double precision, double precision, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS for every new table
-- ---------------------------------------------------------------------------

select public.apply_owner_policies('public.collections');
select public.apply_owner_policies('public.document_collections', false, true);
select public.apply_owner_policies('public.reading_progress');
select public.apply_owner_policies('public.bookmarks');
select public.apply_owner_policies('public.annotations');
select public.apply_owner_policies('public.notes');
select public.apply_owner_policies('public.note_links');
select public.apply_owner_policies('public.formulas');
select public.apply_owner_policies('public.vocabulary');
select public.apply_owner_policies('public.knowledge_relationships', false, true);
select public.apply_owner_policies('public.boards');
select public.apply_owner_policies('public.canvas_nodes');
select public.apply_owner_policies('public.canvas_edges');
select public.apply_owner_policies('public.decks');
select public.apply_owner_policies('public.flashcards');
-- review_states change only through record_review(); history is append-only.
select public.apply_owner_policies('public.review_states', true, false);
select public.apply_owner_policies('public.review_logs', false, false);

-- Relationship cleanup triggers.
create trigger notes_delete_relationships after delete on public.notes
  for each row execute function public.delete_entity_relationships('note');
create trigger documents_delete_relationships after delete on public.documents
  for each row execute function public.delete_entity_relationships('document');
create trigger formulas_delete_relationships after delete on public.formulas
  for each row execute function public.delete_entity_relationships('formula');
create trigger vocabulary_delete_relationships after delete on public.vocabulary
  for each row execute function public.delete_entity_relationships('vocabulary');
create trigger flashcards_delete_relationships after delete on public.flashcards
  for each row execute function public.delete_entity_relationships('flashcard');
create trigger subjects_delete_relationships after delete on public.subjects
  for each row execute function public.delete_entity_relationships('subject');

commit;
