// The picture a loadout code carries. The game's other half is share::Encode and
// share::Decode (wardrobe/Share.cpp). Change them together.
//
//   ECA1:<base64 look>~P1:<base64 picture>
//
// Sections are separated by '~'. The first is the look, exactly as outfit.ts reads it.
// Every later section is TAG:payload, and a section whose tag this does not know is
// ignored: codes older than this carried other things after the '~'.
//
// P1 is one picture in standard base64. The game writes a JPEG, 640 by 800 (4:5), of
// about 40 to 60 KB. A reader takes a JPEG, a PNG or a WebP, told by its first bytes, and
// refuses anything else and anything over 256 KB. Whitespace anywhere in the text is
// ignored, because chat programs wrap long lines.
//
// The look part alone is "the code" everywhere else: what the server reads, what the
// database stores and what CODE_MAX measures. A pasted text is split in the browser first.

/** The largest picture a code may carry, decoded. */
export const MAX_PICTURE_BYTES = 256 * 1024;

/** The tag of the section that holds a picture. */
export const PICTURE_TAG = "P1";

// A text longer than this is not read for a picture: the largest picture is 350 KB as
// base64, and the largest look 44 KB.
const MAX_TEXT = 1024 * 1024;

export type PictureType = "image/jpeg" | "image/png" | "image/webp";

export interface CodePicture {
  bytes: Uint8Array;
  type: PictureType;
}

export interface SplitCode {
  /** The text before the first '~', with no whitespace: the code the rest of the site knows. */
  look: string;
  /** The picture the code carries, or null when it carries none this site will show. */
  picture: CodePicture | null;
}

const starts = (bytes: Uint8Array, magic: number[], at = 0) => magic.every((b, i) => bytes[at + i] === b);

/** What kind of picture these bytes are, by how they begin. Null for anything but a JPEG, a PNG or a WebP. */
export function pictureType(bytes: Uint8Array): PictureType | null {
  if (bytes.length >= 3 && starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (bytes.length >= 8 && starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // "RIFF", four bytes of length, "WEBP".
  if (bytes.length >= 12 && starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Bytes that are a picture a code may carry: one of the three kinds, and not too large. */
export function asPicture(bytes: Uint8Array): CodePicture | null {
  if (bytes.length === 0 || bytes.length > MAX_PICTURE_BYTES) return null;
  const type = pictureType(bytes);
  return type ? { bytes, type } : null;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const REVERSE = new Uint8Array(128).fill(255);
for (let i = 0; i < ALPHABET.length; i++) REVERSE[ALPHABET.charCodeAt(i)] = i;

/** Standard base64 to bytes. Padding ends the data and may be missing. Null on any other character, or past `max` bytes. */
export function bytesFromBase64(text: string, max = MAX_PICTURE_BYTES): Uint8Array | null {
  const end = text.indexOf("=");
  const data = end < 0 ? text : text.slice(0, end);
  if (end >= 0 && !/^={1,2}$/.test(text.slice(end))) return null;
  // Four characters hold three bytes, so a single one left over holds nothing whole.
  if (data.length % 4 === 1) return null;
  const size = Math.floor((data.length * 3) / 4);
  if (size > max) return null;
  const out = new Uint8Array(size);
  let acc = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    const v = c < 128 ? REVERSE[c] : 255;
    if (v === 255) return null;
    acc = ((acc << 6) | v) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

/** Bytes as standard base64, padded. */
export function base64FromBytes(bytes: Uint8Array): string {
  const out: string[] = [];
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out.push(ALPHABET[(v >> 18) & 63], ALPHABET[(v >> 12) & 63], ALPHABET[(v >> 6) & 63], ALPHABET[v & 63]);
  }
  if (i < bytes.length) {
    const two = i + 1 < bytes.length;
    const v = (bytes[i] << 16) | (two ? bytes[i + 1] << 8 : 0);
    out.push(ALPHABET[(v >> 18) & 63], ALPHABET[(v >> 12) & 63], two ? ALPHABET[(v >> 6) & 63] : "=", "=");
  }
  return out.join("");
}

/**
 * A pasted text as its look and the picture it carries. A text with no '~' is returned as
 * it was, trimmed: it is a look alone, a world code or not a code at all, and whoever reads
 * it next says which. The first P1 section that holds a picture is the one shown; a P1
 * that is not a picture, a section with another tag and a section with no tag are ignored.
 */
export function splitCode(text: string): SplitCode {
  const cut = text.indexOf("~");
  if (cut < 0) return { look: text.trim(), picture: null };
  const look = text.slice(0, cut).replace(/\s+/g, "");
  if (text.length > MAX_TEXT) return { look, picture: null };
  for (const section of text.slice(cut + 1).replace(/\s+/g, "").split("~")) {
    const colon = section.indexOf(":");
    if (colon < 0 || section.slice(0, colon).toUpperCase() !== PICTURE_TAG) continue;
    const bytes = bytesFromBase64(section.slice(colon + 1));
    const picture = bytes && asPicture(bytes);
    if (picture) return { look, picture };
  }
  return { look, picture: null };
}

/**
 * A look and its picture as one code. Anything the look's text carried after a '~' is
 * left behind, so a code never carries two pictures. Bytes that are not a picture a code
 * may carry give the look alone.
 */
export function joinCode(look: string, picture: Uint8Array | null): string {
  const alone = splitCode(look).look;
  if (!picture || !asPicture(picture)) return alone;
  return `${alone}~${PICTURE_TAG}:${base64FromBytes(picture)}`;
}
