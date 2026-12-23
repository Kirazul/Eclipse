import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { dllReleases, latestRelease } = await import("./releases");

const github = (body: unknown) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body)));
afterEach(() => vi.unstubAllGlobals());

const HOME = "https://github.com/Kirazul/Eclipse/releases/download/";
const numbers = fc.array(fc.nat(30), { minLength: 1, maxLength: 4 });
const release = fc.record({
  tag_name: fc.oneof(
    numbers.map((n) => `v${n.join(".")}`), numbers.map((n) => n.join(".")),
    fc.constantFrom("nightly", "v", "vNext", "release night", "1.0 <b>"), fc.string(),
  ),
  draft: fc.boolean(), prerelease: fc.boolean(),
  assets: fc.array(fc.record({
    name: fc.constantFrom("dinput8.dll", "dinput8-nowarden.dll", "notes.txt"),
    browser_download_url: fc.constantFrom(`${HOME}v1/dinput8.dll`, "https://example.com/dinput8.dll", "https://github.com/Kirazul/Eclipse.evil.test/x"),
  }), { maxLength: 3 }),
});
const parts = (version: string) => version.split(".").map((p) => parseInt(p, 10));
/** The larger version first, number by number, as the DLL counts its own. */
function later(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

describe("the DLLs the Download panel lists", () => {
  it("are published versions, newest first, each from the project's own releases", async () => {
    await fc.assert(fc.asyncProperty(fc.array(release, { maxLength: 8 }), async (list) => {
      github(list);
      const found = await dllReleases();
      for (const { version, url } of found) {
        expect(version).toMatch(/^[0-9]/);
        expect(url.startsWith(HOME)).toBe(true);
        expect(list.some((r) => !r.draft && !r.prerelease && r.tag_name.replace(/^v/i, "") === version)).toBe(true);
      }
      for (let i = 1; i < found.length; i++) expect(later(found[i - 1].version, found[i].version)).toBeGreaterThanOrEqual(0);
    }), { numRuns: 500 });
  });

  it("are none, not an error, for any answer GitHub gives", async () => {
    await fc.assert(fc.asyncProperty(fc.jsonValue(), async (answer) => {
      github(answer);
      expect(Array.isArray(await dllReleases())).toBe(true);
      const latest = await latestRelease();
      if (latest) expect(latest.version).toMatch(/^[0-9][0-9A-Za-z.+-]{0,31}$/);
    }));
  });
});
