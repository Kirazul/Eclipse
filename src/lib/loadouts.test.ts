import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { resolveOutfit } from "@/lib/catalog";
import { decodeOutfit } from "@/lib/codec/outfit";
import type { GameSet, OutfitPost } from "@/lib/data/types";
import { screenshotUrl } from "@/lib/screenshots";
import { lookKey, looksByKey, newestPicture, setAsLook, stateOfCode, stateOfSet, titleFor, unpicturedCodes } from "./loadouts";

const text = "slot 0 259306\nslot 4 1001735\n";
const CODE = `ECA1:${Buffer.from(text).toString("base64")}`;
// The same look as another writer spells it: its lines the other way round.
const RESPELLED = `ECA1:${Buffer.from("slot 4 1001735\nslot 0 259306\n").toString("base64")}`;
const OTHER = `ECA1:${Buffer.from("slot 0 259306\n").toString("base64")}`;
const OLD = "00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-0000000000aa.avif";
const NEW = "00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-0000000000bb.avif";
const COVER = "https://files.example/showcase/cover.avif";

const set = (n: number, extra: Partial<GameSet> = {}): GameSet => ({
  id: `1111111${n}-1111-4111-8111-111111111111`,
  name: `Raid night ${n}`,
  code: CODE,
  updatedAt: "2026-11-20T00:00:00.000Z",
  gallery: [NEW],
  className: null,
  race: null,
  ...extra,
});

const look = (n: number, extra: Partial<OutfitPost> = {}): OutfitPost => ({
  id: `3333333${n}-3333-4333-8333-333333333333`,
  title: `Frost knight ${n}`,
  author: "seolyam",
  authorId: "me",
  authorVerified: false,
  code: CODE,
  className: null,
  armor: null,
  race: null,
  categories: ["Armor"],
  tags: [],
  upvotes: 0,
  createdAt: "2026-11-10T00:00:00.000Z",
  gallery: [COVER],
  ...extra,
});

describe("one look, however its code is written", () => {
  it("is the same look when only the spelling differs", () => {
    expect(lookKey(RESPELLED)).toBe(lookKey(CODE));
    expect(lookKey(`  ${CODE}\n`)).toBe(lookKey(CODE));
  });

  it("is another look when a piece differs", () => {
    expect(lookKey(OTHER)).not.toBe(lookKey(CODE));
  });

  it("leaves a code this site cannot read the same only as itself", () => {
    expect(lookKey("ECA1:!!!")).toBe("ECA1:!!!");
    expect(lookKey("ECA1:!!!")).not.toBe(lookKey("ECA1:???"));
  });
});

describe("a loadout's one picture", () => {
  it("is the newest the game sent", () => {
    expect(newestPicture(set(1, { gallery: [OLD, NEW] }))).toBe(NEW);
    expect(newestPicture(set(1, { gallery: [] }))).toBeNull();
  });
});

describe("the title a loadout is published under", () => {
  it("is its name", () => {
    expect(titleFor("  Raid night  ")).toBe("Raid night");
  });

  it("says what it is when the game named it too briefly for the Gallery", () => {
    expect(titleFor("1")).toBe("Loadout 1");
    expect(titleFor("ab")).toBe("Loadout ab");
    expect(titleFor("abc")).toBe("abc");
  });

  it("keeps a long name to the title's limit", () => {
    expect(titleFor(`  ${"x".repeat(120)}  `)).toBe("x".repeat(80));
  });
});

describe("a loadout as a look", () => {
  it("fills in the set's name, its one picture and its character", () => {
    const decoded = decodeOutfit(CODE);
    if (!decoded.ok) throw new Error(decoded.error);
    const resolved = resolveOutfit(decoded.outfit);
    expect(setAsLook(set(1, { className: "Paladin", race: "human", gallery: [OLD, NEW] }))).toEqual({
      title: "Raid night 1",
      code: CODE,
      className: "Paladin",
      armor: resolved.armor ?? undefined,
      race: resolved.raceKey ?? "human",
      gallery: [NEW],
    });
  });

  it("takes the title its player typed, and the set's name when they typed none", () => {
    expect(setAsLook(set(1), "Dawn patrol").title).toBe("Dawn patrol");
    expect(setAsLook(set(1), "   ").title).toBe("Raid night 1");
  });

  it("leaves out what nothing says, and has no picture when the game sent none", () => {
    const made = setAsLook(set(1, { gallery: [] }));
    expect(made.className).toBeUndefined();
    expect(made.race).toBeUndefined();
    expect(made.gallery).toEqual([]);
  });
});

describe("where a loadout stands", () => {
  it("is private, and can be public, with the game's picture and no look", () => {
    expect(stateOfSet(set(1), looksByKey([]))).toEqual({
      setId: set(1).id,
      name: "Raid night 1",
      picture: screenshotUrl(NEW),
      lookId: null,
      isPublic: false,
      canBePublic: true,
    });
  });

  it("cannot be public before its picture arrives", () => {
    const state = stateOfSet(set(1, { gallery: [] }), looksByKey([]));
    expect(state.picture).toBeNull();
    expect(state.canBePublic).toBe(false);
  });

  it("is public when the account has a public look with its code, however that is spelled", () => {
    const state = stateOfSet(set(1, { gallery: [] }), looksByKey([look(1, { code: RESPELLED })]));
    expect(state).toMatchObject({ lookId: look(1).id, isPublic: true, canBePublic: true, picture: COVER });
  });

  it("is private, and can be shown again, when that look is private", () => {
    const state = stateOfSet(set(1, { gallery: [] }), looksByKey([look(1, { isPrivate: true })]));
    expect(state).toMatchObject({ lookId: look(1).id, isPublic: false, canBePublic: true });
  });

  it("shows the picture its game sent last over its look's cover", () => {
    expect(stateOfSet(set(1, { gallery: [OLD, NEW] }), looksByKey([look(1)])).picture).toBe(screenshotUrl(NEW));
  });

  it("takes the public look of two with the same code", () => {
    const looks = looksByKey([look(1, { isPrivate: true }), look(2)]);
    expect(stateOfSet(set(1), looks).lookId).toBe(look(2).id);
    expect(stateOfSet(set(1), looksByKey([look(2), look(1, { isPrivate: true })])).lookId).toBe(look(2).id);
  });

  it("is not another loadout's look", () => {
    expect(stateOfSet(set(1), looksByKey([look(1, { code: OTHER })]))).toMatchObject({ lookId: null, isPublic: false });
  });

  it("is shown with the Gallery's picture when it has none, and still cannot be public on it", () => {
    const state = stateOfSet(set(1, { gallery: [] }), looksByKey([]), OLD);
    expect(state.picture).toBe(screenshotUrl(OLD));
    expect(state.canBePublic).toBe(false);
    expect(state.isPublic).toBe(false);
  });

  it("keeps its own picture, and its own look's, over the Gallery's", () => {
    expect(stateOfSet(set(1), looksByKey([]), OLD).picture).toBe(screenshotUrl(NEW));
    expect(stateOfSet(set(1, { gallery: [] }), looksByKey([look(1)]), OLD).picture).toBe(COVER);
  });
});

describe("the loadouts to ask the Gallery about", () => {
  it("are the ones with no picture of their own, each code once", () => {
    const sets = [
      set(1, { gallery: [] }),
      set(2, { gallery: [] }),
      set(3, { code: OTHER, gallery: [] }),
      set(4, { code: RESPELLED }),
    ];
    expect(unpicturedCodes(sets, looksByKey([]))).toEqual([CODE, OTHER]);
  });

  it("leave out one the account's own look already pictures", () => {
    expect(unpicturedCodes([set(1, { gallery: [] })], looksByKey([look(1)]))).toEqual([]);
    expect(unpicturedCodes([set(1, { gallery: [] })], looksByKey([look(1, { gallery: [] })]))).toEqual([CODE]);
  });
});

describe("where a pasted code stands", () => {
  it("is not saved, with nothing to show, when the account has never had it", () => {
    expect(stateOfCode(CODE, [set(1, { code: OTHER })], [])).toEqual({
      setId: null,
      name: "",
      picture: null,
      lookId: null,
      isPublic: false,
      canBePublic: false,
    });
  });

  it("finds the saved loadout holding the same look, with its name and picture", () => {
    expect(stateOfCode(RESPELLED, [set(1, { code: OTHER }), set(2)], [])).toMatchObject({
      setId: set(2).id,
      name: "Raid night 2",
      picture: screenshotUrl(NEW),
      canBePublic: true,
    });
  });

  it("takes the one with a picture of two loadouts holding the look", () => {
    expect(stateOfCode(CODE, [set(1, { gallery: [] }), set(2)], []).setId).toBe(set(2).id);
    expect(stateOfCode(CODE, [set(1, { gallery: [] }), set(2, { gallery: [] })], []).setId).toBe(set(1).id);
  });

  it("is shown with the Gallery's picture when the account has no picture of it", () => {
    expect(stateOfCode(CODE, [], [], OLD)).toEqual({
      setId: null,
      name: "",
      picture: screenshotUrl(OLD),
      lookId: null,
      isPublic: false,
      canBePublic: false,
    });
  });

  it("is named by the account's look when it is published and no longer saved", () => {
    expect(stateOfCode(CODE, [], [look(1)])).toMatchObject({
      setId: null,
      name: "Frost knight 1",
      picture: COVER,
      lookId: look(1).id,
      isPublic: true,
      canBePublic: true,
    });
  });
});
