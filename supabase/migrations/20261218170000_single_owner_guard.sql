-- MY LEARNING HUB · Single-owner guard
--
-- This hub has exactly one owner. Public sign-ups are disabled in the
-- Supabase dashboard; this trigger is a database-level backstop so that no
-- second account can ever be created, even if sign-ups, anonymous sign-ins or
-- an invite are enabled by mistake.
--
-- Apply AFTER the owner account exists. It changes no existing records.
-- To deliberately replace the owner later, drop the trigger first.

begin;

create or replace function public.enforce_single_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'MY LEARNING HUB has a single owner. New accounts are disabled.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Only the trigger may run this function.
revoke all on function public.enforce_single_owner() from public, anon, authenticated;

drop trigger if exists enforce_single_owner on auth.users;
create trigger enforce_single_owner
  before insert on auth.users
  for each row execute function public.enforce_single_owner();

commit;
