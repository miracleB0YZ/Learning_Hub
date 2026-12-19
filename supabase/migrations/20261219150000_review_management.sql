-- MY LEARNING HUB · Review management
--
-- 1. review_logs.duration_ms: how long an answer took, for time estimates.
--    Existing rows keep null ("not measured"); no history is rewritten.
-- 2. record_review() gains a review id (safe retries after a lost connection),
--    the answer time, and checks on the values it is given. The old call with
--    17 arguments keeps working, so this can be applied before the new app
--    version is deployed. Apply it first: the new version needs it.
-- 3. study_sessions: unfinished sessions (to resume on any device) and
--    practice activity. Practice never touches review_states or review_logs.
--
-- No existing record is changed or removed. Every table keeps owner-only RLS.

begin;

alter table public.review_logs
  add column duration_ms integer check (duration_ms between 0 and 3600000);

-- A new signature would otherwise be a second overload, which makes calls
-- from the current app ambiguous.
drop function public.record_review(uuid, smallint, timestamptz, integer, jsonb, jsonb, timestamptz, double precision, double precision, integer, integer, smallint, double precision, double precision, bigint, text, text);

-- Records one review atomically: appends the log and moves the card state.
-- Returns true when the review is stored (including when the same review id
-- was already stored by an earlier attempt) and false, changing nothing,
-- when the card has been reviewed elsewhere since it was loaded.
create function public.record_review(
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
  p_parameter_set_id text,
  p_review_id uuid default null,
  p_duration_ms integer default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  cur public.review_states%rowtype;
  has_state boolean;
begin
  -- Locking the card serialises simultaneous answers from several devices,
  -- also for a card that has no review_states row yet.
  perform 1 from public.flashcards where id = p_card_id for update;
  if not found then
    raise exception 'This card no longer exists.' using errcode = '23503';
  end if;

  if p_review_id is not null
     and exists (select 1 from public.review_logs where id = p_review_id and card_id = p_card_id) then
    return true;
  end if;

  select * into cur from public.review_states where card_id = p_card_id for update;
  has_state := found;
  if has_state and (cur.reps <> p_expected_reps or cur.card <> p_previous_state) then
    return false;
  end if;
  if not has_state and p_expected_reps <> 0 then
    return false;
  end if;

  if p_algorithm_version <> 'fsrs-6' then
    raise exception 'Reviews must be scheduled with FSRS-6.' using errcode = '22023';
  end if;
  if p_reviewed_at > now() + interval '5 minutes' then
    raise exception 'This device''s clock is ahead. Correct its date and time, then try again.' using errcode = '22023';
  end if;
  if has_state and p_reviewed_at < cur.last_review then
    raise exception 'This review is older than the card''s last review.' using errcode = '22023';
  end if;
  if p_reps <> p_expected_reps + 1
     or p_lapses - (case when has_state then cur.lapses else 0 end) not in (0, 1)
     or p_fsrs_state not between 1 and 3
     or p_due <= p_reviewed_at
     or (p_next_card ->> 'dueAt')::timestamptz is distinct from p_due
     or (p_next_card ->> 'lastReviewAt')::timestamptz is distinct from p_reviewed_at
     or (p_next_card ->> 'stability')::double precision is distinct from p_stability
     or (p_next_card ->> 'difficulty')::double precision is distinct from p_difficulty
     or (p_next_card ->> 'reps')::integer is distinct from p_reps
     or (p_next_card ->> 'lapses')::integer is distinct from p_lapses
     or (p_next_card ->> 'state')::smallint is distinct from p_fsrs_state then
    raise exception 'The new schedule is not consistent with this review.' using errcode = '22023';
  end if;

  insert into public.review_logs
    (id, card_id, rating, reviewed_at, previous_state, resulting_state, scheduled_days, elapsed_days, elapsed_ms, algorithm_version, parameter_set_id, duration_ms)
  values
    (coalesce(p_review_id, gen_random_uuid()), p_card_id, p_rating, p_reviewed_at, p_previous_state, p_next_card, p_scheduled_days, p_elapsed_days, p_elapsed_ms, p_algorithm_version, p_parameter_set_id, p_duration_ms);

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

revoke all on function public.record_review(uuid, smallint, timestamptz, integer, jsonb, jsonb, timestamptz, double precision, double precision, integer, integer, smallint, double precision, double precision, bigint, text, text, uuid, integer) from public, anon;
grant execute on function public.record_review(uuid, smallint, timestamptz, integer, jsonb, jsonb, timestamptz, double precision, double precision, integer, integer, smallint, double precision, double precision, bigint, text, text, uuid, integer) to authenticated;

-- One row per study session. `card_ids` is the list chosen at the start,
-- `done_ids` the cards finished so far. In practice mode this row is the only
-- record made, which is why practice can't influence FSRS or retention.
create table public.study_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mode       text not null check (mode in ('review', 'early', 'practice')),
  title      text not null check (char_length(title) between 1 and 200),
  config     jsonb not null default '{}'::jsonb,
  card_ids   uuid[] not null check (cardinality(card_ids) between 1 and 500),
  done_ids   uuid[] not null default '{}',
  active_ms  bigint not null default 0 check (active_ms >= 0),
  status     text not null default 'open' check (status in ('open', 'finished', 'ended')),
  -- Calendar day in the owner's time zone; a session is resumable that day.
  study_day  date not null,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index study_sessions_user_day_idx on public.study_sessions (user_id, study_day desc);
create trigger study_sessions_set_updated_at before update on public.study_sessions
  for each row execute function public.set_updated_at();
select public.apply_owner_policies('public.study_sessions');

commit;
