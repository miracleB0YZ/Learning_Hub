-- MY LEARNING HUB · Canvas image nodes
--
-- Lets a canvas board hold pictures. Additive only: no table, column or row
-- is dropped or rewritten. Two check constraints on canvas_nodes are replaced
-- by wider ones (every existing row already satisfies them), and a private
-- storage bucket is added with the same owner-folder policies as documents.
--
-- The image's storage path is kept in the existing canvas_nodes.style column
-- as {"image": "<user_id>/<file>"}, so the app also runs without this
-- migration; only adding images needs it.

begin;

do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_catalog.pg_constraint
     where conrelid = 'public.canvas_nodes'::regclass
       and contype = 'c'
       and (
         -- node_type in ('text', 'note', …, 'group')
         conname = 'canvas_nodes_node_type_check'
         -- (node_type in ('text', 'group')) = (ref_id is null)
         or pg_catalog.pg_get_constraintdef(oid) ilike '%ref_id is null%'
       )
  loop
    execute format('alter table public.canvas_nodes drop constraint %I', c.conname);
  end loop;
end;
$$;

alter table public.canvas_nodes
  add constraint canvas_nodes_node_type_check
    check (node_type in ('text', 'note', 'document', 'page', 'formula', 'vocabulary', 'image', 'group')),
  add constraint canvas_nodes_reference_check
    check ((node_type in ('text', 'image', 'group')) = (ref_id is null)),
  add constraint canvas_nodes_image_check
    check (node_type <> 'image' or coalesce(style ->> 'image', '') <> '');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('canvas-images', 'canvas-images', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "canvas images bucket: owner can read"
  on storage.objects for select to authenticated
  using (bucket_id = 'canvas-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "canvas images bucket: owner can upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'canvas-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "canvas images bucket: owner can update"
  on storage.objects for update to authenticated
  using (bucket_id = 'canvas-images' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'canvas-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "canvas images bucket: owner can delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'canvas-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
