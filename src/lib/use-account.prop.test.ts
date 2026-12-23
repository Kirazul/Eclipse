import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Account } from "@/lib/data/types";
import { accountStore } from "./use-account";

const account = (name: string) => ({ id: name, name }) as Account;

// A page's life: parts of it ask, the visitor signs in, out or renames, and answers come
// back late, out of order or not at all.
type Step = { do: "ask" } | { do: "session"; as: string | null } | { do: "rename"; to: string } | { do: "answer"; which: number; fails: boolean };
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ do: "ask" as const }) },
  fc.record({ do: fc.constant("session" as const), as: fc.option(fc.constantFrom("kira", "seol")) }),
  fc.record({ do: fc.constant("rename" as const), to: fc.constantFrom("new-1", "new-2") }),
  { weight: 3, arbitrary: fc.record({ do: fc.constant("answer" as const), which: fc.nat(5), fails: fc.boolean() }) },
);

describe("who a page thinks is signed in", () => {
  it("is never somebody who signed out, and never an answer older than a change", async () => {
    await fc.assert(fc.asyncProperty(fc.option(fc.constant("kira")), fc.array(step, { maxLength: 14 }), async (opened, steps) => {
      let session: string | null = opened;
      let asks = 0;
      const waiting: { resolve: (a: Account | null) => void; reject: (e: Error) => void; as: string | null }[] = [];
      const store = accountStore(() => new Promise((resolve, reject) => {
        asks++;
        waiting.push({ resolve, reject, as: session });
      }), () => session !== null);
      /** What the page last had good reason to show; undefined while an answer is due. */
      let known: string | null | undefined;
      let unanswered = 0;
      let everKnown = false;

      for (const s of steps) {
        if (s.do === "ask") {
          const before = asks;
          void store.load();
          if (session === null) known = null;
          else if (asks > before) {
            known = undefined;
            unanswered = waiting.length;
          }
          // However many parts of the page ask, the answer is asked for once.
          const once = asks;
          void store.load();
          expect(asks).toBe(once);
        } else if (s.do === "session") {
          // Signing in or out is a new page load or a request the page then asks about.
          session = null;
          void store.load();
          known = null;
          session = s.as;
        } else if (s.do === "rename") {
          if (session === null) continue;
          store.set(account(s.to));
          known = s.to;
        } else {
          const at = s.which % Math.max(1, waiting.length);
          const due = waiting[at];
          if (!due) continue;
          const newest = at === unanswered - 1 && known === undefined;
          if (s.fails) due.reject(new Error("offline"));
          else due.resolve(due.as ? account(due.as) : null);
          await new Promise((r) => setTimeout(r, 0));
          if (newest) known = s.fails ? null : due.as;
        }
        everKnown ||= known !== undefined;
        // Until the first answer nobody is offered "Sign in".
        if (!everKnown) expect(store.get()).toEqual({ account: null, checking: true });
        if (known !== undefined) expect(store.get()).toEqual({ account: known ? expect.objectContaining({ name: known }) : null, checking: false });
      }
    }), { numRuns: 300 });
  });
});
