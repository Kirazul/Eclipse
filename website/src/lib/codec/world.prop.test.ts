import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { anyText } from "@/test/codes";
import { base64Encode } from "./base64";
import { decodeWorld, OUTFIT_WORLD_TAG, WORLD_ROWS } from "./world";

const codeOf = (body: string) => OUTFIT_WORLD_TAG + base64Encode(body);
const DISK = { ground: "ground", buildings: "bldg", objects: "obj", grass: "grass" } as const;

const row = fc.record({
  on: fc.boolean(),
  mode: fc.integer({ min: 0, max: 7 }),
  colour: fc.array(fc.integer({ min: 0, max: 100 }).map((n) => n / 100), { minLength: 4, maxLength: 4 }),
  stops: fc.integer({ min: 0, max: 9 }),
});
const places = fc.dictionary(
  fc.tuple(fc.constantFrom("a", "m"), fc.integer({ min: 0, max: 0xffffff })).map(([kind, id]) => `${kind}${id}`),
  fc.record(Object.fromEntries(WORLD_ROWS.map((name) => [name, row])) as Record<(typeof WORLD_ROWS)[number], typeof row>, { requiredKeys: ["ground"] }),
  { minKeys: 1, maxKeys: 5 },
);

const number = fc.oneof(fc.integer().map(String), fc.constantFrom("", "-", ".", "1.2.3", "1-2", "0.5", "--", "999999999999", "9999999999999", "1e5", "nan"));
const line = fc
  .tuple(fc.constantFrom("a1519", "m631", "a99999999", "z1"), fc.constantFrom("ground", "bldg", "grass", "sky"), fc.constantFrom("on", "mode", "vis", "stops", "dist"), fc.array(number, { minLength: 1, maxLength: 5 }))
  .map(([place, on, key, values]) => `wstyle.${place}.${on}.${key} ${values.join(" ")}`);

describe("a world code", () => {
  it("gives back every place and row the game wrote", async () => {
    await fc.assert(
      fc.property(places, (all) => {
        const lines = Object.entries(all).flatMap(([tag, rows]) =>
          Object.entries(rows).flatMap(([name, r]) => {
            const at = `wstyle.${tag}.${DISK[name as keyof typeof DISK]}`;
            return [`${at}.on ${r!.on ? 1 : 0}`, `${at}.mode ${r!.mode}`, `${at}.vis ${r!.colour.join(" ")}`, `${at}.stops ${r!.stops}`];
          }),
        );
        const read = decodeWorld(codeOf(`${lines.join("\n")}\n`));
        if (!read.ok) throw new Error(read.error);
        expect(Object.fromEntries(read.places.map((p) => [p.tag, Object.fromEntries(Object.entries(p.rows).map(([n, r]) => [n, { on: r.on, mode: r.mode, colour: r.colour, stops: r.stops }]))]))).toEqual({ ...all });
      }),
      { numRuns: 200 },
    );
  });

  it("is a world or a reason why not, and every number in it is one", async () => {
    const text = fc.oneof(anyText, anyText.map(codeOf), fc.array(line, { maxLength: 6 }).map((l) => codeOf(l.join("\n"))));
    await fc.assert(
      fc.property(text, (t) => {
        const r = decodeWorld(t);
        if (!r.ok) {
          expect(r.error).not.toBe("");
          return;
        }
        for (const { mode, stops, colour } of r.places.flatMap((p) => Object.values(p.rows))) {
          for (const n of [mode, stops, ...(colour ?? [])]) expect(n === null || Number.isFinite(n)).toBe(true);
        }
      }),
      { numRuns: 1500 },
    );
  });

  // Anyone may ask the site what a world code holds (inspectCode), signed in or not.
  it.each([" ", "\r", "1 ", "\n", "."])("is read in time that grows with its length, filled with %j", (fill) => {
    const body = `wstyle.a1519.ground.on 1\nwstyle.a1519.ground.dist ${fill.repeat(Math.ceil(90_000 / fill.length))}x\n`;
    const start = performance.now();
    decodeWorld(codeOf(body));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
