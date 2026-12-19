-- MY LEARNING HUB · Sticky notes in the Study Reader
--
-- A sticky note is an ordinary note (text, links, search, backlinks) plus an
-- annotation of kind 'sticky_note' that holds its place on the PDF page. The
-- two are joined by the existing notes.annotation_id.
--
-- Additive only: no table, column or row is dropped or rewritten. One check
-- constraint on annotations is replaced by a wider one that every existing
-- row already satisfies. The app also runs without this migration; only the
-- sticky note tool needs it.

begin;

-- A value added here can't be used until this transaction commits, so the
-- rules below compare kind as text.
alter type public.annotation_kind add value if not exists 'sticky_note';

alter table public.annotations
  add column collapsed boolean not null default false,
  -- The title the note was given automatically. While notes.title still equals
  -- it, the sticky note counts as untitled.
  add column auto_title text check (char_length(auto_title) between 1 and 200);

alter table public.annotations drop constraint annotations_color_check;
alter table public.annotations
  add constraint annotations_color_check
    check (color in ('yellow', 'green', 'blue', 'pink') or (color = 'purple' and kind::text = 'sticky_note')),
  -- Exactly one rectangle, as fractions of the page, that lies on the page.
  add constraint annotations_sticky_note_check
    check (
      case when kind::text = 'sticky_note' then
        coalesce(
          auto_title is not null
          and jsonb_array_length(rects) = 1
          and (rects -> 0 ->> 'x')::double precision >= 0
          and (rects -> 0 ->> 'y')::double precision >= 0
          and (rects -> 0 ->> 'w')::double precision > 0
          and (rects -> 0 ->> 'h')::double precision > 0
          and (rects -> 0 ->> 'x')::double precision + (rects -> 0 ->> 'w')::double precision <= 1.0001
          and (rects -> 0 ->> 'y')::double precision + (rects -> 0 ->> 'h')::double precision <= 1.0001,
          false)
      else true end
    );

create index notes_annotation_idx on public.notes (annotation_id) where annotation_id is not null;

-- Creates the annotation and its note together, or neither. The ids come from
-- the client, so repeating a request whose answer was lost changes nothing.
-- If the note still exists but was taken off the page, it is put back as it is.
create or replace function public.create_sticky_note(
  p_id uuid,
  p_note_id uuid,
  p_document_id uuid,
  p_page integer,
  p_color text,
  p_rect jsonb,
  p_collapsed boolean,
  p_title text,
  p_content text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  base text;
  auto text;
  n integer := 1;
begin
  if exists (select 1 from public.annotations where id = p_id) then
    return;
  end if;

  -- Titles can't contain [ ] or |, because they are used for links.
  select left(btrim(regexp_replace(translate(title, '[]|', '   '), '\s+', ' ', 'g')), 150)
    into base from public.documents where id = p_document_id;
  if base is null then
    raise exception 'This document no longer exists.' using errcode = '23503';
  end if;
  base := btrim(base || ' p. ' || p_page || ' sticky note');
  auto := base;
  while exists (select 1 from public.notes where user_id = (select auth.uid()) and lower(title) = lower(auto)) loop
    n := n + 1;
    auto := base || ' ' || n;
  end loop;

  insert into public.annotations (id, document_id, page, kind, color, rects, collapsed, auto_title)
  values (p_id, p_document_id, p_page, 'sticky_note', p_color, jsonb_build_array(p_rect), p_collapsed, auto);

  update public.notes set annotation_id = p_id, document_id = p_document_id, page = p_page where id = p_note_id;
  if not found then
    insert into public.notes (id, title, content, document_id, page, annotation_id)
    values (p_note_id, coalesce(nullif(btrim(p_title), ''), auto), p_content, p_document_id, p_page, p_id);
  end if;
end;
$$;

revoke all on function public.create_sticky_note(uuid, uuid, uuid, integer, text, jsonb, boolean, text, text) from public, anon;
grant execute on function public.create_sticky_note(uuid, uuid, uuid, integer, text, jsonb, boolean, text, text) to authenticated;

-- Deleting the note, from the Reader or from My Notes, takes it off the page.
create or replace function public.delete_sticky_placement()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.annotations
   where id = old.annotation_id
     and user_id = old.user_id
     and kind::text = 'sticky_note'
     and not exists (select 1 from public.notes where annotation_id = old.annotation_id);
  return old;
end;
$$;
revoke all on function public.delete_sticky_placement() from public, anon, authenticated;

create trigger notes_delete_sticky_placement after delete on public.notes
  for each row when (old.annotation_id is not null) execute function public.delete_sticky_placement();

commit;
