import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const WINNER = "354266414397390858";
const BEFORE = "708022303841058907";
const GUILD = "1111111111111111111";
const WEEK = "3333333333333333333";

let holder: string | null = null;
const leaving = new Set<string>();
let lookOwner: Record<string, string | null> = {};
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  discordIdOfLook: async (look: string) => lookOwner[look] ?? null,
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

const roles = await import("./discord-roles");

const calls: string[] = [];
let status = 204;

beforeEach(() => {
  holder = null;
  leaving.clear();
  lookOwner = { "look-1": WINNER, "set-1": null };
  calls.length = 0;
  status = 204;
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubEnv("DISCORD_WEEK_ROLE_ID", WEEK);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url.replace("https://discord.com/api/v10", "")}`);
    return new Response(status === 204 ? null : "{}", { status });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const role = (method: string, member: string, id: string) => `${method} /guilds/${GUILD}/members/${member}/roles/${id}`;

describe("the Look of the Week role", () => {
  it("passes from last week's player to this week's", async () => {
    holder = BEFORE;
    await roles.crownLookOfTheWeek("look-1");
    expect(calls).toEqual([role("DELETE", BEFORE, WEEK), role("PUT", WINNER, WEEK)]);
  });

  it("goes back in a quiet week, and is not taken from a player who wins again", async () => {
    holder = WINNER;
    await roles.crownLookOfTheWeek("look-1");
    expect(calls).toEqual([role("PUT", WINNER, WEEK)]);
    calls.length = 0;
    await roles.crownLookOfTheWeek(null);
    expect(calls).toEqual([role("DELETE", WINNER, WEEK)]);
    expect(holder).toBeNull();
  });

  it("goes to nobody when the winner is one of the game's own sets", async () => {
    await roles.crownLookOfTheWeek("set-1");
    expect(calls).toEqual([]);
  });
});

describe("with a piece of the setup missing", () => {
  it("hands nothing out", async () => {
    vi.stubEnv("DISCORD_WEEK_ROLE_ID", "");
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    await roles.crownLookOfTheWeek("look-1");
    expect(calls).toEqual([]);
  });
});
