import * as fc from "fast-check";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import coloursJson from "@/data/catalog/colours.json";
import displaysJson from "@/data/catalog/displays.json";
import enchantsJson from "@/data/catalog/enchants.json";
import itemsJson from "@/data/catalog/items.json";
import mountsJson from "@/data/catalog/mounts.json";
import placesJson from "@/data/catalog/places.json";
import qualityJson from "@/data/catalog/quality.json";
import recipesJson from "@/data/catalog/recipe-displays.json";
import setsJson from "@/data/catalog/sets.json";
import { emptyOutfit } from "@/lib/codec/outfit";
import { ARMOR_TYPES, SLOT_INV_TYPES, WORLD_GROUPS } from "@/lib/domain";
import { ITEM_COLOURS } from "@/lib/item-colour";
import { wornOf } from "@/lib/viewer/figure";

vi.mock("server-only", () => ({}));
const { findWearable, resolveOutfit, resolvePlace, searchItems, wearableItem } = await import("@/lib/catalog");
const { pieceTitle } = await import("@/lib/look-title");
const { searchSets, setAt, setCount } = await import("@/lib/item-sets");

const items = itemsJson as [id: number, name: string, invType: number, armor: number, icon: string][];
const typeOf = new Map(items.map((r) => [r[0], r[2]]));
const displays = displaysJson as Record<string, number>;
const sets = setsJson as unknown as { id: number; name: string; armor: string; pieces: Record<string, number> }[];
const places = placesJson.rows as [tag: string, name: string, parent: number, group: number][];

/** The keys that name nothing in the catalogue, so a failure lists them. */
const strangers = (ids: Iterable<string | number>) => [...ids].filter((id) => !typeOf.has(Number(id)));
const repeated = <T>(list: T[]) => list.filter((v, i) => list.indexOf(v) !== i);

describe("the catalogue's tables, row by row", () => {
  it("name an item once, and only items there are", () => {
    expect(typeOf.size).toBe(items.length);
    expect(strangers(Object.keys(displays))).toEqual([]);
    expect(strangers(Object.keys(qualityJson))).toEqual([]);
    expect(strangers(Object.keys(recipesJson))).toEqual([]);
    expect(strangers(sets.flatMap((s) => Object.values(s.pieces)))).toEqual([]);
  });

  it("hold values the site can show", () => {
    expect(Object.values(displays).filter((d) => !Number.isInteger(d) || d <= 0)).toEqual([]);
    expect(Object.values(qualityJson as Record<string, number>).filter((q) => !Number.isInteger(q) || q < 0 || q > 7)).toEqual([]);
    expect(Object.entries(enchantsJson as Record<string, string>).filter(([id, name]) => !/^\d+$/.test(id) || !name.trim())).toEqual([]);
    expect(repeated((mountsJson as [number, string, string][]).map((m) => m[0]))).toEqual([]);
  });

  it("give a set only pieces its slots can wear", () => {
    expect(repeated(sets.map((s) => s.id))).toEqual([]);
    expect(sets.filter((s) => !(ARMOR_TYPES as readonly string[]).includes(s.armor)).map((s) => s.name)).toEqual([]);
    const wrong = sets.flatMap((s) => Object.entries(s.pieces).filter(([slot, id]) => !SLOT_INV_TYPES[Number(slot)]?.includes(typeOf.get(id)!)));
    expect(wrong).toEqual([]);
  });

  it("place every place under one that comes before it or at the top, so its path always ends", () => {
    expect(repeated(places.map((p) => p[0]))).toEqual([]);
    for (const [tag, name, parent, group] of places) {
      expect([tag, WORLD_GROUPS[group]]).toEqual([tag, expect.any(String)]);
      const seen = new Set<number>();
      for (let p = parent; p >= 0; p = places[p][2]) {
        expect([tag, seen.has(p), p < places.length]).toEqual([tag, false, true]);
        seen.add(p);
      }
      expect(resolvePlace(tag)?.name).toBe(name);
    }
  });

  it("give an icon one colour, from an item's icon that has a file", () => {
    const colours = coloursJson as Record<string, string[]>;
    expect(Object.keys(colours).filter((c) => !(ITEM_COLOURS as readonly string[]).includes(c))).toEqual([]);
    const icons = Object.values(colours).flat();
    expect(new Set(icons).size).toBe(icons.length);
    const named = new Set(items.map((r) => r[4]));
    const files = new Set(readdirSync(join(process.cwd(), "public/icons")));
    expect(icons.filter((i) => !named.has(i) || !files.has(`${i}.webp`))).toEqual([]);
  });
});

describe("an item's 3D model", () => {
  // The packs list one item per model, so asking them by item id lost every other item
  // that shares it (98da3448).
  it("reaches the figure for every item that has one, shared or not", () => {
    const users = new Map<number, number>();
    for (const d of Object.values(displays)) users.set(d, (users.get(d) ?? 0) + 1);
    expect([...users.values()].filter((n) => n > 1).length).toBeGreaterThan(1000);
    const wrong: number[] = [];
    for (const [id] of items) {
      const piece = wearableItem(id);
      if (!piece) continue;
      const [slot] = resolveOutfit({ ...emptyOutfit(), slots: { [piece.slot]: id } }).slots;
      const want = displays[id] ? `item-${displays[id]}` : null;
      if (piece.display !== (displays[id] ?? null) || wornOf({ [piece.slot]: slot.display })[0]?.[1] !== want) wrong.push(id);
    }
    expect(wrong).toEqual([]);
  });

  // The realm's recolours have no model of their own name; matching their files found one
  // (ef4684a5, 140c2590), and a rebuild of the table once forgot them (d3e74a74).
  it("is kept for every realm recolour that was matched to one", () => {
    expect(Object.keys(recipesJson).length).toBeGreaterThan(500);
    expect(Object.keys(recipesJson).filter((id) => !displays[id])).toEqual([]);
  });

  it("finds a recolour's texture by a name the export can look up", () => {
    const aliases = JSON.parse(readFileSync(join(process.cwd(), "tools/texture_aliases.json"), "utf8")) as Record<string, number>;
    expect(Object.keys(aliases).length).toBeGreaterThan(4000);
    expect(Object.entries(aliases).filter(([path, id]) => !/^item\/[^\\A-Z]+\.blp$/.test(path) || !Number.isInteger(id) || id <= 0)).toEqual([]);
  });
});

describe("a search of the catalogue", () => {
  const typed = fc.oneof(
    fc.constantFrom(...items.filter((_, i) => i % 500 === 0).map((r) => r[1])).chain((n) => fc.nat({ max: n.length }).map((k) => n.slice(0, k))),
    fc.string({ unit: "binary", maxLength: 60 }),
  );

  it("offers only pieces the slot wears, that match, and no more than asked", async () => {
    await fc.assert(
      fc.property(typed, fc.integer({ min: -1, max: 20 }), fc.integer({ min: 1, max: 30 }), fc.option(fc.constantFrom(...ITEM_COLOURS)), (q, slot, limit, colour) => {
        const hits = searchItems(q, slot, limit, colour);
        expect(hits.length).toBeLessThanOrEqual(limit);
        for (const h of hits) {
          expect(SLOT_INV_TYPES[slot]).toContain(typeOf.get(h.id));
          expect(h.name.toLowerCase()).toContain(q.trim().toLowerCase());
        }
      }),
      { numRuns: 60 },
    );
  });

  it("finds a piece or a set by any of its words, and lists none twice", async () => {
    await fc.assert(
      fc.property(typed, fc.integer({ min: 1, max: 30 }), (q, limit) => {
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        for (const found of [findWearable(q, limit), searchSets(q, limit)]) {
          expect(found.length).toBeLessThanOrEqual(limit);
          expect(new Set(found.map((f) => f.id)).size).toBe(found.length);
          for (const f of found) expect(words.every((w) => f.name.toLowerCase().includes(w))).toBe(true);
        }
      }),
      { numRuns: 60 },
    );
  });

  it("picks a set for any number", async () => {
    await fc.assert(fc.property(fc.double(), (n) => {
      expect(setAt(n) === null).toBe(!Number.isFinite(n));
      expect(setAt(setCount)).toBe(setAt(0));
    }));
  });
});

describe("a title made from the pieces", () => {
  // A title holds 80 characters. Two of the same piece give every name that piece could.
  it("fits the title of a look, for any piece in the catalogue", () => {
    const same = new Map<string, number[]>();
    for (const [id, name] of items) same.set(name, [...(same.get(name) ?? []), id]);
    const long = [...same.values()].filter((ids) => ids.length > 1).flatMap(([a, b]) => pieceTitle({ ...emptyOutfit(), slots: { 0: a, 2: b } }) ?? []).filter((t) => t.length > 80 || t.length < 3);
    expect(long).toEqual([]);
    // What no pair above reaches: a name is never longer than the piece's own, nor a set's title than the set's.
    expect(items.filter((r) => r[1].trim().length > 80).map((r) => [r[0], pieceTitle({ ...emptyOutfit(), slots: { 0: r[0], 2: r[0] } })])).toEqual([[15953, null]]);
    expect(sets.filter((s) => s.name.length > 80 || s.name.replace(/\s*\([^)]*\)\s*$/, "").length < 3)).toEqual([]);
  });
});

describe("the 3D packs", () => {
  // Every file a figure draws comes from the viewer's storage: one passed through this site
  // is paid for by it, and ran out its hosting plan (4ae366c7).
  it("are never passed through this site", async () => {
    const { art, PACK_BASE } = await import("@/lib/viewer/pack");
    expect(new URL(PACK_BASE).protocol).toBe("https:");
    await fc.assert(fc.property(fc.webPath(), (path) => {
      const key = path.replace(/^\/+/, "");
      expect(art(key)).toBe(key ? `${PACK_BASE}/${key}` : null);
    }));
    expect(readFileSync(join(process.cwd(), "next.config.ts"), "utf8")).not.toMatch(/rewrites/);
    expect(existsSync(join(process.cwd(), "vercel.json")) && readFileSync(join(process.cwd(), "vercel.json"), "utf8")).not.toMatch(/rewrites|"routes"/);
  });
});
