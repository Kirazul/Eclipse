-- What 20261223090000_database_keeps_its_own_rules left over. Additive for the live code: it
-- writes nothing these refuse, calls the replaced functions as before, and ignores the new
-- key in gallery_filter_values.

-- 1. Names --------------------------------------------------------------------------------

-- Characters that take no room, or pass for a plain space: a name with one looks exactly
-- like the name without it. The site's own form takes none of them (displayNameSchema).
create function private.without_invisible(name text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(
    name,
    '[\u00a0\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\U000e0000-\U000e0fff]',
    '', 'g'
  );
$$;

alter table public.profiles add constraint profiles_display_name_visible
  check (display_name = private.without_invisible(display_name));

-- As it was, with those characters taken out of a Discord name instead of the name refused.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  discord_name text := case
    when new.raw_app_meta_data ->> 'provider' = 'discord'
      then btrim(private.without_invisible(new.raw_user_meta_data ->> 'full_name'))
  end;
begin
  insert into public.profiles (id, display_name) values (new.id, discord_name);
  return new;
exception
  when check_violation or unique_violation then
    insert into public.profiles (id, display_name) values (new.id, null);
    return new;
end;
$$;

-- 2. Pictures -----------------------------------------------------------------------------

-- Deleting a look deletes its files, so a file two looks show would vanish from the other.
-- The site stores a new file for every look.
create function private.own_pictures() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(new.gallery) = 0 or (tg_op = 'UPDATE' and new.gallery = old.gallery) then
    return new;
  end if;
  if exists (
    select 1 from public.outfits o
    where o.author_id = new.author_id and o.id <> new.id and o.gallery && new.gallery
  ) then
    raise exception 'another look already shows that picture' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function private.own_pictures() from public, anon, authenticated;

create trigger own_pictures before insert or update of gallery on public.outfits
  for each row execute function private.own_pictures();

-- As they were, but one at a time for an account: sixty pictures waiting and 450 files hold
-- for requests that arrive together. The lock is the one a sync takes, and first, as it does.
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

  -- One of an account's games at a time, or two that begin together both count the room as free.
  perform private.game_lock(v_owner);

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

create or replace function public.game_set_picture(p_set uuid, p_path text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  replaced text[];
  waiting bigint;
begin
  if me is null then raise exception 'sign in first'; end if;
  perform private.game_lock(me);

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

-- 3. The Gallery's filters ----------------------------------------------------------------

-- With the categories some public look has, so that filter offers no empty page either.
create or replace function public.gallery_filter_values() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'classes', coalesce(jsonb_agg(distinct o.class_name order by o.class_name) filter (where o.class_name is not null), '[]'),
    'armor', coalesce(jsonb_agg(distinct o.armor order by o.armor) filter (where o.armor is not null), '[]'),
    'races', coalesce(jsonb_agg(distinct o.race order by o.race) filter (where o.race is not null), '[]'),
    'sexes', coalesce(jsonb_agg(distinct o.sex order by o.sex) filter (where o.sex is not null), '[]'),
    'categories', coalesce((
      select jsonb_agg(distinct c.category order by c.category)
      from public.outfits f, unnest(f.categories) as c(category)
      where not f.is_private
    ), '[]')
  )
  from public.outfits o
  where not o.is_private;
$$;

-- 4. The Look of the Week role ------------------------------------------------------------

-- Who still has to give a role back. Handing it on writes the last holder here, and Discord
-- confirming the removal takes them off, so a week Discord fails is made up for the next.
create table private.discord_role_leaving (
  role text not null,
  discord_id text not null check (discord_id ~ '^[0-9]{17,20}$'),
  primary key (role, discord_id)
);
alter table private.discord_role_leaving enable row level security;
revoke all on private.discord_role_leaving from public, anon, authenticated;

create or replace function public.swap_discord_role_holder(which text, holder text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  previous text;
begin
  select h.discord_id into previous from private.discord_role_holders h where h.role = which for update;
  if holder is null then
    delete from private.discord_role_holders h where h.role = which;
  else
    insert into private.discord_role_holders (role, discord_id) values (which, holder)
      on conflict (role) do update set discord_id = excluded.discord_id;
    -- Winning it again before it was taken back: nothing left to take.
    delete from private.discord_role_leaving l where l.role = which and l.discord_id = holder;
  end if;
  if previous is distinct from holder and previous is not null then
    insert into private.discord_role_leaving (role, discord_id) values (which, previous) on conflict do nothing;
  end if;
  return previous;
end;
$$;

create function public.discord_role_leaving(which text) returns setof text
language sql stable security definer set search_path = '' as $$
  select l.discord_id from private.discord_role_leaving l where l.role = which order by l.discord_id;
$$;

create function public.discord_role_left(which text, member text) returns void
language sql security definer set search_path = '' as $$
  delete from private.discord_role_leaving l where l.role = which and l.discord_id = member;
$$;

revoke execute on function public.discord_role_leaving(text), public.discord_role_left(text, text)
  from public, anon, authenticated;
grant execute on function public.discord_role_leaving(text), public.discord_role_left(text, text) to service_role;
