import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { anyText } from "@/test/codes";
import { CLASS_BY_ID, CLASSES, RACE_BY_ID, RACE_LABEL } from "@/lib/domain";
import { titleFor } from "@/lib/loadouts";
import {
  cleanSetName, formatPicturesAnswer, formatSyncAnswer, isNewerBuild, MAX_UNPICTURED, parseLinkRequest, parsePicturesRequest,
  parseShotRequest, parseSyncRequest, parseVersionRequest, PICTURES_HEADER, SHOT_HEADER, SYNC_HEADER, VERSION_HEADER, VERSION_TEXT,
} from "./wire";

vi.mock("server-only", () => ({}));
const { bearerToken, newDeviceToken, newLinkCode, normalizeLinkCode } = await import("./secrets");

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const unb64 = (text: string) => Buffer.from(text, "base64").toString("utf8");
const body = (...lines: string[]) => [SYNC_HEADER, ...lines].join("\n");

const title = fc.oneof(
  anyText,
  fc.string({ unit: "grapheme", minLength: 70, maxLength: 90 }),
  fc.array(fc.constantFrom("a", " ", "[", "]", "\t", "\u0001", "\ufffd", "\ud83d", "\ude00", "\u{1f600}", "\n"), { maxLength: 100 }).map((p) => p.join("")),
);
const name = title.map(cleanSetName);
const revision = fc.nat({ max: 999_999_999_999_999 });
const code = fc.base64String({ minLength: 4, maxLength: 60 }).map((s) => `ECA1:${s}`);
const icon = fc.stringMatching(/^[a-z0-9_]{0,64}$/);

describe("the name a look is filed under", () => {
  // The site files a set under a name, the game keeps it and sends it back under the same
  // one. A name the site then refused could never be changed or deleted from the game again.
  it("is one the site takes back from the game, whatever the look was called", async () => {
    await fc.assert(
      fc.property(title, revision, (t, base) => {
        const clean = cleanSetName(t);
        expect(cleanSetName(clean)).toBe(clean);
        expect(clean.isWellFormed()).toBe(true);
        const read = parseSyncRequest(body("cursor 0", `put ${base} ${b64(clean)} - ECA1:AAAA`, `del ${base} ${b64(clean)}`));
        expect(read).toMatchObject({ rejected: [], changes: [{ name: clean }, { name: clean }] });
      }),
      { numRuns: 1000 },
    );
  });

  it("makes a title the publish form takes", async () => {
    await fc.assert(
      fc.property(title, (t) => {
        const made = titleFor(cleanSetName(t));
        expect(made.length).toBeGreaterThanOrEqual(3);
        expect(made.length).toBeLessThanOrEqual(80);
        expect(made).toBe(made.trim());
        expect(made.isWellFormed()).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("a sync request", () => {
  it("gives back every change the game sent, in order", async () => {
    const change = fc.record({ name, icon, code: fc.option(code), base: revision }).map((c) => (c.code === null ? { ...c, icon: "" } : c));
    await fc.assert(
      fc.property(revision, fc.array(change, { maxLength: 100 }), fc.constantFrom("\n", "\r\n"), (cursor, changes, end) => {
        const lines = changes.map((c) =>
          c.code === null ? `del ${c.base} ${b64(c.name)}` : `put ${c.base} ${b64(c.name)} ${c.icon ? b64(c.icon) : "-"} ${c.code}`);
        const read = parseSyncRequest([SYNC_HEADER, `cursor ${cursor}`, ...lines, ""].join(end));
        expect(read).toEqual({ cursor, label: "", changes, rejected: [], character: null });
      }),
      { numRuns: 200 },
    );
  });

  // Left to the database's own checks, one bad set would fail every set sent with it.
  it("lets through only what the database stores, whatever the lines say", async () => {
    const field = fc.oneof(anyText.map(b64), name.map(b64), revision.map(String), code, icon, fc.constantFrom("-", "", "=", "ECA1:", "99999999999999999999"), anyText);
    const line = fc.tuple(fc.constantFrom("put", "del", "who", "label", "cursor", "drop"), fc.array(field, { maxLength: 5 })).map((p) => p.flat().join(" "));
    const put = fc.tuple(revision, field, field, field).map(([r, ...f]) => `put ${r} ${f.join(" ")}`);
    await fc.assert(
      fc.property(fc.oneof(anyText, fc.array(fc.oneof(put, line), { maxLength: 6 }).map((l) => body("cursor 0", ...l))), (text) => {
        const read = parseSyncRequest(text);
        for (const c of read?.changes ?? []) {
          expect([...c.name].length).toBeGreaterThan(0);
          expect([...c.name].length).toBeLessThanOrEqual(80);
          expect(c.name + c.icon).not.toMatch(/[\u0000-\u001f\u007f]/);
          expect([...c.icon].length).toBeLessThanOrEqual(64);
          if (c.code !== null) {
            expect(c.code).toMatch(/^ECA1:[A-Za-z0-9+/=]+$/);
            expect(c.code.length).toBeLessThanOrEqual(32768);
          }
          expect(Number.isSafeInteger(c.base) && c.base >= 0).toBe(true);
        }
      }),
      { numRuns: 1500 },
    );
  });

  it("names a class and race the site has, or none, for every id a line can hold", () => {
    for (let id = 0; id <= 999; id++) {
      const who = parseSyncRequest(body("cursor 0", `who ${id} ${id}`))!.character!;
      expect(who).toEqual({ className: CLASS_BY_ID[id] ?? null, race: RACE_BY_ID[id] ?? null });
      if (who.className) expect(CLASSES).toContain(who.className);
      if (who.race) expect(Object.keys(RACE_LABEL)).toContain(who.race);
    }
  });
});

describe("what the site answers", () => {
  it("is lines of exactly the fields the game splits them into", async () => {
    const set = fc.record({ name, icon, code: fc.option(code), rev: revision });
    await fc.assert(
      fc.property(revision, fc.boolean(), fc.array(fc.record({ name, rev: revision })), fc.array(name), fc.array(set), (cursor, more, acks, rejected, sets) => {
        const [ok, ...lines] = formatSyncAnswer({ cursor, more, acks, rejected, sets }).split("\n").map((l) => l.split(" "));
        expect(ok).toEqual(["ok", String(cursor), more ? "1" : "0"]);
        const read = lines.map(([verb, ...f]) => {
          if (verb === "ack") return { verb, rev: Number(f[0]), name: unb64(f[1]), n: f.length };
          if (verb === "rej") return { verb, name: unb64(f[0]), n: f.length };
          if (verb === "del") return { verb, rev: Number(f[0]), name: unb64(f[1]), n: f.length };
          return { verb, rev: Number(f[0]), name: unb64(f[1]), icon: f[2] === "-" ? "" : unb64(f[2]), code: f[3], n: f.length };
        });
        expect(read).toEqual([
          ...acks.map((a) => ({ verb: "ack", rev: a.rev, name: a.name, n: 2 })),
          ...rejected.map((r) => ({ verb: "rej", name: r, n: 1 })),
          ...sets.map((s) => (s.code === null
            ? { verb: "del", rev: s.rev, name: s.name, n: 2 }
            : { verb: "set", rev: s.rev, name: s.name, icon: s.icon, code: s.code, n: 4 })),
        ]);
      }),
      { numRuns: 200 },
    );
  });

  it("asks for pictures of at most a hundred sets, each by a name the game has", async () => {
    await fc.assert(
      fc.property(fc.array(fc.oneof(name, title), { maxLength: 140 }), (names) => {
        const [ok, ...lines] = formatPicturesAnswer({ status: "ok", names }).split("\n");
        expect(ok).toBe("ok");
        expect(lines.length).toBeLessThanOrEqual(MAX_UNPICTURED);
        for (const l of lines) expect(names).toContain(unb64(l.replace(/^none /, "")));
      }),
      { numRuns: 200 },
    );
  });
});

describe("the game's other requests", () => {
  it("give back the picture and the set it is for", async () => {
    await fc.assert(
      fc.property(name, fc.uint8Array({ minLength: 1 }), fc.boolean(), (n, image, first) => {
        const lines = [`set ${b64(n)}`, `image ${Buffer.from(image).toString("base64")}`];
        const read = parseShotRequest([SHOT_HEADER, ...(first ? lines : lines.reverse())].join("\n"));
        expect(read?.name).toBe(n);
        expect([...(read?.image ?? [])]).toEqual([...image]);
      }),
    );
  });

  it("are read or refused, never an error, whatever is sent", async () => {
    const headed = fc.tuple(fc.constantFrom(SYNC_HEADER, SHOT_HEADER, PICTURES_HEADER, VERSION_HEADER), anyText).map((p) => p.join("\n"));
    await fc.assert(
      fc.property(fc.oneof(anyText, headed, anyText.map((t) => `code ${t}\nlabel ${t}`)), (text) => {
        parseSyncRequest(text);
        parseShotRequest(text);
        parsePicturesRequest(text);
        parseLinkRequest(text);
        const build = parseVersionRequest(text);
        if (build !== null) expect(build).toMatch(VERSION_TEXT);
        bearerToken(text);
        normalizeLinkCode(text);
      }),
      { numRuns: 1500 },
    );
  });
});

describe("which build is newer", () => {
  const part = fc.oneof(fc.nat({ max: 3 }), fc.nat({ max: 30 }));
  const version = fc
    .tuple(fc.constantFrom("", "v", "V"), fc.array(part, { minLength: 1, maxLength: 4 }), fc.constantFrom("", "-beta", "+1"))
    .map(([v, n, tail]) => v + n.join(".") + tail);
  const any = fc.oneof({ weight: 5, arbitrary: version }, { weight: 1, arbitrary: fc.oneof(anyText, fc.constantFrom("dev", "", "v", "1..2")) });

  it("is an order: never both ways, never itself, and it carries through", async () => {
    await fc.assert(
      fc.property(any, any, any, (a, b, c) => {
        expect(isNewerBuild(a, a)).toBe(false);
        expect(isNewerBuild(a, b) && isNewerBuild(b, a)).toBe(false);
        if (isNewerBuild(a, b) && isNewerBuild(b, c)) expect(isNewerBuild(a, c)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("counts by number, not by letter, wherever the versions differ", async () => {
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 3 }), part, fc.integer({ min: 1, max: 30 }), fc.array(part, { maxLength: 2 }), fc.array(part, { maxLength: 2 }), (same, n, more, x, y) => {
        expect(isNewerBuild(`v${[...same, n + more, ...x].join(".")}`, [...same, n, ...y].join("."))).toBe(true);
      }),
    );
  });
});

describe("the secrets that link a game", () => {
  it("are read back as issued, however the player types the code", async () => {
    await fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }), fc.constantFrom("-", " ", "", " - "), (lower, gap) => {
        const issued = newLinkCode();
        const typed = [...issued.replace("-", "")].map((c, i) => (!lower[i] ? c : c === "0" ? "O" : c === "1" ? "l" : c.toLowerCase()));
        expect(normalizeLinkCode(typed.slice(0, 4).join("") + gap + typed.slice(4).join(""))).toBe(issued);
        const token = newDeviceToken();
        expect(bearerToken(`Bearer ${token}`)).toBe(token);
        expect(bearerToken(token)).toBeNull();
      }),
    );
  });
});
