import { PGlite } from "@electric-sql/pglite";
import * as fc from "fast-check";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mangled, outfit, RACES, tidyBody } from "@/test/codes";
import { CLASS_BY_ID, CLASSES, RACE_BY_ID } from "@/lib/domain";
import { screenshotFiles } from "@/lib/screenshots";
import { base64Encode } from "./base64";
import { codeCategories } from "./categories";
import { decodeOutfit, enchanted, encodeOutfit, OUTFIT_TAG } from "./outfit";
import { outfitCodeSchema } from "./schema";

vi.mock("server-only", () => ({}));
const { resolveOutfit } = await import("@/lib/catalog");

// The database reads a look's code itself, so nobody can file a look where it does not
// belong. It must read what the site reads, for codes nobody thought to write down.
const FOLDER = join(process.cwd(), "supabase/migrations");
const migration = (name: string) => readFileSync(join(FOLDER, name), "utf8");

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create schema private;
    create role anon; create role authenticated;
    create table public.outfits (
      id serial primary key, code text not null, race text, class_name text, armor text,
      is_private boolean not null default false, category text, tags text[] not null default '{}'
    );
  `);
  for (const name of [
    "20261102150000_look_items.sql", "20261110090000_look_categories.sql", "20261110120000_look_categories_strict.sql",
    "20261122130000_look_tags.sql", "20261125120000_look_body_from_code.sql",
  ]) await db.exec(migration(name));
  const copies = [["20261108090000_game_set_shots.sql", "thumb_of"], ["20261125110000_small_thumbnails.sql", "small_of"]];
  for (const [name, fn] of copies) await db.exec(new RegExp(`create function private\\.${fn}[\\s\\S]*?\\$\\$;`).exec(migration(name))![0]);
});

interface Filed { categories: string[]; tags: string[]; items: number[]; race: string | null; sex: string | null }

/** What the database files a published code under. */
async function filed(code: string, race: string | null = null): Promise<Filed> {
  const { rows } = await db.query<Filed>(
    "insert into public.outfits (code, race) values ($1, $2) returning categories, tags, items, race, sex", [code, race],
  );
  return rows[0];
}

/** What the site reads in it. */
function reads(code: string): Filed {
  const r = decodeOutfit(code);
  if (!r.ok) return { categories: [], tags: [], items: [], race: null, sex: null };
  const o = r.outfit;
  const resolved = resolveOutfit(o);
  return {
    categories: codeCategories(code),
    tags: [...(o.mount || o.mountFly ? ["mount"] : []), ...(o.glow.some(enchanted) ? ["enchant"] : [])],
    items: [...new Set(Object.values(o.slots).filter(Boolean))].sort((a, b) => a - b),
    race: resolved.raceKey,
    sex: resolved.sex?.toLowerCase() ?? null,
  };
}

// A item past a Postgres integer is none the game has, and the column leaves it out.
const written = outfit
  .filter((o) => Object.values(o.slots).every((id) => id < 1_000_000_000))
  .map((o) => encodeOutfit({ ...o, mountHidden: true }));

describe("what the database reads in a code", () => {
  it("is what the site reads, for every code the site or the game writes", async () => {
    await fc.assert(
      fc.asyncProperty(written, async (code) => {
        expect(await filed(code)).toEqual(reads(code));
      }),
      { numRuns: 400 },
    );
  });

  it("is what the site reads for one edited by hand: its categories, tags, race and body", async () => {
    await fc.assert(
      fc.asyncProperty(tidyBody, async (body) => {
        const code = OUTFIT_TAG + base64Encode(body);
        // Its items are left out: the database also lists a slot's earlier lines, which a later one replaced.
        const { categories, tags, race, sex } = reads(code);
        expect(await filed(code)).toMatchObject({ categories, tags, race, sex });
      }),
      { numRuns: 800 },
    );
  });

  it("is the same however the code was pasted, once the site has taken it", async () => {
    await fc.assert(
      fc.asyncProperty(mangled(written), async ({ code, text }) => {
        const taken = outfitCodeSchema.safeParse(text);
        if (taken.success) expect(await filed(taken.data)).toEqual(await filed(code));
      }),
      { numRuns: 200 },
    );
  });

  it("keeps the author's race exactly when the code changes to none the site knows", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(tidyBody.map((b) => OUTFIT_TAG + base64Encode(b)), written), fc.option(fc.constantFrom(...RACES)), async (code, picked) => {
        const { race, sex } = reads(code);
        expect(await filed(code, picked)).toMatchObject({ race: race ?? picked, sex });
      }),
      { numRuns: 500 },
    );
  });
});

describe("what the database and the site both list", () => {
  it("is the same races, for every key and every id a look line holds", async () => {
    for (const race of [...RACES, "someday", "constructor"]) {
      expect((await filed(OUTFIT_TAG + base64Encode(`rlook ${race} f\n`))).race).toBe(RACES.includes(race) ? race : null);
    }
    for (let id = 0; id < 256; id++) {
      expect((await filed(OUTFIT_TAG + base64Encode(`look ${id} 0 0 0 0 0 0\n`))).race).toBe(RACE_BY_ID[id] ?? null);
    }
  });

  it("is the same classes, and a race column every race key fits", () => {
    const sql = migration("20261125160000_game_set_character.sql");
    const listed = /class_name in \(([^)]*)\)/.exec(sql)![1].match(/'([^']+)'/g)!.map((c) => c.slice(1, -1));
    expect(listed.sort()).toEqual([...CLASSES].sort());
    expect(Object.values(CLASS_BY_ID).sort()).toEqual([...CLASSES].sort());
    const race = new RegExp(/race ~ '([^']+)'/.exec(sql)![1]);
    expect(RACES.filter((r) => !race.test(r))).toEqual([]);
  });

  it("is the same three files for a picture", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.uuid(), fc.constantFrom("avif", "webp"), async (owner, id, ext) => {
        const path = `${owner}/${id}.${ext}`;
        const { rows } = await db.query<{ thumb: string; small: string }>("select private.thumb_of($1) as thumb, private.small_of($1) as small", [path]);
        expect([path, rows[0].thumb, rows[0].small]).toEqual(screenshotFiles(path));
      }),
      { numRuns: 50 },
    );
  });
});

describe("a function that counts stored files", () => {
  // Supabase's own columns. A variable with one of their names made every picture the game
  // sent fail as "unavailable": "column reference is ambiguous", and only on the real table.
  const COLUMNS = [
    "id", "bucket_id", "name", "owner", "owner_id", "created_at", "updated_at", "last_accessed_at", "metadata", "path_tokens", "version", "user_metadata",
  ];

  it("names no variable of its own after one of their columns", () => {
    const live = new Map<string, string>();
    for (const name of readdirSync(FOLDER).filter((n) => n.endsWith(".sql")).sort()) {
      for (const [whole, fn] of migration(name).matchAll(/create (?:or replace )?function ([\w.]+)\([\s\S]*?as \$\$[\s\S]*?\$\$/gi)) live.set(fn, whole);
    }
    const counting = [...live].filter(([, sql]) => /language plpgsql/.test(sql) && /storage\.objects/.test(sql));
    expect(counting.length).toBeGreaterThan(0);
    for (const [fn, sql] of counting) {
      const params = /\(([\s\S]*?)\)\s*returns/.exec(sql)![1].split(",").map((p) => p.trim().split(/\s+/)[0]);
      const declared = (/\bdeclare\b([\s\S]*?)\bbegin\b/i.exec(sql)?.[1] ?? "").split(";").map((d) => d.trim().split(/\s+/)[0]);
      expect([fn, [...params, ...declared].filter((v) => COLUMNS.includes(v))]).toEqual([fn, []]);
    }
  });
});
