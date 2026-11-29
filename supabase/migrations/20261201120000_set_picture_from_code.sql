-- A loadout code can carry its picture (ECA1:<look>~P1:<picture>, src/lib/codec/picture.ts).
-- A look made public from such a code is published with that picture, which needs nothing
-- new: a signed-in account already stores pictures in its own folder and names them on the
-- look it inserts. A loadout kept PRIVATE has nowhere to put it: a set's pictures were only
-- ever filed by its game, through a device token (game_shot_attach).
--
-- This lets a signed-in account make a picture it uploaded the picture of one of its own
-- sets, exactly as one its game sent would be: the set's only picture, taken by the look if
-- the set is published, and gone with the set's code like any other.
--
-- The live code never calls it. The code that does treats its absence as a refusal: the
-- loadout is still added, and its picture is simply not kept.

create function public.game_set_picture(p_set uuid, p_path text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  replaced text[];
  waiting bigint;
begin
  if me is null then raise exception 'sign in first'; end if;

  -- A stored file in the caller's own folder, as compress.ts names them, that nothing shows yet.
  if p_path is null or p_path !~ ('^' || me::text || '/[0-9a-f-]{36}\.(avif|webp)$') then return false; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'showcase' and o.name = p_path) then
    return false;
  end if;
  if exists (select 1 from public.outfits f where p_path = any(f.gallery))
    or exists (select 1 from public.game_sets s where p_path = any(s.gallery)) then
    return false;
  end if;

  select s.gallery into replaced
  from public.game_sets s
  where s.id = p_set and s.user_id = me and s.code is not null
  for update;
  if not found then return false; end if;

  -- The budget a game's own pictures keep to (game_shot_begin): sixty waiting on an
  -- account's sets, not counting the one this replaces.
  select coalesce(sum(cardinality(s.gallery)), 0) into waiting
  from public.game_sets s where s.user_id = me and s.id <> p_set;
  if waiting >= 60 then return false; end if;

  update public.game_sets s set gallery = array[p_path] where s.id = p_set;
  insert into private.game_shot_orphans (path, user_id)
  select old.path, me from unnest(replaced) as old(path)
  on conflict (path) do nothing;
  return true;
end;
$$;

revoke execute on function public.game_set_picture(uuid, text) from public, anon;
grant execute on function public.game_set_picture(uuid, text) to authenticated;
