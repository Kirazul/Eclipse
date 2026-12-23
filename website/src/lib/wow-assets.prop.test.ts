import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import wallets from "@/data/wallets.json";
import { FEATURES } from "@/lib/features";
import { tallArt, wideArt } from "@/lib/hero-art";
import { sourceFiles } from "@/test/source";
import { backdropFor, cardBackdropFor, concept, iconSources, qualityColour, ringArt } from "./wow-assets";

const onDisk = (path: string) => existsSync(join(process.cwd(), "public", path));
const absent = (paths: string[]) => [...new Set(paths)].filter((p) => !onDisk(p));

// Named in full, so a concept added without its art is a type error here first.
const CONCEPTS: Record<Parameters<typeof concept>[0], true> = {
  morph: true, mount: true, enchant: true, incarnation: true, visual: true, title: true, effect: true, unknown: true,
  creator: true, popular: true, week: true,
};

describe("the art the site draws", () => {
  it("is on disk for every concept, overlay feature, wallet and hero size", () => {
    const hero = (["avif", "webp"] as const).flatMap((ext) => [wideArt(ext), tallArt(ext)]).flatMap((set) => set.split(", ").map((s) => s.split(" ")[0]));
    expect(absent([
      ...Object.keys(CONCEPTS).map((name) => concept(name as keyof typeof CONCEPTS)),
      ...FEATURES.map((f) => `/wow/ui/${f.icon}.jpg`),
      ...wallets.map((w) => `/assets/img/qr-${w.id}.svg`),
      ...hero,
    ])).toEqual([]);
  });

  it("is on disk for every path written out in the source", () => {
    const files = sourceFiles("src", /\.(ts|tsx|css)$/);
    const written = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/["'`(,\s](\/(?:assets|wow|icons)\/[\w./-]+\.\w+)(?=["'`)\s?])/g)].map((m) => m[1]));
    expect(written.length).toBeGreaterThan(10);
    expect(absent(written)).toEqual([]);
  });

  it("has a last resort on disk for any icon a row can name", async () => {
    await fc.assert(fc.property(fc.option(fc.string()), fc.integer({ min: -1, max: 40 }), (icon, slot) => {
      const sources = iconSources(icon, slot);
      expect(onDisk(sources.at(-1)!)).toBe(true);
      expect(sources[0]).not.toMatch(/\.blp\.webp$/i);
    }));
  });

  it("is one scene for a look, full size and small, whatever its id", async () => {
    await fc.assert(fc.property(fc.string({ unit: "binary" }), (seed) => {
      const full = backdropFor(seed);
      const small = cardBackdropFor(seed);
      expect(absent([full, small])).toEqual([]);
      expect(small).toBe(full.replace("/backdrops/", "/backdrops/card/").replace(".jpg", ".webp"));
    }));
  });

  it("rings and colours any quality number, the neutral ones past the game's eight", async () => {
    await fc.assert(fc.property(fc.option(fc.integer()), (quality) => {
      expect(onDisk(ringArt(quality))).toBe(true);
      expect(qualityColour(quality)).toMatch(/^#[0-9a-f]{6}$/);
    }));
  });
});
