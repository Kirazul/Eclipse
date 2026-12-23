import { readdirSync, readFileSync } from "node:fs";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => Promise<unknown>) => pending.push(work()),
}));

/** Everything a run could do, by name. A refused call must leave it empty. */
const touched: string[] = [];
type Outcome = "ok" | "throws" | "hangs";
const run = (name: string, how: Outcome = "ok", value: unknown = null) => {
  touched.push(name);
  return how === "ok" ? Promise.resolve(value) : how === "throws" ? Promise.reject(new Error(name)) : new Promise(() => {});
};
let crown: Outcome = "ok";
let record: Outcome = "ok";
let winner: { post: Record<string, unknown>; votes: number } | null = null;
vi.mock("@/lib/data", () => ({ repository: { lookOfTheWeek: () => run("lookOfTheWeek", "ok", winner) } }));
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  recordLookOfTheWeek: () => run("record", record),
  sweepGamePictures: () => run("sweep", "ok", 0),
}));
vi.mock("@/lib/discord-roles", () => ({ crownLookOfTheWeek: () => run("crown", crown) }));
vi.mock("@/lib/linked-roles", () => ({ syncLinkedRoles: () => run("linked", "ok", { pushed: 0, forgotten: 0 }) }));
vi.mock("@/lib/site-check", () => ({ checkSite: () => run("check", "ok", []) }));

const names = readdirSync("src/app/api/cron", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const crons = await Promise.all(names.map(async (name) => ({ name, route: (await import(`./${name}/route.ts`)) as Record<string, unknown> })));
const SECRET = "cron-secret-for-tests";
const call = (route: Record<string, unknown>, authorization?: string) =>
  (route.GET as (r: Request) => Promise<Response>)(new Request("https://site.test/api/cron", { headers: authorization === undefined ? {} : { authorization } }));

let posted: Record<string, unknown>[] = [];
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.test/hook");
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    touched.push("fetch");
    posted.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });
  touched.length = pending.length = 0;
  posted = [];
  winner = null;
  crown = record = "ok";
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the scheduled runs", () => {
  it("are the routes that exist, one schedule each, and each answers a GET alone", () => {
    const { crons: scheduled } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string }[] };
    expect(scheduled.map((c) => c.path).sort()).toEqual(names.map((n) => `/api/cron/${n}`).sort());
    for (const { name, route } of crons) {
      expect({ name, methods: Object.keys(route).filter((k) => /^[A-Z]+$/.test(k)) }).toEqual({ name, methods: ["GET"] });
    }
  });

  it("do nothing at all without the exact secret", async () => {
    const near = fc.constantFrom(SECRET, `bearer ${SECRET}`, `Bearer  ${SECRET}`, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, `Basic ${SECRET}`, "Bearer ", "Bearer");
    const wrong = fc.option(fc.oneof(near, fc.string(), fc.string().map((s) => `Bearer ${s}`)), { nil: undefined })
      .filter((a) => a?.trim() !== `Bearer ${SECRET}`);
    await fc.assert(fc.asyncProperty(fc.constantFrom(...crons), wrong, async ({ route }, authorization) => {
      expect((await call(route, authorization)).status).toBe(401);
      expect(touched).toEqual([]);
    }), { numRuns: 400 });
  });

  it("let nobody in while no secret is set, whatever is sent", async () => {
    const guess = fc.option(fc.constantFrom("Bearer", "Bearer ", "Bearer undefined", "Bearer null", "", `Bearer ${SECRET}`), { nil: undefined });
    await fc.assert(fc.asyncProperty(fc.constantFrom(...crons), fc.constantFrom(undefined, ""), guess, async ({ route }, secret, authorization) => {
      vi.stubEnv("CRON_SECRET", secret);
      expect((await call(route, authorization)).status).toBe(401);
      expect(touched).toEqual([]);
    }));
  });

  it("run with the secret", async () => {
    for (const { name, route } of crons) {
      touched.length = 0;
      expect({ name, status: (await call(route, `Bearer ${SECRET}`)).status }).toEqual({ name, status: 200 });
      expect(touched.length).toBeGreaterThan(0);
    }
  });
});

describe("the Look of the Week post", () => {
  const week = crons.find((c) => c.name === "look-of-the-week")!.route;
  const post = (over: Record<string, unknown>) => ({
    id: "11111111-1111-4111-8111-111111111111", title: "Frost", author: "Kira", code: "ECA1:c2xvdCAwIDEK", gallery: [], ...over,
  });

  // All nine ways the role and the record can go, slow and broken included.
  it("goes out whatever becomes of the role and the record", async () => {
    for (const c of ["ok", "throws", "hangs"] as const) for (const r of ["ok", "throws", "hangs"] as const) {
      [crown, record, winner] = [c, r, { post: post({}), votes: 12 }];
      touched.length = pending.length = 0;
      posted = [];
      const slow = new Promise<null>((resolve) => setTimeout(resolve, 200, null));
      const answer = await Promise.race([call(week, `Bearer ${SECRET}`), slow]);
      expect({ c, r, body: await answer?.json() }).toEqual({ c, r, body: { posted: true, id: winner.post.id } });
      expect(posted).toHaveLength(1);
      expect([...touched].sort()).toEqual(["crown", "fetch", "lookOfTheWeek", "record"]);
      if (c !== "hangs" && r !== "hangs") await Promise.all(pending);
    }
  });

  it("pings nobody and stays inside Discord's limits, whatever a look is called", async () => {
    await fc.assert(fc.asyncProperty(
      fc.oneof(fc.string({ minLength: 3, maxLength: 80 }), fc.constantFrom("@everyone", "<@&123>", "@here look")),
      fc.option(fc.string({ minLength: 2, maxLength: 40 })), fc.string({ maxLength: 1200 }), fc.nat(),
      async (title, author, code, votes) => {
        winner = { post: post({ title, author, code: `ECA1:${code}` }), votes };
        posted = [];
        await call(week, `Bearer ${SECRET}`);
        expect(posted[0].allowed_mentions).toEqual({ parse: [] });
        const [embed] = posted[0].embeds as { title: string; description: string }[];
        expect(embed.title.length).toBeLessThanOrEqual(256);
        expect(embed.description.length).toBeLessThanOrEqual(4096);
      },
    ));
  });
});
