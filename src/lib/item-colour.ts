/**
 * The colour an item's icon shows, measured from the icon itself by
 * tools/export_item_colours.mts. Nothing here reads a file, so the tool, the tests and the
 * search share one rule. Names are the Dressing room's colour filter and its URL values.
 */
export const ITEM_COLOURS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "grey", "black"] as const;
export type ItemColour = (typeof ITEM_COLOURS)[number];

export const isItemColour = (value: string): value is ItemColour => (ITEM_COLOURS as readonly string[]).includes(value);

// One pixel's shade: a colour's index, or OLIVE for a lit pixel that counts toward the
// icon but toward no colour, so a muddy icon names none.
const OLIVE = ITEM_COLOURS.length;
const index = (c: ItemColour) => ITEM_COLOURS.indexOf(c);
// Hue edges in degrees: red wraps around 0, then each colour up to its edge.
const HUES: [number, ItemColour][] = [
  [15, "red"], [35, "orange"], [70, "yellow"], [160, "green"], [200, "teal"], [255, "blue"], [290, "purple"], [345, "pink"], [360, "red"],
];

/** Below this brightness a pixel is the frame or the black behind the item. */
const DARK = 0.18;
/** Below this spread between channels, and a third of the brightest, a pixel reads as grey. */
const GREY = 30;

function shadeOf(r: number, g: number, b: number): number | null {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  const value = max / 255;
  if (value < DARK) return null;
  // A dark pixel needs less spread to show a colour: a dark crimson is not black.
  if (chroma < GREY && chroma < max * 0.3) return index(value < 0.4 ? "black" : "grey");
  const sector = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  const hue = sector * 60;
  const colour = HUES.find(([edge]) => hue < edge)![1];
  // Orange and yellow turn brown when dark or dull; a dark yellow is olive, not brown.
  if ((colour === "orange" || colour === "yellow") && (value < 0.4 || (value < 0.7 && chroma < 70))) {
    return hue < 50 ? index("brown") : OLIVE;
  }
  return index(colour);
}

export interface IconTally {
  /** Lit pixels per colour, in ITEM_COLOURS order, then the olive ones. */
  counts: number[];
  /** Pixels inside the frame that are not see-through. */
  total: number;
}

/**
 * Counts an icon's pixels by shade, from its raw RGBA. It reads only the middle, where the
 * item sits: the edges hold the frame and, often, a glow behind the item in another colour.
 */
export function tallyIcon(rgba: ArrayLike<number>, width: number, height: number): IconTally {
  const counts = new Array<number>(OLIVE + 1).fill(0);
  const margin = Math.round(width * 0.2);
  let total = 0;
  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const o = (y * width + x) * 4;
      if (rgba[o + 3] < 128) continue;
      total++;
      const shade = shadeOf(rgba[o], rgba[o + 1], rgba[o + 2]);
      if (shade !== null) counts[shade]++;
    }
  }
  return { counts, total };
}

/** The share of the icon that must be lit, and of that the share the leading colour needs. */
const LIT = 0.25;
const LEAD = 0.45;
/** How many times the runner-up the leading colour must be. */
const MARGIN = 1.6;

/** The one colour that clearly leads an icon, or null when none does. */
export function dominantColour({ counts, total }: IconTally): ItemColour | null {
  const lit = counts.reduce((a, b) => a + b, 0);
  if (!lit || lit < total * LIT) return null;
  const order = ITEM_COLOURS.map((_, i) => i).sort((a, b) => counts[b] - counts[a]);
  const [first, second] = order;
  // Olive is never a winner, but it still counts against the leader as a rival.
  const rival = Math.max(counts[second], counts[OLIVE]);
  return counts[first] >= lit * LEAD && counts[first] >= rival * MARGIN ? ITEM_COLOURS[first] : null;
}
