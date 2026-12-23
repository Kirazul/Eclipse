import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  chosenOf, decodeLook, drawnChoice, encodeLook, itemOfRow, lookBoneSets, lookGeosets, lookPaint, lookParts, ownedGeosets, packUrl,
  POSTER, randomLook, settleLook, SHEET, sheetRect, SLOT_GEOSET_GROUPS, toStraightAlpha, type CustomChoice, type CustomOption, type ItemRow, type Look,
} from "../src/index";

const small = fc.nat({ max: 6 });
const id = fc.integer({ min: 1, max: 40 });

/** A body's options, choices waiting on one another in any way at all. */
const options = fc
  .uniqueArray(
    fc.record({
      id,
      choices: fc.array(
        fc.record({
          req: fc.constantFrom(1, 3), cls: fc.constantFrom(0, -1, 32, 128, 32735), needs: fc.array(id, { maxLength: 3 }),
          mat: fc.array(fc.tuple(small, small, fc.oneof(fc.constant(0), id), fc.integer({ min: -1, max: 6 })), { maxLength: 3 }),
          geo: fc.array(fc.tuple(small, small, fc.oneof(fc.constant(0), id)), { maxLength: 2 }),
          pgeo: fc.array(fc.tuple(fc.nat({ max: 1 }), small, fc.integer({ min: -1, max: 4 }), fc.oneof(fc.constant(0), id)), { maxLength: 2 }),
          body: fc.option(fc.constant("other"), { nil: undefined, freq: 8 }),
          bone: fc.option(small, { nil: undefined }), sw: fc.option(fc.constant(["#112233"]), { nil: undefined }),
        }),
        { maxLength: 5 },
      ),
    }),
    { selector: (o) => o.id, maxLength: 6 },
  )
  .map((list) => {
    // Choice ids are unique across a body, as retail's are.
    let next = 0;
    return list.map((o) => ({ id: o.id, name: "", tab: 0, choices: o.choices.map((c) => ({ ...c, id: ++next, name: "" })) })) as unknown as CustomOption[];
  });
const anyLook = fc.dictionary(id.map(String), fc.nat({ max: 40 }), { noNullPrototype: true }) as fc.Arbitrary<Look>;
const offers = (o: CustomOption, c: CustomChoice | undefined) => c === undefined ? o.choices.length === 0 : o.choices.includes(c);

describe("a body's look", () => {
  it("is always one the body offers, and settles at once", async () => {
    await fc.assert(
      fc.property(options, anyLook, (opts, look) => {
        const settled = settleLook(opts, look);
        expect(settleLook(opts, settled)).toEqual(settled);
        for (const o of opts) {
          expect(settled[o.id]).toBe(chosenOf(o, look)?.id);
          expect(offers(o, drawnChoice(o, look))).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("comes back from a shared link, and a link nobody made is still a look", async () => {
    const link = fc.oneof(fc.string({ unit: "binary" }), fc.array(fc.tuple(fc.oneof(id, fc.string()), fc.oneof(fc.nat({ max: 40 }), fc.string())).map((p) => p.join(".")), { maxLength: 8 }).map((p) => p.join(",")));
    await fc.assert(
      fc.property(options, anyLook, anyLook, link, (opts, look, first, text) => {
        const settled = settleLook(opts, look);
        const defaults = settleLook(opts, first);
        expect(decodeLook(encodeLook(settled, defaults), opts, defaults)).toEqual(settled);
        const read = decodeLook(text, opts, defaults);
        expect(settleLook(opts, read)).toEqual(read);
      }),
      { numRuns: 500 },
    );
  });

  it("dealt at random is open to any player, and keeps the body", async () => {
    await fc.assert(
      fc.property(options, anyLook, fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (opts, look, roll) => {
        const now = settleLook(opts, look);
        const dealt = randomLook(opts, now, () => roll);
        for (const o of opts) {
          if (o.choices.some((c) => c.body)) expect(dealt[o.id]).toBe(now[o.id]);
          else if (dealt[o.id] !== now[o.id]) expect(o.choices.find((c) => c.id === dealt[o.id])?.req).toBe(3);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("draws only geometry and art the body has, never leaving off its underwear", async () => {
    const rect = fc.record({ x: small, y: small, w: small, h: small });
    const layers = fc.array(fc.record({ target: small, rect, blend: fc.constant(0), role: fc.nat({ max: 2 }) }), { maxLength: 5 });
    const geosets = fc.array(fc.integer({ min: 0, max: 6010 }));
    await fc.assert(
      fc.property(options, anyLook, layers, geosets, fc.array(small), fc.array(fc.record({ manifest: fc.constant("p"), owned: fc.array(small), has: geosets }), { maxLength: 2 }), (opts, look, l, has, owned, parts) => {
        for (const g of lookGeosets({ options: opts, parts, owned, has }, look)) expect(g === 0 || has.includes(g)).toBe(true);
        for (const [part, shown] of lookParts({ options: opts, parts }, look)) for (const g of shown) expect(parts[part].has).toContain(g);
        const bones = opts.flatMap((o) => o.choices.map((c) => c.bone));
        for (const b of lookBoneSets(opts, look)) expect(bones).toContain(b);
        const { mats, emissive, tints } = lookPaint({ options: opts, layers: l, baseMats: [] }, look);
        const art = opts.flatMap((o) => o.choices.flatMap((c) => c.mat ?? []));
        for (const [target, texture] of mats) expect(art.some((m) => m[0] === target && m[1] === texture)).toBe(true);
        for (const target of [...emissive.keys(), ...tints.keys()]) expect(mats.has(target)).toBe(true);
        for (const { target, role } of l) {
          if (role && art.some((m) => m[0] === target && !m[2]) && opts.filter((o) => o.choices.some((c) => c.mat?.some((m) => m[0] === target))).length === 1) expect(mats.has(target)).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("a poster sheet", () => {
  it("gives every slot its own cell, side by side and inside the sheet", () => {
    for (const size of Object.values(POSTER)) {
      const cells = Array.from({ length: SHEET.count }, (_, at) => sheetRect(at, size));
      expect(new Set(cells.map((c) => `${c.x},${c.y}`)).size).toBe(SHEET.count);
      for (const c of cells) {
        expect([c.x % size.width, c.y % size.height, c.width, c.height]).toEqual([0, 0, size.width, size.height]);
        expect(c.x + c.width <= SHEET.cols * size.width && c.y + c.height <= SHEET.rows * size.height).toBe(true);
      }
    }
  });

  it("holds a row's poster on the page and in the cell its place says", async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 2000 }), fc.integer({ min: 1, max: 999_999 }), (index, display) => {
        const pages = Array.from({ length: Math.ceil(2001 / SHEET.count) }, (_, i) => `sheet${i}`);
        const entry = itemOfRow([display, "Hood", "icon", 0, 0, [], "poster"] as unknown as ItemRow, "retail", "head", index, { male: pages });
        const [page, at] = entry.sheet!;
        expect(Number(page.slice(5)) * SHEET.count + at).toBe(index);
        expect(entry.id).toBe(`item-${display}`);
      }),
    );
  });

  it("shows on black what the canvas showed, for every colour and alpha a pixel has", () => {
    // Channels are worked out one at a time, each from itself and the alpha the pixel gets.
    const pixels = new Uint8Array(256 * 256 * 4);
    for (let a = 0; a < 256; a++) for (let c = 0; c < 256; c++) pixels.set([c, Math.min(c, a), 0, a], (a * 256 + c) * 4);
    const { rgba } = toStraightAlpha(pixels, 256, 256);
    let off = 0;
    for (let p = 0; p < pixels.length; p += 4) {
      for (let k = 0; k < 3; k++) off = Math.max(off, Math.abs((rgba[p + k] * rgba[p + 3]) / 255 - pixels[p + k]));
    }
    expect(off).toBeLessThanOrEqual(0.5);
  });
});

describe("a set's combined model", () => {
  it("is split among its slots: each shows its own groups and what belongs to none", async () => {
    await fc.assert(
      fc.property(fc.array(fc.nat({ max: 6000 })), fc.constantFrom(...Object.keys(SLOT_GEOSET_GROUPS), "ring"), (geosets, slot) => {
        const mine = ownedGeosets(geosets, slot);
        const groups = SLOT_GEOSET_GROUPS[slot]?.map(([g]) => g);
        expect(mine).toEqual(geosets.filter((g) => !groups || g < 100 || groups.includes(Math.floor(g / 100))));
        expect(ownedGeosets(mine, slot)).toEqual(mine);
      }),
    );
  });

  it("is found at one address, with or without a slash on the host", async () => {
    await fc.assert(fc.property(fc.webUrl(), fc.stringMatching(/^[a-z0-9/.]{1,30}$/), (base, key) => {
      const host = base.replace(/\/+$/, "");
      expect(packUrl(host, key)).toBe(`${host}/${key}`);
      expect(packUrl(`${host}/`, key)).toBe(`${host}/${key}`);
    }));
  });
});
