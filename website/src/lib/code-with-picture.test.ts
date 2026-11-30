import { describe, expect, it, vi } from "vitest";
import { codeWithPicture } from "./code-with-picture";
import { splitCode } from "./codec/picture";

// What a press on Copy puts on the clipboard for a look with a picture. Drawing the stored
// picture again as a JPEG needs a browser, so that step is handed in here; everything
// around it, and above all that a copy is never lost to it, is what these prove.
const LOOK = `ECA1:${Buffer.from("slot 0 259306\nslot 4 1001735\n").toString("base64")}`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const URL_OF = "https://files.example/showcase/a/b.avif";

describe("the code a press on Copy copies", () => {
  it("carries the picture the page already holds, and asks for nothing", async () => {
    const make = vi.fn();
    const code = await codeWithPicture(LOOK, { bytes: JPEG, url: URL_OF }, make);
    expect(splitCode(code)).toEqual({ look: LOOK, picture: { bytes: JPEG, type: "image/jpeg" } });
    expect(make).not.toHaveBeenCalled();
  });

  it("carries the stored picture, made from its link on the press", async () => {
    const make = vi.fn(async () => JPEG);
    const code = await codeWithPicture(LOOK, { url: URL_OF }, make);
    expect(make).toHaveBeenCalledWith(URL_OF);
    expect(splitCode(code).picture?.bytes).toEqual(JPEG);
    expect(code.startsWith(`${LOOK}~P1:`)).toBe(true);
  });

  it("is the look alone for a look with no picture", async () => {
    const make = vi.fn();
    expect(await codeWithPicture(LOOK, {}, make)).toBe(LOOK);
    expect(await codeWithPicture(LOOK, { bytes: null }, make)).toBe(LOOK);
    expect(make).not.toHaveBeenCalled();
  });

  it("is the look alone when the picture cannot be made, never a failed copy", async () => {
    expect(await codeWithPicture(LOOK, { url: URL_OF }, async () => null)).toBe(LOOK);
    expect(await codeWithPicture(LOOK, { url: URL_OF }, async () => {
      throw new Error("the picture's host refused");
    })).toBe(LOOK);
    // Not a picture a code may carry: an AVIF as stored, say.
    expect(await codeWithPicture(LOOK, { url: URL_OF }, async () => new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70]))).toBe(LOOK);
  });

  it("does not keep a press waiting: a picture too slow to make is left out", async () => {
    vi.useFakeTimers();
    try {
      const never = () => new Promise<Uint8Array | null>(() => {});
      const copied = codeWithPicture(LOOK, { url: URL_OF }, never, 2500);
      await vi.advanceTimersByTimeAsync(2500);
      expect(await copied).toBe(LOOK);
    } finally {
      vi.useRealTimers();
    }
  });

  it("copies one picture: sections the look's text already had are left behind", async () => {
    const code = await codeWithPicture(`${LOOK}~P1:AAAA~X1:BBBB`, { bytes: JPEG });
    expect(code.split("~")).toHaveLength(2);
    expect(await codeWithPicture(`${LOOK}~P1:AAAA`, {})).toBe(LOOK);
  });
});
