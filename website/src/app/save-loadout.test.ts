import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, GameSet, OutfitPost } from "@/lib/data/types";
import { SET_NOT_READY } from "@/lib/loadouts";

// Keeping a loadout, private or public, is one action for the Import form and for every
// card. Run here with the data layer and everything that leaves the site stubbed.
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/look-feed", () => ({ announceLook: vi.fn() }));
vi.mock("@/lib/discord-roles", () => ({ creatorOf: vi.fn(), grantCreatorOfLook: vi.fn(), recheckCreator: vi.fn() }));
vi.mock("@/lib/moderation-alert", () => ({ alertCommentReport: vi.fn(), alertModerators: vi.fn() }));
vi.mock("@/lib/data/admin", () => ({ adminConfigured: () => false, recordCopy: vi.fn() }));

const ME: Account = { id: "00000000-0000-4000-8000-000000000001", name: "seolyam", avatar: null, provider: "discord", moderator: false };
const CODE = `ECA1:${Buffer.from("slot 0 259306\nslot 4 1001735\n").toString("base64")}`;
const OTHER = `ECA1:${Buffer.from("slot 0 259306\n").toString("base64")}`;
const OLD = `${ME.id}/00000000-0000-4000-8000-0000000000aa.avif`;
const NEW = `${ME.id}/00000000-0000-4000-8000-0000000000bb.avif`;
const SET: GameSet = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Raid night",
  code: CODE,
  updatedAt: "2026-11-20T00:00:00.000Z",
  gallery: [NEW],
  className: "Paladin",
  race: null,
};
const LOOK: OutfitPost = {
  id: "33333333-3333-4333-8333-333333333333",
  title: "Raid night",
  author: "seolyam",
  authorId: ME.id,
  authorVerified: false,
  code: CODE,
  className: null,
  armor: null,
  race: null,
  categories: ["Armor"],
  tags: [],
  upvotes: 0,
  createdAt: "2026-11-10T00:00:00.000Z",
  gallery: ["https://files.example/cover.avif"],
};
const MADE = "44444444-4444-4444-8444-444444444444";

const data = vi.hoisted(() => ({
  account: null as unknown,
  sets: [] as unknown[],
  looks: [] as unknown[],
  createOutfit: vi.fn(),
  setOutfitPrivate: vi.fn(),
  sendToGame: vi.fn(),
  removeSetPicture: vi.fn(),
  shown: {} as Record<string, string>,
  publicPictures: vi.fn(),
}));

vi.mock("@/lib/data", () => ({
  repository: {
    live: true,
    getAccount: async () => data.account,
    listGameSets: async () => data.sets,
    listOutfits: async () => ({ posts: data.looks, total: data.looks.length }),
    createOutfit: data.createOutfit,
    setOutfitPrivate: data.setOutfitPrivate,
    sendToGame: data.sendToGame,
    removeSetPicture: data.removeSetPicture,
    publicPictures: async (codes: string[]) => {
      data.publicPictures(codes);
      return Object.fromEntries(codes.filter((code) => data.shown[code]).map((code) => [code, data.shown[code]]));
    },
  },
}));

// Importing the actions loads the whole item catalogue, which takes seconds on a busy machine.
const { loadoutFor, saveLoadout } = await import("./actions");

beforeEach(() => {
  Object.assign(data, { account: ME, sets: [SET], looks: [], shown: {} });
  data.publicPictures.mockClear();
  data.createOutfit.mockReset().mockImplementation(async (look: { title: string }) => ({ ok: true, value: { ...LOOK, id: MADE, title: look.title } }));
  data.setOutfitPrivate.mockReset().mockImplementation(async (_id: string, isPrivate: boolean) => ({ ok: true, value: isPrivate }));
  data.sendToGame.mockReset().mockImplementation(async (name: string) => ({ ok: true, value: { name, linked: true } }));
  data.removeSetPicture.mockReset().mockResolvedValue({ ok: true, value: "" });
});

describe("making a loadout public", { timeout: 30_000 }, () => {
  it("publishes it once, titled with its name, with the one picture its game took", async () => {
    data.sets = [{ ...SET, gallery: [OLD, NEW] }];
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({ ok: true, value: { added: false, isPublic: true, lookId: MADE } });
    expect(data.createOutfit).toHaveBeenCalledTimes(1);
    expect(data.createOutfit.mock.calls[0][0]).toMatchObject({ title: "Raid night", code: CODE, className: "Paladin", gallery: [NEW] });
    // What the game sent before a set kept only its newest goes with it.
    expect(data.removeSetPicture.mock.calls).toEqual([[SET.id, OLD]]);
    expect(data.sendToGame).not.toHaveBeenCalled();
  });

  it("takes the name typed on the form as the title", async () => {
    await saveLoadout({ setId: SET.id, name: "Dawn patrol", isPublic: true });
    expect(data.createOutfit.mock.calls[0][0]).toMatchObject({ title: "Dawn patrol" });
  });

  it("gives a loadout the game named in a letter or two a title the Gallery takes", async () => {
    data.sets = [{ ...SET, name: "1" }];
    expect((await saveLoadout({ setId: SET.id, isPublic: true })).ok).toBe(true);
    expect(data.createOutfit.mock.calls[0][0]).toMatchObject({ title: "Loadout 1" });
  });

  it("shows the account's private look with that code again, and publishes nothing twice", async () => {
    data.looks = [{ ...LOOK, isPrivate: true }];
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({ ok: true, value: { added: false, isPublic: true, lookId: LOOK.id } });
    expect(data.setOutfitPrivate.mock.calls).toEqual([[LOOK.id, false]]);
    expect(data.createOutfit).not.toHaveBeenCalled();
  });

  it("changes nothing when it is public already", async () => {
    data.looks = [LOOK];
    expect((await saveLoadout({ setId: SET.id, isPublic: true })).ok).toBe(true);
    expect(data.setOutfitPrivate).not.toHaveBeenCalled();
    expect(data.createOutfit).not.toHaveBeenCalled();
  });

  it("is refused before its picture has arrived", async () => {
    data.sets = [{ ...SET, gallery: [] }];
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({ ok: false, error: SET_NOT_READY });
    expect(data.createOutfit).not.toHaveBeenCalled();
  });

  it("passes on the database's refusal, with the look that already has the code", async () => {
    data.createOutfit.mockResolvedValue({ ok: false, error: "This look is already in the Community Gallery.", existing: "theirs" });
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({
      ok: false,
      error: "This look is already in the Community Gallery.",
      existing: "theirs",
    });
    expect(data.removeSetPicture).not.toHaveBeenCalled();
  });
});

describe("making a loadout private", { timeout: 30_000 }, () => {
  it("hides the account's public look with that code", async () => {
    data.looks = [LOOK];
    expect(await saveLoadout({ setId: SET.id, isPublic: false })).toEqual({ ok: true, value: { added: false, isPublic: false, lookId: null } });
    expect(data.setOutfitPrivate.mock.calls).toEqual([[LOOK.id, true]]);
  });

  it("changes nothing for one that was never public", async () => {
    expect((await saveLoadout({ setId: SET.id, isPublic: false })).ok).toBe(true);
    expect(data.setOutfitPrivate).not.toHaveBeenCalled();
    expect(data.createOutfit).not.toHaveBeenCalled();
  });
});

describe("keeping a pasted code", { timeout: 30_000 }, () => {
  it("adds a look the account does not have to its loadouts, under the name given", async () => {
    expect(await saveLoadout({ code: OTHER, name: "  Dawn patrol ", isPublic: false })).toEqual({
      ok: true,
      value: { added: true, isPublic: false, lookId: null },
    });
    expect(data.sendToGame.mock.calls).toEqual([["Dawn patrol", OTHER]]);
    expect(data.createOutfit).not.toHaveBeenCalled();
  });

  it("needs a name for a new one", async () => {
    expect(await saveLoadout({ code: OTHER, name: "  ", isPublic: false })).toEqual({ ok: false, error: "Give the loadout a name." });
    expect(data.sendToGame).not.toHaveBeenCalled();
  });

  it("cannot make a new one public: it has no picture yet", async () => {
    expect(await saveLoadout({ code: OTHER, name: "Dawn patrol", isPublic: true })).toEqual({ ok: false, error: SET_NOT_READY });
    expect(data.sendToGame).not.toHaveBeenCalled();
  });

  it("finds the loadout the account already has by the look it holds, and adds no copy", async () => {
    const respelled = `  ${CODE}\n`;
    expect(await saveLoadout({ code: respelled, name: "Shown as", isPublic: true })).toEqual({
      ok: true,
      value: { added: false, isPublic: true, lookId: MADE },
    });
    expect(data.sendToGame).not.toHaveBeenCalled();
    expect(data.createOutfit.mock.calls[0][0]).toMatchObject({ title: "Shown as", code: CODE, gallery: [NEW] });
  });

  it("passes on a refusal to add, such as full sets", async () => {
    data.sendToGame.mockResolvedValue({ ok: false, error: "Your sets are full. Remove one to make room." });
    expect(await saveLoadout({ code: OTHER, name: "Dawn patrol", isPublic: false })).toEqual({
      ok: false,
      error: "Your sets are full. Remove one to make room.",
    });
  });

  it("refuses what is not a loadout code, a set that is gone, and a visitor", async () => {
    expect((await saveLoadout({ code: "hello", name: "x", isPublic: false })).ok).toBe(false);
    expect(await saveLoadout({ setId: "22222222-2222-4222-8222-222222222222", isPublic: false })).toEqual({ ok: false, error: SET_NOT_READY });
    expect(await saveLoadout({ isPublic: false })).toEqual({ ok: false, error: "Paste a loadout code first." });
    data.account = null;
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({ ok: false, error: "Sign in to save loadouts." });
    expect(data.createOutfit).not.toHaveBeenCalled();
  });
});

describe("looking a pasted code up", { timeout: 30_000 }, () => {
  it("answers with the account's own copy: its name, its picture and whether it is public", async () => {
    data.looks = [LOOK];
    expect(await loadoutFor(CODE)).toMatchObject({ setId: SET.id, name: "Raid night", lookId: LOOK.id, isPublic: true, canBePublic: true });
    expect((await loadoutFor(CODE))?.picture).toContain(NEW);
  });

  it("says a look the account has never had is not saved", async () => {
    expect(await loadoutFor(OTHER)).toEqual({ setId: null, name: "", picture: null, lookId: null, isPublic: false, canBePublic: false });
  });

  it("does not ask the Gallery when the account's own copy has a picture", async () => {
    await loadoutFor(CODE);
    expect(data.publicPictures).not.toHaveBeenCalled();
  });

  it("shows a look with no picture of its own the Gallery's, found by the code as it was pasted", async () => {
    const pasted = `${OTHER}==`;
    data.shown = { [pasted]: OLD };
    const state = await loadoutFor(OTHER, `  ${pasted}\n`);
    expect(state?.picture).toContain(OLD);
    // Shown only: it is not saved, and cannot be public on a borrowed picture.
    expect(state).toMatchObject({ setId: null, lookId: null, isPublic: false, canBePublic: false });
    expect(data.publicPictures).toHaveBeenCalledWith([pasted, OTHER]);
  });

  it("asks by the saved set's own code too, which is how its look would have been published", async () => {
    data.sets = [{ ...SET, gallery: [] }];
    data.shown = { [CODE]: OLD };
    const state = await loadoutFor(`${CODE}\n`);
    expect(state?.picture).toContain(OLD);
    expect(state).toMatchObject({ setId: SET.id, canBePublic: false });
  });

  it("refuses to publish on a borrowed picture", async () => {
    data.sets = [{ ...SET, gallery: [] }];
    data.shown = { [CODE]: OLD };
    expect(await saveLoadout({ setId: SET.id, isPublic: true })).toEqual({ ok: false, error: SET_NOT_READY });
    expect(data.createOutfit).not.toHaveBeenCalled();
  });

  it("tells a visitor nothing, and reads nothing for a code too long to be one", async () => {
    expect(await loadoutFor("ECA1:" + "A".repeat(40000))).toBeNull();
    data.account = null;
    expect(await loadoutFor(CODE)).toBeNull();
  });
});
