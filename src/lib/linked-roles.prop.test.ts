import * as fc from "fast-check";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const NOW = Date.parse("2026-11-20T06:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
type Link = { discord_id: string; access_token: string; refresh_token: string; expires_at: string; stats: { looks: number; upvotes: number; name: string | null } };
let links: Link[] = [];
const db: string[] = [];
let saves = true;
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  discordLinkSave: async (player: string) => (db.push(`save ${player}`), saves ? { looks: 1, upvotes: 0, name: null } : null),
  discordLinks: async () => links,
  discordLinkTokens: async (player: string) => void db.push(`tokens ${player}`),
  discordLinkForget: async (player: string) => void db.push(`forget ${player}`),
}));

type Answer = "ok" | "gone" | "limited" | "down" | "our fault" | "throws" | "not json";
const ANSWERS: Answer[] = ["ok", "gone", "limited", "down", "our fault", "throws", "not json"];
const answer = (how: Answer, ok: unknown) => {
  if (how === "throws") throw new TypeError("fetch failed");
  if (how === "ok") return Response.json(ok);
  if (how === "gone") return Response.json({ error: "invalid_grant" }, { status: 400 });
  if (how === "limited") return Response.json({ retry_after: 5 }, { status: 429 });
  if (how === "our fault") return Response.json({ error: "invalid_client" }, { status: 401 });
  return new Response("<html>", { status: how === "down" ? 502 : 400 });
};
let app: "ok" | "down" | "throws" = "ok";
let token: (body: URLSearchParams) => Answer = () => "ok";
let me: Answer = "ok";
let push: (bearer: string) => Answer = () => "ok";
const calls: { url: string; body: string; authorization: string }[] = [];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DISCORD_CLIENT_SECRET", "client-secret");
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const authorization = new Headers(init.headers).get("authorization") ?? "";
    calls.push({ url, body: init.body ? String(init.body) : "", authorization });
    if (url.endsWith("/applications/@me")) return answer(app, { id: "1400000000000000001" });
    if (url.endsWith("/oauth2/token")) return answer(token(new URLSearchParams(String(init.body))), { access_token: "fresh", refresh_token: "fresh-r", expires_in: 604800 });
    if (url.endsWith("/users/@me")) return answer(me, { id: "354266414397390858" });
    return answer(push(authorization), {});
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The module keeps the app's id once it has it, so each case that breaks it starts over. */
async function fresh() {
  vi.resetModules();
  const lib = await import("./linked-roles");
  const { GET: start } = await import("@/app/api/discord/linked-roles/route");
  const { GET: callback } = await import("@/app/api/discord/linked-roles/callback/route");
  return { ...lib, start, callback };
}

const player = fc.record({
  id: fc.stringMatching(/^[1-9][0-9]{17}$/), leftMs: fc.integer({ min: -3 * DAY, max: 7 * DAY }),
  renew: fc.constantFrom(...ANSWERS), push: fc.constantFrom(...ANSWERS),
  stats: fc.record({ looks: fc.nat(), upvotes: fc.nat(), name: fc.option(fc.string({ maxLength: 200 })) }),
});

describe("the daily Linked Roles run", () => {
  it("forgets a player only when Discord says they removed it, and one player's trouble is nobody else's", async () => {
    const { syncLinkedRoles } = await fresh();
    await fc.assert(fc.asyncProperty(fc.uniqueArray(player, { selector: (p) => p.id, maxLength: 6 }), async (players) => {
      links = players.map((p) => ({
        discord_id: p.id, access_token: `held-${p.id}`, refresh_token: `renew-${p.id}`,
        expires_at: new Date(NOW + p.leftMs).toISOString(), stats: p.stats,
      }));
      db.length = calls.length = 0;
      const byRefresh = new Map(players.map((p) => [`renew-${p.id}`, p]));
      let last = players[0];
      token = (body) => (last = byRefresh.get(body.get("refresh_token")!)!).renew;
      push = (bearer) => (players.find((p) => bearer === `Bearer held-${p.id}`) ?? last).push;

      const done = await syncLinkedRoles(NOW);
      const renews = (p: (typeof players)[number]) => p.leftMs < DAY;
      const gone = players.filter((p) => renews(p) && p.renew === "gone");
      const pushed = players.filter((p) => (!renews(p) || p.renew === "ok") && p.push === "ok");
      expect(db.filter((d) => d.startsWith("forget"))).toEqual(gone.map((p) => `forget ${p.id}`));
      expect(done).toEqual({ pushed: pushed.length, forgotten: gone.length });
      // The app's secret goes to the token endpoint alone, a player's token never into a body it does not belong in.
      for (const c of calls) {
        if (!c.url.endsWith("/oauth2/token")) expect(c.body).not.toMatch(/client-secret|held-|renew-/);
        expect(c.url).toMatch(/^https:\/\/discord\.com\/api\/v10\//);
      }
    }), { numRuns: 300 });
  });
});

describe("connecting an account", () => {
  const STATUSES = ["ok", "no-account", "failed", "off"];
  const statusOf = (r: Response) => {
    const to = new URL(r.headers.get("location")!);
    expect(to.pathname).toBe("/linked-roles");
    return to.searchParams.get("status");
  };

  it("always ends on the page that says how it went, and asks Discord nothing for a state this browser did not start", async () => {
    const { callback, STATE_COOKIE } = await fresh();
    const word = fc.option(fc.constantFrom("", "abc", "s1", "s2"), { nil: undefined });
    await fc.assert(fc.asyncProperty(
      word, word, word, fc.constantFrom(...ANSWERS), fc.constantFrom(...ANSWERS), fc.constantFrom(...ANSWERS), fc.boolean(), fc.constantFrom("ok", "down", "throws") as fc.Arbitrary<typeof app>,
      async (code, state, cookie, t, m, p, hasAccount, a) => {
        [token, me, push, saves, app] = [() => t, m, () => p, hasAccount, a];
        db.length = calls.length = 0;
        const query = new URLSearchParams({ ...(code === undefined ? {} : { code }), ...(state === undefined ? {} : { state }) });
        const r = await callback(new NextRequest(`https://site.test/api/discord/linked-roles/callback?${query}`, {
          headers: cookie === undefined ? {} : { cookie: `${STATE_COOKIE}=${cookie}` },
        }));
        const status = statusOf(r);
        expect(STATUSES).toContain(status);
        expect(r.headers.get("set-cookie")).toMatch(new RegExp(`^${STATE_COOKIE}=;`));
        if (!code || !state || state !== cookie) {
          expect(status).toBe("failed");
          expect(calls).toEqual([]);
          expect(db).toEqual([]);
        }
        if (status === "ok") expect([t, m, p, hasAccount]).toEqual(["ok", "ok", "ok", true]);
      },
    ), { numRuns: 500 });
  });

  it("starts at Discord with a state only this browser holds, or says it failed when Discord does not answer", async () => {
    for (const how of ["ok", "down", "throws"] as const) {
      app = how;
      const { start, STATE_COOKIE } = await fresh();
      const r = await start();
      if (how !== "ok") {
        expect(statusOf(r)).toBe("failed");
        continue;
      }
      const to = new URL(r.headers.get("location")!);
      expect(to.origin + to.pathname).toBe("https://discord.com/oauth2/authorize");
      expect(r.headers.get("set-cookie")).toContain(`${STATE_COOKIE}=${to.searchParams.get("state")}`);
      expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/i);
      expect(to.searchParams.get("scope")).toBe("role_connections.write identify");
    }
  });
});
