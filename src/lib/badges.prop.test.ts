import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LOOK_BARS, UPVOTE_BARS, badgesOf } from "./badges";

const count = fc.nat(2000);
const record = fc.record({ looks: count, upvotes: count, weekWins: fc.nat(60) });

describe("a creator's badges", () => {
  // Every count up to past the last bar: between bars nothing changes, so this is all of them.
  it("each state a bar the counts reach, the highest one, and are missing only below the first", () => {
    const highest = (bars: readonly number[], n: number) => Math.max(0, ...bars.filter((b) => b <= n));
    for (let n = 0; n <= 600; n++) {
      const badges = badgesOf({ looks: n, upvotes: n, weekWins: 0 });
      expect(badges.find((b) => b.kind === "creator")?.count ?? 0).toBe(highest(LOOK_BARS, n));
      expect(badges.find((b) => b.kind === "popular")?.count ?? 0).toBe(highest(UPVOTE_BARS, n));
      expect(badges.some((b) => b.kind === "week")).toBe(false);
    }
  });

  it("never get worse as a creator earns more, and always have a real item quality", async () => {
    await fc.assert(fc.property(record, record, (before, more) => {
      const after = { looks: before.looks + more.looks, upvotes: before.upvotes + more.upvotes, weekWins: before.weekWins + more.weekWins };
      const later = badgesOf(after);
      expect(new Set(later.map((b) => b.kind)).size).toBe(later.length);
      for (const b of badgesOf(before)) {
        const now = later.find((l) => l.kind === b.kind)!;
        expect(now.count).toBeGreaterThanOrEqual(b.count);
        expect(now.quality).toBeGreaterThanOrEqual(b.quality);
      }
      for (const b of later) expect([2, 3, 4, 5]).toContain(b.quality);
    }));
  });
});
