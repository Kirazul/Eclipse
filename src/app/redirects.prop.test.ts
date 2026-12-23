import { readdirSync } from "node:fs";
import * as fc from "fast-check";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "stub-key");

let exchanges = true;
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: exchanges ? null : new Error("used code") }),
      signInWithOAuth: async ({ options }: { options: { redirectTo: string } }) => ({
        data: { url: `https://stub.supabase.co/auth/v1/authorize?redirect_to=${encodeURIComponent(options.redirectTo)}` },
        error: null,
      }),
      signOut: async () => ({ error: null }),
    },
  }),
}));
let randomId: string | null = null;
vi.mock("@/lib/data", () => ({ repository: { randomLookId: async () => randomId } }));
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  discordLinkSave: async () => ({ looks: 1, upvotes: 2, name: "Kira" }),
}));

const { safeNext } = await import("@/lib/account");
const { GET: callback } = await import("./auth/callback/route");
const { GET: login } = await import("./auth/login/route");
const { middleware, config } = await import("@/middleware");
const { GET: random } = await import("./community-gallery/random/route");
const { default: nextConfig } = await import("../../next.config");

const SITE = "https://site.test";
const location = (r: Response) => new URL(r.headers.get("location")!);

// Text built from the pieces that change what a URL means, beside plain noise.
const piece = fc.constantFrom("/", "//", "\\", ".", "..", "%2e", "%2F", "%5C", "\t", "\n", "\r", " ", "@", ":", "?", "#", "https:", "javascript:", "evil.test", "evil.test:80", "a", "loadouts");
const tricky = fc.array(piece, { maxLength: 8 }).map((parts) => parts.join(""));
const address = fc.oneof(tricky, tricky.map((t) => `/${t}`), fc.string(), fc.webUrl());

beforeEach(() => {
  exchanges = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the page a sign-in returns to", () => {
  it("is on this site, whatever was asked for", async () => {
    await fc.assert(fc.property(address, (value) => {
      expect(new URL(safeNext(value), SITE).origin).toBe(SITE);
    }), { numRuns: 3000 });
  });

  it("does not change when it is checked a second time", async () => {
    await fc.assert(fc.property(address, (value) => {
      expect(safeNext(safeNext(value))).toBe(safeNext(value));
    }), { numRuns: 3000 });
  });

  it("is the page itself, search and all, for any page of the site", async () => {
    const segment = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
    await fc.assert(fc.property(fc.array(segment, { minLength: 1, maxLength: 4 }), fc.option(segment), (path, q) => {
      const page = `/${path.join("/")}${q ? `?q=${q}` : ""}`;
      expect(safeNext(page)).toBe(page);
    }));
  });

  it("is where the callback lands for any cookie and any answer from the provider", async () => {
    await fc.assert(fc.asyncProperty(address, fc.boolean(), fc.dictionary(fc.constantFrom("code", "error", "next", "auth"), fc.string()), async (next, works, query) => {
      exchanges = works;
      const r = await callback(new NextRequest(`${SITE}/auth/callback?${new URLSearchParams(query)}`, {
        headers: { cookie: `eclipse-auth-next=${encodeURIComponent(next)}` },
      }));
      expect(location(r).origin).toBe(SITE);
      expect(["signed-in", "failed", "cancelled"]).toContain(location(r).searchParams.get("auth"));
    }), { numRuns: 500 });
  });

  it("is remembered as an address on this site, and the provider only ever returns to the callback", async () => {
    await fc.assert(fc.asyncProperty(fc.option(address), fc.oneof(fc.constant("discord"), fc.string()), async (next, provider) => {
      const query = new URLSearchParams({ provider, ...(next === null ? {} : { next }) });
      const r = await login(new NextRequest(`${SITE}/auth/login?${query}`));
      if (provider !== "discord") {
        expect(location(r).href).toBe(`${SITE}/community-gallery`);
        return;
      }
      expect(location(r).searchParams.get("redirect_to")).toBe(`${SITE}/auth/callback`);
      const kept = decodeURIComponent(/^eclipse-auth-next=([^;]*)/.exec(r.headers.get("set-cookie")!)![1]);
      expect(new URL(kept, SITE).origin).toBe(SITE);
    }), { numRuns: 500 });
  });
});

describe("a sign-in that lands on the home page", () => {
  const params = fc.array(fc.tuple(fc.constantFrom("code", "error", "error_description", "q", "ref"), fc.string()), { maxLength: 5 });

  it("goes to the callback with everything it carried, and any other visit stays where it is", async () => {
    const pages = fc.constantFrom("/", "/loadouts", "/community-gallery", "/auth/callback", "/search");
    await fc.assert(fc.asyncProperty(pages, params, async (page, query) => {
      const r = await middleware(new NextRequest(`${SITE}${page}?${new URLSearchParams(query)}`));
      const signIn = page === "/" && query.some(([key]) => key === "code" || key === "error");
      if (!signIn) {
        expect(r.headers.get("location")).toBeNull();
        return;
      }
      expect(location(r).origin + location(r).pathname).toBe(`${SITE}/auth/callback`);
      expect([...location(r).searchParams]).toEqual([...new URLSearchParams(query)]);
    }), { numRuns: 500 });
  });
});

describe("a random look", () => {
  it("opens that look, or the Gallery when there is none", async () => {
    await fc.assert(fc.asyncProperty(fc.option(fc.uuid()), async (id) => {
      randomId = id;
      const to = location(await random(new Request(`${SITE}/community-gallery/random`)));
      expect(to.href).toBe(id ? `${SITE}/community-gallery/${id}` : `${SITE}/community-gallery`);
    }));
  });
});

// Every address the site answers, from the files that answer them.
const routes = readdirSync("src/app", { recursive: true, encoding: "utf8" })
  .map((f) => `/${f.replaceAll("\\", "/")}`)
  .filter((f) => /\/(page\.tsx|route\.ts)$/.test(f))
  .map((f) => f.replace(/\/(page\.tsx|route\.ts)$/, "") || "/");
const answers = (path: string) =>
  routes.some((route) => new RegExp(`^${route.replace(/\[[^\]]+\]/g, "[^/]+")}$`).test(path));

describe("old addresses", () => {
  it("each lead to a page there is in one step, or to the project's own releases", async () => {
    const list = await nextConfig.redirects!();
    expect(list.length).toBeGreaterThan(5);
    for (const { source, destination } of list) {
      if (/^https?:/.test(destination)) {
        expect(destination).toMatch(/^https:\/\/github\.com\/Kirazul\/Eclipse\/releases\//);
        continue;
      }
      const path = destination.split("?")[0].replace(/:\w+/g, "some-id");
      expect({ source, answers: answers(path) }).toEqual({ source, answers: true });
      expect({ source, again: list.some((r) => new RegExp(`^${r.source.replace(/:\w+/g, "[^/]+")}$`).test(path)) }).toEqual({ source, again: false });
      expect({ source, shadowed: answers(source.replace(/:\w+/g, "some-id")) }).toEqual({ source, shadowed: false });
    }
  });
});

describe("the session refresh", () => {
  it("runs in front of every page and route, and in front of none of the 3D engine's files", () => {
    const [matcher] = config.matcher.map((m) => new RegExp(`^${m}$`));
    expect(routes.length).toBeGreaterThan(30);
    for (const route of routes) expect({ route, runs: matcher.test(route.replace(/\[[^\]]+\]/g, "some-id")) }).toEqual({ route, runs: true });
    for (const file of ["/basis/basis_transcoder.wasm", "/gpu/table.bin", "/assets/img/og-image.jpg", "/_next/static/chunks/a.js", "/icons/a.webp"]) {
      expect({ file, runs: matcher.test(file) }).toEqual({ file, runs: false });
    }
  });
});
