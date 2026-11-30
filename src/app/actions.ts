"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { resolveOutfit, resolveWorld, type ResolvedOutfit, type ResolvedWorldPlace } from "@/lib/catalog";
import { decodeOutfit, OUTFIT_TAG, type Outfit } from "@/lib/codec/outfit";
import { CODE_TOO_LONG, displayNameSchema, outfitCodeSchema, submitOutfitSchema, type SubmitOutfit } from "@/lib/codec/schema";
import { decodeWorld, OUTFIT_WORLD_TAG } from "@/lib/codec/world";
import { repository } from "@/lib/data";
import { adminConfigured, recordCopy } from "@/lib/data/admin";
import { COMMENT_REPORT_REASONS, REPORT_REASONS, type CommentReportReason, type ReportReason } from "@/lib/data/types";
import { commentSchema } from "@/lib/comments";
import { creatorOf, grantCreatorOfLook, recheckCreator } from "@/lib/discord-roles";
import { CODE_MAX } from "@/lib/limits";
import { announceLook } from "@/lib/look-feed";
import { alertCommentReport, alertModerators } from "@/lib/moderation-alert";
import {
  lookOf, newestPicture, OWN_LOOKS, SET_NOT_READY, setAsLook, setOfCode, stateOfCode, type LoadoutState, type Published,
} from "@/lib/loadouts";
import { cleanSetName } from "@/lib/game-sync/wire";
import { asPicture, MAX_PICTURE_BYTES } from "@/lib/codec/picture";
import { visitorOf } from "@/lib/visitor";
import { errorIn } from "@/i18n/errors";
import { isLocale } from "@/i18n/locales";

export type InspectResult =
  | { kind: "outfit"; outfit: Outfit; resolved: ResolvedOutfit; warnings: string[] }
  | { kind: "world"; places: ResolvedWorldPlace[] }
  | { kind: "error"; error: string };

/** An action's answer with its error, if any, in the reader's language. Not exported: a "use server" file may export only actions. */
async function said<T>(answer: T | Promise<T>): Promise<T> {
  const r = await answer;
  if (!r || typeof r !== "object" || !("error" in r) || typeof r.error !== "string") return r;
  const locale = await getLocale();
  return { ...r, error: errorIn(isLocale(locale) ? locale : "en", r.error) };
}

/** What a pasted code holds, with the names the code itself does not carry. */
export async function inspectCode(text: string): Promise<InspectResult> {
  const head = text.trimStart().slice(0, 5).toUpperCase();
  // A world code keeps the game's own limit, which decodeWorld checks first.
  if (head === OUTFIT_WORLD_TAG) {
    const r = decodeWorld(text);
    return said(r.ok ? { kind: "world", places: resolveWorld(r.places) } : { kind: "error", error: r.error });
  }
  // Anyone may call this, so a long look code is refused before it costs a decode.
  if (text.length > CODE_MAX) return said({ kind: "error", error: CODE_TOO_LONG });
  const r = decodeOutfit(text);
  if (!r.ok) {
    return said({
      kind: "error",
      error: head === OUTFIT_TAG || !text.trim() ? r.error : "That is not an Eclipse code. Codes start with ECA1: or ECW1:.",
    });
  }
  return { kind: "outfit", outfit: r.outfit, resolved: resolveOutfit(r.outfit), warnings: r.warnings };
}

/**
 * The one way a look is published: the schema, then the database (sign-in, public name,
 * the hourly limit, one public look per code, and the trigger that takes the set's
 * picture), then the Discord feed and the Creator role.
 */
async function publish(input: SubmitOutfit): Promise<Published> {
  const parsed = submitOutfitSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const r = await repository.createOutfit(parsed.data);
  if (!r.ok) return r;
  revalidateHub();
  const post = r.value;
  after(() => announceLook(post));
  after(() => grantCreatorOfLook(post.id));
  return { ok: true, id: post.id };
}

/**
 * Where the look a code holds stands in the visitor's account. Null for a visitor who is
 * not signed in. `pasted` is the code as it was pasted, before this site wrote it out its
 * own way: a look in the Gallery is found by the code it was published with.
 */
export async function loadoutFor(code: string, pasted?: string): Promise<LoadoutState | null> {
  if (typeof code !== "string" || code.length > CODE_MAX) return null;
  const account = await repository.getAccount();
  if (!account) return null;
  const [sets, mine] = await Promise.all([
    repository.listGameSets(),
    repository.listOutfits({ sort: "newest", authorId: account.id, pageSize: OWN_LOOKS, includePrivate: true }),
  ]);
  const state = stateOfCode(code, sets, mine.posts);
  if (state.picture) return state;
  // No picture of its own yet: the Gallery's picture of the same look, if it has one.
  const spelled = [setOfCode(code, sets)?.code, typeof pasted === "string" ? pasted.trim() : undefined, code]
    .filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= CODE_MAX);
  const shown = await repository.publicPictures(spelled);
  const path = spelled.map((c) => shown[c]).find(Boolean) ?? null;
  return stateOfCode(code, sets, mine.posts, path);
}

const saveLoadoutSchema = z.object({
  /** The saved set, from its card. Without it the set is found by the code, or added. */
  setId: z.uuid().optional(),
  code: outfitCodeSchema.optional(),
  /** What a new loadout is called, and the title it is published under. */
  name: z.string().max(200).optional(),
  isPublic: z.boolean(),
  remixedFrom: z.uuid().optional(),
});
type SaveLoadout = z.input<typeof saveLoadoutSchema>;

export type SavedLoadout = { added: boolean; isPublic: boolean; lookId: string | null };
type Saved = { ok: true; value: SavedLoadout } | { ok: false; error: string; existing?: string };

/**
 * The one thing a player does with a loadout here: keep it, private or public. A look the
 * account has not saved is filed with its loadouts, where its game picks it up. Public
 * publishes it with its picture, or shows the account's look with that code again; private
 * hides that look. Nothing is published twice.
 */
export async function saveLoadout(input: SaveLoadout): Promise<Saved> {
  return said(keep(input, null));
}

/**
 * The same, for a code that carried its picture (ECA1:...~P1:...). The browser splits the
 * pasted text and sends the look as the code and the picture's bytes beside it. Bytes that
 * are not a picture a code may carry are left out, and the loadout is kept without them.
 */
export async function saveLoadoutPictured(form: FormData): Promise<Saved> {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" && value ? value : undefined;
  };
  const file = form.get("picture");
  let picture: Buffer | null = null;
  // The size is the file's own word; asPicture measures the bytes again.
  if (file instanceof Blob && file.size > 0 && file.size <= MAX_PICTURE_BYTES) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (asPicture(bytes)) picture = Buffer.from(bytes);
  }
  return said(keep({
    setId: text("setId"),
    code: text("code"),
    name: text("name"),
    isPublic: form.get("isPublic") === "true",
    remixedFrom: text("remixedFrom"),
  }, picture));
}

/** `carried` is the picture the pasted code held: the loadout's picture when it has none of its own. */
async function keep(input: SaveLoadout, carried: Buffer | null): Promise<Saved> {
  const parsed = saveLoadoutSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { setId, name, isPublic, remixedFrom } = parsed.data;
  const account = await repository.getAccount();
  if (!account) return { ok: false, error: "Sign in to save loadouts." };

  const own = () => repository.listOutfits({ sort: "newest", authorId: account.id, pageSize: OWN_LOOKS, includePrivate: true });
  const [sets, mine] = await Promise.all([repository.listGameSets(), own()]);
  const chosen = setId ? sets.find((s) => s.id === setId) : undefined;
  if (setId && !chosen) return { ok: false, error: SET_NOT_READY };
  const code = chosen?.code ?? parsed.data.code;
  if (!code) return { ok: false, error: "Paste a loadout code first." };
  const state = stateOfCode(code, chosen ? [chosen] : sets, mine.posts);
  // The game's own picture of the loadout, or the look the account already has, comes
  // before the one a code carried: the game's is the larger.
  const picture = state.canBePublic ? null : carried;
  if (isPublic && !state.canBePublic && !picture) return { ok: false, error: SET_NOT_READY };

  let set = chosen ?? sets.find((s) => s.id === state.setId) ?? null;
  let added = false;
  if (!set) {
    if (!name?.trim()) return { ok: false, error: "Give the loadout a name." };
    const sent = await repository.sendToGame(cleanSetName(name), code);
    if (!sent.ok) return sent;
    added = true;
    // Read back only when there is a picture to put on it.
    if (picture && !isPublic) set = setOfCode(code, await repository.listGameSets());
  }

  let lookId = state.lookId;
  if (isPublic && lookId === null) {
    const ownPicture = set && newestPicture(set);
    let look: SubmitOutfit;
    let stored: string | null = null;
    if (set && ownPicture) {
      look = setAsLook(set, name);
    } else if (picture) {
      const up = await repository.uploadScreenshot(picture);
      if (!up.ok) return up;
      stored = up.value;
      look = { ...lookOf(set ?? { name: name ?? "", code, className: null, race: null }, name), gallery: [stored] };
    } else {
      return { ok: false, error: SET_NOT_READY };
    }
    const r = await publish({ ...look, remixedFrom });
    if (!r.ok) {
      // Nothing shows the picture just stored.
      if (stored) await repository.removeScreenshot(stored);
      return r;
    }
    lookId = r.id;
    // Pictures the game sent before a set kept only its newest: the look took that one.
    for (const path of set?.gallery ?? []) {
      if (!look.gallery.includes(path)) await repository.removeSetPicture(set!.id, path);
    }
  } else if (lookId !== null && isPublic !== state.isPublic) {
    const r = await showOrHide(lookId, !isPublic);
    if (!r.ok) return r;
  } else if (!isPublic && picture && set) {
    // Kept private with the picture its code carried: the picture goes on the set, as one
    // its game sent would. A database that cannot do that yet keeps the loadout without it.
    const up = await repository.uploadScreenshot(picture);
    if (up.ok) {
      const kept = await repository.setGameSetPicture(set.id, up.value);
      if (!kept.ok) await repository.removeScreenshot(up.value);
    }
  }
  revalidatePath("/loadouts");
  return { ok: true, value: { added, isPublic, lookId: isPublic ? lookId : null } };
}

function revalidateHub() {
  revalidatePath("/community-gallery");
  revalidatePath("/");
}

export async function deleteLook(id: string) {
  // Read before the look goes: afterwards nothing says whose it was.
  const player = await creatorOf(id).catch(() => null);
  const r = await repository.deleteOutfit(id);
  if (r.ok) {
    revalidateHub();
    revalidatePath(`/community-gallery/${id}`);
    after(() => recheckCreator(player));
  }
  return said(r);
}

/**
 * The author's own look out of the Community Gallery, or back in. It keeps its date and
 * votes, so a look shown again stands where it stood, not on top. Gallery Creator
 * follows: a player whose looks are all private has none that others can see.
 */
export async function setLookPrivate(id: string, isPrivate: boolean) {
  if (typeof isPrivate !== "boolean") return said({ ok: false as const, error: "That look could not be changed." });
  return said(showOrHide(id, isPrivate));
}

async function showOrHide(id: string, isPrivate: boolean) {
  const r = await repository.setOutfitPrivate(id, isPrivate);
  if (r.ok) {
    revalidateHub();
    revalidatePath(`/community-gallery/${id}`);
    revalidatePath("/loadouts");
    after(async () => {
      if (isPrivate) await recheckCreator(await creatorOf(id).catch(() => null));
      else await grantCreatorOfLook(id);
    });
  }
  return r;
}

export async function saveDisplayName(name: string) {
  const parsed = displayNameSchema.safeParse(name);
  if (!parsed.success) return said({ ok: false as const, error: parsed.error.issues[0].message });
  const r = await repository.setDisplayName(parsed.data);
  // Published looks show this name.
  if (r.ok) revalidateHub();
  return said(r);
}

export async function sendLookToGame(id: string) {
  const post = await repository.getOutfit(id);
  if (!post) return said({ ok: false as const, error: "That look is gone." });
  // A look published before CODE_MAX may be an old code carrying a picture. A set holds the look alone.
  if (post.code.length > CODE_MAX) {
    return said({ ok: false as const, error: "This look is too large to send. Copy its code instead." });
  }
  const r = await repository.sendToGame(post.title, post.code);
  if (r.ok) revalidatePath("/loadouts");
  return said(r);
}

export async function createGameLinkCode() {
  return said(repository.newGameLinkCode());
}

export async function unlinkGame(id: string) {
  const r = await repository.unlinkGame(id);
  if (r.ok) revalidatePath("/loadouts");
  return said(r);
}

export async function removeGameSet(id: string) {
  const r = await repository.removeGameSet(id);
  if (r.ok) revalidatePath("/loadouts");
  return said(r);
}

/**
 * Sets the visitor's vote on a look, on or off. A second click takes the vote back.
 * Nothing is revalidated: a revalidating action re-renders the page it was called from,
 * and a Trending or Top list would reshuffle under the visitor's cursor. The button shows
 * the new count itself, and every page reads the session cookie, so each load is fresh
 * and the new order shows on the next one.
 */
export async function voteOutfit(id: string, up: boolean) {
  return said(repository.vote(id, up === true));
}

/** Which of the looks on a page the visitor voted for, so their buttons show it. */
export async function votedLooks(ids: string[]) {
  if (!Array.isArray(ids)) return [];
  return repository.votedOn(ids.filter((id) => typeof id === "string").slice(0, 100));
}

/**
 * A visitor copied a look's code. Counted once per visitor, who is read from the request's
 * own headers, never from anything sent with it. Never an error: copying already worked.
 */
export async function copiedLook(id: string) {
  if (!z.uuid().safeParse(id).success || !adminConfigured()) return;
  const visitor = visitorOf(await headers());
  if (!visitor) return;
  // A fresh count shows at the page's next render; no page is rebuilt for one copy.
  after(() => recordCopy(id, visitor).catch((e: unknown) => console.error("copiedLook", e)));
}

export async function reportLook(id: string, reason: string) {
  if (!Object.hasOwn(REPORT_REASONS, reason)) return said({ ok: false as const, error: "Choose a reason first." });
  const r = await repository.report(id, reason as ReportReason);
  if (r.ok) revalidatePath("/moderation");
  // Moderators hear about each person's first report, after the reporter has their answer.
  if (r.ok && r.value) after(() => alertModerators(id, reason as ReportReason));
  return said(r);
}

export async function bookmarkLook(id: string, saved: boolean) {
  const r = await repository.setBookmark(id, saved);
  if (r.ok) revalidatePath("/community-gallery");
  return said(r);
}

/** A look's unread reports, for a moderator looking at it. Null for anyone else. */
export async function openReportsFor(id: string) {
  const account = await repository.getAccount();
  if (!account?.moderator) return null;
  return (await repository.listReports()).find((r) => r.id === id) ?? null;
}

export async function dismissLookReports(id: string) {
  const r = await repository.dismissReports(id);
  if (r.ok) revalidatePath("/moderation");
  return said(r);
}

export async function postComment(outfitId: string, body: string) {
  const parsed = commentSchema.safeParse(body);
  if (!parsed.success) return said({ ok: false as const, error: parsed.error.issues[0].message });
  const r = await repository.addComment(outfitId, parsed.data);
  if (r.ok) revalidatePath(`/community-gallery/${outfitId}`);
  return said(r);
}

export async function removeComment(id: string, outfitId: string) {
  const r = await repository.deleteComment(id);
  if (r.ok) {
    revalidatePath(`/community-gallery/${outfitId}`);
    revalidatePath("/moderation");
  }
  return said(r);
}

export async function reportComment(id: string, reason: string) {
  if (!Object.hasOwn(COMMENT_REPORT_REASONS, reason)) return said({ ok: false as const, error: "Choose a reason first." });
  const r = await repository.reportComment(id, reason as CommentReportReason);
  if (r.ok) revalidatePath("/moderation");
  if (r.ok && r.value) after(() => alertCommentReport(id, reason as CommentReportReason));
  return said(r);
}

export async function dismissCommentReports(id: string) {
  const r = await repository.dismissCommentReports(id);
  if (r.ok) revalidatePath("/moderation");
  return said(r);
}
