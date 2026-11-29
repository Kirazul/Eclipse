import { describe, expect, it } from "vitest";
import { ITEM_COLOURS, dominantColour, isItemColour, tallyIcon } from "./item-colour";

type Rgba = [number, number, number, number?];

/** A 64px icon, the size the catalogue's are, painted pixel by pixel. */
function icon(paint: (x: number, y: number) => Rgba, size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = paint(x, y);
      data.set([r, g, b, a], (y * size + x) * 4);
    }
  }
  return dominantColour(tallyIcon(data, size, size));
}

const solid = (rgb: Rgba) => icon(() => rgb);
// The game draws most icons inside a dark bevelled frame.
const framed = (rgb: Rgba, frame: Rgba = [200, 190, 170]) =>
  icon((x, y) => (x < 4 || y < 4 || x > 59 || y > 59 ? frame : rgb));

describe("the colour an item's icon shows", () => {
  it("names a clear colour", () => {
    expect(solid([200, 30, 30])).toBe("red");
    expect(solid([230, 120, 30])).toBe("orange");
    expect(solid([230, 200, 50])).toBe("yellow");
    expect(solid([40, 180, 50])).toBe("green");
    expect(solid([30, 190, 180])).toBe("teal");
    expect(solid([40, 80, 220])).toBe("blue");
    expect(solid([120, 40, 200])).toBe("purple");
    expect(solid([210, 40, 170])).toBe("pink");
  });

  it("tells dull or dark leather from gold, and grey steel from black", () => {
    expect(solid([90, 60, 30])).toBe("brown");
    expect(solid([150, 120, 95])).toBe("brown");
    expect(solid([160, 160, 165])).toBe("grey");
    expect(solid([240, 240, 235])).toBe("grey");
    expect(solid([70, 70, 75])).toBe("black");
  });

  it("does not call a dark olive brown", () => {
    expect(solid([90, 95, 30])).not.toBe("brown");
  });

  it("looks past the frame around the icon, and the glow behind the item", () => {
    expect(framed([40, 80, 220])).toBe("blue");
    expect(icon((x, y) => (x < 14 || y < 14 || x > 49 || y > 49 ? [120, 40, 200] : [230, 200, 50]))).toBe("yellow");
  });

  it("ignores the near-black background and see-through pixels", () => {
    // A small red gem on black: the gem is all that shows.
    expect(icon((x, y) => (Math.abs(x - 32) < 16 && Math.abs(y - 32) < 16 ? [200, 30, 30] : [8, 8, 10]))).toBe("red");
    expect(icon((x) => (x < 32 ? [40, 180, 50] : [200, 30, 30, 0]))).toBe("green");
  });

  it("names nothing when only a sliver of the icon is lit", () => {
    expect(icon((x, y) => (x < 34 && y > 13 && y < 20 ? [200, 30, 30] : [8, 8, 10]))).toBeNull();
    expect(solid([5, 5, 5])).toBeNull();
  });

  it("names nothing when no colour clearly leads", () => {
    expect(icon((x) => (x < 32 ? [200, 30, 30] : [40, 80, 220]))).toBeNull();
    // Mostly blue, but gold close behind.
    expect(icon((x) => (x < 35 ? [40, 80, 220] : [230, 200, 50]))).toBeNull();
  });

  it("lets a small trim of another colour pass", () => {
    expect(icon((x) => (x < 50 ? [40, 80, 220] : [230, 200, 50]))).toBe("blue");
  });

  it("knows its own colours and nothing else", () => {
    expect(ITEM_COLOURS.every(isItemColour)).toBe(true);
    expect(isItemColour("white")).toBe(false);
    expect(isItemColour("constructor")).toBe(false);
  });
});
