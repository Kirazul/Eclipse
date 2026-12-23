import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { decodeOutfit } from "@/lib/codec/outfit";
import { RACE_BY_ID, RACE_LABEL, SLOT_NAMES, VISIBLE_SLOTS } from "@/lib/domain";
import { dressedCode, startingRack } from "@/lib/dressing-room";
import { raceWord } from "@/test/looks";
import { bodyOf, CLASSIC_FALLBACK, lookTextOf, slotIdOf, wearerOf, wornOf } from "./figure";

vi.mock("server-only", () => ({}));
const { resolveOutfit } = await import("@/lib/catalog");

const RACES = Object.keys(RACE_LABEL);
const BODIES = new Set(RACES.flatMap((race) => [`${race}-male`, `${race}-female`]));
const choices = fc.array(fc.tuple(fc.integer({ min: 0, max: 99_999 }), fc.integer({ min: 0, max: 99_999 })), { maxLength: 60 });

describe("the slots a figure wears", () => {
  it("are the visible ones and no others, each its own slot of the engine's", () => {
    const named = SLOT_NAMES.map((_, slot) => slot).filter((slot) => slotIdOf(slot));
    expect(named).toEqual([...VISIBLE_SLOTS].sort((a, b) => a - b));
    const ids = named.map((slot) => slotIdOf(slot)!);
    expect(ids.toSorted()).toEqual([
      "head", "shoulder", "back", "chest", "shirt", "tabard", "wrist", "hands", "waist", "legs", "feet", "mainhand", "offhand", "ranged",
    ].toSorted());
  });

  it("keep every visible piece, baked or not, and drop the rest", async () => {
    await fc.assert(fc.property(fc.dictionary(fc.integer({ min: 0, max: 30 }).map(String), fc.option(fc.nat(500_000))), (pieces) => {
      const worn = new Map(wornOf(pieces as unknown as Record<number, number | null>));
      for (const slot of VISIBLE_SLOTS) {
        const id = slotIdOf(slot)!;
        expect(worn.has(id)).toBe(slot in pieces);
        if (worn.has(id)) expect(worn.get(id)).toBe(pieces[slot] ? `item-${pieces[slot]}` : null);
      }
      expect(worn.size).toBe(VISIBLE_SLOTS.filter((slot) => slot in pieces).length);
    }));
  });
});

describe("the body a figure has", () => {
  it("is one the engine draws, for every race byte and both sexes", () => {
    for (let race = 0; race < 256; race++) {
      for (const gender of [0, 1]) {
        const body = bodyOf(wearerOf({ kind: "look", race, gender, skin: 0, face: 0, hairStyle: 0, hairColour: 0, facialHair: 0 }));
        expect(BODIES.has(body), body).toBe(true);
        // The body drawn is the race the page names.
        if (RACE_BY_ID[race]) expect(body).toBe(`${RACE_BY_ID[race]}-${gender ? "female" : "male"}`);
      }
    }
  });

  it("is the race's own for every race the site names, and a human's for any other word", async () => {
    for (const race of RACES) expect(bodyOf({ race, gender: 1 })).toBe(`${race}-female`);
    await fc.assert(fc.property(raceWord, fc.integer({ min: 0, max: 1 }), (race, gender) => {
      const body = bodyOf({ race, gender });
      expect(BODIES.has(body), body).toBe(true);
      if (!RACES.includes(race)) expect(body).toBe(gender ? "human-female" : "human-male");
    }), { numRuns: 500 });
  });

  it("has a classic one for every retail race, for a player without the race pack", () => {
    expect(Object.keys(CLASSIC_FALLBACK).toSorted()).toEqual(RACES.toSorted());
    for (const [race, id] of Object.entries(CLASSIC_FALLBACK)) expect(RACE_BY_ID[id], race).toBeDefined();
    // A classic race stands for itself.
    for (const [id, race] of Object.entries(RACE_BY_ID)) expect(CLASSIC_FALLBACK[race], race).toBe(Number(id));
  });

  it("is told every choice of the look line, in order", async () => {
    await fc.assert(fc.property(fc.constantFrom(...RACES), fc.constantFrom("m", "f"), choices, (race, sex, picked) => {
      const line = [`rlook ${race} ${sex}`, ...picked.map(([o, c]) => `${o}:${c}`)].join(" ");
      expect(lookTextOf(line)).toBe(picked.length ? picked.map(([o, c]) => `${o}.${c}`).join(",") : undefined);
    }));
  });
});

describe("a rack turned into a code and opened again", () => {
  // Item 0 hides a slot; the Dressing room dresses visible slots only.
  const slots = fc.dictionary(fc.constantFrom(...VISIBLE_SLOTS.map(String)), fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 0x7fffffff })));
  const look = fc.option(fc.record({ race: fc.constantFrom(...RACES), gender: fc.integer({ min: 0, max: 1 }), choices: fc.option(choices) }));

  it("holds the same pieces, hidden slots, race and appearance", async () => {
    await fc.assert(fc.property(slots, look, (worn, who) => {
      const code = dressedCode(worn as unknown as Record<number, number>, who);
      if (!who && !Object.keys(worn).length) {
        expect(code).toBeNull();
        return;
      }
      const decoded = decodeOutfit(code!);
      if (!decoded.ok) throw new Error(decoded.error);
      const rack = startingRack(decoded.outfit, resolveOutfit(decoded.outfit));
      expect(Object.fromEntries(Object.entries(rack.pieces).map(([slot, p]) => [slot, p?.id ?? 0]))).toEqual({ ...worn });
      expect(rack.look).toEqual(who && { ...who, choices: who.choices?.length ? who.choices : null });
    }), { numRuns: 500 });
  });

  it("fits the link that carries it to Loadouts, which drops a code past 8192 characters", () => {
    const fullest = dressedCode(
      Object.fromEntries(VISIBLE_SLOTS.map((slot) => [slot, 0x7fffffff])),
      { race: "magharupright", gender: 1, choices: Array.from({ length: 200 }, () => [99_999, 99_999]) },
    );
    expect(fullest!.length).toBeLessThanOrEqual(8192);
  });
});
