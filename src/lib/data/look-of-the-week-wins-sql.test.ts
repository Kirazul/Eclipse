import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

// The record of past Looks of the Week behind the profile badge, proved on a real
// Postgres. look_of_the_week() is stubbed to return whatever `pick` holds: its own rule
// has its own test. Only the server's secret key may record; anyone may count.
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/20261130120000_look_of_the_week_wins.sql"), "utf8");

const SCHEMA = `
  create role anon; create role authenticated; create role service_role;
  create schema private;
  create table public.outfits (
    id uuid primary key,
    author_id uuid,
    is_private boolean not null default false
  );
  create table public.pick (outfit_id uuid, votes bigint);
  create function public.look_of_the_week() returns table (outfit_id uuid, votes bigint)
    language sql stable as $$ select outfit_id, votes from public.pick limit 1 $$;
  grant usage on schema public to anon, authenticated, service_role;
`;

const KIRA = "00000000-0000-0000-0000-000000000001";
const look = (n: number) => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(MIGRATION);
  for (const n of [1, 2]) await db.query("insert into public.outfits (id, author_id) values ($1, $2)", [look(n), KIRA]);
});

const choose = async (n: number | null, votes = 6) => {
  await db.exec("delete from public.pick");
  if (n !== null) await db.query("insert into public.pick values ($1, $2)", [look(n), votes]);
};
const record = async () =>
  (await db.query<{ won: string | null }>("select public.record_look_of_the_week() as won")).rows[0].won;
const wins = async () =>
  (await db.query<{ n: number }>("select public.look_of_the_week_wins_of($1) as n", [KIRA])).rows[0].n;

describe("recording the Look of the Week", () => {
  it("records the database's own pick and counts it for its creator", async () => {
    await choose(1);
    expect(await record()).toBe(look(1));
    expect(await wins()).toBe(1);
  });

  it("records nothing in a quiet week", async () => {
    await choose(null);
    expect(await record()).toBeNull();
    expect(await wins()).toBe(0);
  });

  it("records one winner a week, however often the run repeats", async () => {
    await choose(1);
    await record();
    await choose(2);
    expect(await record()).toBeNull();
    expect(await wins()).toBe(1);
  });

  it("counts every week won", async () => {
    await db.query("insert into private.look_of_the_week_wins (week, outfit_id, votes) values ('2026-11-16', $1, 5), ('2026-11-23', $2, 7)", [look(1), look(2)]);
    expect(await wins()).toBe(2);
  });

  it("leaves out a win whose look went private, so the owner sees what everyone sees", async () => {
    await choose(1);
    await record();
    await db.query("update public.outfits set is_private = true where id = $1", [look(1)]);
    expect(await wins()).toBe(0);
  });

  it("drops the win with its look", async () => {
    await choose(1);
    await record();
    await db.query("delete from public.outfits where id = $1", [look(1)]);
    expect((await db.query("select 1 from private.look_of_the_week_wins")).rows).toHaveLength(0);
  });

  it("lets visitors count wins but never record one", async () => {
    await choose(1);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      expect(await wins()).toBe(0);
      await expect(record()).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from private.look_of_the_week_wins")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect(await record()).toBe(look(1));
    await db.exec("reset role");
  });
});
