import * as fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SCREENSHOTS } from "@/lib/limits";

vi.mock("server-only", () => ({}));
let locale = "en";
vi.mock("next-intl/server", () => ({ getLocale: async () => locale }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let sentHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => sentHeaders }));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", () => ({ after: (work: () => Promise<unknown>) => pending.push(Promise.resolve(work())) }));
vi.mock("@/lib/look-feed", () => ({ announceLook: async () => {} }));
vi.mock("@/lib/moderation-alert", () => ({ alertCommentReport: async () => {}, alertModerators: async () => {} }));

const copies: unknown[][] = [];
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  recordCopy: async (...args: unknown[]) => void copies.push(args),
}));

/** A database that takes everything or refuses everything, for a visitor or an account. */
let signedIn = false;
let takes = true;
const made: Record<string, unknown>[] = [];
const ME = { id: "00000000-0000-4000-8000-000000000001", name: "Kira", avatar: null, provider: "discord", moderator: false };
const POST = { id: "33333333-3333-4333-8333-333333333333", title: "Frost", code: "ECA1:c2xvdCAwIDEK", authorId: ME.id, gallery: [], tags: [], categories: [] };
vi.mock("@/lib/data", () => ({
  repository: new Proxy({}, {
    get: (_, name: string) => async (...args: unknown[]) => {
      if (name === "getAccount") return signedIn ? ME : null;
      if (name === "getOutfit") return args[0] === POST.id ? POST : null;
      if (name === "listOutfits") return { posts: [], total: 0 };
      if (name === "publicPictures") return {};
      if (/^list/.test(name) || name === "votedOn") return [];
      // As the database does: what is not an id names no row.
      const named = typeof args[0] === "string" || name === "createOutfit" || name === "uploadScreenshot";
      if (!takes || !signedIn || !named) return { ok: false, error: "Sign in to vote." };
      if (name === "createOutfit") {
        made.push(args[0] as Record<string, unknown>);
        return { ok: true, value: { ...POST, ...(args[0] as object) } };
      }
      if (name === "sendToGame") return { ok: true, value: { name: args[0], linked: true } };
      if (name === "uploadScreenshot") return { ok: true, value: `${ME.id}/00000000-0000-4000-8000-0000000000cc.avif` };
      return { ok: true, value: "x" };
    },
  }),
}));

const actions = (await import("./actions")) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const code = fc.oneof(
  fc.constantFrom("ECA1:c2xvdCAwIDI1OTMwNgo=", "ECW1:AAAA", "ECA1:", "constructor"),
  fc.stringMatching(/^[^\s]{1,12}$/).map((race) => `ECA1:${Buffer.from(`rlook ${race} m\n`).toString("base64")}`),
  fc.constantFrom("constructor", "toString", "__proto__").map((race) => `ECA1:${Buffer.from(`rlook ${race} m\n`).toString("base64")}`),
);
const anything = fc.oneof(fc.string(), code, fc.uuid(), fc.constant(POST.id), fc.anything(), fc.record({ code, name: fc.string(), isPublic: fc.boolean() }));
const form = fc.record({ code, name: fc.string({ maxLength: 250 }), isPublic: fc.constantFrom("true", "false"), setId: fc.string() }, { requiredKeys: [] }).chain((fields) =>
  fc.option(fc.uint8Array({ maxLength: 40 })).map((bytes) => {
    const f = new FormData();
    for (const [key, value] of Object.entries(fields)) f.set(key, value as string);
    if (bytes) f.set("picture", new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...bytes])]));
    return f;
  }));

/** True for what React can send back to a browser. */
function sendable(value: unknown): boolean {
  if (value === null || ["string", "number", "boolean", "undefined"].includes(typeof value)) return true;
  if (typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).every(sendable);
}

describe("every action the site exports", () => {
  // Anyone can call an action with anything: its types are only a promise the browser makes.
  it("answers in a shape a form can show, never an exception, whatever it is called with", { timeout: 60_000 }, async () => {
    const call = fc.tuple(fc.constantFrom(...Object.keys(actions)), fc.array(fc.oneof({ weight: 5, arbitrary: anything }, form), { maxLength: 3 }));
    await fc.assert(fc.asyncProperty(call, fc.boolean(), fc.boolean(), fc.constantFrom("en", "ru"), async ([name, args], account, accepts, reader) => {
      [signedIn, takes, locale] = [account, accepts, reader];
      const answer = await actions[name](...args);
      expect(sendable(answer)).toBe(true);
      const r = answer as { ok?: boolean; kind?: string; error?: unknown } | null | undefined;
      if (r?.ok === false || r?.kind === "error") {
        expect(typeof r.error).toBe("string");
        expect(r.error).not.toBe("");
      }
    }), { numRuns: 3000 });
  });

  it("lets a published look hold only what the publish form allows", { timeout: 60_000 }, async () => {
    [signedIn, takes, locale] = [true, true, "en"];
    let published = 0;
    await fc.assert(fc.asyncProperty(form, async (f) => {
      made.length = 0;
      await actions.saveLoadoutPictured(f);
      published += made.length;
      for (const look of made) {
        expect((look.title as string).length).toBeGreaterThanOrEqual(3);
        expect((look.title as string).length).toBeLessThanOrEqual(80);
        expect((look.gallery as string[]).length).toBeGreaterThanOrEqual(1);
        expect((look.gallery as string[]).length).toBeLessThanOrEqual(MAX_SCREENSHOTS);
      }
    }), { numRuns: 500 });
    expect(published).toBeGreaterThan(5);
  });
});

describe("a copied look", () => {
  it("is counted for the address the host reports, never for one the visitor sent", async () => {
    signedIn = false;
    await fc.assert(fc.asyncProperty(fc.oneof(fc.uuid(), anything), fc.option(fc.ipV4()), anything, async (id, address, extra) => {
      copies.length = pending.length = 0;
      sentHeaders = new Headers(address ? { "x-real-ip": address } : {});
      await actions.copiedLook(id, extra);
      await Promise.all(pending);
      for (const [look, visitor] of copies) expect([look, visitor]).toEqual([id, address]);
      if (!address) expect(copies).toEqual([]);
    }));
  });
});
