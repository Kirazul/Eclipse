import * as fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/messages/en.json";

vi.mock("server-only", () => ({}));
let on = true;
vi.mock("@/lib/linked-roles", () => ({ linkedRolesConfigured: () => on }));
const { default: Page } = await import("./page");

const NOTES: Record<string, string> = { ok: en.linkedRoles.ok, "no-account": en.linkedRoles.noAccount, failed: en.linkedRoles.failed, off: en.linkedRoles.off };
const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("the page a Linked Roles connection ends on", () => {
  it("says one of its four answers for a status it knows, and nothing for anything else in the address", async () => {
    const status = fc.oneof(fc.constantFrom(...Object.keys(NOTES)), fc.string(), fc.constantFrom("constructor", "toString", "__proto__", "hasOwnProperty"), fc.constant(undefined));
    await fc.assert(fc.asyncProperty(status, fc.boolean(), async (asked, configured) => {
      on = configured;
      const html = text(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ status: asked }) })));
      const said = /<p role="status"[^>]*>([^]*?)<\/p>/.exec(html)?.[1] ?? null;
      expect(said).toBe(asked !== undefined && Object.hasOwn(NOTES, asked) ? NOTES[asked] : null);
    }), { numRuns: 300 });
  });
});
