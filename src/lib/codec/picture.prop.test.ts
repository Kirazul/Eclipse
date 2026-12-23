import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { anyText, mangled, outfit } from "@/test/codes";
import { codeWithPicture } from "@/lib/code-with-picture";
import { decodeOutfit, encodeOutfit } from "./outfit";
import { asPicture, base64FromBytes, bytesFromBase64, joinCode, MAX_PICTURE_BYTES, pictureType, splitCode } from "./picture";

const HEADS = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};
const bytes = fc.uint8Array({ maxLength: 200 });
const picture = fc.tuple(fc.constantFrom(...Object.values(HEADS)), bytes).map(([head, rest]) => Uint8Array.from([...head, ...rest]));
const look = outfit.map((o) => encodeOutfit({ ...o, mountHidden: true }));

describe("picture bytes as base64", () => {
  it("come back whole, padded or not, and are the platform's encoding", async () => {
    await fc.assert(
      fc.property(bytes, (b) => {
        const text = base64FromBytes(b);
        expect(text).toBe(Buffer.from(b).toString("base64"));
        expect(bytesFromBase64(text)).toEqual(b);
        expect(bytesFromBase64(text.replace(/=+$/, ""))).toEqual(b);
      }),
    );
  });

  it("are bytes or nothing for any text, and never more than were allowed", async () => {
    await fc.assert(
      fc.property(fc.oneof(anyText, fc.base64String()), fc.nat({ max: 40 }), (text, max) => {
        const b = bytesFromBase64(text, max);
        if (b) expect(b.length).toBeLessThanOrEqual(max);
      }),
      { numRuns: 500 },
    );
  });

  it("are a picture only by how they begin and how many there are", async () => {
    await fc.assert(
      fc.property(fc.oneof(bytes, picture), (b) => {
        const type = pictureType(b);
        const begins = (Object.keys(HEADS) as (keyof typeof HEADS)[]).filter((t) =>
          HEADS[t].every((v, i) => (t === "image/webp" && i >= 4 && i < 8) || b[i] === v) && b.length >= HEADS[t].length);
        expect(begins).toEqual(type ? [type] : []);
        expect(asPicture(b)).toEqual(type ? { bytes: b, type } : null);
      }),
      { numRuns: 500 },
    );
    for (const head of Object.values(HEADS)) {
      const largest = new Uint8Array(MAX_PICTURE_BYTES + 1);
      largest.set(head);
      expect(asPicture(largest)).toBeNull();
      expect(asPicture(largest.subarray(0, MAX_PICTURE_BYTES))).not.toBeNull();
    }
  });
});

describe("a look and its picture as one code", () => {
  it("splits into exactly the look and the picture that were joined, wrapped or not", async () => {
    await fc.assert(
      fc.property(look, picture, fc.integer({ min: 1, max: 80 }), (code, pic, every) => {
        const joined = joinCode(code, pic);
        const split = splitCode(joined.replace(new RegExp(`(.{${every}})`, "g"), "$1\r\n "));
        expect(split.look).toBe(code);
        expect(split.picture?.bytes).toEqual(pic);
        // A second picture never joins the first.
        expect(joinCode(joined, pic)).toBe(joined);
        expect(joinCode(joined, null)).toBe(code);
      }),
    );
  });

  // The browser splits what is pasted and sends the look alone, so the server must read from
  // that what it would have read from the whole.
  it("holds the same look whole or split", async () => {
    await fc.assert(
      fc.property(mangled(look), fc.option(picture), ({ text }, pic) => {
        const whole = pic ? `${text}~P1:${base64FromBytes(pic)}` : text;
        expect(decodeOutfit(splitCode(whole).look)).toEqual(decodeOutfit(whole));
      }),
    );
  });

  it("splits any text without failing, and never leaves a section on the look", async () => {
    await fc.assert(
      fc.property(fc.array(fc.oneof(anyText, fc.constantFrom("~", "~P1:", "P1:/9j/", "~p1:/9j/4AAQ", "ECA1:")), { maxLength: 6 }).map((p) => p.join("")), (text) => {
        const split = splitCode(text);
        expect(split.look).not.toContain("~");
        if (split.picture) expect(asPicture(split.picture.bytes)).toEqual(split.picture);
      }),
      { numRuns: 1000 },
    );
  });

  it("copies the look whatever happens to its picture", async () => {
    const outcome = fc.oneof(
      picture.map((p) => async () => p),
      bytes.map((b) => async () => b),
      fc.constantFrom<() => Promise<Uint8Array | null>>(
        async () => null,
        async () => { throw new Error("refused"); },
        () => { throw new Error("refused at once"); },
        () => new Promise(() => {}),
      ),
    );
    await fc.assert(
      fc.asyncProperty(look, fc.option(bytes), outcome, async (code, held, make) => {
        const copied = await codeWithPicture(code, { bytes: held, url: "https://files.example/a.avif" }, make, 1);
        expect(splitCode(copied).look).toBe(code);
      }),
    );
  });
});
