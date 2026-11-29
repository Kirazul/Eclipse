// What the site sends to the community Discord. Every message turns mentions off, so a
// look's title or a name can never ping @everyone or anyone else.

/** Discord reads embed text as markdown. A name or title is shown as typed. */
export const plain = (text: string) => text.replace(/([\\*_~`|>[\]()#-])/g, "\\$1");

/** The site's amber, as Discord wants it: one number. */
export const AMBER = 0xf2a93b;

export const NO_MENTIONS = { parse: [] as string[] };

/** Discord shows a code block with a copy button; past this, the site is the place to copy it. */
const MAX_CODE = 1000;

/**
 * A look's code as a block Discord gives a copy button. Null when it is too long to
 * show, or holds a backtick that could close the block and turn the rest into markdown.
 */
export function codeBlock(code: string): string | null {
  return code.length <= MAX_CODE && !code.includes("`") ? `\`\`\`\n${code}\n\`\`\`` : null;
}

export interface Embed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  image?: { url: string };
  thumbnail?: { url: string };
  footer?: { text: string };
  fields?: { name: string; value: string; inline?: boolean }[];
}

/** The longest a post waits when Discord says it is sending too fast; past this it is dropped. */
const MAX_WAIT_MS = 5000;

/**
 * Posts to a channel webhook. When Discord answers 429 (too fast) it says how long to
 * wait, and the post is tried once more after that. False, and a log line, when Discord
 * refuses it.
 */
export async function postWebhook(hook: string, embeds: Embed[]): Promise<boolean> {
  const send = () => fetch(hook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ allowed_mentions: NO_MENTIONS, embeds }),
  });
  let res = await send();
  if (res.status === 429) {
    const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
    const waitMs = Math.ceil((body.retry_after ?? 1) * 1000);
    if (waitMs <= MAX_WAIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      res = await send();
    }
  }
  if (!res.ok) console.error("Discord refused a webhook post:", res.status, await res.text().catch(() => ""));
  return res.ok;
}
