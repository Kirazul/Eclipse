import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { visitorOf } from "./visitor";

const said = fc.dictionary(
  fc.constantFrom("user-agent", "accept-language", "cookie", "referer", "forwarded", "x-client-ip", "true-client-ip", "cf-connecting-ip"),
  fc.stringMatching(/^[ -~]{0,40}$/),
);

describe("who counts as one visitor", () => {
  it("is decided by the address the host reports, whatever else the request says", async () => {
    await fc.assert(fc.property(fc.option(fc.ipV4()), fc.option(fc.ipV6()), said, said, (real, forwarded, one, other) => {
      const host = { ...(real ? { "x-real-ip": real } : {}), ...(forwarded ? { "x-forwarded-for": `${forwarded}, 10.0.0.1` } : {}) };
      const visitor = visitorOf(new Headers({ ...one, ...host }));
      expect(visitor).toBe(real ?? forwarded);
      expect(visitorOf(new Headers({ ...other, ...host }))).toBe(visitor);
    }));
  });
});
