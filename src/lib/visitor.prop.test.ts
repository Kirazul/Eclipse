import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { visitorOf } from "./visitor";

// Headers a browser, or a script posing as one, chooses for itself.
const chosen = fc.dictionary(
  fc.constantFrom("user-agent", "accept-language", "cookie", "referer", "sec-ch-ua", "x-visitor", "x-client-ip", "true-client-ip", "forwarded"),
  fc.string({ unit: fc.constantFrom(..."abcXYZ0129 ./;=()-") }),
);
const address = fc.oneof(fc.ipV4(), fc.ipV6());

describe("who copied a look", () => {
  it("is one visitor for one address, whatever else their requests say", async () => {
    await fc.assert(fc.property(address, chosen, chosen, fc.boolean(), (ip, one, other, forwarded) => {
      const from = (extra: Record<string, string>) =>
        visitorOf(new Headers({ ...extra, ...(forwarded ? { "x-forwarded-for": `${ip}, 10.0.0.1` } : { "x-real-ip": ip }) }));
      expect(from(one)).toBe(ip);
      expect(from(other)).toBe(ip);
    }));
  });

  it("is told by the host's own header when both are there", async () => {
    await fc.assert(fc.property(address, address, chosen, (real, forwarded, extra) => {
      expect(visitorOf(new Headers({ ...extra, "x-real-ip": real, "x-forwarded-for": forwarded }))).toBe(real);
    }));
  });

  it("is nobody when the host gave no address, however the request describes itself", async () => {
    await fc.assert(fc.property(chosen, (extra) => {
      expect(visitorOf(new Headers(extra))).toBeNull();
    }));
  });
});
