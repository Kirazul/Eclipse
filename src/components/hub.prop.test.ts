import * as fc from "fast-check";
import { createLoader, createSerializer } from "nuqs/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ARMOR_TYPES, CATEGORIES, CLASSES, LOOKS_PER_PAGE, RACE_LABEL, SEXES, SORTS } from "@/lib/domain";
import { offered, wardrobeParsers } from "@/lib/search-params";
import { find, parseHtml } from "@/test/html";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ repository: { live: true } }));

const { backToLastPage, Pager } = await import("./hub");
const load = createLoader(wardrobeParsers);
const serialize = createSerializer(wardrobeParsers);

const typed = fc.string({ unit: "grapheme", maxLength: 30 }).filter((s) => s.isWellFormed());
const races = Object.keys(RACE_LABEL);
const filters = fc.record({
  q: typed,
  class: fc.option(fc.constantFrom(...CLASSES)),
  race: fc.option(fc.constantFrom(...races)),
  sex: fc.option(fc.constantFrom(...SEXES)),
  armor: fc.option(fc.constantFrom(...ARMOR_TYPES)),
  category: fc.option(fc.constantFrom(...CATEGORIES)),
  tag: fc.option(typed),
  author: fc.option(fc.uuid()),
  saved: fc.boolean(),
  pictures: fc.boolean(),
  item: fc.option(fc.integer()),
  sort: fc.constantFrom(...SORTS),
  page: fc.integer(),
});

describe("the Gallery's filters in its address", () => {
  it("come back as they were set", async () => {
    await fc.assert(fc.property(filters, (f) => {
      expect(load(new URL(serialize("https://eclipse.test/community-gallery", f)))).toEqual(f);
    }), { numRuns: 500 });
  });

  it("are always choices the site has, whatever a link says", async () => {
    const junk = fc.oneof(typed, fc.constantFrom("constructor", "__proto__", "null", "1e999", "-0", "NaN"));
    const query = fc.dictionary(fc.constantFrom(...Object.keys(wardrobeParsers)), fc.oneof(junk, fc.array(junk, { maxLength: 3 })));
    await fc.assert(fc.property(query, (q) => {
      const f = load(q);
      expect([null, ...CLASSES]).toContain(f.class);
      expect([null, ...races]).toContain(f.race);
      expect([null, ...SEXES]).toContain(f.sex);
      expect([null, ...ARMOR_TYPES]).toContain(f.armor);
      expect([null, ...CATEGORIES]).toContain(f.category);
      expect(SORTS).toContain(f.sort);
      expect(Number.isInteger(f.page)).toBe(true);
      expect(f.item === null || Number.isInteger(f.item)).toBe(true);
    }), { numRuns: 500 });
  });
});

describe("a filter's choices", () => {
  it("are exactly what some look has and what the link chose, each once, in the site's order", async () => {
    for (const all of [CLASSES, races, SEXES, ARMOR_TYPES] as readonly (readonly string[])[]) {
      await fc.assert(fc.property(fc.array(fc.oneof(fc.constantFrom(...all), fc.string())), fc.option(fc.constantFrom(...all)), (present, current) => {
        const shown = offered(all, present, current);
        for (const value of all) expect(shown.includes(value)).toBe(present.includes(value) || value === current);
        expect(shown).toEqual(all.filter((v) => shown.includes(v)));
      }));
    }
  });
});

describe("the links between pages of looks", () => {
  const links = (f: Parameters<typeof Pager>[0]["filters"], total: number) =>
    Object.fromEntries(find(parseHtml(renderToStaticMarkup(createElement(Pager, { base: "/community-gallery", filters: f, total }))), (n) => n.tag === "a")
      .map((a) => [a.attrs.rel, load(new URL(a.attrs.href, "https://eclipse.test"))]));

  it("are reached from a page past the last by going to the last, and from any other page not at all", async () => {
    await fc.assert(fc.property(filters, fc.oneof(fc.integer({ min: -3, max: 12 }), fc.integer()), fc.nat(10 * LOOKS_PER_PAGE), (f, at, total) => {
      const pages = Math.ceil(total / LOOKS_PER_PAGE);
      let sentTo: string | null = null;
      try {
        backToLastPage("/community-gallery", { ...f, page: at }, total);
      } catch (e) {
        sentTo = (e as { digest: string }).digest.split(";")[2];
      }
      if (pages === 0 || at <= pages) expect(sentTo).toBeNull();
      else expect(load(new URL(sentTo!, "https://eclipse.test"))).toEqual({ ...f, page: pages });
    }), { numRuns: 300 });
  });

  it("lead only to pages that hold looks, and keep every other filter", async () => {
    const page = fc.oneof(fc.integer({ min: -3, max: 12 }), fc.integer());
    await fc.assert(fc.property(filters, page, fc.nat(10 * LOOKS_PER_PAGE), (f, at, total) => {
      const pages = Math.ceil(total / LOOKS_PER_PAGE);
      const { prev, next } = links({ ...f, page: at }, total);
      for (const to of [prev, next]) {
        if (!to) continue;
        expect(to.page).toBeGreaterThanOrEqual(1);
        expect(to.page).toBeLessThanOrEqual(pages);
        expect({ ...to, page: 0 }).toEqual({ ...f, page: 0 });
      }
      const here = Math.max(1, at);
      expect(Boolean(next)).toBe(here < pages);
      expect(Boolean(prev)).toBe(here > 1 && pages > 1);
    }), { numRuns: 300 });
  });

  it("walk through every page once, there and back", async () => {
    await fc.assert(fc.property(filters, fc.integer({ min: 1, max: 10 * LOOKS_PER_PAGE }), (f, total) => {
      const pages = Math.ceil(total / LOOKS_PER_PAGE);
      const walk = (from: number, rel: string) => {
        const seen = [from];
        for (let to = links({ ...f, page: from }, total)[rel]; to; to = links(to, total)[rel]) seen.push(to.page);
        return seen;
      };
      const forward = walk(1, "next");
      expect(forward).toEqual(Array.from({ length: pages }, (_, i) => i + 1));
      expect(walk(pages, "prev")).toEqual(forward.toReversed());
    }), { numRuns: 40 });
  });
});
