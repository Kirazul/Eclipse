import { resolveOutfit } from "@/lib/catalog";
import { decodeOutfit, encodeOutfit } from "@/lib/codec/outfit";
import type { SubmitOutfit } from "@/lib/codec/schema";
import { cutTo } from "@/lib/cut";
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
  const title = cutTo(name.trim(), TITLE_MAX).trim();
  return title.length >= TITLE_MIN ? title : `Loadout ${title}`.trim();
}

/**
 * A look as it is published, without its picture: titled with its name unless another title
 * is given, with the class of the character that saved it, the armor its code wears, and
 * the race the look changes to, else the character's.
 */
export function lookOf(
  from: Pick<GameSet, "name" | "code" | "className" | "race">,
  title?: string,
): Omit<SubmitOutfit, "gallery"> {
  const decoded = decodeOutfit(from.code);
  const resolved = decoded.ok ? resolveOutfit(decoded.outfit) : null;
  return {
    title: titleFor(title?.trim() ? title : from.name),
    code: from.code,
    className: from.className ?? undefined,
    armor: resolved?.armor ?? undefined,
    race: resolved?.raceKey ?? from.race ?? undefined,
  };
}

/** A saved loadout as the look it is published as, with the one picture its game took. */
export function setAsLook(set: GameSet, title?: string): SubmitOutfit {
  const picture = newestPicture(set);
  return { ...lookOf(set, title), gallery: picture ? [picture] : [] };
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
  /**
   * A link to the picture it is shown with: the set's newest, else the cover of the
   * account's own look with this code, else the cover of the public look that has it.
   */
  picture: string | null;
  /** The account's own look with this code, public or private. */
  lookId: string | null;
  isPublic: boolean;
  /**
   * Public needs a picture of its own, from the game, or a look the account already has.
   * A picture borrowed from someone else's public look is for showing only.
   */
  canBePublic: boolean;
}

/**
 * One saved set's state, from the account's own looks. `shown` is the public Gallery's
 * picture of the same code, for a set with none of its own.
 */
export function stateOfSet(set: GameSet, looks: Map<string, OutfitPost>, shown: string | null = null): LoadoutState {
  return stateOf(set, looks.get(lookKey(set.code)) ?? null, shown);
}

/** The codes of the sets with no picture of their own, the account's own looks counted: the ones to ask the Gallery about. */
export function unpicturedCodes(sets: GameSet[], looks: Map<string, OutfitPost>): string[] {
  return [...new Set(sets.filter((set) => stateOfSet(set, looks).picture === null).map((set) => set.code))];
}

/**
 * The state of the look a code holds. Of several sets holding it, the one with a picture
 * is the one that can be shown and published.
 */
export function stateOfCode(code: string, sets: GameSet[], posts: OutfitPost[], shown: string | null = null): LoadoutState {
  const set = setOfCode(code, sets);
  return stateOf(set, looksByKey(posts).get(lookKey(code)) ?? null, shown);
}

/** The saved set holding the look a code holds, the one with a picture first. */
export function setOfCode(code: string, sets: GameSet[]): GameSet | null {
  const key = lookKey(code);
  const same = sets.filter((set) => lookKey(set.code) === key);
  return same.find((s) => s.gallery.length > 0) ?? same[0] ?? null;
}

function stateOf(set: GameSet | null, look: OutfitPost | null, shown: string | null): LoadoutState {
  const own = set ? newestPicture(set) : null;
  return {
    setId: set?.id ?? null,
    name: set?.name ?? look?.title ?? "",
    picture: own ? screenshotUrl(own) : (look?.gallery[0] ?? (shown ? screenshotUrl(shown) : null)),
    lookId: look?.id ?? null,
    isPublic: look !== null && !look.isPrivate,
    canBePublic: own !== null || look !== null,
  };
}
