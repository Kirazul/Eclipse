-- A saved set holds one picture from the game: the newest. The overlay takes a picture of
-- every loadout by itself, and again when its player shares it on another background, so
-- the six a set could hold filled with near copies of one figure, and the seventh was
-- refused (set-full) even though it was the one the player had just chosen.
--
-- Now a picture that arrives replaces the set's picture. What it replaces goes where a
-- changed look's pictures go, private.game_shot_orphans, whose files the owner's next visit
-- or the daily sweep removes. A set that already has a picture is never full: only pictures
-- still on their way are counted, and the account's budget does not count the one about to
-- be replaced. Sets holding several keep their newest.
--
-- The live code runs on this unchanged: it reads a set's gallery as a list, which now has
-- at most one path, and a game is answered with the same words ("ok 1" for every picture).

-- As in the small_thumbnails migration, without the six-a-set stop for pictures already there.
create or replace function public.game_shot_begin(p_token_hash text, p_name text, p_ext text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  target uuid;
  coming integer;
  waiting bigint;
  arriving bigint;
  stored bigint;
  issued text;
begin
  if p_ext is null or p_ext not in ('avif', 'webp') then raise exception 'unknown picture type'; end if;

  select l.user_id into v_owner from public.game_links l where l.token_hash = p_token_hash;
  if v_owner is null then return jsonb_build_object('status', 'unlinked'); end if;

  -- One picture every few seconds a game: a picture is a few hundred kilobytes.
  update public.game_links set last_shot_at = now()
  where token_hash = p_token_hash
    and (last_shot_at is null or last_shot_at <= now() - interval '5 seconds');
  if not found then return jsonb_build_object('status', 'busy'); end if;

  -- A ticket that ran out may have stored a file nobody filed.
  with gone as (
    delete from private.game_shot_tickets t
    where t.user_id = v_owner and t.expires_at <= now()
    returning t.path
  )
  insert into private.game_shot_orphans (path, user_id)
  select gone.path, v_owner from gone
  on conflict (path) do nothing;

  select s.id into target
  from public.game_sets s
  where s.user_id = v_owner and lower(s.name) = lower(p_name) and s.code is not null;
  if target is null then return jsonb_build_object('status', 'missing'); end if;

  -- Only one of them will be kept, so six on their way to one set is a game gone wrong.
  select count(*) into coming from private.game_shot_tickets t where t.set_id = target;
  if coming >= 6 then return jsonb_build_object('status', 'set-full'); end if;

  -- This set's own picture is about to be replaced, so it is not one more waiting.
  select coalesce(sum(cardinality(s.gallery)), 0) into waiting
  from public.game_sets s where s.user_id = v_owner and s.id <> target;
  select count(*) into arriving from private.game_shot_tickets t where t.user_id = v_owner;
  if waiting + arriving >= 60 then return jsonb_build_object('status', 'account-full'); end if;

  select count(*) into stored from storage.objects o
  where o.bucket_id = 'showcase' and o.name like v_owner::text || '/%';
  if stored + 3 * arriving + 3 > 450 then return jsonb_build_object('status', 'account-full'); end if;

  issued := v_owner::text || '/' || gen_random_uuid()::text || '.' || p_ext;
  insert into private.game_shot_tickets (path, user_id, set_id, expires_at)
  values (issued, v_owner, target, now() + interval '2 minutes');
  return jsonb_build_object('status', 'ok', 'path', issued);
end;
$$;

-- As in the game_set_shots migration, but the picture takes the place of the set's others.
create or replace function public.game_shot_attach(p_token_hash text, p_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  target uuid;
  replaced text[];
begin
  select l.user_id into v_owner from public.game_links l where l.token_hash = p_token_hash;
  if v_owner is null then return jsonb_build_object('status', 'unlinked'); end if;

  delete from private.game_shot_tickets t
  where t.path = p_path and t.user_id = v_owner
  returning t.set_id into target;
  if target is null then return jsonb_build_object('status', 'missing'); end if;

  select s.gallery into replaced
  from public.game_sets s
  where s.id = target and s.code is not null
  for update;
  if not found then
    insert into private.game_shot_orphans (path, user_id) values (p_path, v_owner)
    on conflict (path) do nothing;
    return jsonb_build_object('status', 'missing');
  end if;

  update public.game_sets s set gallery = array[p_path] where s.id = target;
  insert into private.game_shot_orphans (path, user_id)
  select old.path, v_owner from unnest(replaced) as old(path)
  on conflict (path) do nothing;
  return jsonb_build_object('status', 'ok', 'count', 1);
end;
$$;

-- Sets already holding several keep the newest, which is the last one filed.
with crowded as (
  select s.id, s.user_id, s.gallery
  from public.game_sets s
  where cardinality(s.gallery) > 1
  for update
),
moved as (
  insert into private.game_shot_orphans (path, user_id)
  select old.path, c.user_id
  from crowded c, unnest(c.gallery[1:cardinality(c.gallery) - 1]) as old(path)
  on conflict (path) do nothing
)
update public.game_sets s
set gallery = array[c.gallery[cardinality(c.gallery)]]
from crowded c
where s.id = c.id;
