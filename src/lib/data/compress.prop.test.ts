import * as fc from "fast-check";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { screenshotFiles, smallOf, thumbOf, UPLOAD_PATH } from "@/lib/screenshots";

vi.mock("server-only", () => ({}));
const { compressScreenshot, smallCopy, socialCard } = await import("./compress");

describe("a screenshot's stored copies", () => {
  it("keep its shape, within their sizes and never larger than it was", { timeout: 60_000 }, async () => {
    const side = fc.oneof(fc.integer({ min: 16, max: 600 }), fc.integer({ min: 900, max: 2000 }));
    await fc.assert(
      fc.asyncProperty(side, side, fc.constantFrom("png", "jpeg", "webp"), async (width, height, type) => {
        const shot = await sharp({ create: { width, height, channels: 3, background: "#345" } }).toFormat(type as "png").toBuffer();
        const made = await compressScreenshot(shot);
        for (const [copy, edge] of [[made!.full, 1600], [made!.thumb, 960], [made!.small, 480]] as const) {
          const size = await sharp(copy).metadata();
          const scale = Math.min(1, edge / Math.max(width, height));
          expect([size.format, size.exif]).toEqual(["heif", undefined]);
          expect(Math.abs(size.width! - width * scale)).toBeLessThanOrEqual(1);
          expect(Math.abs(size.height! - height * scale)).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 6 },
    );
  });

  it("are none for a kind of picture nobody sends, though the image library would open it", async () => {
    const drawn = sharp({ create: { width: 20, height: 20, channels: 3, background: "#345" } });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>');
    for (const other of [svg, await drawn.clone().tiff().toBuffer(), await drawn.clone().gif().toBuffer(), await drawn.clone().avif().toBuffer()]) {
      expect((await sharp(other).metadata()).width).toBe(20);
      expect(await compressScreenshot(other)).toBeNull();
    }
  });

  // A signed-in player can store a file without the site having made it, under any type they name.
  it("are read back only as a kind the site stores, whatever the image library would open", async () => {
    const drawn = sharp({ create: { width: 20, height: 20, channels: 3, background: "#345" } });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>');
    for (const other of [svg, await drawn.clone().tiff().toBuffer(), await drawn.clone().gif().toBuffer()]) {
      expect((await sharp(other).metadata()).width).toBe(20);
      expect(await socialCard(other)).toBeNull();
      expect(await smallCopy(other)).toBeNull();
    }
    for (const ours of [await drawn.clone().avif().toBuffer(), await drawn.clone().webp().toBuffer()]) {
      expect(await socialCard(ours)).not.toBeNull();
      expect(await smallCopy(ours)).not.toBeNull();
    }
  });

  it("are none, not an error, for bytes that are no picture", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const heads = fc.constantFrom([], [0xff, 0xd8, 0xff], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0x52, 0x49, 0x46, 0x46]);
    await fc.assert(
      fc.asyncProperty(heads, fc.uint8Array({ maxLength: 300 }), async (head, rest) => {
        const bytes = Buffer.from([...head, ...rest]);
        expect(await compressScreenshot(bytes)).toBeNull();
        expect(await smallCopy(bytes)).toBeNull();
        expect(await socialCard(bytes)).toBeNull();
      }),
      { numRuns: 60 },
    );
    quiet.mockRestore();
  });

  it("have three names of their own, none of which is an upload's", async () => {
    await fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.constantFrom("avif", "webp"), (owner, id, ext) => {
        const path = `${owner}/${id}.${ext}`;
        expect(path).toMatch(UPLOAD_PATH);
        expect(new Set(screenshotFiles(path)).size).toBe(3);
        for (const copy of [thumbOf(path), smallOf(path)]) expect(copy).not.toMatch(UPLOAD_PATH);
      }),
    );
  });
});
