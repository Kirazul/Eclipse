import { webcrypto } from "node:crypto";
import * as fc from "fast-check";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutfitPost } from "@/lib/data/types";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => Promise<unknown>) => pending.push(work()),
}));

/** Every question the bot asks the database, and how the database behaves. */
const asked: { fn: string; args: unknown[] }[] = [];
let answers: { broken: boolean; slowMs: number; yes: boolean; post: OutfitPost | null } = { broken: false, slowMs: 0, yes: true, post: null };
const db = vi.hoisted(() => ({ ask: null as unknown as (fn: string, value: unknown, ...args: unknown[]) => Promise<unknown> }));
db.ask = async (fn, value, ...args) => {
  asked.push({ fn, args });
  if (answers.slowMs) await new Promise((r) => setTimeout(r, answers.slowMs));
  if (answers.broken) throw new Error("database text nobody should read");
  return typeof value === "function" ? value() : value;
};
vi.mock("@/lib/data", () => ({
  repository: {
    getOutfit: (id: string) => db.ask("getOutfit", () => answers.post, id),
    searchIndex: () => db.ask("searchIndex", () => (answers.post ? Array(8).fill(answers.post) : [])),
  },
}));
vi.mock("@/lib/data/admin", () => ({
  adminConfigured: () => true,
  discordVote: (...a: unknown[]) => db.ask("vote", () => (answers.yes ? 7 : null), ...a),
  discordSendToGame: (...a: unknown[]) => db.ask("send", () => (answers.yes ? { account: true, sent: { name: a[1], linked: false } } : { account: false }), ...a),
  discordIsModerator: (...a: unknown[]) => db.ask("isModerator", () => answers.yes, ...a),
  discordKeepReported: (...a: unknown[]) => db.ask("keep", true, ...a),
  discordDeleteReported: (...a: unknown[]) => db.ask("delete", true, ...a),
  lookOfMessage: (...a: unknown[]) => db.ask("lookOfMessage", null, ...a),
  askCode: (...a: unknown[]) => db.ask("askCode", () => (answers.yes ? "ok" : "slow"), ...a),
  unaskCode: (...a: unknown[]) => db.ask("unaskCode", null, ...a),
  storeScreenshot: (...a: unknown[]) => db.ask("store", null, ...a),
  removeScreenshots: async () => {},
  importDiscordLook: (id: string, ...a: unknown[]) => db.ask("import", id, ...a),
}));
vi.mock("@/lib/data/compress", () => ({
  compressScreenshot: async () => ({ full: Buffer.from("f"), thumb: Buffer.from("t"), small: Buffer.from("s") }),
}));

const { POST } = await import("./route");
const { timing } = await import("./commands");
const { codeForm } = await import("./ask-code");
const { decodeReply } = await import("./decode");
const { translator } = await import("./t");
const { verifyDiscord } = await import("./verify");
const { SHOWCASE_CHANNEL } = await import("@/lib/showcase-post");
const { CODE_MAX } = await import("@/lib/limits");
const { default: commands } = await import("@/lib/discord-commands.json");

let keys: CryptoKeyPair;
let publicHex = "";
const hex = (b: ArrayBuffer) => Buffer.from(b).toString("hex");
const sign = async (text: string) => hex(await webcrypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(text)));
beforeAll(async () => {
  keys = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  publicHex = hex(await webcrypto.subtle.exportKey("raw", keys.publicKey));
});

interface Sent { url: string; method: string; body: Record<string, unknown> | null }
const sent: Sent[] = [];
/** How many of the bot's edits Discord answers with 404 first, as it does before the thinking message exists. */
let notYet = 0;
let post = {};

const STAMP = "1762500000";
async function send(payload: unknown) {
  const body = JSON.stringify(payload);
  const headers = { "x-signature-timestamp": STAMP, "x-signature-ed25519": await sign(STAMP + body) };
  const res = await POST(new Request("https://site.test/api/discord/interactions", { method: "POST", headers, body }));
  return { status: res.status, answer: (await res.json().catch(() => null)) as { type: number; data?: Record<string, unknown> } | null };
}

const reset = () => {
  asked.length = pending.length = sent.length = 0;
  notYet = 0;
  answers = { broken: false, slowMs: 0, yes: true, post: null };
};
beforeEach(() => {
  reset();
  Object.assign(timing, { inlineMs: 500, retryMs: 0, indexMs: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DISCORD_PUBLIC_KEY", publicHex);
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubEnv("DISCORD_FEED_WEBHOOK_URL", "https://discord.com/api/webhooks/1/feed");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    sent.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (method === "PATCH" && notYet-- > 0) return new Response("{}", { status: 404 });
    if (/\/messages\?/.test(url)) return Response.json([]);
    if (/\/messages\/\d+$/.test(url) && method === "GET") return Response.json(post);
    if (url.startsWith("https://cdn.discordapp.com/")) return new Response("png");
    return Response.json({});
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// What a player can type or be called, markdown, pings and other scripts included.
const NASTY = ["@everyone", "@here", "<@&123456789012345678>", "[free](https://evil.test)", "```", "**b**", "~~x~~", "> q", "||s||", "\n", "\\", "{name}", "<b>", "'"];
const text = (maxLength: number, minLength = 0) =>
  fc.oneof(fc.string({ maxLength, minLength }), fc.string({ maxLength, minLength, unit: "binary" }), fc.array(fc.constantFrom(...NASTY), { maxLength: 6 }).map((p) => p.join("").slice(0, maxLength).padEnd(minLength, "x")));
const snowflake = fc.stringMatching(/^[1-9][0-9]{17,18}$/);
const user = fc.record({ id: snowflake, username: text(32, 1), global_name: fc.option(text(32, 1)) });
const encoded = (lines: string) => `ECA1:${Buffer.from(lines).toString("base64")}`;
const word = fc.stringMatching(/^[^\s]{1,30}$/);
const code = fc.oneof(
  fc.constant("ECA1:c2xvdCAxNSA0MjAK"),
  fc.array(fc.tuple(fc.nat(18), fc.nat(60_000)), { maxLength: 19 }).map((s) => encoded(s.map(([slot, item]) => `slot ${slot} ${item}\n`).join(""))),
  fc.tuple(fc.oneof(word, fc.constantFrom("[free](https://evil.test)", "constructor", "toString", "__proto__", "bloodelf")), fc.constantFrom("m", "f")).map(([race, sex]) => encoded(`rlook ${race} ${sex}\nslot 15 420\n`)),
  text(400),
);
const look = fc.record({
  id: fc.uuid(), title: text(80, 3), author: fc.option(text(40, 1)), code, upvotes: fc.nat(), gallery: fc.constantFrom([], ["https://files.test/a.avif"]),
}).map((l) => l as unknown as OutfitPost);
const message = fc.record({
  id: snowflake,
  channel_id: fc.constantFrom(SHOWCASE_CHANNEL, "1200000000000000009"),
  timestamp: fc.constant("2026-11-10T12:00:00.000Z"),
  content: fc.oneof(text(400), fc.tuple(text(60), code).map((p) => p.join(" "))),
  author: user,
  attachments: fc.array(fc.constant({ url: "https://cdn.discordapp.com/attachments/1/2/shot.png", content_type: "image/png" }), { maxLength: 8 }),
});

const option = (command: string, name: string) => commands.find((c) => c.name === command)!.options!.find((o) => o.name === name)!.max_length;
const typed = (command: string, name: string) => fc.oneof(text(Math.min(option(command, name), 400)), code.map((c) => c.slice(0, option(command, name))));
const slash = fc.oneof(
  ...([["look", "look"], ["gallery", "search"], ["wardrobe", "search"], ["decode", "code"], ["item", "name"]] as const).map(([name, field]) =>
    typed(name === "wardrobe" ? "gallery" : name, field).map((value) => ({ type: 2, data: { name, type: 1, options: [{ name: field, value }] } }))),
  fc.uuid().map((value) => ({ type: 2, data: { name: "look", type: 1, options: [{ name: "look", value }] } })),
  fc.constantFrom("help", "gone", "constructor").map((name) => ({ type: 2, data: { name, type: 1 } })),
);
const rightClick = fc.tuple(fc.constantFrom("Decode Eclipse code", "Add to Community Gallery", "Add to Wardrobe", "Ask for the code"), message)
  .map(([name, m]) => ({ type: 2, channel_id: m.channel_id, data: { name, type: 3, target_id: m.id, resolved: { messages: { [m.id]: m } } } }));
const customId = fc.oneof(
  fc.tuple(fc.constantFrom("up", "down", "send", "x"), fc.uuid()).map((p) => `look:${p.join(":")}`),
  fc.tuple(fc.constantFrom("keep", "ask", "delete"), fc.constantFrom("look", "comment"), fc.uuid(), fc.option(snowflake)).map((p) => `mod:${p.filter(Boolean).join(":")}`),
  fc.tuple(snowflake, snowflake).map((p) => `code:add:${p.join(":")}`),
  text(100, 1), fc.constantFrom("look:", "mod:", "code:add:", "code:save:"),
);
const click = customId.map((custom_id) => ({ type: 3, message: { id: "1400000000000000001", flags: 0 }, data: { custom_id } }));
const form = fc.tuple(snowflake, code, text(80), fc.constantFrom(0, 64)).map(([id, value, title, flags]) => ({
  type: 5, message: { id: "1400000000000000001", flags },
  data: { custom_id: `code:save:${id}:PLAYER`, components: [
    { type: 18, component: { type: 4, custom_id: "code", value } }, { type: 18, component: { type: 4, custom_id: "title", value: title } },
  ] },
}));
const suggestion = fc.oneof(typed("look", "look").map((value) => ["look", "look", value]), typed("item", "name").map((value) => ["item", "name", value]))
  .map(([name, field, value]) => ({ type: 4, data: { name, type: 1, options: [{ name: field, value, focused: true }] } }));

type Payload = { type: number; data: Record<string, unknown> };
const interaction = fc.tuple(
  fc.oneof(slash, rightClick, click, form, suggestion) as fc.Arbitrary<Payload>,
  user, fc.constantFrom("server", "moderator", "dm"), fc.constantFrom(undefined, "en-US", "ru", "de"),
).map(([body, who, where, locale]) => ({
  application_id: "1400000000000000005", token: "tok", locale, guild_locale: "ru", ...body,
  ...(typeof body.data.custom_id === "string" ? { data: { ...body.data, custom_id: body.data.custom_id.replace("PLAYER", who.id) } } : {}),
  ...(where === "dm" ? { user: who } : { guild_id: "1200000000000000001", member: { user: who, permissions: where === "moderator" ? "8" : "0" } }),
}));

type Button = { type: number; style: number; label: string; custom_id?: string; url?: string };
/** Discord's own limits: a message past one of them is refused whole, and the player sees nothing. */
function accepted(m: Record<string, unknown>) {
  const within = (value: unknown, max: number, min = 1) => {
    if (value === undefined) return;
    expect(typeof value).toBe("string");
    expect((value as string).length).toBeGreaterThanOrEqual(min);
    expect((value as string).length).toBeLessThanOrEqual(max);
  };
  within(m.content, 2000);
  const embeds = (m.embeds ?? []) as { title?: string; description?: string; url?: string; footer?: { text: string } }[];
  expect(embeds.length).toBeLessThanOrEqual(10);
  for (const e of embeds) {
    within(e.title, 256);
    within(e.description, 4096);
    within(e.footer?.text, 2048);
    expect(`${e.title ?? ""}${e.description ?? ""}${e.footer?.text ?? ""}`.length).toBeLessThanOrEqual(6000);
  }
  for (const row of (m.components ?? []) as { components: Button[] }[]) {
    expect(row.components.length).toBeLessThanOrEqual(5);
    for (const b of row.components) {
      within(b.label, 80);
      within(b.custom_id, 100);
      within(b.url, 512);
      expect(b.style === 5 ? b.url : b.custom_id).toBeTruthy();
    }
  }
}
/** Everything a player wrote reads as typed: no link of theirs is one in the bot's own words. */
const live = (m: Record<string, unknown>) =>
  /(?<!\\)\]\(https:\/\/evil\.test/.test([m.content, ...((m.embeds ?? []) as { description?: string }[]).map((e) => e.description)].join("\n").replace(/```[^`]*```/g, ""));

const isMessage = (s: Sent) => s.method !== "GET" && s.body !== null;
const isReply = (s: Sent) => s.url.endsWith(`/channels/${SHOWCASE_CHANNEL}/messages`) && s.method === "POST";

describe("anything Discord can send the bot", () => {
  it("is answered in a form Discord takes, pings nobody and tells nobody what broke", { timeout: 60_000 }, async () => {
    await fc.assert(fc.asyncProperty(interaction, fc.record({ broken: fc.boolean(), yes: fc.boolean(), post: fc.option(look) }), message, async (body, how, stored) => {
      reset();
      answers = { ...how, slowMs: 0 };
      post = { ...stored, id: String(body.data.custom_id ?? "").split(":")[2] ?? "", author: "member" in body ? body.member.user : stored.author };
      const { status, answer } = await send(body);
      await Promise.all(pending);
      expect(status).toBe(200);
      const data = answer!.data!;
      if (body.type === 4) {
        expect(answer!.type).toBe(8);
        const choices = data.choices as { name: string; value: string }[];
        expect(choices.length).toBeLessThanOrEqual(25);
        for (const c of choices) {
          expect(c.name.length).toBeGreaterThan(0);
          expect(c.name.length).toBeLessThanOrEqual(100);
          expect(c.value.length).toBeLessThanOrEqual(100);
        }
        return;
      }
      if (answer!.type === 9) {
        expect(body.type).toBe(3);
        return;
      }
      expect([4, 7]).toContain(answer!.type);
      const messages = [data, ...sent.filter(isMessage).map((s) => s.body!)];
      for (const m of messages) {
        accepted(m);
        expect(live(m)).toBe(false);
        expect(JSON.stringify(m)).not.toMatch(/nobody should read|bot-token/);
      }
      expect(data.allowed_mentions).toEqual({ parse: [] });
      for (const s of sent.filter(isMessage)) {
        // The one message that tells anyone: the reply under the post whose code was asked for.
        const told = isReply(s) ? { parse: [], replied_user: true } : { parse: [] };
        expect(s.body!.allowed_mentions).toEqual(told);
        if (isReply(s)) {
          expect((body.data as { name?: string }).name).toBe("Ask for the code");
          expect((s.body!.message_reference as { message_id: string }).message_id).toBe((body.data as { target_id?: string }).target_id);
        }
      }
      // What failed is between the bot and whoever asked.
      if (how.broken && asked.length > 0 && answer!.type === 4) expect(data.flags).toBe(64);
    }), { numRuns: 400 });
  });

  it("is refused, and starts nothing, unless Discord signed exactly that", { timeout: 60_000 }, async () => {
    const change = fc.constantFrom("body", "timestamp", "signature", "key", "no signature", "no timestamp", "no key");
    await fc.assert(fc.asyncProperty(interaction, change, fc.nat(), async (payload, what, at) => {
      reset();
      const body = JSON.stringify(payload);
      const signature = await sign(STAMP + body);
      const other = (s: string) => {
        const i = at % s.length;
        return s.slice(0, i) + (s[i] === "0" ? "1" : "0") + s.slice(i + 1);
      };
      vi.stubEnv("DISCORD_PUBLIC_KEY", what === "key" ? other(publicHex) : what === "no key" ? "" : publicHex);
      const headers: Record<string, string> = {};
      if (what !== "no timestamp") headers["x-signature-timestamp"] = what === "timestamp" ? other(STAMP) : STAMP;
      if (what !== "no signature") headers["x-signature-ed25519"] = what === "signature" ? other(signature) : signature;
      const res = await POST(new Request("https://site.test/", { method: "POST", headers, body: what === "body" ? `${body} ` : body }));
      expect(res.status).toBe(401);
      expect(asked).toEqual([]);
      expect(sent).toEqual([]);
    }), { numRuns: 100 });
  });

  it("is refused quietly for any key or signature that is not one", async () => {
    const odd = fc.oneof(fc.string(), fc.stringMatching(/^[0-9a-f]{0,130}$/));
    await fc.assert(fc.asyncProperty(odd, fc.option(odd), fc.option(fc.string()), fc.string(), async (key, signature, stamp, body) => {
      expect(await verifyDiscord(key, signature, stamp, body)).toBe(false);
    }));
  });
});

describe("a command's answer", () => {
  const asks = {
    look: { data: { name: "look", type: 1, options: [{ name: "look", value: "11111111-1111-4111-8111-111111111111" }] } },
    gallery: { data: { name: "gallery", type: 1, options: [{ name: "search", value: "frost" }] } },
    add: {
      channel_id: SHOWCASE_CHANNEL,
      data: { name: "Add to Community Gallery", type: 3, target_id: "1400000000000000001", resolved: { messages: { "1400000000000000001": {
        id: "1400000000000000001", timestamp: "2026-11-10T12:00:00.000Z", content: "ECA1:c2xvdCAxNSA0MjAK", attachments: [],
        author: { id: "354266414397390858", username: "kira", global_name: null },
      } } } },
    },
  };

  // Every mix of a quick or slow database, one that answers or breaks, and a Discord that
  // is ready or takes a few tries.
  it("always comes, once, however slow the database and Discord are", { timeout: 60_000 }, async () => {
    for (const [name, ask] of Object.entries(asks)) for (const slow of [false, true]) for (const broken of [false, true]) for (const misses of [0, 1, 3]) {
      reset();
      answers = { broken, slowMs: slow ? 150 : 0, yes: true, post: null };
      // Far apart, so a busy machine never turns a quick answer into a slow one or the reverse.
      timing.inlineMs = slow ? 0 : 5_000;
      notYet = misses;
      const { answer } = await send({
        type: 2, application_id: "1400000000000000005", token: "tok",
        member: { user: { id: "354266414397390858", username: "kira" }, permissions: "0" }, ...ask,
      });
      await Promise.all(pending);
      const edits = sent.filter((s) => s.method === "PATCH");
      const at = { name, slow, broken, misses };
      if (!slow) {
        expect({ ...at, type: answer!.type, edits: edits.length }).toEqual({ ...at, type: 4, edits: 0 });
        expect({ ...at, flags: answer!.data!.flags }).toEqual({ ...at, flags: 64 });
        continue;
      }
      expect({ ...at, type: answer!.type, edits: edits.length }).toEqual({ ...at, type: 5, edits: misses + 1 });
      expect(edits.at(-1)!.body!.content).toBeTruthy();
      expect(edits.at(-1)!.body!.flags).toBeUndefined();
      if (name === "add") expect(answer!.data!.flags).toBe(64);
    }
  });
});

describe("the buttons under a look", () => {
  it("act as whoever Discord says clicked, in a server or a direct message, and never send a code too large for a set", { timeout: 60_000 }, async () => {
    await fc.assert(fc.asyncProperty(user, fc.boolean(), fc.constantFrom("up", "down", "send"), look, fc.nat(40), async (who, dm, verb, found, over) => {
      reset();
      answers.post = { ...found, code: `ECA1:${"A".repeat(CODE_MAX - 25 + over)}` };
      await send({ type: 3, application_id: "1", token: "t", data: { custom_id: `look:${verb}:${found.id}` }, ...(dm ? { user: who } : { member: { user: who } }) });
      const acts = asked.filter((a) => a.fn === "vote" || a.fn === "send");
      const tooLarge = verb === "send" && answers.post.code.length > CODE_MAX;
      expect(acts.map((a) => a.args[0])).toEqual(tooLarge ? [] : [who.id]);
      if (!tooLarge) expect(acts[0].fn).toBe(verb === "send" ? "send" : "vote");
    }));
  });
});

describe("/decode", () => {
  it("names a race this site does not know exactly as the code spells it", async () => {
    await fc.assert(fc.property(fc.oneof(word, fc.constantFrom("constructor", "toString", "__proto__", "valueOf")), fc.constantFrom("en-US", "ru"), (race, locale) => {
      const reply = decodeReply(encoded(`rlook ${race} m\n`), { quiet: false, t: translator(locale) });
      const shown = reply.embeds![0].description!.replace(/\\(?=[^A-Za-z0-9\s])/g, "");
      if (!/[\\\ufffd]/.test(race)) expect(shown).toContain(race);
    }), { numRuns: 300 });
  });
});

describe("what the bot registers and asks with", () => {
  // Every command, every language: Discord refuses the whole list when one is too long.
  it("fits Discord's limits in every language", () => {
    for (const c of commands as { name: string; type: number; description?: string; name_localizations?: Record<string, string>; description_localizations?: Record<string, string>; options?: { name: string; description: string; description_localizations?: Record<string, string>; max_length: number }[] }[]) {
      for (const name of [c.name, ...Object.values(c.name_localizations ?? {})]) expect(name.length, name).toBeLessThanOrEqual(32);
      if (c.type === 1) expect(c.name).toMatch(/^[-_a-z0-9]{1,32}$/);
      const described = [...(c.type === 1 ? [c.description!] : []), ...Object.values(c.description_localizations ?? {}), ...(c.options ?? []).flatMap((o) => [o.description, ...Object.values(o.description_localizations ?? {})])];
      for (const d of described) {
        expect(d.length, d).toBeGreaterThan(0);
        expect(d.length, d).toBeLessThanOrEqual(100);
      }
      for (const o of c.options ?? []) expect(o.max_length).toBeLessThanOrEqual(6000);
    }
    for (const locale of ["en-US", "ru"]) {
      const opened = codeForm({
        type: 3, application_id: "1", token: "t", locale, member: { user: { id: "354266414397390858" } },
        data: { name: "", custom_id: "code:add:1400000000000000009:354266414397390858" },
      });
      expect(opened.type).toBe(9);
      const { title, custom_id, components } = opened.data as { title: string; custom_id: string; components: { label: string; description: string; component: { max_length: number; placeholder?: string } }[] };
      expect(title.length).toBeLessThanOrEqual(45);
      expect(custom_id.length).toBeLessThanOrEqual(100);
      for (const c of components) {
        expect(c.label.length, c.label).toBeLessThanOrEqual(45);
        expect(c.description.length, c.description).toBeLessThanOrEqual(100);
        expect(c.component.max_length).toBeLessThanOrEqual(4000);
      }
    }
  });

  it("answers every command it registers", { timeout: 60_000 }, async () => {
    for (const c of commands) {
      reset();
      const { answer } = await send({ type: 2, application_id: "1", token: "t", data: { name: c.name, type: c.type, options: [] } });
      expect(answer!.data!.content ?? "").not.toMatch(/not part of Eclipse|no longer/i);
    }
  });
});
