-- Every week's Look of the Week, so a creator's profile can show how many weeks they won.
-- The Monday run (/api/cron/look-of-the-week) records the winner through
-- record_look_of_the_week(), which asks look_of_the_week() itself: the caller names
-- nothing, so no one can record a win the database did not pick. Wins start from the
-- first run after this migration; earlier weeks were never recorded and are not guessed.
-- Purely additive, so the live code runs on it.

create table private.look_of_the_week_wins (
  -- The Monday (UTC) the week was picked on. One winner a week, so a second run in the
  -- same week records nothing.
  week date primary key,
  -- A deleted look takes its win with it.
  outfit_id uuid not null references public.outfits (id) on delete cascade,
  votes integer not null check (votes > 0),
  recorded_at timestamptz not null default now()
);

create index look_of_the_week_wins_outfit on private.look_of_the_week_wins (outfit_id);

revoke all on private.look_of_the_week_wins from public, anon, authenticated;

-- Records this week's pick, if it has one. Returns the winning look, or null in a quiet
-- week or when this week is already recorded.
create function public.record_look_of_the_week() returns uuid
language sql volatile security definer set search_path = '' as $$
  insert into private.look_of_the_week_wins (week, outfit_id, votes)
    select date_trunc('week', now() at time zone 'utc')::date, w.outfit_id, w.votes
    from public.look_of_the_week() w
  on conflict (week) do nothing
  returning outfit_id;
$$;

-- How many weeks a creator won, counting only their looks that are still public, so the
-- owner sees the number everyone else does.
create function public.look_of_the_week_wins_of(creator uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from private.look_of_the_week_wins w
  join public.outfits o on o.id = w.outfit_id
  where o.author_id = creator and not o.is_private;
$$;

revoke execute on function public.record_look_of_the_week(), public.look_of_the_week_wins_of(uuid)
  from public, anon, authenticated;
grant execute on function public.record_look_of_the_week() to service_role;
grant execute on function public.look_of_the_week_wins_of(uuid) to anon, authenticated, service_role;
