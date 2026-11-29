import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import itemsJson from "@/data/catalog/items.json";

type Row = [id: number, name: string, invType: number, armor: number, icon: string];

// Names the catalogue gives an icon that neither the wardrobe's icon atlas nor a retail
// line's BLPs has (some carry a stray ".blp" or ".tga" in the game's own data). ItemIcon
// falls back for these. Lower this when art for one turns up; never raise it to pass:
// run `python tools/export_item_names.py --eclipse ... --icons` instead.
const UNEXPORTABLE = 58;

describe("the catalogue's item icons", () => {
  it("has a file in public/icons for every icon it names that the game's art has", () => {
    const dir = fileURLToPath(new URL("../../public/icons", import.meta.url));
    const files = new Set(readdirSync(dir).map((f) => f.replace(/\.webp$/, "")));
    const named = new Set((itemsJson as Row[]).map((r) => r[4]).filter(Boolean));
    const missing = [...named].filter((n) => !files.has(n));
    expect(missing.length, missing.slice(0, 20).join(", ")).toBeLessThanOrEqual(UNEXPORTABLE);
  });
});
