import * as fc from "fast-check";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMMENT_REPORT_REASONS, type CommentReportReason, type Creator, type CreatorEntry, type FilterValues, type GameSet, type OutfitPost, REPORT_REASONS,
  type ReportedComment, type ReportedLook, type ReportReason,
} from "@/lib/data/types";
import type { DllRelease } from "@/lib/releases";
import en from "@/i18n/messages/en.json";
import ru from "@/i18n/messages/ru.json";
import { CLASSES } from "@/lib/domain";
import { downloadUrl } from "@/lib/site";
import { PACK_BASE } from "@/lib/viewer/pack";
import { classes, find, headless, misnamed, parseHtml, visibleText } from "@/test/html";
import { code, picture, post } from "@/test/looks";

// Whole pages over any data, in both of the site's languages: a message either language
// lacks, or cannot fill, throws here instead of showing its key.
const state = vi.hoisted(() => ({
  locale: "en" as "en" | "ru",
  posts: [] as OutfitPost[],
  people: [] as CreatorEntry[],
  creator: null as Creator | null,
  sets: [] as GameSet[],
  signedIn: false,
  moderator: false,
  releases: [] as DllRelease[],
  reported: [] as ReportedLook[],
  said: [] as ReportedComment[],
}));

const intl = vi.hoisted(() => async () => {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  const messages = { en: (await import("@/i18n/messages/en.json")).default, ru: (await import("@/i18n/messages/ru.json")).default };
  return (namespace?: string) => createTranslator({
    locale: state.locale,
    messages: messages[state.locale] as (typeof messages)["en"],
    onError: (error) => {
      throw error;
    },
    ...(namespace ? { namespace: namespace as never } : {}),
  });
});
vi.mock("next-intl", async (original) => ({ ...(await original<typeof import("next-intl")>()), useTranslations: await intl(), useLocale: () => state.locale }));
vi.mock("next-intl/server", async (original) => {
  const translator = await intl();
  return { ...(await original<typeof import("next-intl/server")>()), getTranslations: async (n?: string) => translator(n), getLocale: async () => state.locale };
});

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/community-gallery",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("@/i18n/actions", () => ({ setLocale: vi.fn() }));
vi.mock("@/app/actions", () => ({
  inspectCode: vi.fn(async () => ({ kind: "error", error: "" })),
  voteOutfit: vi.fn(),
  votedLooks: vi.fn(),
  dismissCommentReports: vi.fn(),
  removeComment: vi.fn(),
}));
vi.mock("@/lib/linked-roles", () => ({ linkedRolesConfigured: () => true }));
vi.mock("@/lib/releases", () => ({ dllReleases: async () => state.releases }));
vi.mock("@/lib/data", () => ({
  getOutfit: async () => state.posts[0] ?? null,
  repository: {
    live: true,
    listOutfits: async () => ({ posts: state.posts, total: state.posts.length * 9 }),
    listCreators: async () => state.people,
    filterValues: async (): Promise<FilterValues> => ({ classes: [...CLASSES], armor: ["mail"], races: ["orc"], sexes: ["male"], categories: ["Armor"] }),
    getCreator: async () => state.creator,
    lookOfTheWeek: async () => (state.posts[0] ? { post: state.posts[0], votes: 5 } : null),
    getAccount: async () => (state.signedIn ? { id: "me", name: "Kira", avatar: null, provider: "discord", moderator: state.moderator } : null),
    listGameLinks: async () => [],
    listGameSets: async () => state.sets,
    publicPictures: async () => ({}),
    clearOrphanPictures: async () => {},
    listReports: async () => state.reported,
    listCommentReports: async () => state.said,
  },
}));

const { default: GalleryPage } = await import("./community-gallery/page");
const { default: CreatorPage } = await import("./creators/[id]/page");
const { default: LoadoutsPage } = await import("./loadouts/page");
const { default: DressingRoomPage } = await import("./dressing-room/page");
const { default: ModerationPage } = await import("./moderation/page");
const { SiteHeader } = await import("@/components/site-header");
const { SiteFooter } = await import("@/components/site-footer");
const { Download } = await import("@/components/site/landing");

const WORDS = { en, ru };
const word = fc.stringMatching(/^[A-Za-z][A-Za-z ]{1,15}[A-Za-z]$/);
const isPicture = (src: string) => src.startsWith("https://files.example/") || src.includes("/storage/");
const query = (q: Record<string, string> = {}) => Promise.resolve(q);
const inside = (...children: ReactNode[]) => createElement(NuqsTestingAdapter, null, ...children);

const PAGES: Record<string, (q: string) => Promise<ReactElement>> = {
  gallery: (q) => GalleryPage({ searchParams: query({ q }) }),
  bookmarks: () => GalleryPage({ searchParams: query({ saved: "true" }) }),
  "the looks wearing an item": () => GalleryPage({ searchParams: query({ item: "1" }) }),
  creator: () => CreatorPage({ params: Promise.resolve({ id: "someone" }), searchParams: query() }),
  loadouts: () => LoadoutsPage({}),
  "dressing room": () => DressingRoomPage({ searchParams: query() }),
  "dressing room, dressed": () => DressingRoomPage({ searchParams: query({ look: "someone's" }) }),
};

const world = fc.record({
  locale: fc.constantFrom("en" as const, "ru" as const),
  posts: fc.uniqueArray(post, { selector: (p) => p.id, maxLength: 7 }),
  people: fc.uniqueArray(fc.record({ id: fc.uuid(), name: word, verified: fc.boolean(), avatar: fc.constant(null), looks: fc.nat(3000) }), { selector: (p) => p.id, maxLength: 3 }),
  creator: fc.record({
    id: fc.uuid(), name: word, verified: fc.boolean(), joinedAt: fc.constant("2026-05-02T00:00:00.000Z"), avatar: fc.constant(null),
    looks: fc.nat(3000), upvotes: fc.nat(3000), weekWins: fc.nat(12),
    classes: fc.uniqueArray(fc.constantFrom(...CLASSES), { maxLength: 4 }).map((all) => all.map((className) => ({ className, looks: 1 }))),
  }),
  sets: fc.uniqueArray(fc.record({
    id: fc.uuid(), name: word, code, updatedAt: fc.constant("2026-11-10T00:00:00.000Z"),
    gallery: fc.array(picture, { maxLength: 2 }), className: fc.constant(null), race: fc.constant(null),
  }), { selector: (s) => s.id, maxLength: 3 }),
  signedIn: fc.boolean(),
});

beforeEach(() => {
  Object.assign(state, { locale: "en", posts: [], people: [], creator: null, sets: [], signedIn: false, moderator: false, releases: [], reported: [], said: [] });
});

describe("any page over any data, in either language", () => {
  it("has one heading of its own, says no value it lacks, and leaves the pack host alone", async () => {
    await fc.assert(fc.asyncProperty(world, fc.constantFrom(...Object.keys(PAGES)), word, async (w, page, q) => {
      Object.assign(state, w);
      const html = renderToStaticMarkup(inside(await PAGES[page](q)));
      const root = parseHtml(html);
      expect(find(root, (n) => n.tag === "h1")).toHaveLength(1);
      expect(visibleText(root).join(" ")).not.toMatch(/\b(undefined|NaN)\b|\[object |\[native code\]|Invalid Date/);
      expect(html).not.toContain("<canvas");
      expect(html).not.toContain(PACK_BASE);
    }), { numRuns: 150 });
  });

  it("names its buttons and links by the words they show", async () => {
    await fc.assert(fc.asyncProperty(world, fc.constantFrom(...Object.keys(PAGES)), word, async (w, page, q) => {
      Object.assign(state, w);
      const html = renderToStaticMarkup(inside(createElement(SiteHeader, { signIn: true }), await PAGES[page](q), await SiteFooter()));
      expect(misnamed(parseHtml(html))).toEqual([]);
    }), { numRuns: 120 });
  });

  it("shows every picture cut to a frame from the top, where the head is", async () => {
    await fc.assert(fc.asyncProperty(world, fc.constantFrom(...Object.keys(PAGES)), word, async (w, page, q) => {
      Object.assign(state, w);
      expect(headless(parseHtml(renderToStaticMarkup(inside(await PAGES[page](q)))), isPicture)).toEqual([]);
    }), { numRuns: 120 });
  });
});

describe("the header", () => {
  it("keeps Sign in out of sight until it knows who is here, on every page the server sends", () => {
    for (const locale of ["en", "ru"] as const) {
      state.locale = locale;
      for (const signIn of [true, false]) {
        const root = parseHtml(renderToStaticMarkup(inside(createElement(SiteHeader, { signIn }))));
        const buttons = find(root, (n) => (n.attrs.class ?? "").includes("bar__sign-in"));
        expect(buttons.map((n) => classes(n).includes("invisible"))).toEqual(signIn ? [true] : []);
      }
    }
  });
});

describe("the Gallery's pictures", () => {
  it("load at once in the first row and wait to be scrolled to after it", async () => {
    await fc.assert(fc.asyncProperty(world, fc.uniqueArray(post, { selector: (p) => p.id, minLength: 1, maxLength: 12 }), picture, async (w, posts, shot) => {
      Object.assign(state, w, { posts: posts.map((p) => ({ ...p, gallery: p.gallery.length ? p.gallery : [shot] })) });
      const root = parseHtml(renderToStaticMarkup(inside(await GalleryPage({ searchParams: query() }))));
      const loading = find(root, (n) => n.tag === "img" && isPicture(n.attrs.src)).map((n) => n.attrs.loading);
      expect(loading).toEqual(posts.map((_, i) => (i < 4 ? "eager" : "lazy")));
    }), { numRuns: 40 });
  });
});

describe("the moderators' page", () => {
  const counted = { reports: fc.integer({ min: 1, max: 500 }), lastReport: fc.constant("2026-11-10T00:00:00.000Z") };
  const looks = fc.uniqueArray(fc.record({
    id: fc.uuid(), title: word, ...counted, reasons: fc.uniqueArray(fc.constantFrom(...(Object.keys(REPORT_REASONS) as ReportReason[])), { minLength: 1 }),
  }), { selector: (r) => r.id, maxLength: 3 });
  const comments = fc.uniqueArray(fc.record({
    id: fc.uuid(), outfitId: fc.uuid(), title: word, body: word, author: fc.option(word), ...counted,
    reasons: fc.uniqueArray(fc.constantFrom(...(Object.keys(COMMENT_REPORT_REASONS) as CommentReportReason[])), { minLength: 1 }),
  }), { selector: (c) => c.id, maxLength: 3 });

  it("says how often, why and where in the reader's language, linking each report to what it is about", async () => {
    await fc.assert(fc.asyncProperty(looks, comments, fc.constantFrom("en" as const, "ru" as const), async (reported, said, locale) => {
      Object.assign(state, { locale, reported, said, signedIn: true, moderator: true });
      const root = parseHtml(renderToStaticMarkup(inside(await ModerationPage())));
      const words = visibleText(root).join(" ");
      const why = [...reported.flatMap((r) => r.reasons.map((k) => WORDS[locale].reportReason[k])), ...said.flatMap((c) => c.reasons.map((k) => WORDS[locale].commentReportReason[k]))];
      for (const reason of why) expect(words).toContain(reason);
      for (const { title, reports } of [...reported, ...said]) {
        expect(words).toContain(title);
        expect(words).toMatch(new RegExp(`\\b${reports} (${locale === "en" ? "reports?" : "жалоб"})`));
      }
      const hrefs = find(root, (n) => n.tag === "a").map((n) => n.attrs.href);
      expect(hrefs).toEqual([...reported.map((r) => `/community-gallery/${r.id}`), ...said.map((c) => `/community-gallery/${c.outfitId}#comment-${c.id}`)]);
    }), { numRuns: 60 });
  });
});

describe("the Download section", () => {
  it("marks every link that downloads something, and only those, so thanks follow a download alone", async () => {
    const version = fc.tuple(fc.nat(9), fc.nat(9), fc.nat(9)).map((v) => v.join("."));
    await fc.assert(fc.asyncProperty(fc.uniqueArray(version, { maxLength: 6 }), fc.constantFrom("en" as const, "ru" as const), async (versions, locale) => {
      Object.assign(state, { locale, releases: versions.map((v) => ({ version: v, url: `https://github.com/Kirazul/Eclipse/releases/download/v${v}/dinput8.dll` })) });
      const { prelude } = await prerenderToNodeStream(createElement(Download));
      let html = "";
      for await (const chunk of prelude) html += String(chunk);
      const links = [...html.matchAll(/<a [^>]*>/g)].map(([a]) => a);
      const file = (a: string) => a.includes("dinput8.dll") || a.includes(`href="${downloadUrl}"`);
      expect(links.filter(file).length).toBeGreaterThanOrEqual(2);
      for (const a of links) expect(a.includes("data-download"), a).toBe(file(a));
    }), { numRuns: 40 });
  });
});
