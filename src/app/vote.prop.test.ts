import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

const next = vi.hoisted(() => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), after: vi.fn() }));
const data = vi.hoisted(() => ({ vote: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => next);
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => next);
vi.mock("@/lib/data", () => ({ repository: data }));
vi.mock("@/lib/data/admin", () => ({ adminConfigured: () => false, recordCopy: vi.fn() }));

const { voteOutfit } = await import("./actions");

describe("voting on a look", () => {
  it("never redraws the list under the visitor, whatever the vote and however it went", async () => {
    const answer = fc.oneof(
      fc.record({ ok: fc.constant(true as const), value: fc.nat() }),
      fc.record({ ok: fc.constant(false as const), error: fc.constantFrom("Sign in to vote.", "That vote could not be counted. Try again.") }),
    );
    await fc.assert(fc.asyncProperty(fc.uuid(), fc.boolean(), answer, async (id, up, given) => {
      data.vote.mockReset().mockResolvedValue(given);
      expect(await voteOutfit(id, up)).toEqual(given);
      expect(data.vote.mock.calls).toEqual([[id, up]]);
      for (const redraw of Object.values(next)) expect(redraw).not.toHaveBeenCalled();
    }));
  });
});
