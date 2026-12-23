import { existsSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";
import mountsJson from "@/data/catalog/mounts.json";
import { decodeOutfit, emptyOutfit, encodeOutfit } from "@/lib/codec/outfit";
import type { OutfitPost } from "@/lib/data/types";
import { COMMENTS_PER_PAGE } from "@/lib/limits";
import en from "@/i18n/messages/en.json";
import { PACK_BASE } from "@/lib/viewer/pack";
import { classes, find, headless, misnamed, parseHtml, visibleText, type Node } from "@/test/html";
import { picture, post } from "@/test/looks";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/community-gallery",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/app/actions", () => ({ voteOutfit: vi.fn(), votedLooks: vi.fn() }));

// What each picture was given, for a static render drops its onError.
const drawn = vi.hoisted(() => [] as { src: string; falls: boolean }[]);
vi.mock("next/image", async (original) => {
  const real = await original<typeof import("next/image")>();
  return {
    ...real,
    default: (props: ComponentProps<typeof real.default>) => {
      drawn.push({ src: String(props.src), falls: Boolean(props.onError) });
      return createElement(real.default, props);
    },
  };
});

// Art drawn from several sources is as good as the last of them, which has nothing after it.
vi.mock("./item-icon", async (original) => {
  const real = await original<typeof import("./item-icon")>();
  return {
    ...real,
    Tries: (props: ComponentProps<typeof real.Tries>) => {
      drawn.push({ src: props.sources[props.sources.length - 1], falls: false });
      return createElement(real.Tries, props);
    },
  };
});

const data = vi.hoisted(() => ({ post: null as OutfitPost | null, total: 0, live: true }));
vi.mock("@/lib/data", () => ({
  getOutfit: async () => data.post,
  repository: {
    get live() {
      return data.live;
    },
    isBookmarked: async () => false,
    // As the database answers: the newest page first, and none past the oldest.
    listComments: async (outfitId: string, page = 1) => {
      const left = Math.max(0, Math.min(COMMENTS_PER_PAGE, data.total - (page - 1) * COMMENTS_PER_PAGE));
      const comments = Array.from({ length: Math.min(left, 2) }, (_, i) => ({
        id: `c${i}`, outfitId, authorId: "someone", author: i ? null : "Kira", authorVerified: false, authorAvatar: null,
        body: "Lovely colours", createdAt: "2026-11-02T00:00:00.000Z",
      }));
      return { comments, total: data.total };
    },
  },
}));

const { default: LookPage, generateMetadata } = await import("@/app/community-gallery/[id]/page");
const { OutfitCard, OutfitPoster } = await import("./outfit-card");
const { LoadoutFacts } = await import("./outfit-breakdown");
const { resolveOutfit } = await import("@/lib/catalog");

const isPicture = (src: string) => src.startsWith("https://files.example/");

async function render(p: OutfitPost, comments?: string) {
  data.post = p;
  const props = { params: Promise.resolve({ id: p.id }), searchParams: Promise.resolve({ comments }) };
  const { prelude } = await prerenderToNodeStream(await LookPage(props));
  let html = "";
  for await (const chunk of prelude) html += String(chunk);
  return html;
}

const cards = (p: OutfitPost) =>
  [createElement(OutfitCard, { post: p, manage: true }), createElement(OutfitPoster, { post: p })].map((e) => renderToStaticMarkup(e));

/** What went wrong on the way to a sentence: a missing value, one that is not words, or id 0, which is none. */
const LEAKS = /\b(undefined|NaN)\b|\[object |\[native code\]|Invalid Date|\b(Item|Enchant|Display) 0\b/;

function lost(): string[] {
  return drawn.filter((d) => d.src.startsWith("/") && !d.falls && !existsSync(join(process.cwd(), "public", d.src))).map((d) => d.src);
}

const labelled = (root: Node, name: string) => find(root, (n) => n.attrs["aria-label"] === name)[0];

beforeEach(() => {
  Object.assign(data, { post: null, total: 0, live: true });
  drawn.length = 0;
});

describe("any look the database can hold", () => {
  it("has a page and cards that say only what was recorded, with art that exists or falls back", async () => {
    await fc.assert(fc.asyncProperty(post, fc.boolean(), fc.nat(450), async (p, live, total) => {
      Object.assign(data, { live, total });
      drawn.length = 0;
      const pages = [await render(p), ...cards(p)];
      for (const html of pages) {
        const words = visibleText(parseHtml(html)).join(" ");
        expect(words).toContain(p.title.trim());
        expect(words).not.toMatch(LEAKS);
      }
      expect(lost()).toEqual([]);
    }), { numRuns: 120 });
  }, 60_000);

  it("shows every picture cut to a frame from the top, where the head is", async () => {
    await fc.assert(fc.asyncProperty(post, fc.uniqueArray(picture, { minLength: 1, maxLength: 5 }), async (p, gallery) => {
      for (const html of [await render({ ...p, gallery }), ...cards({ ...p, gallery })]) expect(headless(parseHtml(html), isPicture)).toEqual([]);
    }), { numRuns: 40 });
  });

  it("names its buttons and links by the words they show", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      for (const html of [await render(p), ...cards(p)]) expect(misnamed(parseHtml(html))).toEqual([]);
    }), { numRuns: 60 });
  });

  it("shows each of its tags once", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      const [heading] = find(parseHtml(await render(p)), (n) => n.attrs["aria-labelledby"] === "tags-heading");
      const shown = heading ? find(heading, (n) => n.tag === "li").map((n) => visibleText(n)[0]) : [];
      expect(shown).toEqual([...new Set(shown)]);
    }), { numRuns: 60 });
  });

  it("says the race its code names, though it is a word the site has never heard", () => {
    for (const race of [...Object.getOwnPropertyNames(Object.prototype), "naga"]) {
      const decoded = decodeOutfit(encodeOutfit({ ...emptyOutfit(), look: { kind: "rlook", race, sex: "f", line: `rlook ${race} f` } }));
      if (!decoded.ok) throw new Error(decoded.error);
      const html = renderToStaticMarkup(createElement(LoadoutFacts, { resolved: resolveOutfit(decoded.outfit) }));
      expect(html).toContain(`${race}, ${en.domain.sex.Female}`);
      expect(lost()).toEqual([]);
    }
  });

  it("has art for every mount's fact, though a mount can name an icon no file has", () => {
    for (const [mount] of mountsJson as unknown as [number][]) {
      renderToStaticMarkup(createElement(LoadoutFacts, { resolved: resolveOutfit({ ...emptyOutfit(), mount }) }));
    }
    expect(lost()).toEqual([]);
  });

  it("lists its facts as terms and their details, which is all a list of them may hold", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      for (const list of find(parseHtml(await render(p)), (n) => n.tag === "dl")) {
        for (const row of list.children) expect(typeof row !== "string" && row.tag === "div" && row.children.map((c) => typeof c !== "string" && c.tag)).toEqual(["dt", "dd"]);
      }
    }), { numRuns: 40 });
  });

  it("has piece names tall enough to tap, 24 pixels at least", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      for (const link of find(parseHtml(await render(p)), (n) => n.tag === "a" && (n.attrs.href ?? "").includes("?item="))) expect(classes(link)).toContain("leading-6");
    }), { numRuns: 40 });
  });

  it("opens without 3D: no canvas, no figure on its way and nothing from where the packs are kept", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      for (const html of [await render(p), ...cards(p)]) {
        expect(html).not.toContain("<canvas");
        expect(html).not.toContain(en.shots.loading3d);
        expect(html).not.toContain(PACK_BASE);
      }
    }), { numRuns: 40 });
  });
});

describe("a look's description in search results and link previews", () => {
  it("fits what a search result shows, about 160 characters, unless one piece's name alone is longer", async () => {
    await fc.assert(fc.asyncProperty(post, async (p) => {
      data.post = p;
      const { description } = await generateMetadata({ params: Promise.resolve({ id: p.id }) });
      expect(description).not.toMatch(LEAKS);
      expect(description!.length).toBeLessThanOrEqual(160);
    }), { numRuns: 500 });
  });
});

describe("the conversation's place on a look's page", () => {
  const paged = fc.tuple(fc.oneof(fc.constant(0), fc.nat(1000)), fc.integer({ min: 1, max: 10_000 })).chain(([total, far]) =>
    fc.tuple(fc.constant(total), fc.oneof(fc.integer({ min: 1, max: 7 }), fc.constant(far))));

  it("depends on whether anyone has spoken, never on which page of comments is open", async () => {
    await fc.assert(fc.asyncProperty(post, paged, async (p, [total, page]) => {
      data.total = total;
      const social = Boolean(p.authorId) || Boolean(p.sharedOnDiscord);
      const root = parseHtml(await render(p, String(page)));
      const aside = labelled(root, "Comments");
      if (!social) {
        expect(aside).toBeUndefined();
        return;
      }
      const spoken = total > 0 || Boolean(p.description);
      // Beside the picture on its own row once there is a conversation, under the pieces until then.
      expect(classes(aside)).toContain("lg:col-start-2");
      expect(classes(aside)).toContain(spoken ? "lg:row-start-1" : "lg:row-start-2");
      const use = classes(labelled(root, "Use this look").parent!);
      expect(use).toContain(spoken ? "lg:col-start-1" : "lg:col-start-2");
    }), { numRuns: 60 });
  });

  it("links only to pages of comments that have some", async () => {
    await fc.assert(fc.asyncProperty(post, paged, async (p, [total, page]) => {
      data.total = total;
      const html = await render({ ...p, authorId: "someone" }, String(page));
      const oldest = Math.max(1, Math.ceil(total / COMMENTS_PER_PAGE));
      for (const link of find(parseHtml(html), (n) => n.tag === "a" && ["next", "prev"].includes(n.attrs.rel))) {
        const to = Number(new URL(link.attrs.href, "https://eclipse.test").searchParams.get("comments") ?? 1);
        expect(to, link.attrs.href).toBeLessThanOrEqual(oldest);
        if (link.attrs.rel === "next") expect(to).toBe(page + 1);
        else expect(to).toBeLessThan(page);
      }
    }), { numRuns: 100 });
  });
});
