import type { Creator } from "@/lib/data/types";

// What a creator's profile shows they have earned. Worked out from the counts the
// database keeps (public looks, the upvotes on them, the weeks they won), never from
// anything a visitor sends, so a badge only ever states what was recorded.

/** Public looks. The first one makes a Gallery Creator, as the Discord role does. */
export const LOOK_BARS = [1, 5, 10, 25] as const;
/** Upvotes on their public looks. */
export const UPVOTE_BARS = [10, 50, 100, 500] as const;

export type BadgeKind = "week" | "popular" | "creator";

export interface Badge {
  kind: BadgeKind;
  /** The bar reached, in looks or upvotes; for Look of the Week, how many weeks were won. */
  count: number;
  /** The WoW item quality it is drawn in, from 2 (uncommon) to 5 (legendary). */
  quality: number;
}

/** The highest bar `n` reaches, as its index, or -1 for none. */
const reached = (bars: readonly number[], n: number) => bars.filter((bar) => n >= bar).length - 1;

/** One badge per kind, its highest step only, the rarest kind first. */
export function badgesOf({ looks, upvotes, weekWins }: Pick<Creator, "looks" | "upvotes" | "weekWins">): Badge[] {
  const badges: Badge[] = [];
  if (weekWins > 0) badges.push({ kind: "week", count: weekWins, quality: 5 });
  const u = reached(UPVOTE_BARS, upvotes);
  if (u >= 0) badges.push({ kind: "popular", count: UPVOTE_BARS[u], quality: 2 + u });
  const l = reached(LOOK_BARS, looks);
  if (l >= 0) badges.push({ kind: "creator", count: LOOK_BARS[l], quality: 2 + l });
  return badges;
}
