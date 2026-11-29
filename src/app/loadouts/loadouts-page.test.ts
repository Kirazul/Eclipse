import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, GameLink, GameSet, OutfitPost } from "@/lib/data/types";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/loadouts",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/app/actions", () => ({
  createGameLinkCode: vi.fn(),
  inspectCode: vi.fn(async () => ({ kind: "error", error: "" })),
  loadoutFor: vi.fn(async () => null),
  removeGameSet: vi.fn(),
  saveLoadout: vi.fn(),
  saveLoadoutPictured: vi.fn(),
  unlinkGame: vi.fn(),
  voteOutfit: vi.fn(),
  votedLooks: vi.fn(),
}));

// The signed-in page cannot be reached with a test session while email login is off,
// so it is rendered here with the data layer stubbed and everything else real.
const data = vi.hoisted(() => ({
  account: null as Account | null,
  links: [] as GameLink[],
  sets: [] as GameSet[],
  set: null as GameSet | null,
  published: { posts: [] as OutfitPost[], total: 0 },
  live: true,
  clear: vi.fn(async () => {}),
  listOutfits: vi.fn(),
  /** The Gallery's picture of a code, by code. */
  shown: {} as Record<string, string>,
  publicPictures: vi.fn(),
}));

vi.mock("@/lib/data", () => ({
  repository: {
    get live() {
      return data.live;
    },
    getAccount: async () => data.account,
    listGameLinks: async () => data.links,
    listGameSets: async () => data.sets,
    getGameSet: async () => data.set,
    listOutfits: async (filters: unknown) => {
      data.listOutfits(filters);
      return data.published;
    },
    clearOrphanPictures: data.clear,
    publicPictures: async (codes: string[]) => {
      data.publicPictures(codes);
      return Object.fromEntries(codes.filter((code) => data.shown[code]).map((code) => [code, data.shown[code]]));
    },
  },
}));

// Clearing old pictures runs after the response, which only a real request has.
const later = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: later }));

const { default: SetsPage } = await import("./page");
const { default: SetPage } = await import("../sets/[id]/page");

const ME: Account = { id: "me", name: "seolyam", avatar: null, provider: "discord", moderator: false };
const CODE = `ECA1:${Buffer.from("slot 0 259306\nslot 4 1001735\n").toString("base64")}`;
const SET: GameSet = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Raid night",
  code: CODE,
  updatedAt: new Date().toISOString(),
  gallery: [],
  className: null,
  race: null,
};
const PICTURE = "00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-0000000000aa.avif";
const NEWER = PICTURE.replace("aa.avif", "bb.avif");
const COVER = "https://files.example/showcase/00000000-0000-0000-0000-0000000000cc.avif";
const LOOK: OutfitPost = {
  id: "33333333-3333-4333-8333-333333333333",
  title: "Frost knight",
  author: "seolyam",
  authorId: "me",
  authorVerified: false,
  code: CODE,
  className: null,
  armor: null,
  race: null,
  categories: ["Armor"],
  tags: [],
  upvotes: 3,
  createdAt: "2026-11-10T00:00:00.000Z",
  gallery: [],
};

const html = async (page: Promise<ReactElement>) => renderToStaticMarkup(await page);

beforeEach(() => {
  Object.assign(data, { account: ME, links: [], sets: [], set: null, live: true, published: { posts: [], total: 0 }, shown: {} });
  data.publicPictures.mockClear();
  later.mockReset();
  data.clear.mockClear();
  data.listOutfits.mockClear();
});

describe("Loadouts", () => {
  it("offers a visitor sign-in, and no sets", async () => {
    data.account = null;
    const page = await html(SetsPage({}));
    expect(page).toContain("Continue with Discord");
    expect(page).not.toContain("Link a game");
  });

  it("lets anyone import a code, signed in or not", async () => {
    data.account = null;
    expect(await html(SetsPage({}))).toContain('id="import-heading"');
    data.account = ME;
    expect(await html(SetsPage({}))).toContain('id="import-heading"');
  });

  it("puts Import first and the loadouts below it", async () => {
    data.sets = [SET];
    const page = await html(SetsPage({}));
    expect(page.indexOf("import-heading")).toBeGreaterThan(-1);
    expect(page.indexOf("import-heading")).toBeLessThan(page.indexOf("Raid night"));
  });

  it("leaves the Dressing room's pills to the Dressing room, its own section now", async () => {
    const page = await html(SetsPage({}));
    expect(page).not.toContain('aria-label="Dressing room views"');
    expect(page).not.toContain('href="/dressing-room"');
  });

  it("opens Import on a linked code", async () => {
    const page = await html(SetsPage({ searchParams: Promise.resolve({ code: CODE }) }));
    expect(page).toContain(CODE);
  });

  it("says so when there is no database to sign in to", async () => {
    Object.assign(data, { account: null, live: false });
    const page = await html(SetsPage({}));
    expect(page).toContain("not connected");
    expect(page).not.toContain("Continue with Discord");
  });

  it("explains itself to an account with nothing linked", async () => {
    const page = await html(SetsPage({}));
    expect(page).toContain("Link a game");
    expect(page).toContain("Nothing here yet");
    expect(page).toMatch(/Your loadouts <span[^>]*>0<\/span>/);
  });

  it("lists a loadout with its pieces, a way in, its code and a way to remove it", async () => {
    data.sets = [SET];
    const page = await html(SetsPage({}));
    expect(page).toContain("Raid night");
    expect(page).toContain(`href="/sets/${SET.id}"`);
    expect(page).toMatch(/Your loadouts <span[^>]*>1<\/span>/);
    expect(page).toContain("Remove Raid night");
    expect(page).toContain("<img");
  });

  const card = (page: string) => page.slice(page.indexOf('id="sets-heading"'), page.indexOf('id="games-heading"'));
  const pressed = (page: string, word: string) =>
    new RegExp(`<button[^>]*aria-pressed="true"[^>]*>${word}</button>`).test(card(page));
  const offered = (page: string, word: string) =>
    new RegExp(`<button(?![^>]*disabled="")[^>]*aria-pressed="false"[^>]*>${word}</button>`).test(card(page));

  it("is an inventory: nothing waits to be published, chosen or edited first", async () => {
    data.sets = [{ ...SET, gallery: [PICTURE, NEWER] }, { ...SET, id: "22222222-2222-4222-8222-222222222222", name: "Dawn" }];
    const page = await html(SetsPage({}));
    expect(page).not.toContain("Ready to publish");
    expect(page).not.toContain("from your game</p>");
    expect(page).not.toContain("Edit first");
    expect(page).not.toContain("Publish selected");
    expect(page).not.toContain('type="checkbox"');
    expect(page).not.toContain('type="file"');
  });

  it("puts the loadouts under Import and the linked games last", async () => {
    data.sets = [SET];
    const page = await html(SetsPage({}));
    const sets = page.indexOf('id="sets-heading"');
    expect(page.indexOf('id="import-heading"')).toBeLessThan(sets);
    expect(page.indexOf('id="games-heading"')).toBeGreaterThan(sets);
    expect(page).not.toContain('id="published-heading"');
  });

  it("shows one picture a loadout: the newest its game sent", async () => {
    data.sets = [{ ...SET, gallery: [PICTURE, NEWER] }];
    const page = card(await html(SetsPage({})));
    expect(page).toContain(NEWER.replace(".avif", "-thumb.avif"));
    expect(page).not.toContain(PICTURE.replace(".avif", "-thumb.avif"));
    expect(page.match(/<img[^>]*-thumb\.avif/g)).toHaveLength(1);
  });

  it("is private until its player says otherwise, with Public one press away", async () => {
    data.sets = [{ ...SET, gallery: [PICTURE] }];
    const page = await html(SetsPage({}));
    expect(page).toContain('aria-label="Who can see Raid night"');
    expect(pressed(page, "Private")).toBe(true);
    expect(offered(page, "Public")).toBe(true);
  });

  it("cannot be public before it has a picture of its own, and says in one line how it gets one", async () => {
    data.sets = [SET];
    const page = await html(SetsPage({}));
    expect(pressed(page, "Private")).toBe(true);
    expect(card(page)).toMatch(/<button[^>]*aria-pressed="false"[^>]*disabled=""[^>]*>Public<\/button>/);
    expect(card(page).match(/No picture yet, so it cannot be public\. Share it from the game/g)).toHaveLength(1);
    expect(card(page)).not.toContain("by itself");
    // Nothing stands in for the picture it does not have.
    expect(card(page)).not.toContain("-thumb.avif");
    data.sets = [{ ...SET, gallery: [PICTURE] }];
    expect(card(await html(SetsPage({})))).not.toContain("No picture yet");
  });

  it("shows a loadout with no picture of its own the Gallery's picture of the same look", async () => {
    data.sets = [SET];
    data.shown = { [CODE]: NEWER };
    const page = await html(SetsPage({}));
    expect(card(page)).toContain(NEWER.replace(".avif", "-thumb.avif"));
    // Shown, not owned: it still needs its own picture to go public.
    expect(card(page)).toMatch(/<button[^>]*aria-pressed="false"[^>]*disabled=""[^>]*>Public<\/button>/);
    expect(card(page).match(/No picture yet, so it cannot be public/g)).toHaveLength(1);
  });

  it("asks the Gallery once for every loadout with no picture, and not at all when each has one", async () => {
    const other = `ECA1:${Buffer.from("slot 0 259306\n").toString("base64")}`;
    data.sets = [
      SET,
      { ...SET, id: "22222222-2222-4222-8222-222222222222", name: "Dawn", code: other },
      { ...SET, id: "22222222-2222-4222-8222-222222222223", name: "Twin", code: other },
      { ...SET, id: "22222222-2222-4222-8222-222222222224", name: "Pictured", code: `${other}=`, gallery: [PICTURE] },
    ];
    await html(SetsPage({}));
    expect(data.publicPictures).toHaveBeenCalledTimes(1);
    expect(data.publicPictures).toHaveBeenCalledWith([CODE, other]);
    data.publicPictures.mockClear();
    data.sets = [{ ...SET, gallery: [PICTURE] }];
    await html(SetsPage({}));
    expect(data.publicPictures.mock.calls).toEqual([[[]]]);
  });

  it("prefers the picture its own game sent, and its own look's, to the Gallery's", async () => {
    data.shown = { [CODE]: NEWER };
    data.sets = [{ ...SET, gallery: [PICTURE] }];
    expect(card(await html(SetsPage({})))).not.toContain(NEWER.replace(".avif", "-thumb.avif"));
    data.sets = [SET];
    data.published = { posts: [{ ...LOOK, gallery: [COVER] }], total: 1 };
    const page = card(await html(SetsPage({})));
    expect(page).toContain(COVER.replace(".avif", "-thumb.avif"));
    expect(page).not.toContain(NEWER.replace(".avif", "-thumb.avif"));
  });

  it("is public when the account's look holds the same code, and shows that look's picture", async () => {
    data.sets = [SET];
    data.published = { posts: [{ ...LOOK, gallery: [COVER] }], total: 1 };
    const page = await html(SetsPage({}));
    expect(pressed(page, "Public")).toBe(true);
    expect(offered(page, "Private")).toBe(true);
    expect(card(page)).toContain(COVER.replace(".avif", "-thumb.avif"));
    expect(data.listOutfits).toHaveBeenCalledWith(expect.objectContaining({ authorId: ME.id, includePrivate: true }));
  });

  it("is private, and can be shown again, when that look was set private", async () => {
    data.sets = [SET];
    data.published = { posts: [{ ...LOOK, isPrivate: true }], total: 1 };
    const page = await html(SetsPage({}));
    expect(pressed(page, "Private")).toBe(true);
    expect(offered(page, "Public")).toBe(true);
  });

  it("links to your public looks once you have one, so a look whose loadout is gone stays in reach", async () => {
    expect(await html(SetsPage({}))).not.toContain("Your public looks");
    data.published = { posts: [{ ...LOOK, isPrivate: true }], total: 1 };
    expect(await html(SetsPage({}))).not.toContain("Your public looks");
    data.published = { posts: [LOOK], total: 1 };
    expect(await html(SetsPage({}))).toMatch(new RegExp(`href="/creators/${ME.id}"[^>]*>Your public looks<`));
  });

  it("says so when the game's pictures have filled the account", async () => {
    data.sets = [{ ...SET, gallery: [PICTURE] }];
    expect(await html(SetsPage({}))).not.toContain("as many as it can");
    data.sets = Array.from({ length: 60 }, (_, i) => ({ ...SET, id: `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`, gallery: [PICTURE] }));
    expect(await html(SetsPage({}))).toContain("60 pictures waiting here, as many as it can");
  });

  it("offers Import one name, one choice and one button, and nothing to upload", async () => {
    const page = await html(SetsPage({}));
    const form = page.slice(page.indexOf('id="publish"'), page.indexOf('id="sets-heading"'));
    expect(form).toContain('id="loadout-name"');
    expect(form).toContain("Add to my loadouts");
    expect(form.match(/<input/g)).toHaveLength(1);
    expect(form).not.toContain("<select");
    expect(form).not.toContain("<textarea");
    expect(form).not.toContain("Class");
    expect(form).not.toContain("Description");
  });

  it("keeps a linked code's picture out of the box: the look alone is what is read and sent on", async () => {
    const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString("base64");
    const page = await html(SetsPage({ searchParams: Promise.resolve({ code: `${CODE}~P1:${picture}` }) }));
    expect(page).toContain(`>${CODE}</textarea>`);
    expect(page).not.toContain(picture);
    expect(page).not.toContain("~P1:");
  });

  it("asks a visitor to sign in before keeping a code", async () => {
    data.account = null;
    const page = await html(SetsPage({ searchParams: Promise.resolve({ code: CODE }) }));
    expect(page).toContain("Sign in to keep it with your loadouts.");
  });

  it("clears old set pictures past the response, and only for a signed-in owner", async () => {
    await html(SetsPage({}));
    // after() gets the running cleanup, not a callback: a callback could not read cookies.
    expect(later).toHaveBeenCalledTimes(1);
    expect(later.mock.calls[0][0]).toBeInstanceOf(Promise);
    expect(data.clear).toHaveBeenCalledTimes(1);
    later.mockReset();
    data.account = null;
    await html(SetsPage({}));
    expect(later).not.toHaveBeenCalled();
  });

  it("does not fall over on a code this site cannot read", async () => {
    data.sets = [{ ...SET, code: "ECA1:!!!" }];
    expect(await html(SetsPage({}))).toContain("Raid night");
  });

  it("names a linked game by the character that last synced", async () => {
    data.links = [{ id: "l", label: "Lee - Icecrown", linkedAt: SET.updatedAt, lastSyncAt: SET.updatedAt }];
    const page = await html(SetsPage({}));
    expect(page).toContain("Lee - Icecrown");
    expect(page).toContain("Synced just now");
    expect(page).toContain("Unlink");
  });

  it("does not invent a name for a game that has never synced", async () => {
    data.links = [{ id: "l", label: "", linkedAt: SET.updatedAt, lastSyncAt: null }];
    expect(await html(SetsPage({}))).toContain("Waiting for its first sync");
  });
});

describe("one set", () => {
  const open = (id: string) => SetPage({ params: Promise.resolve({ id }) });

  it("opens in the inspector, named and ready to save", async () => {
    data.set = SET;
    const page = await html(open(SET.id));
    expect(page).toContain("Raid night");
    expect(page).toContain("One of your loadouts");
    expect(page).toContain("Remove Raid night");
    expect(page).toMatch(/<input[^>]*id="loadout-name"[^>]*value="Raid night"/);
    expect(page).toMatch(/<button[^>]*type="submit"[^>]*>Save<\/button>/);
    expect(page).not.toContain("Add to my loadouts");
  });

  it("shows the one picture the game sent, in the form that keeps it", async () => {
    data.set = { ...SET, gallery: [PICTURE, NEWER] };
    const page = await html(open(SET.id));
    expect(page).toContain(NEWER.replace(".avif", "-thumb.avif"));
    expect(page).not.toContain(PICTURE.replace(".avif", "-thumb.avif"));
    expect(page).toContain('alt="A picture of Raid night"');
    expect(page).not.toContain("Your game sent");
  });

  it("shows the Gallery's picture of the look until its own arrives, and one line when there is none at all", async () => {
    data.set = SET;
    data.shown = { [CODE]: NEWER };
    const borrowed = await html(open(SET.id));
    expect(borrowed).toContain(NEWER.replace(".avif", "-thumb.avif"));
    expect(borrowed.match(/This code carries no picture, so it cannot be public yet/g)).toHaveLength(1);
    expect(borrowed).toMatch(/<button[^>]*aria-pressed="false"[^>]*disabled=""[^>]*>Public<\/button>/);
    data.shown = {};
    const bare = await html(open(SET.id));
    expect(bare).not.toContain('alt="A picture of');
    expect(bare).not.toContain("-thumb.avif");
    expect(bare.match(/This code carries no picture, so it cannot be public yet\. Share the loadout from the game/g)).toHaveLength(1);
  });

  it("says which it is, private or public, from the account's own look", async () => {
    data.set = { ...SET, gallery: [PICTURE] };
    expect(await html(open(SET.id))).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Private<\/button>/);
    data.published = { posts: [LOOK], total: 1 };
    expect(await html(open(SET.id))).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Public<\/button>/);
  });

  it("asks a signed-out visitor to sign in instead of reading the set", async () => {
    data.account = null;
    data.set = SET;
    const page = await html(open(SET.id));
    expect(page).toContain("Continue with Discord");
    expect(page).not.toContain("Raid night");
  });

  it("does not exist for anyone it does not belong to", async () => {
    await expect(html(open(SET.id))).rejects.toThrow("NOT_FOUND");
  });
});
