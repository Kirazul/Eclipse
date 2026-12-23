import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { decodeOutfit } from "@/lib/codec/outfit";
import { ARMOR_TYPES, CLASSES } from "@/lib/domain";
import type { OutfitFilters, Repository } from "./types";

vi.mock("server-only", () => ({}));
const { builtinRepository: builtin } = await import("./builtin");
const { supabaseRepository: supabase } = await import("./supabase");

const all = (await builtin.listOutfits({ sort: "newest", pageSize: 100_000 })).posts;

describe("the site with no database", () => {
  it("answers everything the database one does", () => {
    expect(Object.keys(builtin).sort()).toEqual(Object.keys(supabase).sort());
  });

  // Every method a visitor could change something with, called with nothing to go on.
  it("refuses every write and pretends none", async () => {
    const writes = Object.keys(builtin).filter((k) => /^(create|vote$|report|set|dismiss|add|delete|upload|remove|new|unlink|send)/.test(k)) as (keyof Repository)[];
    expect(writes.length).toBeGreaterThan(15);
    for (const name of writes) {
      const answer = await (builtin[name] as (...a: unknown[]) => Promise<unknown>)("x", "y");
      expect({ name, answer }).toEqual({ name, answer: { ok: false, error: expect.any(String) } });
    }
    expect((await builtin.listOutfits({ sort: "newest", pageSize: 100_000 })).posts).toEqual(all);
  });

  it("gives every look once across its pages, whatever the filter", async () => {
    const filter = fc.record({
      className: fc.constantFrom(...CLASSES), armor: fc.constantFrom(...ARMOR_TYPES), q: fc.constantFrom("of", "Battlegear", "gladiator", "zzz", "retail"),
    }, { requiredKeys: [] });
    await fc.assert(fc.asyncProperty(filter, fc.integer({ min: 1, max: 60 }), async (f, pageSize) => {
      const ask = (page: number) => builtin.listOutfits({ sort: "newest", ...f, page, pageSize } as OutfitFilters);
      const { total } = await ask(1);
      const pages = Math.ceil(total / pageSize);
      const seen: string[] = [];
      for (let page = 1; page <= Math.min(pages, 40); page++) seen.push(...(await ask(page)).posts.map((p) => p.id));
      expect(new Set(seen).size).toBe(seen.length);
      if (pages <= 40) expect(seen.length).toBe(total);
      expect((await ask(pages + 1)).posts).toEqual([]);
      const wide = new Set(all.map((p) => p.id));
      expect(seen.every((id) => wide.has(id))).toBe(true);
    }), { numRuns: 60 });
  });

  // The whole list, not a sample.
  it("shows only looks the game itself would read, credited to nobody", () => {
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
    for (const p of all) {
      expect({ id: p.id, reads: decodeOutfit(p.code).ok }).toEqual({ id: p.id, reads: true });
      expect({ id: p.id, authorId: p.authorId, upvotes: p.upvotes, createdAt: p.createdAt }).toEqual({ id: p.id, authorId: null, upvotes: null, createdAt: null });
    }
  });
});
