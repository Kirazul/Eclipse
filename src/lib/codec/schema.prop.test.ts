import * as fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mangled, outfit } from "@/test/codes";
import { CODE_MAX } from "@/lib/limits";
import { decodeOutfit, encodeOutfit, OUTFIT_TAG } from "./outfit";
import { CODE_TOO_LONG, outfitCodeSchema } from "./schema";

vi.mock("server-only", () => ({}));
// Counts what is read, so "refused before it is read" can be checked and not only timed.
const decoded = vi.hoisted(() => vi.fn());
vi.mock("./base64", async (original) => {
  const real = await original<typeof import("./base64")>();
  return { ...real, base64Decode: (text: string) => (decoded(), real.base64Decode(text)) };
});
const { lookWithCode, showcaseLook } = await import("@/lib/showcase-post");

const look = outfit.map((o) => encodeOutfit({ ...o, mountHidden: true }));
/** What the game's wire takes (wire.ts) and the game itself reads: one field with no space in it. */
const PLAIN = /^ECA1:[A-Za-z0-9+/]+={0,2}$/;

beforeEach(() => decoded.mockClear());

describe("a code someone sends in", () => {
  // A set's code goes to the game as one field of one line. The game reads an answer all or
  // nothing, so one stored code with a line break in it would stop every later sync.
  it("is stored in the spelling the database and the game's wire take, holding the same look", async () => {
    await fc.assert(
      fc.property(mangled(look), ({ code, text }) => {
        const r = outfitCodeSchema.safeParse(text);
        if (text.length > CODE_MAX) return;
        expect(r.success && r.data).toMatch(PLAIN);
        expect(decodeOutfit(r.data!)).toEqual(decodeOutfit(code));
        expect(outfitCodeSchema.parse(r.data)).toBe(r.data);
        expect(outfitCodeSchema.parse(code)).toBe(code);
      }),
      { numRuns: 300 },
    );
  });

  it("is refused past the limit before any of it is read, however good a code it is", async () => {
    const person = { id: "1", username: "shadow", global_name: null };
    await fc.assert(
      fc.property(look, fc.nat({ max: 300_000 }), fc.constantFrom("A", "=", " "), (code, over, fill) => {
        const long = code.replace(/=+$/, "") + fill.repeat(CODE_MAX + over);
        decoded.mockClear();
        expect(outfitCodeSchema.safeParse(long).error?.issues.map((i) => i.message)).toEqual([CODE_TOO_LONG]);
        // Discord posts are measured without their whitespace.
        if (fill === "A") {
          const post = { id: "2", timestamp: "2026-12-01T00:00:00Z", content: long, author: person, attachments: [{ url: "https://files.example/a.png", content_type: "image/png" }] };
          expect(lookWithCode(post, long, null, post.timestamp)).toEqual({ ok: false, why: "code" });
          expect(showcaseLook(post, new Map(), [post]).ok).toBe(false);
        }
        expect(decoded).not.toHaveBeenCalled();
      }),
      { numRuns: 60 },
    );
  });

  it("is never longer once stored than the limit it passed", async () => {
    // A code pasted without its tag gains it.
    for (let n = CODE_MAX - 8; n <= CODE_MAX; n++) {
      const bare = Buffer.from("slot 0 5\n#").toString("base64").slice(0, 12).padEnd(n, "A");
      const r = outfitCodeSchema.safeParse(bare);
      if (r.success) expect(r.data.length).toBeLessThanOrEqual(CODE_MAX);
      else expect(r.error.issues[0].message).toBe(CODE_TOO_LONG);
    }
    expect(OUTFIT_TAG).toHaveLength(5);
  });
});
