import { readFileSync, readdirSync } from "node:fs";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const PLAYERS = ["354266414397390858", "708022303841058907", "900000000000000001"];
const WEEK = "3333333333333333333";
let holder: string | null = null;
const leaving = new Set<string>();
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  discordIdOfLook: async (look: string) => PLAYERS[Number(look)] ?? null,
  swapRoleHolder: async (_: string, next: string | null) => {
    const previous = holder;
    holder = next;
    if (next) leaving.delete(next);
    if (previous && previous !== next) leaving.add(previous);
    return previous;
  },
  roleLeaving: async () => [...leaving],
  roleLeft: async (_: string, member: string) => void leaving.delete(member),
}));
const { crownLookOfTheWeek } = await import("./discord-roles");

/** The server, as Discord keeps it: who holds which role. */
const held = new Map<string, Set<string>>();
/** How Discord answers this week: as asked, with a refusal, or not at all. */
let discord: "up" | "refuses" | "down" = "up";
beforeEach(() => {
  discord = "up";
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubEnv("DISCORD_GUILD_ID", "1111111111111111111");
  vi.stubEnv("DISCORD_WEEK_ROLE_ID", WEEK);
  vi.stubEnv("DISCORD_CREATOR_ROLE_ID", "2222222222222222222");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (discord === "down") throw new TypeError("fetch failed");
    if (discord === "refuses") return new Response("{}", { status: 500 });
    const [, member, role] = /\/members\/(\d+)\/roles\/(\d+)$/.exec(url)!;
    const members = held.get(role) ?? held.set(role, new Set()).get(role)!;
    if (init.method === "PUT") members.add(member);
    else members.delete(member);
    return new Response(null, { status: 204 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the roles the bot hands out", () => {
  it("are the Look of the Week alone, held by this week's player and nobody else, whoever won before", async () => {
    const week = fc.constantFrom("0", "1", "2", "the game's own set", null);
    await fc.assert(fc.asyncProperty(fc.array(week, { minLength: 1, maxLength: 8 }), async (weeks) => {
      held.clear();
      leaving.clear();
      holder = null;
      for (const look of weeks) {
        await crownLookOfTheWeek(look);
        const player = PLAYERS[Number(look ?? NaN)];
        expect([...(held.get(WEEK) ?? [])]).toEqual(player ? [player] : []);
        expect([...held.keys()].filter((role) => role !== WEEK)).toEqual([]);
      }
    }));
  });

  it("are this week's player's alone once Discord answers again, however many weeks it failed", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const week = fc.record({ look: fc.constantFrom("0", "1", "2", null), discord: fc.constantFrom("up" as const, "refuses" as const, "down" as const) });
    await fc.assert(fc.asyncProperty(fc.array(week, { maxLength: 6 }), fc.constantFrom("0", "1", "2", null), async (weeks, last) => {
      held.clear();
      leaving.clear();
      holder = null;
      for (const w of [...weeks, { look: last, discord: "up" as const }]) {
        discord = w.discord;
        await crownLookOfTheWeek(w.look).catch(() => {});
      }
      expect([...(held.get(WEEK) ?? [])]).toEqual(last === null ? [] : [PLAYERS[Number(last)]]);
    }));
    quiet.mockRestore();
  });

  // Publishing a look once handed out a second role from several places.
  it("are given in one place only", () => {
    const users = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((f) => `src/${f.replaceAll("\\", "/")}`)
      .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && /\bsetRole\b|\/roles\/|_ROLE_ID/.test(readFileSync(f, "utf8")));
    expect(users.sort()).toEqual(["src/lib/discord-bot.ts", "src/lib/discord-roles.ts"]);
    const ids = readFileSync("src/lib/discord-roles.ts", "utf8").match(/DISCORD_\w*ROLE_ID/g);
    expect(new Set(ids)).toEqual(new Set(["DISCORD_WEEK_ROLE_ID"]));
  });
});
