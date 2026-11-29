import { asPicture, joinCode } from "@/lib/codec/picture";
import { smallOf, thumbOf } from "@/lib/screenshots";

// A code copied from the site carries its look's picture (ECA1:...~P1:...), so it shows
// that picture wherever it is pasted: in the game, in Import here, or by a friend. The
// site stores AVIF, which a code may not carry, so the stored small copy is drawn again
// as a JPEG, in the browser, on the press. Nothing here may cost the visitor their copy:
// any failure, or a wait too long, gives the look alone.

/** The long edge of the picture the game writes into a code: 640 by 800. */
const LONG_EDGE = 800;
const QUALITY = 0.85;
/** As long as a press waits for a picture before copying the look alone. */
const WAIT_MS = 2500;

/** A stored picture's bytes as a JPEG a code may carry, or null. In the browser only. */
export type MakePicture = (url: string) => Promise<Uint8Array | null>;

async function drawn(url: string): Promise<Uint8Array | null> {
  const answer = await fetch(url);
  if (!answer.ok) return null;
  const bitmap = await createImageBitmap(await answer.blob());
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const pen = canvas.getContext("2d");
    if (!pen) return null;
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", QUALITY));
    if (!blob) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return asPicture(bytes) ? bytes : null;
  } finally {
    bitmap.close();
  }
}

/** The stored small copy as a JPEG; the thumbnail for a picture stored before small copies were. */
export const jpegOfStored: MakePicture = async (url) => {
  for (const copy of [smallOf(url), thumbOf(url)]) {
    try {
      const made = await drawn(copy);
      if (made) return made;
    } catch {
      // The next copy, then the look alone.
    }
  }
  return null;
};

/**
 * The code to copy for a look: with the picture the page already holds, else with its
 * stored picture drawn as a JPEG, else the look alone. Never rejects.
 */
export async function codeWithPicture(
  code: string,
  from: { bytes?: Uint8Array | null; url?: string },
  make: MakePicture = jpegOfStored,
  waitMs = WAIT_MS,
): Promise<string> {
  if (from.bytes) return joinCode(code, from.bytes);
  if (!from.url) return joinCode(code, null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), waitMs);
    });
    return joinCode(code, await Promise.race([make(from.url), late]));
  } catch {
    return joinCode(code, null);
  } finally {
    clearTimeout(timer);
  }
}
