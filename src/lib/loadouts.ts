import { resolveOutfit } from "@/lib/catalog";
import { decodeOutfit, encodeOutfit } from "@/lib/codec/outfit";
import type { SubmitOutfit } from "@/lib/codec/schema";
import type { GameSet, OutfitPost } from "@/lib/data/types";
import { screenshotUrl } from "@/lib/screenshots";

// A player's loadouts are their inventory: every set a linked game saved, each with the one
// picture the game took of it, and each either private or public. Public is a published
// look holding the same code, so a loadout's state is read from the account's own looks.

// The publish form's own title limit (submitOutfitSchema), and its shortest title.
const TITLE_MAX = 80;
const TITLE_MIN = 3;

/** As many of an account's own looks as the Loadouts page reads to tell which loadouts are public. */
export const OWN_LOOKS = 200;

/** What a loadout that is gone, or has no picture yet, answers when it is made public. */
export const SET_NOT_READY = "That loadout is gone, or has no picture from your game yet.";

export type Published = { ok: true; id: string } | { ok: false; error: string; existing?: string };

/**
 * One spelling for a look, however its code was written out: the game, the Dressing room
 * and an edit on this site each write the same look their own way. A code this site
 * cannot read is only ever the same as itself.
 */
export function lookKey(code: string): string {
  const decoded = decodeOutfit(code);
  return decoded.ok ? encodeOutfit(decoded.outfit) : code.trim();
}

/** The picture a loadout shows: the last one its game sent. Null when it sent none. */
export const newestPicture = (set: GameSet): string | null => set.gallery.at(-1) ?? null;

/**
 * The title a loadout is published under. A game's loadout may be named "1"; the Gallery
 * wants three letters, so a shorter name says what it is.
 */
export function titleFor(name: string): string {
  const title = name.trim().slice(0, TITLE_MAX).trim();
  return title.length >= TITLE_MIN ? title : `Loadout ${title}`.trim();
}

/**
 * A loadout as the look it is published as: titled with its name unless another title is
 * given, with its one picture, the class of the character that saved it, the armor its code
 * wears, and the race the look changes to, else the character's.
 */
export function setAsLook(set: GameSet, title?: string): SubmitOutfit {
  const decoded = decodeOutfit(set.code);
  const resolved = decoded.ok ? resolveOutfit(decoded.outfit) : null;
  const picture = newestPicture(set);
  return {
    title: titleFor(title?.trim() ? title : set.name),
    code: set.code,
    className: set.className ?? undefined,
    armor: resolved?.armor ?? undefined,
    race: resolved?.raceKey ?? set.race ?? undefined,
    gallery: picture ? [picture] : [],
  };
}

/** An account's own looks by the look they hold. Of two holding the same one, a public look wins. */
export function looksByKey(posts: OutfitPost[]): Map<string, OutfitPost> {
  const found = new Map<string, OutfitPost>();
  for (const post of posts) {
    const key = lookKey(post.code);
    const seen = found.get(key);
    if (!seen || (seen.isPrivate && !post.isPrivate)) found.set(key, post);
  }
  return found;
}

/** Where one look stands in an account: saved or not, pictured or not, public or private. */
export interface LoadoutState {
  /** The saved set holding this look. Null when the account has not saved it. */
  setId: string | null;
  /** The set's name, else the title of the account's look with this code, else empty. */
  name: string;
  /** A link to its one picture: the set's newest, else its published look's cover. */
  picture: string | null;
  /** The account's own look with this code, public or private. */
  lookId: string | null;
  isPublic: boolean;
  /** Public needs the game's picture, or a look that already has one. */
  canBePublic: boolean;
}

/** One saved set's state, from the account's own looks. */
export function stateOfSet(set: GameSet, looks: Map<string, OutfitPost>): LoadoutState {
  return stateOf(set, looks.get(lookKey(set.code)) ?? null);
}

/**
 * The state of the look a code holds. Of several sets holding it, the one with a picture
 * is the one that can be shown and published.
 */
export function stateOfCode(code: string, sets: GameSet[], posts: OutfitPost[]): LoadoutState {
  const key = lookKey(code);
  const same = sets.filter((set) => lookKey(set.code) === key);
  const set = same.find((s) => s.gallery.length > 0) ?? same[0] ?? null;
  return stateOf(set, looksByKey(posts).get(key) ?? null);
}

function stateOf(set: GameSet | null, look: OutfitPost | null): LoadoutState {
  const own = set ? newestPicture(set) : null;
  return {
    setId: set?.id ?? null,
    name: set?.name ?? look?.title ?? "",
    picture: own ? screenshotUrl(own) : (look?.gallery[0] ?? null),
    lookId: look?.id ?? null,
    isPublic: look !== null && !look.isPrivate,
    canBePublic: own !== null || look !== null,
  };
}
