import { describe, expect, it } from "vitest";
import { decodeOutfit } from "./outfit";
import {
  asPicture, base64FromBytes, bytesFromBase64, joinCode, MAX_PICTURE_BYTES, pictureType, splitCode,
} from "./picture";

const LOOK = `ECA1:${Buffer.from("slot 0 259306\nslot 4 1001735\n").toString("base64")}`;
const bytes = (head: number[], size = 64) => {
  const out = new Uint8Array(size);
  out.set(head);
  for (let i = head.length; i < size; i++) out[i] = (i * 37) & 0xff;
  return out;
};
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = bytes([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

describe("what kind of picture bytes are", () => {
  it("is told by how they begin", () => {
    expect(pictureType(JPEG)).toBe("image/jpeg");
    expect(pictureType(PNG)).toBe("image/png");
    expect(pictureType(WEBP)).toBe("image/webp");
  });

  it("is nothing for anything else", () => {
    expect(pictureType(bytes([0x47, 0x49, 0x46, 0x38]))).toBeNull(); // a GIF
    expect(pictureType(bytes([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]))).toBeNull(); // an AVIF
    expect(pictureType(bytes([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]))).toBeNull(); // RIFF, but a WAVE
    expect(pictureType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(pictureType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(pictureType(new Uint8Array())).toBeNull();
  });

  it("is refused past 256 KB, whatever it is", () => {
    expect(MAX_PICTURE_BYTES).toBe(262144);
    expect(asPicture(bytes([0xff, 0xd8, 0xff], MAX_PICTURE_BYTES))?.type).toBe("image/jpeg");
    expect(asPicture(bytes([0xff, 0xd8, 0xff], MAX_PICTURE_BYTES + 1))).toBeNull();
    expect(asPicture(new Uint8Array())).toBeNull();
  });
});

describe("standard base64", () => {
  it("round-trips every length's padding, and agrees with the platform's", () => {
    for (let n = 0; n < 10; n++) {
      const data = bytes([], n);
      expect(base64FromBytes(data)).toBe(b64(data));
      expect(bytesFromBase64(b64(data))).toEqual(data);
    }
  });

  it("reads data whose padding was lost", () => {
    expect(bytesFromBase64(b64(bytes([], 4)).replace(/=+$/, ""))).toEqual(bytes([], 4));
  });

  it("refuses anything that is not base64", () => {
    expect(bytesFromBase64("AA*A")).toBeNull();
    expect(bytesFromBase64("AA-_")).toBeNull(); // the URL alphabet is not the standard one
    expect(bytesFromBase64("AAAA=AAA")).toBeNull();
    expect(bytesFromBase64("A")).toBeNull();
    expect(bytesFromBase64("é")).toBeNull();
  });

  it("stops at the size it was given, before decoding", () => {
    expect(bytesFromBase64("AAAAAAAA", 5)).toBeNull();
    expect(bytesFromBase64("AAAAAAAA", 6)).toHaveLength(6);
  });
});

describe("a pasted text as its look and its picture", () => {
  it("is the look alone, as it was, when there is no '~'", () => {
    expect(splitCode(`  ${LOOK}\n`)).toEqual({ look: LOOK, picture: null });
    expect(splitCode("ECW1:AAAA")).toEqual({ look: "ECW1:AAAA", picture: null });
    expect(splitCode("hello there")).toEqual({ look: "hello there", picture: null });
    expect(splitCode("")).toEqual({ look: "", picture: null });
  });

  it("finds the picture in the P1 section", () => {
    const split = splitCode(`${LOOK}~P1:${b64(JPEG)}`);
    expect(split.look).toBe(LOOK);
    expect(split.picture).toEqual({ bytes: JPEG, type: "image/jpeg" });
    expect(splitCode(`${LOOK}~P1:${b64(PNG)}`).picture?.type).toBe("image/png");
    expect(splitCode(`${LOOK}~P1:${b64(WEBP)}`).picture?.type).toBe("image/webp");
  });

  it("ignores the whitespace and line breaks a chat program adds, anywhere", () => {
    const code = `${LOOK}~P1:${b64(JPEG)}`;
    const wrapped = `  ${code.replace(/(.{20})/g, "$1\r\n ")}\n`;
    expect(wrapped).not.toBe(code);
    expect(splitCode(wrapped)).toEqual({ look: LOOK, picture: { bytes: JPEG, type: "image/jpeg" } });
  });

  it("leaves the look exactly what the rest of the site reads", () => {
    const whole = `${LOOK}~P1:${b64(JPEG)}`;
    const { look } = splitCode(whole);
    const [alone, carried] = [decodeOutfit(look), decodeOutfit(whole)];
    expect(alone.ok && carried.ok && alone.outfit).toEqual(carried.ok && carried.outfit);
    expect(look).not.toContain("~");
  });

  it("ignores a section with a tag it does not know, and one with no tag", () => {
    const old = Buffer.from("an old code's photograph").toString("base64");
    expect(splitCode(`${LOOK}~${old}`)).toEqual({ look: LOOK, picture: null });
    expect(splitCode(`${LOOK}~Z9:${b64(JPEG)}`)).toEqual({ look: LOOK, picture: null });
    expect(splitCode(`${LOOK}~Z9:AAAA~P1:${b64(JPEG)}~X2:BBBB`).picture?.bytes).toEqual(JPEG);
    expect(splitCode(`${LOOK}~${old}~P1:${b64(PNG)}`).picture?.type).toBe("image/png");
  });

  it("takes the tag in either case, as the look's own tag is taken", () => {
    expect(splitCode(`${LOOK}~p1:${b64(JPEG)}`).picture?.bytes).toEqual(JPEG);
  });

  it("carries no picture when the P1 section is not one it may show", () => {
    expect(splitCode(`${LOOK}~P1:`).picture).toBeNull();
    expect(splitCode(`${LOOK}~P1:***`).picture).toBeNull();
    expect(splitCode(`${LOOK}~P1:${b64(new TextEncoder().encode("<svg onload=alert(1)>"))}`).picture).toBeNull();
    expect(splitCode(`${LOOK}~P1:${b64(bytes([0x47, 0x49, 0x46, 0x38]))}`).picture).toBeNull();
    expect(splitCode(`${LOOK}~P1:${b64(bytes([0xff, 0xd8, 0xff], MAX_PICTURE_BYTES + 1))}`).picture).toBeNull();
    // ...and the look is still the look.
    expect(splitCode(`${LOOK}~P1:***`).look).toBe(LOOK);
  });

  it("shows the first picture of two", () => {
    expect(splitCode(`${LOOK}~P1:${b64(JPEG)}~P1:${b64(PNG)}`).picture?.type).toBe("image/jpeg");
    expect(splitCode(`${LOOK}~P1:nonsense!~P1:${b64(PNG)}`).picture?.type).toBe("image/png");
  });

  it("takes the largest picture allowed, and reads no picture out of a text far too long to hold one", () => {
    const largest = bytes([0xff, 0xd8, 0xff], MAX_PICTURE_BYTES);
    expect(splitCode(`${LOOK}~P1:${b64(largest)}`).picture?.bytes).toHaveLength(MAX_PICTURE_BYTES);
    const huge = `${LOOK}~P1:${b64(JPEG)}~${"A".repeat(1024 * 1024)}`;
    expect(splitCode(huge)).toEqual({ look: LOOK, picture: null });
  });
});

describe("a look and its picture as one code", () => {
  it("is the look, a '~', the tag and the picture in base64", () => {
    expect(joinCode(LOOK, JPEG)).toBe(`${LOOK}~P1:${b64(JPEG)}`);
  });

  it("splits back into exactly what went in", () => {
    for (const picture of [JPEG, PNG, WEBP]) {
      const split = splitCode(joinCode(LOOK, picture));
      expect(split.look).toBe(LOOK);
      expect(split.picture?.bytes).toEqual(picture);
    }
  });

  it("is the look alone with no picture, or with bytes that are not one", () => {
    expect(joinCode(LOOK, null)).toBe(LOOK);
    expect(joinCode(LOOK, bytes([0x47, 0x49, 0x46, 0x38]))).toBe(LOOK);
    expect(joinCode(LOOK, bytes([0xff, 0xd8, 0xff], MAX_PICTURE_BYTES + 1))).toBe(LOOK);
  });

  it("never carries two pictures: what the look's text already carried is left behind", () => {
    expect(joinCode(`${LOOK}~P1:${b64(PNG)}`, JPEG)).toBe(`${LOOK}~P1:${b64(JPEG)}`);
    expect(joinCode(`${LOOK}~P1:${b64(PNG)}`, null)).toBe(LOOK);
  });
});
