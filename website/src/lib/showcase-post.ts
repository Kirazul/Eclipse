import "server-only";
import { resolveOutfit } from "@/lib/catalog";
import { decodeOutfit, plainCode, type Outfit } from "@/lib/codec/outfit";
import { cutTo } from "@/lib/cut";
import { RACE_LABEL } from "@/lib/domain";
import { CODE_MAX, DESCRIPTION_MAX } from "@/lib/limits";
import { pieceTitle } from "@/lib/look-title";

// How a post in the Discord showcase becomes a Wardrobe look. Shared by the bulk
// import (tools/import-discord-showcase.mts) and the bot's "Add to Community Gallery" right-click,
// so both read a post the same way.

/** The community server's #showcase channel. */
export const SHOWCASE_CHANNEL = "1554574140634046586";
export const MAX_SCREENSHOTS = 6;

export interface ShowcaseAttachment { url: string; content_type?: string }
export interface ShowcaseMessage {
  id: string;
  channel_id?: string;
  timestamp: string;
  content: string;
  author: { id: string; username: string; global_name: string | null; bot?: boolean };
  attachments: ShowcaseAttachment[];
  message_reference?: { message_id?: string };
}

// Padding ends a code, so words written after it are not taken for more of it.
const CODE = /ECA1:[A-Za-z0-9+/]+={0,2}/;
// The same in the message as it was written, wrapped up to its padding.
const WRITTEN_CODE = /ECA1:(?:[A-Za-z0-9+/\s]*=(?:\s*=)?)?\S*/g;

/**
 * The message's code, whitespace and all removed: Discord wraps long ones. Its padding ends
 * it, so words after a padded code stay out of it. It comes out as the site keeps codes, so
 * one the player copied without its padding still matches the same look.
 */
export const codeIn = (content: string) => {
  const found = content.replace(/\s+/g, "").match(CODE)?.[0];
  return found ? plainCode(found) : null;
};

export const images = (m: ShowcaseMessage) => m.attachments.filter((a) => a.content_type?.startsWith("image/"));

/** What the player wrote, without the code, mentions or custom emoji. */
export function said(m: ShowcaseMessage): string {
  return m.content
    .replace(WRITTEN_CODE, "")
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, "")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\r]/g, "")
    .trim();
}

const HOUR = 60 * 60 * 1000;

/**
 * The code's own pictures, or the player's picture the code was asked for: through the
 * replies, or when someone asked without replying, the player's last picture in the
 * hour before the code.
 */
export function pictureFor(code: ShowcaseMessage, byId: Map<string, ShowcaseMessage>, messages: ShowcaseMessage[]): ShowcaseMessage | null {
  if (images(code).length) return code;
  for (let ref = code.message_reference?.message_id, hops = 0; ref && hops < 4; hops++) {
    const m = byId.get(ref);
    if (!m) break;
    if (m.author.id === code.author.id && images(m).length) return m;
    ref = m.message_reference?.message_id;
  }
  const at = Date.parse(code.timestamp);
  return messages.findLast((m) =>
    m.author.id === code.author.id && images(m).length > 0 && Date.parse(m.timestamp) <= at && at - Date.parse(m.timestamp) < HOUR,
  ) ?? null;
}

/** What a look was titled before pieceTitle: still the title when its pieces share no name. */
export function fallbackTitle(race: string | null): string {
  return race && RACE_LABEL[race] ? `${RACE_LABEL[race]} transmog` : "Transmog";
}

/**
 * A Discord post has no title: a short caption is one, or else the name its pieces
 * share ("Dark Ranger General"), or else its race ("Blood Elf transmog").
 */
export function titleOf(race: string | null, caption: string, pieces: string | null = null): string {
  if (caption.length >= 3 && caption.length <= 40 && !/[.!?,]/.test(caption)) return caption;
  return pieces ?? fallbackTitle(race);
}

/**
 * A better title for a look the import named by its race, or null to keep its title: one
 * a player typed is never exactly the made-up title for its own code. For
 * tools/retitle-discord-looks.mts.
 */
export function retitled(look: { title: string; code: string }): string | null {
  const decoded = decodeOutfit(look.code);
  if (!decoded.ok || look.title !== fallbackTitle(resolveOutfit(decoded.outfit).raceKey)) return null;
  const named = pieceTitle(decoded.outfit);
  return named && named !== look.title ? named : null;
}

export interface ShowcaseLook {
  messageId: string;
  discordId: string;
  name: string;
  title: string;
  description: string | null;
  code: string;
  race: string | null;
  tags: string[];
  createdAt: string;
  /** The Discord addresses of its screenshots, to download. */
  pictures: string[];
}

/** A picture, its code and its player, as a look. `messageId` is the message the code came from or was asked under. */
function lookOf(
  { messageId, player, picture, code, outfit, caption, title, createdAt }: {
    messageId: string; player: ShowcaseMessage["author"]; picture: ShowcaseMessage; code: string; outfit: Outfit;
    caption: string; title?: string | null; createdAt: string;
  },
): ShowcaseLook {
  const race = resolveOutfit(outfit).raceKey;
  const named = title || titleOf(race, caption, pieceTitle(outfit));
  return {
    messageId,
    discordId: player.id,
    name: cutTo(player.global_name ?? player.username, 40),
    title: named,
    description: caption && caption !== named ? caption : null,
    code,
    race: race && RACE_LABEL[race] ? race : null,
    // The database adds the code's own (the look_tags migration).
    tags: [],
    createdAt,
    pictures: images(picture).slice(0, MAX_SCREENSHOTS).map((a) => a.url),
  };
}

/** A later message by the picture's own player that gives its code. */
export function codeAfter(picture: ShowcaseMessage, later: ShowcaseMessage[]): ShowcaseMessage | null {
  const channel = [picture, ...later];
  const byId = new Map(channel.map((m) => [m.id, m]));
  return later.find((m, i) =>
    m.author.id === picture.author.id && codeIn(m.content) !== null
    && pictureFor(m, byId, channel.slice(0, i + 1))?.id === picture.id) ?? null;
}

/**
 * The look of a picture whose player gave its code through the bot. It is dated when the code
 * was given, not when the picture was posted: that is when the look joins the Gallery.
 */
export function lookWithCode(
  picture: ShowcaseMessage, text: string, title: string | null, at: string,
): { ok: true; look: ShowcaseLook } | { ok: false; why: "code" | "picture" } {
  if (picture.author.bot || !images(picture).length) return { ok: false, why: "picture" };
  const code = codeIn(text);
  const decoded = code && code.length <= CODE_MAX ? decodeOutfit(code) : null;
  if (!code || !decoded?.ok) return { ok: false, why: "code" };
  return {
    ok: true,
    look: lookOf({
      messageId: picture.id, player: picture.author, picture, code, outfit: decoded.outfit,
      caption: cutTo(said(picture), DESCRIPTION_MAX).trim(), title, createdAt: at,
    }),
  };
}

/** The look a code message makes, or why it makes none. */
export function showcaseLook(
  m: ShowcaseMessage, byId: Map<string, ShowcaseMessage>, messages: ShowcaseMessage[],
): { ok: true; look: ShowcaseLook } | { ok: false; reason: string } {
  const code = codeIn(m.content);
  if (!code || m.author.bot) return { ok: false, reason: "it holds no Eclipse code" };
  if (code.length > CODE_MAX) return { ok: false, reason: `its code is longer than ${CODE_MAX} characters` };
  const decoded = decodeOutfit(code);
  if (!decoded.ok) return { ok: false, reason: `the code does not decode (${decoded.error})` };
  const picture = pictureFor(m, byId, messages);
  if (!picture) return { ok: false, reason: "it has no screenshot of the player's own" };
  const caption = cutTo([said(picture), picture === m ? "" : said(m)].filter(Boolean).join("\n"), DESCRIPTION_MAX).trim();
  return {
    ok: true,
    look: lookOf({ messageId: m.id, player: m.author, picture, code, outfit: decoded.outfit, caption, createdAt: picture.timestamp }),
  };
}
