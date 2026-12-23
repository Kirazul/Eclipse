import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { INHERITED, outfit, RACES } from "@/test/codes";
import { decodeOutfit } from "@/lib/codec/outfit";
import { RACE_BY_ID, RACE_LABEL, VISIBLE_SLOTS } from "@/lib/domain";
import { bodyOf, CLASSIC_FALLBACK, lookTextOf, slotIdOf, wearerOf, wornOf } from "@/lib/viewer/figure";

vi.mock("server-only", () => ({}));
const { resolveOutfit } = await import("@/lib/catalog");
const { dressedCode, startingRack } = await import("./dressing-room");

const read = (code: string) => {
  const r = decodeOutfit(code);
  if (!r.ok) throw new Error(r.error);
  return r.outfit;
};
const reopened = (code: string) => {
  const o = read(code);
  return startingRack(o, resolveOutfit(o));
};

const choices = fc.option(fc.array(fc.tuple(fc.nat({ max: 9999 }), fc.nat({ max: 99_999 })), { minLength: 1, maxLength: 12 }));
const slots = fc.dictionary(fc.constantFrom(...VISIBLE_SLOTS.map(String)), fc.oneof(fc.constant(0), fc.nat({ max: 300_000 })), { noNullPrototype: true });

describe("the Dressing room's code", () => {
  it("opens again as the rack it was made from", async () => {
    await fc.assert(
      fc.property(slots, fc.option(fc.record({ race: fc.constantFrom(...RACES), gender: fc.nat({ max: 1 }), choices })), (rack, look) => {
        const code = dressedCode(rack, look);
        if (!look && !Object.keys(rack).length) {
          expect(code).toBeNull();
          return;
        }
        const back = reopened(code!);
        expect(Object.fromEntries(Object.entries(back.pieces).map(([slot, p]) => [slot, p?.id ?? 0]))).toEqual(rack);
        expect(back.look).toEqual(look);
      }),
      { numRuns: 500 },
    );
  });

  it("dresses every race and body there is, over a classic one for players without the pack", () => {
    for (const race of RACES) {
      for (const gender of [0, 1]) {
        const o = read(dressedCode({}, { race, gender, choices: null })!);
        expect(bodyOf(wearerOf(o.look))).toBe(`${race}-${gender ? "female" : "male"}`);
        expect(resolveOutfit(o)).toMatchObject({ raceKey: race, race: RACE_LABEL[race] });
        expect([race, RACE_BY_ID[o.fallback!.race]]).toEqual([race, expect.any(String)]);
        expect(o.fallback!.race).toBe(CLASSIC_FALLBACK[race]);
        expect(o.fallback!.gender).toBe(gender);
      }
    }
  });

  // A published code can name any race. These are names every JavaScript object answers to.
  it.each(INHERITED)("reads a race called %s as one the site does not know", (race) => {
    const code = dressedCode({ 0: 5 }, { race, gender: 0, choices: [[1, 2]] })!;
    const o = read(code);
    expect(o.look).toMatchObject({ kind: "rlook", race });
    expect(o.fallback).toBeNull();
    expect(resolveOutfit(o)).toMatchObject({ race, raceKey: null });
    expect(reopened(code)).toMatchObject({ pieces: { 0: { id: 5 } }, look: { race, gender: 0, choices: [[1, 2]] } });
  });
});

describe("what the figure is told", () => {
  it("is every choice of the code's appearance, in order", async () => {
    await fc.assert(
      fc.property(choices, (list) => {
        const line = ["rlook human m", ...(list ?? []).map(([o, c]) => `${o}:${c}`)].join(" ");
        expect(lookTextOf(line)).toBe(list?.map(([o, c]) => `${o}.${c}`).join(","));
      }),
    );
  });

  it("is each visible slot's own piece, once, and nothing for the others", async () => {
    await fc.assert(
      fc.property(outfit, (o) => {
        const pieces = Object.fromEntries(resolveOutfit(o).slots.map((s) => [s.slot, s.display]));
        const worn = wornOf(pieces);
        const shown = Object.keys(pieces).map(Number).filter((s) => (VISIBLE_SLOTS as readonly number[]).includes(s));
        expect(new Map(worn)).toEqual(new Map(shown.map((s) => [slotIdOf(s), pieces[s] ? `item-${pieces[s]}` : null])));
        expect(worn).toHaveLength(shown.length);
      }),
    );
  });
});
