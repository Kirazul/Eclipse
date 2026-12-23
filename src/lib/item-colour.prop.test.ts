import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dominantColour, ITEM_COLOURS, tallyIcon } from "./item-colour";

describe("an icon's colour", () => {
  it("has a shade, or is too dark to have one, for every colour there is", () => {
    // Two wide, so the frame the tally leaves out rounds to nothing and every pixel counts.
    const pixels = new Uint8Array(65536 * 4).fill(255);
    for (let i = 0; i < 65536; i++) {
      pixels[i * 4 + 1] = i >> 8;
      pixels[i * 4 + 2] = i & 255;
    }
    let shaded = 0;
    for (let r = 0; r < 256; r++) {
      for (let i = 0; i < 65536; i++) pixels[i * 4] = r;
      const { counts, total } = tallyIcon(pixels, 2, 32768);
      expect(total).toBe(65536);
      expect(Object.keys(counts)).toHaveLength(ITEM_COLOURS.length + 1);
      shaded += counts.reduce((a, b) => a + b, 0);
    }
    // Every colour but those with no channel at 0.18 or above: 0 to 45 in each.
    expect(shaded).toBe(256 ** 3 - 46 ** 3);
  });

  it("is the shade with the most pixels, or none", async () => {
    const counts = fc.array(fc.oneof(fc.nat({ max: 5 }), fc.nat({ max: 900 })), { minLength: ITEM_COLOURS.length + 1, maxLength: ITEM_COLOURS.length + 1 });
    await fc.assert(
      fc.property(counts, fc.nat({ max: 2000 }), (list, dark) => {
        const colour = dominantColour({ counts: list, total: list.reduce((a, b) => a + b, 0) + dark });
        if (colour) expect(Math.max(...list.filter((_, i) => i !== ITEM_COLOURS.indexOf(colour)))).toBeLessThan(list[ITEM_COLOURS.indexOf(colour)]);
      }),
      { numRuns: 1000 },
    );
  });
});
