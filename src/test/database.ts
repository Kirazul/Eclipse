import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The whole database as finally applied: every migration in order on one Postgres (PGlite),
// with only what Supabase itself provides stubbed. The older *-sql tests each apply one
// migration to a cut-down table; the property tests use this, because the rules they check
// come from several migrations at once. Starting one is slow, so a file starts one and
// empties it between runs.
const SUPABASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  -- As Supabase defines it: the claims PostgREST sets, in either form.
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    )::uuid
  $$;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    raw_app_meta_data jsonb,
    raw_user_meta_data jsonb
  );
  create table auth.identities (
    user_id uuid not null references auth.users (id) on delete cascade,
    provider text not null,
    provider_id text not null,
    identity_data jsonb not null default '{}',
    primary key (provider, provider_id)
  );

  create schema storage;
  grant usage on schema storage to anon, authenticated, service_role;
  create table storage.buckets (
    id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text not null references storage.buckets (id),
    name text not null,
    -- Not read by any rule, but a function can trip over a column of this name.
    owner uuid,
    owner_id text,
    created_at timestamptz default now(),
    updated_at timestamptz default now(),
    metadata jsonb,
    version text,
    unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant all on storage.objects to anon, authenticated, service_role;
  create function storage.foldername(name text) returns text[] language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const MIGRATIONS = join(process.cwd(), "supabase/migrations");

export type Role = "anon" | "authenticated" | "service_role";
/** Who a request comes from: a visitor, a signed-in account, or the site's own server. */
export type Caller = { role: Role; user?: string };
export const VISITOR: Caller = { role: "anon" };
export const SERVER: Caller = { role: "service_role" };
export const signedIn = (user: string): Caller => ({ role: "authenticated", user });

export const errorCode = (e: unknown) => (e as { code?: string }).code;

/** Applies every migration, or each as `rewrite` returns it. */
export async function startDatabase(rewrite: (name: string, sql: string) => string = (_, sql) => sql) {
  const db = new PGlite();
  await db.exec(SUPABASE);
  for (const name of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(rewrite(name, readFileSync(join(MIGRATIONS, name), "utf8")));
  }

  /** One request, as PostgREST makes it: a transaction holding the caller's role and claims. */
  const as = <T>(who: Caller, run: (tx: Transaction) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)", [
        who.role,
        JSON.stringify({ role: who.role, ...(who.user ? { sub: who.user } : {}) }),
      ]);
      return run(tx);
    });

  const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

  return {
    db,
    as,
    /** Read or written past every rule, as the table's owner. */
    rows,
    /** The rows a request answers. */
    ask: <T>(who: Caller, sql: string, params: unknown[] = []) =>
      as(who, async (tx) => (await tx.query<T>(sql, params)).rows),
    /** What one function answers, called as `who`: `rpc(who, "set_outfit_vote($1, $2)", [id, true])`. */
    rpc: <T>(who: Caller, call: string, params: unknown[] = []) =>
      as(who, async (tx) => (await tx.query<{ r: T }>(`select public.${call} as r`, params)).rows[0].r),
    /** Signs a person up with Discord: the user, then the identity, as Supabase Auth writes them. */
    async signUp(id: string, discordId: string, name: string | null) {
      await db.query("insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3)", [
        id, { provider: "discord" }, { full_name: name },
      ]);
      await db.query("insert into auth.identities (user_id, provider, provider_id) values ($1, 'discord', $2)", [id, discordId]);
    },
    /** Empties every table people write to. The copy salt is made by its migration, so it stays. */
    empty: () =>
      db.exec("truncate auth.users, public.outfits, storage.objects, private.discord_code_asks, private.discord_role_holders cascade"),
  };
}

export type Database = Awaited<ReturnType<typeof startDatabase>>;
