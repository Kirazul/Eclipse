import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { anyText, INHERITED, outfit } from "@/test/codes";
import { decodeOutfit, encodeOutfit, plainCode } from "@/lib/codec/outfit";
import { RACE_LABEL } from "@/lib/domain";
import type { ShowcaseMessage } from "./showcase-post";

vi.mock("server-only", () => ({}));
const { codeAfter, codeIn, lookWithCode, pictureFor, said, showcaseLook } = await import("./showcase-post");

const IMAGE = { url: "https://files.example/a.png", content_type: "image/png" };
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 10) + minutes * 60_000).toISOString();
const person = (id: string, name: string | null = null) => ({ id, username: "shadow", global_name: name });
const post = (over: Partial<ShowcaseMessage>): ShowcaseMessage => ({ id: "1", timestamp: at(0), content: "", author: person("1"), attachments: [IMAGE], ...over });

const look = outfit.map((o) => encodeOutfit({ ...o, mountHidden: true }));
const words = fc.array(fc.constantFrom("Frost", "knight", "hope", "you", "like", "it", "transmog", "\u{1f600}"), { maxLength: 8 }).map((w) => w.join(" "));
const wrapped = (code: string, every: number) => code.replace(new RegExp(`(.{${every}})(?=.)`, "g"), "$1\n");

/** A channel: a few players, some with pictures, replying to anything, themselves included. */
const channel = fc
  .array(fc.record({ who: fc.nat({ max: 2 }), picture: fc.boolean(), gap: fc.nat({ max: 50 }), reply: fc.option(fc.nat({ max: 9 })), code: fc.boolean() }), { minLength: 1, maxLength: 10 })
  .map((list) => {
    let now = 0;
    return list.map((m, i) => post({
      id: String(i), timestamp: at((now += m.gap)), author: person(String(m.who)), attachments: m.picture ? [IMAGE] : [],
      content: m.code ? "ECA1:c2xvdCAxNSA0MjAK" : "", ...(m.reply === null ? {} : { message_reference: { message_id: String(m.reply) } }),
    }));
  });

describe("a code in a Discord post", () => {
  // Padded or not: a third of codes need no padding, and players leave it off others.
  it("is found whole when Discord wrapped it, and none of it is taken for the caption, nor the caption for it", async () => {
    await fc.assert(
      fc.property(fc.tuple(look, fc.boolean()).map(([c, bare]) => (bare ? c.replace(/=+$/, "") : c)), words, words, fc.integer({ min: 1, max: 60 }), (code, before, after, every) => {
        const content = `${before}\n${wrapped(code, every).replace(/^[^:]*:/, (tag) => tag.replace(/\n/g, ""))}\n${after}`;
        expect(codeIn(content)).toBe(plainCode(code));
        expect(said(post({ content }))).toBe([before, after].join("\n\n").trim());
      }),
      { numRuns: 1000 },
    );
  });

  it("is found alone in its post, whatever its length", async () => {
    await fc.assert(fc.property(look, fc.constantFrom(" ", "\n", ""), (code, gap) => {
      expect(codeIn(gap + code + gap)).toBe(code);
      expect(said(post({ content: gap + code + gap }))).toBe("");
    }));
  });
});

describe("the look a post makes", () => {
  it("fits the database's columns, whoever posted it and whatever they wrote", async () => {
    const text = fc.oneof(anyText, words, fc.string({ unit: "grapheme", minLength: 480, maxLength: 520 }), fc.string({ unit: "grapheme", minLength: 36, maxLength: 44 }));
    await fc.assert(
      fc.property(look, text, text.map((t) => t || null), (code, caption, name) => {
        const m = post({ content: caption, author: person("1", name) });
        const made = lookWithCode(m, code, null, at(1));
        if (!made.ok) throw new Error(made.why);
        const l = made.look;
        expect(l.name.length).toBeLessThanOrEqual(40);
        expect(l.title.length).toBeGreaterThanOrEqual(3);
        expect(l.title.length).toBeLessThanOrEqual(80);
        expect((l.description ?? "").length).toBeLessThanOrEqual(500);
        // Half an emoji is not text, and the database refuses the whole look for it.
        if (caption.isWellFormed()) expect(l.title.isWellFormed() && (l.description ?? "").isWellFormed()).toBe(true);
        if (name?.isWellFormed()) expect(l.name.isWellFormed()).toBe(true);
        expect(l.race === null || Object.keys(RACE_LABEL).includes(l.race)).toBe(true);
        expect(decodeOutfit(l.code)).toEqual(decodeOutfit(code));
      }),
      { numRuns: 500 },
    );
  });

  it.each(INHERITED)("has no race when its code names one called %s", (race) => {
    const code = `ECA1:${Buffer.from(`rlook ${race} m\n`).toString("base64")}`;
    const made = showcaseLook(post({ content: code }), new Map(), []);
    expect(made).toMatchObject({ ok: true, look: { race: null, title: "Transmog" } });
  });

  it("shows only a picture of its own player's, from the code's own thread or the hour before", async () => {
    await fc.assert(
      fc.property(channel, (messages) => {
        const byId = new Map(messages.map((m) => [m.id, m]));
        for (const [i, m] of messages.entries()) {
          const picture = pictureFor(m, byId, messages.slice(0, i + 1));
          if (!picture) continue;
          expect(picture.author.id).toBe(m.author.id);
          expect(picture.attachments).not.toHaveLength(0);
        }
        const later = codeAfter(messages[0], messages.slice(1));
        if (later) expect(later.author.id).toBe(messages[0].author.id);
      }),
      { numRuns: 500 },
    );
  });
});
