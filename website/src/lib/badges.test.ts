import { describe, expect, it } from "vitest";
import { badgesOf, LOOK_BARS, UPVOTE_BARS } from "./badges";

const none = { looks: 0, upvotes: 0, weekWins: 0 };

describe("a creator's badges", () => {
  it("are none for someone with nothing public yet", () => {
    expect(badgesOf(none)).toEqual([]);
  });

  it("start at Gallery Creator with the first public look, as the Discord role does", () => {
    expect(badgesOf({ ...none, looks: 1 })).toEqual([{ kind: "creator", count: 1, quality: 2 }]);
  });

  it("show the highest bar reached, one badge per kind, drawn in a rarer quality each step", () => {
    expect(badgesOf({ ...none, looks: 4 })).toEqual([{ kind: "creator", count: 1, quality: 2 }]);
    expect(badgesOf({ ...none, looks: 5 })).toEqual([{ kind: "creator", count: 5, quality: 3 }]);
    expect(badgesOf({ ...none, looks: 24 })).toEqual([{ kind: "creator", count: 10, quality: 4 }]);
    expect(badgesOf({ ...none, looks: 300 })).toEqual([{ kind: "creator", count: 25, quality: 5 }]);
  });

  it("count upvotes from ten, not from the first one", () => {
    expect(badgesOf({ ...none, looks: 1, upvotes: 9 }).map((b) => b.kind)).toEqual(["creator"]);
    expect(badgesOf({ ...none, looks: 1, upvotes: 10 })[0]).toEqual({ kind: "popular", count: 10, quality: 2 });
    expect(badgesOf({ ...none, looks: 1, upvotes: 499 })[0]).toEqual({ kind: "popular", count: 100, quality: 4 });
    expect(badgesOf({ ...none, looks: 1, upvotes: 500 })[0]).toEqual({ kind: "popular", count: 500, quality: 5 });
  });

  it("put Look of the Week first, with how many weeks it was won", () => {
    expect(badgesOf({ looks: 6, upvotes: 60, weekWins: 3 })).toEqual([
      { kind: "week", count: 3, quality: 5 },
      { kind: "popular", count: 50, quality: 3 },
      { kind: "creator", count: 5, quality: 3 },
    ]);
  });

  it("keep the agreed bars", () => {
    expect(LOOK_BARS).toEqual([1, 5, 10, 25]);
    expect(UPVOTE_BARS).toEqual([10, 50, 100, 500]);
  });
});
