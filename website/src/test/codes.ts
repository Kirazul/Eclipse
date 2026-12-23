import * as fc from "fast-check";
import { emptyOutfit, type Cosmetic, type Glow, type Look, type Outfit, type Skin, type Tint } from "@/lib/codec/outfit";
import { RACE_LABEL } from "@/lib/domain";

// Generators for the property tests of look codes: outfits as the game can write them, and
// texts no game wrote.

export const RACES = Object.keys(RACE_LABEL);

/** Names every object has: a table read with one of these must say it has no such row. */
export const INHERITED = ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"];

const upTo = (max: number) => fc.integer({ min: 0, max });
const byte = upTo(255);
const id = fc.oneof(upTo(9), upTo(70_000_000), upTo(0xffffffff));
const worn = id.map((n) => n || 1);
const rgb = upTo(0xffffff);

const glow: fc.Arbitrary<Glow> = fc.record({ id, managed: fc.boolean(), tint: fc.boolean(), colour: rgb });

const tint = (slot: fc.Arbitrary<number>): fc.Arbitrary<Tint> =>
  fc.record({ slot, item: worn, hue: upTo(3599), sat: byte, light: byte, dye: byte });

const skin = (slots: number): fc.Arbitrary<Skin> =>
  fc
    .tuple(upTo(slots - 1), worn, upTo(263), upTo(2), upTo(4), fc.array(byte, { minLength: 8, maxLength: 8 }), upTo(3599), fc.array(byte, { minLength: 6, maxLength: 6 }))
    .map(([slot, item, preset, palette, placement, before, hue, after]) => ({
      slot,
      values: [item, preset, palette, placement, ...before, hue, ...after],
    }));

const bySlot = <T extends { slot: number }>(one: fc.Arbitrary<T>) =>
  fc.uniqueArray(one, { selector: (t) => t.slot, maxLength: 6 }).map((list) => list.sort((a, b) => a.slot - b.slot));

const decimal = fc.integer({ min: -99_999, max: 99_999 }).map((n) => (n / 1000).toFixed(4));

const cosmetic: fc.Arbitrary<Cosmetic> = fc
  .tuple(worn, fc.boolean(), fc.integer({ min: 1, max: 50_000 }), fc.array(decimal, { minLength: 6, maxLength: 6 }), fc.boolean(), upTo(1), fc.array(decimal, { minLength: 7, maxLength: 7 }), upTo(1))
  .map(([target, catalog, size, place, coloured, mode, colour, scope]) => ({
    target,
    catalog,
    fields: [catalog ? "1" : "0", (size / 1000).toFixed(4), ...place, coloured ? "1" : "0", String(mode), ...colour, String(scope)],
  }));

const classic: fc.Arbitrary<Extract<Look, { kind: "look" }>> = fc.record({
  kind: fc.constant("look" as const),
  race: byte, gender: upTo(1), skin: byte, face: byte, hairStyle: byte, hairColour: byte, facialHair: byte,
});

const retail: fc.Arbitrary<Look> = fc
  .tuple(fc.constantFrom(...RACES, ...INHERITED, "someday"), fc.constantFrom("m" as const, "f" as const), fc.array(fc.tuple(upTo(9999), upTo(99_999)), { maxLength: 8 }))
  .map(([race, sex, choices]) => ({
    kind: "rlook", race, sex, line: [`rlook ${race} ${sex}`, ...choices.map(([o, c]) => `${o}:${c}`)].join(" "),
  }));

/** Any outfit the game can save: every value in range, and each "known" flag as its lines imply. */
export const outfit: fc.Arbitrary<Outfit> = fc
  .record({
    slots: fc.dictionary(upTo(18).map(String), id, { maxKeys: 19, noNullPrototype: true }),
    display: id, mount: id, mountFly: id, mountHidden: fc.boolean(),
    sheathe: fc.tuple(upTo(3), upTo(3)),
    glowKnown: fc.boolean(), glow: fc.tuple(fc.option(glow), fc.option(glow)),
    // The game writes four decimals.
    scale: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 200_000 }).map((n) => n / 10_000)),
    body: fc.oneof(
      fc.constant({ look: null, fallback: null }),
      classic.map((look) => ({ look, fallback: look })),
      fc.tuple(retail, fc.option(classic)).map(([look, fallback]) => ({ look, fallback })),
    ),
    flags: fc.tuple(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean()),
    colors: fc.uniqueArray(fc.record({ axis: upTo(4), rgb }), { selector: (c) => c.axis }).map((l) => l.sort((a, b) => a.axis - b.axis)),
    wtint: bySlot(tint(upTo(13))), mtint: bySlot(tint(upTo(1))),
    skins: bySlot(skin(15)), mskins: bySlot(skin(2)),
    cosmetics: fc.array(cosmetic, { maxLength: 16 }),
    unknown: fc.array(fc.tuple(fc.constantFrom("sparkle", "newkey", "slots", "toString"), upTo(999)).map(([k, n]) => `${k} ${n}`), { maxLength: 3 }),
  })
  .map(({ body, flags, ...o }) => {
    const held = (slot: number) => (slot ? o.mountFly : o.mount);
    const mtint = o.mtint.filter((t) => held(t.slot)).map((t) => ({ ...t, item: held(t.slot) }));
    // 1 is "any ride": a mount look chosen while there is no mount.
    const mskins = o.mskins.map((k) => ({ ...k, values: [held(k.slot) || 1, ...k.values.slice(1)] }));
    return {
      ...emptyOutfit(), ...o, ...body, mtint, mskins,
      colorsKnown: flags[0] || o.colors.length > 0,
      wtintKnown: flags[1] || o.wtint.some((t) => t.slot < 3),
      gtintKnown: flags[2] || o.wtint.some((t) => t.slot >= 3),
      mtintKnown: flags[3] || mtint.length > 0,
      skinKnown: flags[4] || o.skins.length > 0,
      mskinKnown: flags[5] || mskins.length > 0,
      cosmeticsKnown: flags[6] || o.cosmetics.length > 0,
    };
  });

/** Every key the decoder knows, with how many values its line takes. */
const ARITY: Record<string, number> = {
  slot: 2, display: 2, mount: 1, mountfly: 1, mounthidden: 1, glowok: 1, glow: 5, sheathe: 2, scale: 1, wcolok: 1, gcolok: 1, wcol: 6,
  mcolok: 1, mcol: 6, cosok: 1, cosm: 19, ccolok: 1, ccol: 2, look: 7, rlook: 2, skinok: 1, mskinok: 1, skin: 20, mskin: 20,
};

const small = upTo(4).map(String);

/** A value as the game writes one, then the ways a hand-edited code gets it wrong. */
export const tidyValue = fc.oneof(
  { weight: 6, arbitrary: small },
  { weight: 3, arbitrary: upTo(300).map(String) },
  { weight: 2, arbitrary: upTo(999_999_999).map(String) },
  { weight: 1, arbitrary: fc.constantFrom("0.5", "1.0000", "-1", "FF8800", "m", "f", "human", "vulpera", "x") },
);
const wildValue = fc.oneof(
  tidyValue,
  fc.stringMatching(/^[0-9]{1,31}$/),
  fc.constantFrom("0.00001", "0.00005", "1e30", "1e-400", "1e400", "0x10", "nan", "Infinity", "007", "~", "#", ...INHERITED),
  fc.string({ unit: "binary", maxLength: 5 }),
);

const lineOf = (value: fc.Arbitrary<string>, gap: fc.Arbitrary<string>) =>
  fc
    .tuple(fc.constantFrom(...Object.keys(ARITY)), fc.boolean(), fc.integer({ min: 0, max: 22 }))
    .chain(([key, exact, n]) => {
      const length = exact || n > 6 ? ARITY[key] : n;
      return fc.tuple(fc.constant(key), fc.array(fc.tuple(gap, value), { minLength: length, maxLength: length }), fc.constantFrom("", "", " ", "\r"));
    })
    .map(([key, values, end]) => key + values.map(([g, v]) => g + v).join("") + end);

/** The text of a code edited by hand, but only with the characters and numbers a code really has. */
export const tidyBody = fc
  .array(lineOf(tidyValue, fc.constantFrom(" ", " ", " ", "  ", "\t")), { minLength: 1, maxLength: 12 })
  .map((lines) => `${lines.join("\n")}\n`);

/** Any text at all, most of it close enough to a look to be read as one. */
export const wildBody = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: lineOf(wildValue, fc.constantFrom(" ", " ", "  ", "\t", "\u00a0")) },
      { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 30 }) },
      { weight: 1, arbitrary: fc.constantFrom("", " slot 0 5", "\ufeffslot 0 5", "# note", "\r", "slot 0 5\rslot 1 6") },
    ),
    { maxLength: 12 },
  )
  .map((lines) => lines.join("\n"));

/** Text as a stranger sends it, halves of characters included. */
export const anyText = fc.oneof(
  fc.string({ unit: "binary" }),
  fc.string(),
  fc.array(upTo(0xffff), { maxLength: 60 }).map((units) => String.fromCharCode(...units)),
);

/** The same code after a clipboard, a chat window or a person has been at it. */
export const mangled = (code: fc.Arbitrary<string>) =>
  fc
    .tuple(code, fc.constantFrom("", " ", "\r\n\t"), fc.constantFrom("ECA1:", "eca1:", "Eca1:", ""), fc.integer({ min: 1, max: 60 }), fc.constantFrom("", "\n", "\r\n ", " "), fc.boolean(), fc.constantFrom("", "~", "~old section", "~X9:AAAA"))
    .map(([c, edge, tag, every, gap, padded, rest]) => {
      const payload = padded ? c.slice(5) : c.slice(5).replace(/=+$/, "");
      const wrapped = payload.match(new RegExp(`.{1,${every}}`, "g"))?.join(gap) ?? "";
      return { code: c, text: `${edge}${tag}${wrapped}${rest}${edge}` };
    });
