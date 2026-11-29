import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

// One picture a set: the newest the game sent takes the place of the others. Proved on a
// real Postgres with Supabase's parts stubbed as shots.test.ts stubs them, every picture
// migration applied in order and this one last.
const migration = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const BEFORE = [
  "20261101054813_screenshot_cap.sql",
  "20261101090000_game_sync.sql",
  "20261108090000_game_set_shots.sql",
  "20261108120000_game_shot_begin_owner.sql",
  "20261122150000_game_picture_budget.sql",
  "20261125110000_small_thumbnails.sql",
].map(migration);
const ONE = migration("20261129120000_one_game_picture_per_set.sql");
const FROM_CODE = migration("20261201120000_set_picture_from_code.sql");

const SUPABASE = `
  create role anon; create role authenticated; create role service_role;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema private;
  create table public.profiles (id uuid primary key);
  create table public.outfits (
    id uuid primary key default gen_random_uuid(),
    author_id uuid not null,
    code text not null default '',
    is_private boolean not null default false,
    gallery text[] not null default '{}',
    created_at timestamptz not null default now()
  );
  create schema storage;
  grant usage on schema storage to anon, authenticated;
  create table storage.objects (
    id uuid not null default gen_random_uuid(),
    bucket_id text not null,
    name text not null,
    owner uuid,
    owner_id text,
    created_at timestamptz default now(),
    updated_at timestamptz default now(),
    last_accessed_at timestamptz default now(),
    metadata jsonb,
    version text,
    user_metadata jsonb,
    primary key (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant all on storage.objects to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create policy "upload screenshots to your own folder" on storage.objects for insert
    to authenticated with check (false);
`;

const ME = "00000000-0000-0000-0000-000000000001";
const STRANGER = "00000000-0000-0000-0000-000000000002";
const TOKEN = "a".repeat(64);
const STRANGER_TOKEN = "b".repeat(64);

type Role = "anon" | "authenticated";
type Begin = { status: string; path?: string };
type Attach = { status: string; count?: number };

let db: PGlite;

async function as<T>(role: Role, user: string | null, run: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.sub', '${user ?? ""}', false);`);
  try {
    return await run();
  } finally {
    await db.exec("reset role;");
  }
}

async function call<T>(role: Role, user: string | null, sql: string, params: unknown[] = []) {
  return as(role, user, async () => (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0].r);
}

async function link(user: string, token: string) {
  const code = token.replace(/./g, "d");
  await call("authenticated", user, "public.game_link_new($1)", [code]);
  await call("anon", null, "public.game_link_claim($1, $2, $3)", [code, token, "PC"]);
}

async function sync(token: string, changes: { name: string; code: string | null }[]) {
  await db.exec("update public.game_links set last_sync_at = null");
  const { rows } = await db.query<{ name: string; rev: string }>("select name, rev from public.game_sets");
  const base = (name: string) => Number(rows.find((r) => r.name === name)?.rev ?? 0);
  await call("anon", null, "public.game_sync($1, 0, '', $2::jsonb)", [
    token,
    JSON.stringify(changes.map((c) => ({ icon: "", base: base(c.name), ...c }))),
  ]);
}

async function begin(name: string, token = TOKEN) {
  await db.exec("update public.game_links set last_shot_at = null");
  return call<Begin>("anon", null, "public.game_shot_begin($1, $2, 'avif')", [token, name]);
}

const attach = (path: string, token = TOKEN) =>
  call<Attach>("anon", null, "public.game_shot_attach($1, $2)", [token, path]);

/** A picture all the way onto the set, and what the game was answered. */
async function shoot(name = "Charnel") {
  const { path } = await begin(name);
  const filed = await attach(path!);
  expect(filed.status).toBe("ok");
  return { path: path!, count: filed.count };
}

async function gallery(name = "Charnel", user = ME) {
  const { rows } = await db.query<{ gallery: string[] }>(
    "select gallery from public.game_sets where user_id = $1 and name = $2",
    [user, name],
  );
  return rows[0]?.gallery;
}

const orphans = (user = ME) => call<string[]>("authenticated", user, "public.game_shot_orphans()");
const picture = (n: number, user = ME) => `${user}/00000000-0000-0000-0000-${String(n).padStart(12, "0")}.avif`;
const hold = (name: string, paths: string[], user = ME) =>
  db.query("update public.game_sets set gallery = $3 where user_id = $1 and name = $2", [user, name, paths]);

async function database(migrated: boolean) {
  db = new PGlite();
  await db.exec(SUPABASE);
  for (const sql of BEFORE) await db.exec(sql);
  await db.exec(`insert into public.profiles (id) values ('${ME}'), ('${STRANGER}');`);
  await link(ME, TOKEN);
  await link(STRANGER, STRANGER_TOKEN);
  await sync(TOKEN, [{ name: "Charnel", code: "ECA1:AA" }]);
  if (migrated) await db.exec(ONE);
}

describe("a set's one picture", () => {
  beforeEach(() => database(true));

  it("is the newest the game sent, and the game is told there is one", async () => {
    const first = await shoot();
    expect(first.count).toBe(1);
    expect(await gallery()).toEqual([first.path]);
    const second = await shoot();
    expect(second.count).toBe(1);
    expect(await gallery()).toEqual([second.path]);
  });

  it("hands what it replaced to the owner's clearing, and only that", async () => {
    const first = await shoot();
    expect(await orphans()).toEqual([]);
    const second = await shoot();
    expect(await orphans()).toEqual([first.path]);
    expect(await gallery()).toEqual([second.path]);
  });

  it("is never refused because the set already has a picture", async () => {
    for (let i = 0; i < 8; i++) await shoot();
    expect((await begin("Charnel")).status).toBe("ok");
    expect(await gallery()).toHaveLength(1);
  });

  it("still stops a game sending six at once to one set", async () => {
    for (let i = 0; i < 6; i++) expect((await begin("Charnel")).status).toBe("ok");
    expect((await begin("Charnel")).status).toBe("set-full");
  });

  it("keeps the budget of sixty pictures an account, not counting the one being replaced", async () => {
    await sync(TOKEN, Array.from({ length: 60 }, (_, i) => ({ name: `Set ${i}`, code: "ECA1:AA" })));
    await db.exec(`update public.game_sets set gallery = array['${ME}/' || gen_random_uuid() || '.avif']
      where name like 'Set %' and name <> 'Set 59'`);
    // Fifty-nine wait: the sixtieth set gets its picture, and can have it replaced.
    await shoot("Set 59");
    await shoot("Set 59");
    // Sixty wait now, so a set with none is told the account is full.
    expect((await begin("Charnel")).status).toBe("account-full");
    expect((await begin("Set 0")).status).toBe("ok");
  });

  it("still holds a game to one picture every few seconds", async () => {
    expect((await begin("Charnel")).status).toBe("ok");
    expect((await call<Begin>("anon", null, "public.game_shot_begin($1, 'Charnel', 'avif')", [TOKEN])).status).toBe("busy");
  });

  it("still answers an unlinked game, an unknown set and a removed one", async () => {
    expect((await begin("Charnel", "c".repeat(64))).status).toBe("unlinked");
    expect((await begin("Nope")).status).toBe("missing");
    const { path } = await begin("Charnel");
    await sync(TOKEN, [{ name: "Charnel", code: null }]);
    expect((await attach(path!)).status).toBe("missing");
  });

  it("never reaches another player's set", async () => {
    await sync(STRANGER_TOKEN, [{ name: "Theirs", code: "ECA1:BB" }]);
    await hold("Theirs", [picture(9, STRANGER)], STRANGER);
    const { path } = await begin("Charnel");
    expect((await attach(path!, STRANGER_TOKEN)).status).toBe("missing");
    expect(await gallery()).toEqual([]);
    expect(await gallery("Theirs", STRANGER)).toEqual([picture(9, STRANGER)]);
  });

  it("goes onto the look when the set is published, and a later picture leaves the look's alone", async () => {
    const first = await shoot();
    await db.query("insert into public.outfits (author_id, gallery) values ($1, $2)", [ME, [first.path]]);
    expect(await gallery()).toEqual([]);
    const second = await shoot();
    expect(await gallery()).toEqual([second.path]);
    expect(await orphans()).toEqual([]);
  });
});

describe("which sets a game is asked to photograph", () => {
  beforeEach(() => database(true));

  type Unpictured = { status: string; names?: string[] };
  const unpictured = (token = TOKEN) => call<Unpictured>("anon", null, "public.game_sets_unpictured($1)", [token]);
  const touched = (name: string, at: string) =>
    db.query("update public.game_sets set updated_at = $2 where name = $1", [name, at]);

  it("are the saved ones with no picture, the one changed longest ago first", async () => {
    await sync(TOKEN, [{ name: "Dawn", code: "ECA1:BB" }, { name: "Ash", code: "ECA1:CC" }]);
    await touched("Charnel", "2026-11-03");
    await touched("Dawn", "2026-11-01");
    await touched("Ash", "2026-11-02");
    expect(await unpictured()).toEqual({ status: "ok", names: ["Dawn", "Ash", "Charnel"] });
  });

  it("leave out a set that has its picture, and one whose picture is on its way", async () => {
    await sync(TOKEN, [{ name: "Dawn", code: "ECA1:BB" }, { name: "Ash", code: "ECA1:CC" }]);
    await shoot("Dawn");
    expect((await begin("Ash")).status).toBe("ok");
    expect(await unpictured()).toEqual({ status: "ok", names: ["Charnel"] });
    // A ticket that ran out never brought a picture: the set is asked for again.
    await db.exec("update private.game_shot_tickets set expires_at = now() - interval '1 second'");
    expect((await unpictured()).names).toContain("Ash");
  });

  it("leave out a set whose look its owner published, public or private: the look took its picture", async () => {
    await sync(TOKEN, [{ name: "Dawn", code: "ECA1:BB" }]);
    await db.query("insert into public.outfits (author_id, code, is_private) values ($1, 'ECA1:AA', false), ($1, 'ECA1:BB', true)", [ME]);
    expect(await unpictured()).toEqual({ status: "ok", names: [] });
  });

  it("still ask for a set whose code only someone else published", async () => {
    await db.query("insert into public.outfits (author_id, code, gallery) values ($1, 'ECA1:AA', $2)", [STRANGER, [picture(7, STRANGER)]]);
    expect(await unpictured()).toEqual({ status: "ok", names: ["Charnel"] });
  });

  it("leave out a set removed from the game", async () => {
    await sync(TOKEN, [{ name: "Charnel", code: null }]);
    expect(await unpictured()).toEqual({ status: "ok", names: [] });
  });

  it("are only ever the asking player's, and nobody's for a token the site does not know", async () => {
    await sync(STRANGER_TOKEN, [{ name: "Theirs", code: "ECA1:BB" }]);
    expect(await unpictured()).toEqual({ status: "ok", names: ["Charnel"] });
    expect(await unpictured(STRANGER_TOKEN)).toEqual({ status: "ok", names: ["Theirs"] });
    expect(await unpictured("c".repeat(64))).toEqual({ status: "unlinked" });
  });

  it("are a hundred at most", async () => {
    await sync(TOKEN, Array.from({ length: 99 }, (_, i) => ({ name: `Set ${i}`, code: "ECA1:AA" })));
    await sync(TOKEN, Array.from({ length: 30 }, (_, i) => ({ name: `More ${i}`, code: "ECA1:AA" })));
    expect((await unpictured()).names).toHaveLength(100);
  });
});

describe("the Gallery's picture of a code", () => {
  beforeEach(() => database(true));

  type Shown = { code: string; path: string };
  const shown = async (codes: string[], role: Role = "authenticated", user: string | null = ME) =>
    as(role, user, async () => (await db.query<Shown>("select code, path from public.public_pictures_for_codes($1) order by code", [codes])).rows);
  const publish = (author: string, code: string, paths: string[], isPrivate = false, at = "2026-11-10") =>
    db.query("insert into public.outfits (author_id, code, gallery, is_private, created_at) values ($1, $2, $3, $4, $5)", [author, code, paths, isPrivate, at]);

  it("is the cover of the public look with exactly that code", async () => {
    await publish(STRANGER, "ECA1:AA", [picture(1, STRANGER), picture(2, STRANGER)]);
    expect(await shown(["ECA1:AA", "ECA1:ZZ"])).toEqual([{ code: "ECA1:AA", path: picture(1, STRANGER) }]);
    expect(await shown(["ECA1:A"])).toEqual([]);
    expect(await shown([])).toEqual([]);
  });

  it("is never a private look's, not even its author's own", async () => {
    await publish(STRANGER, "ECA1:AA", [picture(1, STRANGER)], true);
    await publish(ME, "ECA1:BB", [picture(2)], true);
    expect(await shown(["ECA1:AA", "ECA1:BB"])).toEqual([]);
    expect(await shown(["ECA1:AA", "ECA1:BB"], "authenticated", STRANGER)).toEqual([]);
  });

  it("is never a set's picture: what a game sent stays its player's until they publish", async () => {
    await sync(STRANGER_TOKEN, [{ name: "Theirs", code: "ECA1:BB" }]);
    await hold("Theirs", [picture(9, STRANGER)], STRANGER);
    expect(await shown(["ECA1:BB"])).toEqual([]);
  });

  it("skips a public look with no picture, and of two takes the earlier published", async () => {
    await publish(STRANGER, "ECA1:AA", [], false, "2026-11-01");
    await publish(STRANGER, "ECA1:AA", [picture(3, STRANGER)], false, "2026-11-05");
    await publish(ME, "ECA1:AA", [picture(4)], false, "2026-11-03");
    expect(await shown(["ECA1:AA"])).toEqual([{ code: "ECA1:AA", path: picture(4) }]);
  });

  it("answers a visitor who is not signed in too: it is what the Gallery shows them", async () => {
    await publish(STRANGER, "ECA1:AA", [picture(1, STRANGER)]);
    expect(await shown(["ECA1:AA"], "anon", null)).toEqual([{ code: "ECA1:AA", path: picture(1, STRANGER) }]);
  });
});

describe("sets that held several pictures before", () => {
  beforeEach(() => database(false));

  it("keep the newest, and the rest are handed to their owner's clearing", async () => {
    await sync(TOKEN, [{ name: "Dawn", code: "ECA1:BB" }, { name: "Bare", code: "ECA1:CC" }]);
    await sync(STRANGER_TOKEN, [{ name: "Theirs", code: "ECA1:BB" }]);
    await hold("Charnel", [picture(1), picture(2), picture(3)]);
    await hold("Dawn", [picture(4)]);
    await hold("Theirs", [picture(5, STRANGER), picture(6, STRANGER)], STRANGER);
    await db.exec(ONE);
    expect(await gallery("Charnel")).toEqual([picture(3)]);
    expect(await gallery("Dawn")).toEqual([picture(4)]);
    expect(await gallery("Bare")).toEqual([]);
    expect(await gallery("Theirs", STRANGER)).toEqual([picture(6, STRANGER)]);
    expect(await orphans()).toEqual([picture(1), picture(2)]);
    expect(await orphans(STRANGER)).toEqual([picture(5, STRANGER)]);
  });

  it("stopped at six, which is what this replaces", async () => {
    await hold("Charnel", Array.from({ length: 6 }, (_, i) => picture(i + 1)));
    expect((await begin("Charnel")).status).toBe("set-full");
    await db.exec(ONE);
    expect((await begin("Charnel")).status).toBe("ok");
  });
});

describe("a picture a signed-in account puts on its own set", () => {
  beforeEach(async () => {
    await database(true);
    await db.exec(FROM_CODE);
  });

  const stored = (path: string) => db.query("insert into storage.objects (bucket_id, name) values ('showcase', $1)", [path]);
  const put = (set: string, path: string, user: string | null = ME, role: Role = "authenticated") =>
    call<boolean>(role, user, "public.game_set_picture((select id from public.game_sets where name = $1), $2)", [set, path]);

  it("becomes the set's one picture, as one its game sent would be", async () => {
    await stored(picture(1));
    expect(await put("Charnel", picture(1))).toBe(true);
    expect(await gallery()).toEqual([picture(1)]);
    // The game is no longer asked to photograph it.
    expect(await call("anon", null, "public.game_sets_unpictured($1)", [TOKEN])).toEqual({ status: "ok", names: [] });
  });

  it("takes the place of the picture the set had, which is handed to its owner's clearing", async () => {
    const first = await shoot();
    await stored(picture(2));
    expect(await put("Charnel", picture(2))).toBe(true);
    expect(await gallery()).toEqual([picture(2)]);
    expect(await orphans()).toEqual([first.path]);
  });

  it("goes onto the look when the set is published", async () => {
    await stored(picture(1));
    await put("Charnel", picture(1));
    await db.query("insert into public.outfits (author_id, code, gallery) values ($1, 'ECA1:AA', $2)", [ME, [picture(1)]]);
    expect(await gallery()).toEqual([]);
  });

  it("is refused for a file that is not stored, not the caller's, or not a picture's name", async () => {
    expect(await put("Charnel", picture(1))).toBe(false);
    await stored(picture(3, STRANGER));
    expect(await put("Charnel", picture(3, STRANGER))).toBe(false);
    await stored(`${ME}/notes.txt`);
    expect(await put("Charnel", `${ME}/notes.txt`)).toBe(false);
    await stored(picture(4).replace(".avif", "-thumb.avif"));
    expect(await put("Charnel", picture(4).replace(".avif", "-thumb.avif"))).toBe(false);
    expect(await gallery()).toEqual([]);
  });

  it("is refused for a picture a look or another set already shows", async () => {
    await sync(TOKEN, [{ name: "Dawn", code: "ECA1:BB" }]);
    await stored(picture(1));
    await stored(picture(2));
    await db.query("insert into public.outfits (author_id, code, gallery) values ($1, 'ECA1:ZZ', $2)", [ME, [picture(1)]]);
    expect(await put("Charnel", picture(1))).toBe(false);
    expect(await put("Dawn", picture(2))).toBe(true);
    expect(await put("Charnel", picture(2))).toBe(false);
    expect(await gallery()).toEqual([]);
  });

  it("never reaches another player's set, a removed set, or a set that is not there", async () => {
    await sync(STRANGER_TOKEN, [{ name: "Theirs", code: "ECA1:BB" }]);
    await stored(picture(1));
    expect(await put("Theirs", picture(1))).toBe(false);
    expect(await gallery("Theirs", STRANGER)).toEqual([]);
    await sync(TOKEN, [{ name: "Charnel", code: null }]);
    expect(await put("Charnel", picture(1))).toBe(false);
    expect(await call<boolean>("authenticated", ME, "public.game_set_picture(gen_random_uuid(), $1)", [picture(1)])).toBe(false);
  });

  it("keeps to the sixty pictures an account's sets may hold, not counting the one it replaces", async () => {
    await sync(TOKEN, Array.from({ length: 60 }, (_, i) => ({ name: `Set ${i}`, code: "ECA1:AA" })));
    await db.exec(`update public.game_sets set gallery = array['${ME}/' || gen_random_uuid() || '.avif'] where name like 'Set %'`);
    await stored(picture(1));
    expect(await put("Charnel", picture(1))).toBe(false);
    expect(await put("Set 0", picture(1))).toBe(true);
  });

  it("is a signed-in account's alone", async () => {
    await stored(picture(1));
    await expect(put("Charnel", picture(1), null, "anon")).rejects.toThrow();
    await expect(put("Charnel", picture(1), null, "authenticated")).rejects.toThrow();
    expect(await gallery()).toEqual([]);
  });
});
