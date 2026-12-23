import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LookComment, OutfitPost } from "@/lib/data/types";

vi.mock("server-only", () => ({}));
let post: OutfitPost | null = null;
let comment: LookComment | null = null;
vi.mock("@/lib/data", () => ({ repository: { getOutfit: async () => post, getComment: async () => comment } }));

const { codeBlock, plain, postWebhook } = await import("./discord");
const { announceLook } = await import("./look-feed");
const { alertCommentReport, alertModerators } = await import("./moderation-alert");

const HOOK = "https://discord.com/api/webhooks/1/mod";
const NASTY = ["@everyone", "@here", "<@&123456789012345678>", "[free](https://evil.test)", "```", "`", "**b**", "\n", "\\"];
const text = (max: number, min = 0) => fc.oneof(
  fc.string({ maxLength: max, minLength: min }),
  fc.array(fc.constantFrom(...NASTY), { maxLength: 20 }).map((p) => p.join("").slice(0, max).padEnd(min, "x")),
);

let status: number[] = [];
const sent: { url: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DISCORD_FEED_WEBHOOK_URL", "https://discord.com/api/webhooks/1/feed");
  vi.stubEnv("DISCORD_MOD_WEBHOOK_URL", HOOK);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method !== "POST") return Response.json({ channel_id: "1200000000000000009" });
    sent.push({ url, body: JSON.parse(String(init.body)) });
    const code = status.shift() ?? 200;
    return code === 429 ? Response.json({ retry_after: 0.001 }, { status: 429 }) : new Response(code === 204 ? null : "{}", { status: code });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a player's words in a Discord message", () => {
  it("read as typed: every markdown character is escaped and nothing else changes", async () => {
    await fc.assert(fc.property(text(200), (typed) => {
      const shown = plain(typed);
      expect(shown.replace(/\\([\\*_~`|>[\]()#-])/g, "$1")).toBe(typed);
      expect(shown.replace(/\\[^]/g, "")).not.toMatch(/[\\*_~`|>[\]()#-]/);
    }), { numRuns: 1000 });
  });

  it("cannot get out of the code block a look's code is shown in", async () => {
    await fc.assert(fc.property(text(1100), (code) => {
      const block = codeBlock(code);
      if (block === null) return;
      expect(block).toBe(`\`\`\`\n${code}\n\`\`\``);
      expect(block.match(/`/g)).toHaveLength(6);
    }), { numRuns: 1000 });
  });
});

describe("every post to a channel", () => {
  it("pings nobody, fits Discord's limits and never says who reported", async () => {
    const look = fc.record({ title: text(80, 3), author: fc.option(text(40, 1)), code: text(2000), gallery: fc.constantFrom([], ["https://files.test/a.avif"]) });
    await fc.assert(fc.asyncProperty(look, text(500, 1), fc.option(text(40, 1)), fc.boolean(), async (l, body, author, bot) => {
      vi.stubEnv("DISCORD_BOT_TOKEN", bot ? "bot-token" : "");
      post = { ...l, id: "11111111-1111-4111-8111-111111111111" } as unknown as OutfitPost;
      comment = { id: "22222222-2222-4222-8222-222222222222", outfitId: post.id, body, author } as unknown as LookComment;
      sent.length = 0;
      await announceLook(post);
      await alertModerators(post.id, "spam" as never);
      await alertCommentReport(comment.id, "spam" as never);
      expect(sent).toHaveLength(3);
      for (const { body: message } of sent) {
        expect(message.allowed_mentions).toEqual({ parse: [] });
        const [embed] = message.embeds as { title: string; description: string; footer: { text: string } }[];
        expect(embed.title.length).toBeLessThanOrEqual(256);
        expect(embed.description.length).toBeLessThanOrEqual(4096);
        expect(`${embed.title}${embed.description}${embed.footer.text}`.length).toBeLessThanOrEqual(6000);
        expect(embed.description.replace(/```[^`]*```/g, "")).not.toMatch(/(?<!\\)\]\(https:\/\/evil/);
      }
    }), { numRuns: 300 });
  });

  it("is sent once, or once more when Discord says to slow down, and says whether it went", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(200, 204, 400, 404, 429, 500), { minLength: 2, maxLength: 2 }), async ([first, second]) => {
      status = [first, second];
      sent.length = 0;
      const went = await postWebhook(HOOK, [{ title: "x" }]);
      expect(sent).toHaveLength(first === 429 ? 2 : 1);
      const last = first === 429 ? second : first;
      expect(went).toBe(last < 300);
    }), { numRuns: 60 });
    status = [];
  });
});
