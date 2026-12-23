import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cleanText, commentPage, commentSchema, descriptionSchema } from "./comments";
import { COMMENT_MAX, DESCRIPTION_MAX } from "./limits";

const piece = fc.constantFrom("a", " ", "\n", "\r\n", "\r", "\t", "\u0000", "\u0001", "\u000b", "\u007f", "<b>", "@everyone");
const typed = fc.oneof(fc.array(piece, { maxLength: 30 }).map((p) => p.join("")), fc.string({ maxLength: 700, unit: "binary" }));

describe("what a comment is stored as", () => {
  it("has no control characters, no two blank lines together and no space around it", async () => {
    await fc.assert(fc.property(typed, (text) => {
      const clean = cleanText(text);
      expect(clean).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
      expect(clean).not.toContain("\n\n\n");
      expect(clean).not.toMatch(/^[ \n]|[ \n]$/);
    }), { numRuns: 1000 });
  });

  it("does not change when it is cleaned again, and loses nothing a player can see", async () => {
    await fc.assert(fc.property(typed, (text) => {
      expect(cleanText(cleanText(text))).toBe(cleanText(text));
      const seen = (s: string) => s.replace(/[\u0000-\u0020\u007f]/g, "");
      expect(seen(cleanText(text))).toBe(seen(text));
    }), { numRuns: 1000 });
  });

  // Cleaning runs before the length is checked, so its cost must not grow with the square of it.
  it("is cleaned quickly, however many blanks are pasted into it", () => {
    const start = performance.now();
    cleanText(`a${" ".repeat(200_000)}b`);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("is accepted exactly when something is left and it fits", async () => {
    await fc.assert(fc.property(typed, (text) => {
      const length = cleanText(text).length;
      expect(commentSchema.safeParse(text).success).toBe(length > 0 && length <= COMMENT_MAX);
      expect(descriptionSchema.safeParse(text).success).toBe(length <= DESCRIPTION_MAX);
    }));
  });
});

describe("the page of comments a link asks for", () => {
  it("is a whole number from 1 up, whatever the link says", async () => {
    const param = fc.oneof(fc.string(), fc.integer().map(String), fc.constantFrom("01", "1e3", "Infinity", "10001", "１"), fc.array(fc.string()), fc.constant(undefined));
    await fc.assert(fc.property(param, (value) => {
      const page = commentPage(value);
      expect(Number.isInteger(page) && page >= 1 && page <= 10_000).toBe(true);
    }));
    await fc.assert(fc.property(fc.integer({ min: 1, max: 10_000 }), (n) => {
      expect(commentPage(String(n))).toBe(n);
    }));
  });
});
