import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { anyText, mangled, outfit, wildBody } from "@/test/codes";
import golden from "./golden/fields.json";
import { base64Decode, base64Encode } from "./base64";
import { decodeOutfit, encodeOutfit, OUTFIT_TAG, parseOutfit, serializeOutfit } from "./outfit";

const codeOf = (body: string) => OUTFIT_TAG + base64Encode(body);
const read = (code: string) => {
  const r = decodeOutfit(code);
  if (!r.ok) throw new Error(r.error);
  return r.outfit;
};

describe("base64 as the game writes it", () => {
  it("gives any text back, and is the platform's encoding", async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary" }), fc.string({ unit: "binary" }).map((s) => `\ufeff${s}`)), (s) => {
        expect(base64Encode(s)).toBe(Buffer.from(s, "utf8").toString("base64"));
        expect(base64Decode(base64Encode(s))).toBe(s);
      }),
      { numRuns: 500 },
    );
  });
});

describe("a look code", () => {
  it("gives back every outfit the game can save, field for field", async () => {
    await fc.assert(
      fc.property(outfit, (o) => {
        const code = encodeOutfit(o);
        // An outfit that changes nothing has no lines, and a code with none is refused.
        if (code === OUTFIT_TAG) return;
        const r = decodeOutfit(code);
        if (!r.ok) {
          expect(o.unknown.length).toBeGreaterThan(0);
          return;
        }
        expect(r.outfit).toEqual(o);
      }),
      { numRuns: 1000 },
    );
  });

  it("is a look or a reason why not, whatever the text", async () => {
    const text = fc.oneof(anyText, anyText.map((t) => OUTFIT_TAG + t), wildBody.map(codeOf), fc.uint8Array().map((b) => OUTFIT_TAG + Buffer.from(b).toString("base64")));
    await fc.assert(
      fc.property(text, (t) => {
        const r = decodeOutfit(t);
        if (r.ok) expect(typeof encodeOutfit(r.outfit)).toBe("string");
        else expect(r.error).not.toBe("");
      }),
      { numRuns: 1500 },
    );
  });

  // lookKey (loadouts.ts) tells two codes of one look apart by this, so it must settle at once.
  it("has one spelling: writing out what was read, twice, is the same as once", async () => {
    // A flag turned off after the lines it is for ("ccol 0 0", then "ccolok 0") is left out here:
    // no writer writes it, and the game too keeps the flag it read last, which takes one more writing to settle.
    const flagged = wildBody.map((body) => body.replace(/^(\w+ok)\b.*$/gm, "$1 1"));
    await fc.assert(
      fc.property(wildBody, (body) => {
        const second = serializeOutfit(parseOutfit(serializeOutfit(parseOutfit(body).outfit)).outfit);
        expect(serializeOutfit(parseOutfit(second).outfit)).toBe(second);
      }),
      { numRuns: 1000 },
    );
    await fc.assert(
      fc.property(flagged, (body) => {
        const once = serializeOutfit(parseOutfit(body).outfit);
        expect(serializeOutfit(parseOutfit(once).outfit)).toBe(once);
        const r = decodeOutfit(codeOf(body));
        if (!r.ok) return;
        const code = encodeOutfit(r.outfit);
        const again = decodeOutfit(code);
        // Refused only when nothing it held was worth writing: a line with a bad value, say.
        if (again.ok) expect(encodeOutfit(again.outfit)).toBe(code);
        else expect(parseOutfit(once).recognised).toBe(0);
      }),
      { numRuns: 3000 },
    );
  });

  it("reads the same through a clipboard: any case of tag or none, wrapped, unpadded, with sections after it", async () => {
    await fc.assert(
      fc.property(mangled(outfit.map((o) => encodeOutfit({ ...o, mountHidden: true }))), ({ code, text }) => {
        expect(read(text)).toEqual(read(code));
      }),
      { numRuns: 500 },
    );
  });

  it("is already in its one spelling when the game wrote it", () => {
    for (const g of golden as { name: string; again: string }[]) expect([g.name, encodeOutfit(read(g.again))]).toEqual([g.name, g.again]);
  });

  // A public page decodes whatever a stranger published, so a code costs time in proportion
  // to its size: one long line of blanks once cost its length squared.
  it.each([" ", "\r", "\t", " \r", "\n", "a", "0 ", "~"])("is read in time that grows with its length, filled with %j", (fill) => {
    const body = `slot 0 5\nslot 1 ${fill.repeat(Math.ceil(90_000 / fill.length))}x\n`;
    const start = performance.now();
    decodeOutfit(codeOf(body));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
