import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { checkSite } = await import("./site-check");

const BASE = "https://eclipse.test";
const LOOK = "0b6c3a52-1f6e-4c1e-9a43-2b1c8f0d7e11";

type Answer = { status?: number; body?: string; type?: string } | "down";
let answers: Record<string, Answer> = {};
const asked: { path: string; method: string }[] = [];

function healthy(): Record<string, Answer> {
  return {
    "/": {},
    "/community-gallery": { body: `<a href="/community-gallery/${LOOK}">A look</a>` },
    [`/community-gallery/${LOOK}`]: { body: `<meta property="og:image" content="${BASE}/community-gallery/${LOOK}/cover">` },
    [`/community-gallery/${LOOK}/cover`]: { type: "image/jpeg" },
    "/dressing-room": {},
    "/api/items?slot=0": { body: '[{"id":1}]', type: "application/json" },
    "/api/game/version": { body: "current", type: "text/plain" },
  };
}

function stubFetch() {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.slice(BASE.length);
    asked.push({ path, method: init?.method ?? "GET" });
    const answer = answers[path];
    if (answer === "down" || answer === undefined) throw new TypeError("fetch failed");
    return new Response(answer.body ?? "<html></html>", {
      status: answer.status ?? 200,
      headers: { "Content-Type": answer.type ?? "text/html" },
    });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  asked.length = 0;
});

describe("the daily site check", () => {
  it("finds nothing wrong when every page answers", async () => {
    answers = healthy();
    stubFetch();
    expect(await checkSite(BASE)).toEqual([]);
    // The game's own question is asked the way the game asks it.
    expect(asked).toContainEqual({ path: "/api/game/version", method: "POST" });
  });

  it("names a page that fails, with what it answered", async () => {
    answers = { ...healthy(), "/dressing-room": { status: 500 } };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([{ path: "/dressing-room", problem: "answered 500" }]);
  });

  it("names a page that does not answer at all", async () => {
    answers = { ...healthy(), "/": "down" };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([{ path: "/", problem: "did not answer" }]);
  });

  it("notices a Gallery that shows no looks, since the database is then out of reach", async () => {
    answers = { ...healthy(), "/community-gallery": { body: "<main></main>" } };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([{ path: "/community-gallery", problem: "shows no looks" }]);
  });

  it("opens a look and its picture, which need the database and the picture host", async () => {
    answers = { ...healthy(), [`/community-gallery/${LOOK}/cover`]: { type: "text/html" } };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([{ path: `/community-gallery/${LOOK}/cover`, problem: "is not a picture" }]);
  });

  it("asks no picture of a look that has none, since its cover is then a 404 on purpose", async () => {
    answers = { ...healthy(), [`/community-gallery/${LOOK}`]: {}, [`/community-gallery/${LOOK}/cover`]: { status: 404 } };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([]);
    expect(asked.map(({ path }) => path)).not.toContain(`/community-gallery/${LOOK}/cover`);
  });

  it("notices an item search that finds nothing", async () => {
    answers = { ...healthy(), "/api/items?slot=0": { body: "[]", type: "application/json" } };
    stubFetch();
    expect(await checkSite(BASE)).toEqual([{ path: "/api/items?slot=0", problem: "found no items" }]);
  });
});
