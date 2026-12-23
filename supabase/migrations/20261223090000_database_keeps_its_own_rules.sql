-- Rules the site keeps, kept by the database as well. The public API takes any request, so
-- a rule only the site's own pages follow holds only for people using those pages.
--
-- Additive for the live code: everything it writes is still taken, and it reads nothing
-- that goes away here. Upvotes were already right everywhere in production when this was
-- written, and no code or gallery there breaks the new rules.

-- 1. Private looks ------------------------------------------------------------------------

-- A comment goes only on a look its writer can see. The look is read through its own rules,
-- as reading comments already does.
drop policy "comment as yourself" on public.outfit_comments;
create policy "comment as yourself" on public.outfit_comments for insert
  to authenticated
  with check (
    (select auth.uid()) = author_id
    and exists (select 1 from public.profiles p where p.id = author_id and p.display_name is not null)
    and exists (select 1 from public.outfits o where o.id = outfit_id)
  );

-- A report is on something public. One filed before its look was hidden still counts.
create or replace function public.report_outfit(target uuid, why text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  reporter uuid := auth.uid();
begin
  if reporter is null then
    raise exception 'sign in to report' using errcode = '28000';
  end if;
  -- Nobody reports their own look, and one person's report counts once.
  insert into public.outfit_reports (outfit_id, user_id, reason)
    select o.id, reporter, why from public.outfits o
    where o.id = target and not o.is_private and o.author_id is distinct from reporter
    on conflict do nothing;
  return found;
end;
$$;

-- On a private look, only its author still reads the comments, so only they report one.
create or replace function public.report_comment(target uuid, why text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  reporter uuid := auth.uid();
begin
  if reporter is null then
    raise exception 'sign in to report' using errcode = '28000';
  end if;
  insert into public.outfit_comment_reports (comment_id, user_id, reason)
    select c.id, reporter, why from public.outfit_comments c
    join public.outfits o on o.id = c.outfit_id
    where c.id = target and c.author_id <> reporter and (not o.is_private or o.author_id = reporter)
    on conflict do nothing;
  return found;
end;
$$;

-- A moderator reads a private look while a report on it waits, as the moderation queues list
-- it, and no longer once every report has been dealt with.
create or replace function private.reported_to_moderator(look uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.moderators m where m.user_id = auth.uid())
    and (
      exists (
        select 1 from public.outfit_reports r
        join public.outfits o on o.id = r.outfit_id
        where r.outfit_id = look and r.created_at > coalesce(o.reports_cleared_at, '-infinity')
      )
      or exists (
        select 1 from public.outfit_comment_reports cr
        join public.outfit_comments c on c.id = cr.comment_id
        where c.outfit_id = look and cr.created_at > coalesce(c.reports_cleared_at, '-infinity')
      )
    );
$$;

-- 2. Upvotes ------------------------------------------------------------------------------

-- Counted where a vote is written or removed, so a vote that goes with its deleted account
-- is taken off too. set_outfit_vote used to count, and missed those.
create function private.count_vote() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.outfits set upvotes = upvotes + 1 where id = new.outfit_id;
  else
    -- No row when the look itself is what was deleted.
    update public.outfits set upvotes = greatest(upvotes - 1, 0) where id = old.outfit_id;
  end if;
  return null;
end;
$$;

revoke execute on function private.count_vote() from public, anon, authenticated;

create or replace function public.set_outfit_vote(target uuid, up boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  voter uuid := auth.uid();
  total integer;
begin
  if voter is null then
    raise exception 'sign in to vote' using errcode = '28000';
  end if;
  if up then
    -- Only a look the voter can see: a public one, or their own private one.
    insert into public.outfit_votes (outfit_id, user_id)
      select o.id, voter from public.outfits o
      where o.id = target and (not o.is_private or o.author_id = voter)
      on conflict do nothing;
  else
    delete from public.outfit_votes where outfit_id = target and user_id = voter;
  end if;
  -- The trigger has counted by now. A private look's total is its author's to know.
  select o.upvotes into total from public.outfits o
    where o.id = target and (not o.is_private or o.author_id = voter);
  return coalesce(total, 0);
end;
$$;

create trigger count_vote after insert or delete on public.outfit_votes
  for each row execute function private.count_vote();

update public.outfits o
  set upvotes = (select count(*) from public.outfit_votes v where v.outfit_id = o.id)
  where o.upvotes <> (select count(*) from public.outfit_votes v where v.outfit_id = o.id);

-- 3. Codes --------------------------------------------------------------------------------

-- plainCode (src/lib/codec/outfit.ts) in SQL: the tag in capitals, no whitespace, nothing
-- after the look, and the padding base64 asks for. It holds the same look, and one look then
-- has one spelling for the rule against publishing it twice and for the readers below.
-- Text without the tag comes back as it is, for the column's own check to refuse.
create function private.plain_code(code text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  data text := split_part(regexp_replace(code, '[[:space:]]', '', 'g'), '~', 1);
begin
  if upper(left(data, 5)) <> 'ECA1:' then
    return code;
  end if;
  data := split_part(substr(data, 6), '=', 1);
  -- One character past a group of four holds no whole byte.
  if length(data) % 4 = 1 then
    data := left(data, -1);
  end if;
  return 'ECA1:' || data || repeat('=', (4 - length(data) % 4) % 4);
end;
$$;

-- First of the triggers on a look (they run by name), so the others all see the plain code.
-- Still only for a code being written: a vote updates the row of an older look too.
create or replace function private.cap_new_code() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.code is not distinct from old.code then
    return new;
  end if;
  if char_length(new.code) > 32768 then
    raise exception 'a look''s code is at most 32768 characters' using errcode = '23514';
  end if;
  new.code := private.plain_code(new.code);
  if new.code !~ '^ECA1:[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'that is not a loadout code' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- As it was, but looking the code up as it will be stored.
create or replace function public.import_discord_look(
  look uuid, player text, message text, player_name text, look_title text,
  look_code text, look_race text, look_tags text[], caption text, shots text[], shared_at timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  existing uuid;
begin
  look_code := private.plain_code(look_code);
  perform pg_advisory_xact_lock(hashtextextended('discord_look:' || message, 0));
  select d.outfit_id into existing from public.discord_looks d where d.message_id = message;
  if existing is not null then
    return existing;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('look_code:' || look_code, 0));
  select o.id into existing from public.outfits o
    where o.code = look_code and not o.is_private
    order by o.created_at
    limit 1;
  if existing is not null then
    return existing;
  end if;
  insert into public.outfits (id, author_id, discord_name, title, code, race, tags, description, gallery, created_at)
    values (look,
      (select i.user_id from auth.identities i where i.provider = 'discord' and i.provider_id = player limit 1),
      player_name, look_title, look_code, look_race, look_tags, caption, shots, shared_at);
  insert into public.discord_looks (outfit_id, discord_id, message_id) values (look, player, message);
  return look;
end;
$$;

-- An item is what its slot wears last, as the decoder has it: an earlier line for the same
-- slot, or one a later line takes off, is not worn. A number past what JavaScript holds
-- exactly is a line the decoder skips, and one past an integer is no item the game has.
create or replace function private.code_items(code text) returns integer[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct last.item::integer) filter (where last.item between 1 and 2147483647), '{}')
  from (
    select distinct on (m.v[1]::numeric) m.v[2]::numeric as item
    from regexp_matches(
      private.code_text(code), '(?:^|\n)slot[ \t]+([0-9]+)[ \t]+([0-9]+)(?=[ \t\r\n]|$)', 'g'
    ) with ordinality as m(v, n)
    where m.v[1]::numeric < 19 and m.v[2]::numeric <= 9007199254740991
    order by m.v[1]::numeric, m.n desc
  ) last;
$$;

update public.outfits set items = private.code_items(code) where items is distinct from private.code_items(code);

-- 4. Galleries ----------------------------------------------------------------------------

-- The rule on whose files they are (outfits_gallery_uploads) reads the list joined by line
-- breaks, which skips a null, passes one empty entry, and takes two paths in one entry for
-- two. So: as many paths as entries.
alter table public.outfits add constraint outfits_gallery_entries check (
  cardinality(gallery) = 0
  or (
    array_position(gallery, null) is null
    and array_position(gallery, '') is null
    and cardinality(gallery) = cardinality(string_to_array(array_to_string(gallery, E'\n'), E'\n'))
  )
);

-- 5. Limits -------------------------------------------------------------------------------

-- Twenty looks an hour and ten comments in ten minutes, also for requests sent at once: the
-- second waits for the first and then counts it.
create or replace function public.limit_publishing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- A look from the Discord showcase has no author until its player signs in.
  if new.author_id is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('recent_posts:look:' || new.author_id, 0));
  delete from private.recent_posts
    where author_id = new.author_id and kind = 'look' and made_at <= now() - interval '1 hour';
  if (
    select count(*) from private.recent_posts
    where author_id = new.author_id and kind = 'look'
  ) >= 20 then
    raise exception 'too many looks this hour' using errcode = 'EC001';
  end if;
  insert into private.recent_posts (author_id, kind) values (new.author_id, 'look');
  return new;
end;
$$;

create or replace function public.limit_commenting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('recent_posts:comment:' || new.author_id, 0));
  delete from private.recent_posts
    where author_id = new.author_id and kind = 'comment' and made_at <= now() - interval '10 minutes';
  if (
    select count(*) from private.recent_posts
    where author_id = new.author_id and kind = 'comment'
  ) >= 10 then
    raise exception 'too many comments' using errcode = 'EC002';
  end if;
  insert into private.recent_posts (author_id, kind) values (new.author_id, 'comment');
  return new;
end;
$$;

-- 6. What the API reaches -----------------------------------------------------------------

-- That a look was reported and kept is the moderators' to know, as it already is for
-- comments. The columns are listed because a grant on the whole table covers every column:
-- a column added to outfits later needs its own grant to be read.
revoke select on public.outfits from anon, authenticated;
grant select (
  id, author_id, title, code, class_name, race, sex, armor, tags, categories, items, gallery, description, discord_name,
  remixed_from, is_private, upvotes, copies, views, trending_score, created_at
) on public.outfits to anon, authenticated;

-- Supabase's default grants include emptying a table, which no row rule sees. The API has no
-- way to ask for it, so this only takes back what nobody uses.
revoke truncate on all tables in schema public from anon, authenticated;

-- The one-off upload of older set pictures is over, and the live site no longer asks for it.
drop function public.game_sets_unpictured(text);
