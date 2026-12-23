import { readdirSync, readFileSync } from "node:fs";
import * as fc from "fast-check";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PICTURES_HEADER, SHOT_HEADER, SYNC_HEADER, VERSION_HEADER } from "@/lib/game-sync/wire";

vi.mock("server-only", () => ({}));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "stub-key");

const DB_TEXT = "database text nobody should read";
type Answers = { broken: boolean; status: Record<string, string>; names: unknown[]; stored: boolean; picture: boolean };
let answers: Answers;
const asked: { fn: string; args: Record<string, unknown> }[] = [];
vi.mock("@/lib/supabase/anon", () => ({
  createAnonSupabase: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      asked.push({ fn, args });
      if (answers.broken) return { data: null, error: { message: DB_TEXT } };
      const status = answers.status[fn];
      if (fn === "game_link_claim") return { data: status, error: null };
      if (fn === "game_unlink" || fn === "game_set_character") return { data: null, error: null };
      const more = { path: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.avif", count: 3, names: answers.names, cursor: 9, more: false, acks: [], rejected: [], sets: [] };
      return { data: { ...(status === "ok" ? more : {}), status }, error: null };
    },
    storage: { from: () => ({ upload: async () => ({ error: answers.stored ? null : { message: DB_TEXT } }) }) },
  }),
}));
vi.mock("@/lib/data/compress", async (original) => ({
  ...(await original<typeof import("@/lib/data/compress")>()),
  compressScreenshot: async () => (answers.picture ? { full: Buffer.from("f"), thumb: Buffer.from("t"), small: Buffer.from("s") } : null),
}));
vi.mock("@/lib/releases", () => ({ latestRelease: async () => (answers.broken ? null : { version: "1.2.0" }) }));

const names = readdirSync("src/app/api/game", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const routes = Object.fromEntries(await Promise.all(names.map(async (n) =>
  [n, ((await import(`./${n}/route.ts`)) as { POST: (r: NextRequest) => Promise<Response> }).POST] as const)));

const TOKEN = `ecl_${"a".repeat(43)}`;
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

// What the overlay is written to understand: the wire file's own list of answers.
const SAYS: Record<string, [status: number, body: RegExp][]> = {
  link: [[200, /^ok ecl_[\w-]{43}$/], [403, /^invalid$/], [409, /^full$/], [413, /^too large$/], [503, /^unavailable$/]],
  sync: [[200, /^ok \d+ [01](\n(ack|rej|set|del) [^\n]+)*$/], [400, /^bad request$/], [401, /^unlinked$/], [413, /^too large$/], [429, /^busy$/], [503, /^unavailable$/]],
  unlink: [[200, /^ok$/], [401, /^unlinked$/], [503, /^unavailable$/]],
  shot: [
    [200, /^ok \d+$/], [400, /^bad-request$/], [401, /^unlinked$/], [404, /^missing$/], [409, /^(set|account)-full$/],
    [413, /^too-large$/], [415, /^unreadable$/], [429, /^busy$/], [503, /^unavailable$/],
  ],
  pictures: [[200, /^ok(\nnone [A-Za-z0-9+/=]+)*$/], [400, /^bad-request$/], [401, /^unlinked$/], [503, /^unavailable$/]],
  version: [[200, /^(current|update 1\.2\.0)$/], [400, /^bad-request$/]],
};

// Bodies near what the game sends, so they get past the first line, beside plain noise.
const line = fc.oneof(
  fc.constantFrom("cursor 0", "cursor -1", "cursor 99999999999999999", "label S2ly", "label !!", "who 2 1", "who 999 999", "code ABCD-EFGH", "code abcdef01", "code x", "build 1.0.0", "build dev", "del 0 S2ly", "junk"),
  fc.string({ maxLength: 40 }).map((n) => `set ${b64(n)}`),
  fc.string({ maxLength: 90 }).map((n) => `put 0 ${b64(n)} - ECA1:c2xvdCAwIDEK`),
  fc.uint8Array({ maxLength: 30 }).map((b) => `image ${Buffer.from(b).toString("base64")}`),
  fc.string({ maxLength: 60 }),
);
const body = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(fc.constantFrom(SYNC_HEADER, SHOT_HEADER, PICTURES_HEADER, VERSION_HEADER, "code ABCD-EFGH", ""), fc.array(line, { maxLength: 4 }), fc.constantFrom("\n", "\r\n")).map(([head, rest, end]) => [head, ...rest].join(end)) },
  { weight: 2, arbitrary: fc.string({ minLength: 1, maxLength: 20 }).map((n) => `${SHOT_HEADER}\nset ${b64(n)}\nimage /9j/4AAQ`) },
  fc.string({ maxLength: 2000 }),
);
const headers = fc.record({
  authorization: fc.oneof({ weight: 4, arbitrary: fc.constant(`Bearer ${TOKEN}`) }, fc.constantFrom("", "Bearer", "Bearer x", TOKEN, `Basic ${TOKEN}`, `Bearer ${TOKEN} x`)),
  "content-length": fc.constantFrom("0", "10", "-5", "999999999", "NaN"),
}, { requiredKeys: [] });
// Each function answers only with the words its migration has it say (checked below).
const database = fc.record({
  broken: fc.boolean(),
  status: fc.record({
    game_link_claim: fc.constantFrom("linked", "invalid", "full"), game_sync: fc.constantFrom("ok", "unlinked", "busy"),
    game_shot_begin: fc.constantFrom("ok", "unlinked", "missing", "set-full", "account-full", "busy"),
    game_shot_attach: fc.constantFrom("ok", "unlinked", "missing", "account-full"), game_sets_unpictured: fc.constantFrom("ok", "unlinked"),
  }) as fc.Arbitrary<Record<string, string>>,
  names: fc.array(fc.oneof(fc.string({ maxLength: 90 }), fc.constant(null), fc.nat()), { maxLength: 130 }),
  stored: fc.boolean(), picture: fc.boolean(),
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what the site answers the game", () => {
  it("covers every route there is", () => {
    expect(names.sort()).toEqual(Object.keys(SAYS).sort());
  });

  it("is always one the overlay knows, never cached, and never the token or the database's own words", async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...names), body, headers, database, async (name, sent, head, db) => {
      answers = db;
      asked.length = 0;
      const res = await routes[name](new NextRequest(`https://site.test/api/game/${name}`, { method: "POST", body: sent, headers: head as Record<string, string> }));
      const said = await res.text();
      expect({ name, status: res.status, said, known: SAYS[name].some(([status, text]) => status === res.status && text.test(said)) }).toMatchObject({ known: true });
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(said).not.toContain(DB_TEXT);
      expect(said).not.toContain(TOKEN);
      // Nothing reaches the database for a game that shows no token, nor does the token itself ever.
      expect(JSON.stringify(asked)).not.toContain(TOKEN);
      if (name !== "link" && name !== "version" && head.authorization !== `Bearer ${TOKEN}`) {
        expect(res.status).toBe(401);
        expect(asked).toEqual([]);
      }
    }), { numRuns: 3000 });
  });

  // The routes hand some of the database's words straight to the game, so a new one in a
  // migration needs a place in the route first.
  it("has a status for every word the database can answer with", () => {
    const sql = readdirSync("supabase/migrations").sort().map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"));
    const latest = (fn: string) => {
      const bodies = sql.flatMap((text) => [...text.matchAll(new RegExp(`create (?:or replace )?function public\\.${fn}\\b[\\s\\S]*?as (\\$\\w*\\$)([\\s\\S]*?)\\1`, "gi"))].map((m) => m[2]));
      return bodies.at(-1)!;
    };
    const words = (fn: string, pattern: RegExp) => new Set([...latest(fn).matchAll(pattern)].map((m) => m[1]));
    const known = (name: string) => (word: string) => word === "ok" || word === "linked" || SAYS[name].some(([, text]) => text.test(word));
    const status = /'status',\s*'([a-z-]+)'/g;
    for (const [name, fn, pattern] of [
      ["link", "game_link_claim", /return '([a-z-]+)'/g], ["sync", "game_sync", status], ["shot", "game_shot_begin", status],
      ["shot", "game_shot_attach", status], ["pictures", "game_sets_unpictured", status],
    ] as const) {
      const said = words(fn, pattern);
      expect({ fn, says: said.size > 0 }).toEqual({ fn, says: true });
      expect({ fn, unknown: [...said].filter((w) => !known(name)(w)) }).toEqual({ fn, unknown: [] });
    }
  });
});
