import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { codeAfter, codeIn, lookWithCode, showcaseLook } = await import("./showcase-post");
type Message = import("./showcase-post").ShowcaseMessage;

const encode = (lines: string) => `ECA1:${Buffer.from(lines).toString("base64")}`;
const slots = fc.array(fc.tuple(fc.nat(18), fc.integer({ min: 1, max: 1_100_000 })), { minLength: 1, maxLength: 19 })
  .map((all) => all.map(([slot, item]) => `slot ${slot} ${item}\n`).join(""));
/** A code that ends in padding, so its end can be told from the words after it. */
const padded = slots.map((s) => (s.length % 3 === 0 ? `${s}\n` : s)).map(encode);
const words = fc.oneof(fc.constantFrom("", "here it is", "frost dk", "thx!", "enjoy :)", "<@354266414397390858>", "ты"), fc.string({ maxLength: 40 }))
  .filter((w) => !/ECA1:|=/.test(w));

const KIRA = { id: "354266414397390858", username: "kira", global_name: null };
const SEOL = { id: "708022303841058907", username: "seol", global_name: null };
const PIC = { url: "https://cdn.discordapp.com/a.png", content_type: "image/png" };
const message = (over: Partial<Message>): Message => ({ id: "1", timestamp: "2026-11-10T12:00:00.000Z", content: "", author: KIRA, attachments: [], ...over });

describe("the code in a Discord post", () => {
  it("is found exactly, whatever is written around it", async () => {
    await fc.assert(fc.property(words, padded, words, fc.constantFrom(" ", "\n", "\n\n"), (before, code, after, gap) => {
      expect(codeIn([before, code, after].join(gap))).toBe(code);
    }), { numRuns: 1000 });
  });

  it("is found whole when Discord wrapped it", async () => {
    await fc.assert(fc.property(slots.map(encode), fc.array(fc.nat(400), { maxLength: 5 }), (code, breaks) => {
      let wrapped = code;
      for (const at of breaks) if (at > 5 && at < wrapped.length) wrapped = `${wrapped.slice(0, at)}\n${wrapped.slice(at)}`;
      expect(codeIn(wrapped)).toBe(code);
    }));
  });
});

describe("the look a post becomes", () => {
  it("is the poster's own: their name, their picture, and a title and caption the database takes", async () => {
    const name = fc.option(fc.string({ minLength: 1, maxLength: 60 }));
    await fc.assert(fc.property(padded, words, name, fc.nat(9), fc.boolean(), (code, caption, display, shots, bot) => {
      const m = message({
        content: `${caption}\n${code}`, author: { ...KIRA, global_name: display, bot },
        attachments: Array(shots).fill(PIC),
      });
      const made = showcaseLook(m, new Map(), [m]);
      expect(made.ok).toBe(!bot && shots > 0);
      if (!made.ok) return;
      const { look } = made;
      expect(look.discordId).toBe(KIRA.id);
      expect(look.code).toBe(code);
      expect(look.pictures.length).toBe(Math.min(shots, 6));
      expect(look.name.length).toBeLessThanOrEqual(40);
      expect(look.title.length).toBeGreaterThanOrEqual(3);
      expect(look.title.length).toBeLessThanOrEqual(80);
      expect(`${look.title}${look.description ?? ""}`).not.toMatch(/ECA1:|<@[!&]?\d+>/);
      expect((look.description ?? "").length).toBeLessThanOrEqual(500);
    }), { numRuns: 500 });
  });

  it("never takes another player's code or picture", async () => {
    const line = fc.record({ by: fc.constantFrom(KIRA, SEOL), pic: fc.boolean(), code: fc.option(padded), replyTo: fc.option(fc.nat(5)), minutes: fc.nat(90) });
    await fc.assert(fc.property(fc.array(line, { minLength: 1, maxLength: 6 }), (lines) => {
      const all = lines.map((l, i) => message({
        id: String(i), author: l.by, attachments: l.pic ? [PIC] : [], content: l.code ?? "hi",
        timestamp: new Date(Date.UTC(2026, 10, 10) + lines.slice(0, i + 1).reduce((t, x) => t + x.minutes * 60_000, 0)).toISOString(),
        ...(l.replyTo !== null && l.replyTo < i ? { message_reference: { message_id: String(l.replyTo) } } : {}),
      }));
      const byId = new Map(all.map((m) => [m.id, m]));
      for (const m of all) {
        const made = showcaseLook(m, byId, all);
        if (!made.ok) continue;
        expect(made.look.discordId).toBe(m.author.id);
        const own = all.filter((x) => x.author.id === m.author.id && x.attachments.length);
        expect(own.some((x) => x.timestamp === made.look.createdAt)).toBe(true);
      }
      const [first, ...later] = all;
      if (first.attachments.length) expect([first.author.id, undefined]).toContain(codeAfter(first, later)?.author.id);
    }), { numRuns: 500 });
  });

  it("is refused without a picture, for a bot, or for a code that does not read", async () => {
    await fc.assert(fc.property(fc.oneof(padded, fc.string()), fc.boolean(), fc.boolean(), (typed, pictured, bot) => {
      const made = lookWithCode(message({ attachments: pictured ? [PIC] : [], author: { ...KIRA, bot } }), typed, null, "2026-11-10T12:00:00.000Z");
      if (!pictured || bot) expect(made).toEqual({ ok: false, why: "picture" });
      else if (codeIn(typed) === null) expect(made).toEqual({ ok: false, why: "code" });
      else if (made.ok) expect(made.look.code).toBe(codeIn(typed));
    }));
  });
});
