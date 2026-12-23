-- The daily Linked Roles run reads every connection first and reaches each player later. One
-- who removed the app and connected again in between has a newer connection by then, and
-- the run's news is about the old one. So these change a connection only while it still
-- holds the refresh token the run read, and say whether they did.
--
-- Purely additive: the live code keeps calling the versions without `held`, told apart by
-- their arguments. A later migration can drop those once nothing calls them.

create function public.discord_link_tokens(player text, held text, access text, refresh text, expires timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update private.discord_role_connections
    set access_token = access, refresh_token = refresh, expires_at = expires, updated_at = now()
    where discord_id = player and refresh_token = held;
  return found;
end;
$$;

create function public.discord_link_forget(player text, held text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.discord_role_connections where discord_id = player and refresh_token = held;
  return found;
end;
$$;

revoke execute on function
  public.discord_link_tokens(text, text, text, text, timestamptz),
  public.discord_link_forget(text, text)
  from public, anon, authenticated;

grant execute on function
  public.discord_link_tokens(text, text, text, text, timestamptz),
  public.discord_link_forget(text, text)
  to service_role;
