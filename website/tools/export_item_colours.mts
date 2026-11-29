/**
 * Measures the colour each catalogue item's icon shows, for the Dressing room's colour
 * filter: src/data/catalog/colours.json, icon names by colour. An icon gets a colour only
 * when one clearly leads (src/lib/item-colour.ts); the rest get none, never a guess.
 * Rerun after a catalogue refresh or new icons:
 *
 *   node tools/export_item_colours.mts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ITEM_COLOURS, dominantColour, tallyIcon, type ItemColour } from "../src/lib/item-colour.ts";

type ItemRow = [id: number, name: string, invType: number, armor: number, icon: string];
const items = JSON.parse(readFileSync("src/data/catalog/items.json", "utf8")) as ItemRow[];
const icons = [...new Set(items.map((r) => r[4]).filter(Boolean))].sort();

const byColour = Object.fromEntries(ITEM_COLOURS.map((c) => [c, [] as string[]])) as Record<ItemColour, string[]>;
const colourOf = new Map<string, ItemColour>();
let missing = 0;
let next = 0;
// A few icons at a time: each is 64px, so the work is in starting each read.
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < icons.length) {
    const name = icons[next++];
    const path = join("public/icons", `${name}.webp`);
    if (!existsSync(path)) {
      missing++;
      continue;
    }
    const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const colour = dominantColour(tallyIcon(data, info.width, info.height));
    if (colour) colourOf.set(name, colour);
  }
}));
for (const name of icons) {
  const colour = colourOf.get(name);
  if (colour) byColour[colour].push(name);
}

const out = "src/data/catalog/colours.json";
writeFileSync(out, JSON.stringify(byColour));
const itemsBy = (c: ItemColour) => items.filter((r) => colourOf.get(r[4]) === c).length;
const withIcon = items.filter((r) => r[4]).length;
console.log(`${colourOf.size} of ${icons.length} icons have a clear colour (${missing} icon files missing)`);
for (const c of ITEM_COLOURS) console.log(`  ${c.padEnd(7)} ${String(byColour[c].length).padStart(5)} icons  ${String(itemsBy(c)).padStart(6)} items`);
const coloured = items.filter((r) => colourOf.has(r[4])).length;
console.log(`${coloured} of ${withIcon} items with an icon have a colour -> ${out}`);
