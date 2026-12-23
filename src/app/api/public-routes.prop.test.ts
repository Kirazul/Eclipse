import * as fc from "fast-check";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
let account: unknown = null;
vi.mock("@/lib/data", () => ({
  repository: { getAccount: async () => account, searchIndex: async () => [], listCreators: async () => [] },
}));
const { GET: items } = await import("./items/route");
const { GET: sets } = await import("./sets/route");
const { GET: search } = await import("./search/route");
const { GET: who } = await import("./account/route");

const ask = (route: (r: NextRequest) => Response, query: Record<string, string>) =>
  route(new NextRequest(`https://site.test/api/x?${new URLSearchParams(query)}`));
const number = fc.oneof(fc.integer().map(String), fc.double().map(String), fc.constantFrom("", " ", "NaN", "Infinity", "1e9", "0x4", "-1", "null", "4 "));
const text = fc.oneof(fc.string({ maxLength: 200 }), fc.constantFrom("sword", "of the", "\\", ".*", "%", "constructor"));

describe("the catalogue's searches", () => {
  it("answer a short list of real items, whatever is asked", async () => {
    const query = fc.record({ q: text, slot: fc.oneof(fc.nat(18).map(String), number), colour: fc.constantFrom("red", "blue", "constructor", "", "#fff") }, { requiredKeys: [] });
    await fc.assert(fc.asyncProperty(query, async (asked) => {
      const res = ask(items, asked as Record<string, string>);
      expect(res.status).toBe(200);
      const hits = (await res.json()) as { id: number; name: string }[];
      expect(hits.length).toBeLessThanOrEqual(24);
      for (const hit of hits) expect(hit).toEqual(expect.objectContaining({ id: expect.any(Number), name: expect.any(String) }));
      // A slot that cannot be read finds nothing, rather than another slot's items.
      if (!asked.slot?.trim() || !Number.isInteger(Number(asked.slot)) || Number(asked.slot) < 0) expect(hits).toEqual([]);
    }), { numRuns: 300 });
  });

  it("answer a short list of the game's sets, and one set or none for a number", async () => {
    await fc.assert(fc.asyncProperty(fc.record({ q: text, at: number }, { requiredKeys: [] }), async (asked) => {
      const res = ask(sets, asked as Record<string, string>);
      expect(res.status).toBe(200);
      const found = (await res.json()) as unknown[];
      expect(Array.isArray(found)).toBe(true);
      expect(found.length).toBeLessThanOrEqual(asked.at === undefined ? 50 : 1);
      expect(found).not.toContain(null);
    }), { numRuns: 300 });
  });
});

describe("who may keep an answer", () => {
  // Every route here: only what is the same for everybody may be shared.
  it("is everybody for the catalogue and the looks, and nobody for the visitor's own account", async () => {
    account = { id: "a", name: "Kira" };
    expect(ask(items, {}).headers.get("cache-control")).toMatch(/^public/);
    expect(ask(sets, {}).headers.get("cache-control")).toMatch(/^public/);
    expect((await search()).headers.get("cache-control")).toMatch(/^public/);
    expect((await who()).headers.get("cache-control")).toBe("private, no-store");
    expect(await (await who()).json()).toEqual({ account });
  });
});
