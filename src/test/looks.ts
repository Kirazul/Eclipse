import * as fc from "fast-check";
import itemsJson from "@/data/catalog/items.json";
import mountsJson from "@/data/catalog/mounts.json";
import { emptyOutfit, encodeOutfit, type Outfit } from "@/lib/codec/outfit";
import type { OutfitPost } from "@/lib/data/types";
import { ARMOR_TYPES, CATEGORIES, CLASSES, RACE_LABEL } from "@/lib/domain";

// Any look the database can hand a page: every field a code or a row may leave out is
// left out in some of them, and codes come from other people, so not only the game's.

const itemIds = (itemsJson as unknown as [number][]).map((r) => r[0]);
const mountIds = (mountsJson as unknown as [number][]).map((r) => r[0]);
const id32 = fc.integer({ min: 1, max: 0x7fffffff });

/** An `rlook` line's race: one the site knows, or any word, for nothing checks it on the way in. */
export const raceWord = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...Object.keys(RACE_LABEL)) },
  { weight: 1, arbitrary: fc.stringMatching(/^[a-z]{1,12}$/) },
  { weight: 1, arbitrary: fc.constantFrom(...Object.getOwnPropertyNames(Object.prototype)) },
);

const byte = fc.integer({ min: 0, max: 255 });
const lookLine: fc.Arbitrary<Outfit["look"]> = fc.oneof(
  fc.record({ kind: fc.constant("look" as const), race: byte, gender: fc.integer({ min: 0, max: 1 }), skin: byte, face: byte, hairStyle: byte, hairColour: byte, facialHair: byte }),
  fc.tuple(raceWord, fc.constantFrom("m" as const, "f" as const), fc.array(fc.tuple(byte, byte), { maxLength: 6 })).map(([race, sex, choices]) => ({
    kind: "rlook" as const, race, sex, line: [`rlook ${race} ${sex}`, ...choices.map(([o, c]) => `${o}:${c}`)].join(" "),
  })),
);

const mount = fc.oneof(fc.constant(0), fc.constantFrom(...mountIds), id32);
const glow = fc.option(fc.record({ id: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 5000 })), managed: fc.boolean(), tint: fc.boolean(), colour: fc.integer({ min: 0, max: 0xffffff }) }));

export const outfit: fc.Arbitrary<Outfit> = fc.record({
  slots: fc.dictionary(fc.integer({ min: 0, max: 18 }).map(String), fc.oneof({ weight: 5, arbitrary: fc.constantFrom(...itemIds) }, fc.constant(0), id32)) as fc.Arbitrary<Record<number, number>>,
  look: fc.option(lookLine),
  display: fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, id32),
  mount,
  mountFly: mount,
  mountHidden: fc.boolean(),
  sheathe: fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 })),
  glow: fc.tuple(glow, glow),
}).map((o) => ({ ...emptyOutfit(), ...o, glowKnown: true }));

export const code = fc.oneof(
  { weight: 9, arbitrary: outfit.map(encodeOutfit) },
  { weight: 1, arbitrary: fc.constantFrom("", "ECA1:", "ECA1:!!!", "not a code") },
);

const words = (max: number) => fc.string({ unit: "grapheme", minLength: 3, maxLength: max }).filter((s) => s.trim().length >= 3 && !/[\p{Cc}\p{Cs}]/u.test(s));
export const picture = fc.uuid().map((id) => `https://files.example/showcase/${id}.avif`);

const row = {
  title: words(40),
  author: fc.option(words(20)),
  authorVerified: fc.boolean(),
  authorAvatar: fc.option(fc.constant("https://cdn.discordapp.com/avatars/1/abc.png")),
  code,
  className: fc.option(fc.constantFrom(...CLASSES)),
  armor: fc.option(fc.constantFrom(...ARMOR_TYPES)),
  race: fc.option(fc.constantFrom(...Object.keys(RACE_LABEL))),
  categories: fc.uniqueArray(fc.constantFrom(...CATEGORIES)),
  // A tag is whatever was typed, so it may be one of the game's own words.
  tags: fc.array(fc.oneof(words(24), fc.constantFrom("mount", "enchant", ...CATEGORIES)), { maxLength: 6 }),
  description: fc.option(words(200), { nil: undefined }),
  upvotes: fc.option(fc.integer({ min: 0, max: 5_000_000 })),
  copies: fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: undefined }),
  createdAt: fc.option(fc.date({ min: new Date("2026-05-01"), max: new Date("2028-01-01"), noInvalidDate: true }).map((d) => d.toISOString())),
  gallery: fc.uniqueArray(picture, { maxLength: 4 }),
  remixedFrom: fc.option(fc.record({ id: fc.uuid(), title: words(40), author: fc.option(words(20)) }), { nil: undefined }),
  isPrivate: fc.boolean(),
};

/** Who made it is one of three: an account, a Discord name nobody has claimed, or the game itself. */
export const post: fc.Arbitrary<OutfitPost> = fc
  .tuple(fc.record({ id: fc.uuid(), ...row }), fc.constantFrom("account", "discord", "game"), fc.uuid())
  .map(([p, by, authorId]) => ({
    ...p,
    authorId: by === "account" ? authorId : null,
    sharedOnDiscord: by === "discord",
    author: by === "game" ? null : p.author,
  }));
