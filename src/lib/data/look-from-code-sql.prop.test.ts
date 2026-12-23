import * as fc from "fast-check";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { codeCategories } from "@/lib/codec/categories";
import { decodeOutfit, emptyOutfit, enchanted, encodeOutfit, OUTFIT_TAG, type Outfit } from "@/lib/codec/outfit";
import { RACE_LABEL } from "@/lib/domain";
import { type Database, signedIn, startDatabase } from "@/test/database";

vi.mock("server-only", () => ({}));
const { resolveOutfit } = await import("@/lib/catalog");

// What the Gallery files a look under is read from its code twice: by the site's decoder
// and by the database's triggers. These hold the two together over generated codes, where
// the older tests hold them together over the codes the game's golden file has.
const ME = "00000000-0000-0000-0000-000000000001";
const base64 = (text: string) => Buffer.from(text).toString("base64");

let d: Database;
beforeAll(async () => {
  d = await startDatabase();
  await d.signUp(ME, "100000000000000001", "Someone");
});

interface Filed {
  items: number[];
  categories: string[];
  tags: string[];
  race: string | null;
  sex: string | null;
}

/** What the database files each code under, read by the functions its triggers call. */
const filed = async (codes: string[]): Promise<Filed[]> =>
  (await d.rows<Filed & { body: string[] | null }>(
    `select private.code_items(c) as items, private.code_categories(c) as categories,
            private.code_tags(c) as tags, private.code_body(c) as body
     from unnest($1::text[]) with ordinality as u(c, n) order by n`,
    [codes],
  )).map(({ body, ...r }) => ({ ...r, items: [...r.items].sort((a, b) => a - b), race: body?.[0] ?? null, sex: body?.[1] ?? null }));

const wornItems = (o: Outfit) => [...new Set(Object.values(o.slots).filter((i) => i > 0))].sort((a, b) => a - b);

/** What the site's own decoder reads from a code. */
function read(code: string): Filed {
  const r = decodeOutfit(code);
  if (!r.ok) return { items: [], categories: [], tags: [], race: null, sex: null };
  const o = r.outfit;
  const { raceKey, sex } = resolveOutfit(o);
  return {
    items: wornItems(o),
    categories: codeCategories(code),
    tags: [...(o.mount > 0 || o.mountFly > 0 ? ["mount"] : []), ...(o.glow.some(enchanted) ? ["enchant"] : [])],
    race: raceKey,
    sex: sex?.toLowerCase() ?? null,
  };
}

// --- looks the site or the game could write ---------------------------------------------

const id = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 60_000 }), fc.integer({ min: 1, max: 999_999_999 }));
const byte = fc.integer({ min: 0, max: 255 });
const classic = fc.record({
  kind: fc.constant("look" as const), race: byte, gender: fc.constantFrom(0, 1), skin: byte, face: byte,
  hairStyle: byte, hairColour: byte, facialHair: byte,
});
const retail = fc.record({ race: fc.constantFrom(...Object.keys(RACE_LABEL), "37", "someday"), sex: fc.constantFrom("m" as const, "f" as const) })
  .map(({ race, sex }) => ({ kind: "rlook" as const, race, sex, line: `rlook ${race} ${sex} 1 2 3` }));
const glow = fc.option(fc.record({ id, managed: fc.boolean(), tint: fc.boolean(), colour: fc.integer({ min: 0, max: 0xffffff }) }));
const outfit: fc.Arbitrary<Outfit> = fc.record({
  slots: fc.dictionary(fc.integer({ min: 0, max: 18 }).map(String), id, { maxKeys: 8 }),
  display: id, mount: id, mountFly: id, glowKnown: fc.boolean(), glow: fc.tuple(glow, glow),
  look: fc.option(fc.oneof(classic, retail)), fallback: fc.option(classic),
  unknown: fc.array(fc.constantFrom("newkey 5", "slots 3 9", "mounts 7", "xslot 0 5", "title 12"), { maxLength: 2 }),
}).map((part) => ({ ...emptyOutfit(), ...part }));

// --- text nobody's encoder writes: any order, repeats, spacing and junk -------------------

const gap = fc.constantFrom(" ", "  ", "\t", " \t");
const number = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 20 }).map(String) },
  fc.integer({ min: 0, max: 999_999_999 }).map(String),
  fc.constantFrom("0", "00", "007", "x", "5x", "-1", "1.5", "0x10", "1e3"),
);
const words = (key: string, min: number, max: number) =>
  fc.tuple(gap, fc.array(number, { minLength: min, maxLength: max })).map(([g, n]) => [key, ...n].join(g));
const line = fc.oneof(
  words("slot", 1, 3), words("display", 0, 2), words("mount", 0, 2), words("mountfly", 0, 2), words("look", 6, 8),
  words("mounthidden", 1, 1), words("cosm", 18, 20),
  fc.tuple(gap, number, number, fc.constantFrom("0", "1", "x"), fc.constantFrom("0", "1"), fc.constantFrom("FF00AA", "0", "zz", "123456789"))
    .map(([g, ...f]) => ["glow", ...f].join(g)),
  fc.tuple(gap, fc.constantFrom(...Object.keys(RACE_LABEL), "37"), fc.constantFrom("m", "f", "x", "")).map(([g, ...f]) => ["rlook", ...f].join(g)),
  fc.constantFrom("", "# slot 0 5", " slot 0 5", "mounts 5", "Slot 0 5", "~"),
);
const text = fc.array(fc.tuple(line, fc.constantFrom("\n", "\r\n", " \n", "\n\n")).map((p) => p.join("")), { maxLength: 8 }).map((l) => l.join(""));
/** The same payload as a chat window or an old build might leave it. */
const wrap = fc.constantFrom<(s: string) => string>(
  (s) => s,
  (s) => s.replace(/=+$/, ""),
  (s) => s.replace(/.{20}/g, "$&\n"),
  (s) => `${s}~P1:${base64("slot 3 4242\nmount 9\n")}`,
);
const written = fc.tuple(text, wrap).map(([t, w]) => OUTFIT_TAG + w(base64(t)));

describe("a look filed by its code", () => {
  it("is filed by the database under exactly what the site reads, for any look the site can write", async () => {
    await fc.assert(fc.asyncProperty(fc.array(outfit.map(encodeOutfit), { minLength: 20, maxLength: 40 }), async (codes) => {
      const rows = await filed(codes);
      codes.forEach((code, i) => expect({ code, ...rows[i] }).toEqual({ code, ...read(code) }));
    }), { numRuns: 40 });
  }, 60_000);

  it("has the category, tags, race and body the site reads, for any text a code can hold", async () => {
    await fc.assert(fc.asyncProperty(fc.array(written, { minLength: 20, maxLength: 60 }), async (codes) => {
      const rows = await filed(codes);
      codes.forEach((code, i) => {
        // Items are left out: private.code_items also lists what a slot held before its last
        // line, which no encoder writes, and only a migration can change that.
        const { categories, tags, race, sex } = read(code);
        expect({ code, ...rows[i], items: null }).toEqual({ code, categories, tags, race, sex, items: null });
      });
    }), { numRuns: 60 });
  }, 60_000);
});

describe("a look's row", () => {
  it("takes its race from its code, and keeps the one its author gave only when the code has none", async () => {
    const claimed = fc.option(fc.constantFrom("human", "troll", "vulpera"));
    await fc.assert(fc.asyncProperty(fc.oneof(outfit.map(encodeOutfit), written), claimed, claimed, async (code, race, later) => {
      await d.empty();
      await d.signUp(ME, "100000000000000001", "Someone");
      const [made] = await d.ask<Filed & { id: string }>(signedIn(ME),
        "insert into public.outfits (author_id, title, code, race) values ($1, 'A look', $2, $3) returning id, race, sex", [ME, code, race]);
      const own = read(code);
      expect({ race: made.race, sex: made.sex }).toEqual({ race: own.race ?? race, sex: own.sex });
      const [edited] = await d.ask<Filed>(signedIn(ME),
        "update public.outfits set race = $2, tags = '{mount,enchant,mine}' where id = $1 returning race, sex, tags", [made.id, later]);
      expect(edited).toEqual({ race: own.race ?? later, sex: own.sex, tags: [...own.tags, "mine"] });
    }), { numRuns: 100 });
  }, 60_000);
});

describe("trending", () => {
  const YEAR = 365 * 24 * 3600;
  const score = async (votes: number, age: number) =>
    (await d.rows<{ s: number }>("select private.trending($1, '2027-01-01'::timestamptz + $2 * interval '1 second') as s", [votes, age]))[0].s;

  it("rises with every upvote a look gets, whenever it was posted, and falls back when one is taken away", async () => {
    // To ten thousand votes and five years on: past that, one more vote can be too small for the column to hold.
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 10_000 }), fc.integer({ min: 0, max: 5 * YEAR }), async (votes, posted) => {
      const [before, after] = await Promise.all([score(votes, posted), score(votes + 1, posted)]);
      expect(after).toBeGreaterThan(before);
      expect(await score(votes, posted)).toBe(before);
    }), { numRuns: 200 });
  }, 60_000);

  it("never puts an older look above a newer one with as many upvotes", async () => {
    await fc.assert(fc.asyncProperty(fc.nat({ max: 10_000 }), fc.nat({ max: 5 * YEAR }), fc.nat({ max: YEAR }), async (votes, posted, later) => {
      expect(await score(votes, posted + later)).toBeGreaterThanOrEqual(await score(votes, posted));
    }), { numRuns: 200 });
  }, 60_000);
});
