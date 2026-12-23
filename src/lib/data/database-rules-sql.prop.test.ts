import * as fc from "fast-check";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { codeCategories } from "@/lib/codec/categories";
import { decodeOutfit, plainCode } from "@/lib/codec/outfit";
import { type Database, errorCode, SERVER, signedIn, startDatabase, VISITOR } from "@/test/database";

// Rules the database keeps by itself, for requests the site never makes: the public API
// takes any request, so what only the site refuses is not refused.
const uuid = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const [ANN, BOB, MOD, DAN] = [1, 2, 3, 4].map(uuid);
const encode = (text: string) => `ECA1:${Buffer.from(text).toString("base64")}`;

let d: Database;
beforeAll(async () => {
  d = await startDatabase();
});
beforeEach(async () => {
  await d.empty();
  for (const [i, id] of [ANN, BOB, MOD, DAN].entries()) await d.signUp(id, `10000000000000000${i}`, `Player ${i}`);
  await d.rows("insert into public.moderators (user_id) values ($1)", [MOD]);
});

const refusal = (run: Promise<unknown>) => run.then(() => null, (e) => errorCode(e) ?? String(e));
let made = 0;
const publish = async (author: string, code = encode(`slot 0 ${++made}\n`), gallery: (string | null)[] = []) =>
  (await d.ask<{ id: string }>(signedIn(author),
    "insert into public.outfits (author_id, title, code, gallery) values ($1, 'A look', $2, $3) returning id", [author, code, gallery]))[0].id;
const hide = (author: string, look: string) =>
  d.ask(signedIn(author), "update public.outfits set is_private = true where id = $1", [look]);
/** Without reading the row back, which would hide a missing rule behind the reading one. */
const comment = (who: string, look: string) =>
  d.ask(signedIn(who), "insert into public.outfit_comments (outfit_id, author_id, body) values ($1, $2, 'Nice')", [look, who]);
const reads = async (who: string, look: string) =>
  (await d.ask(signedIn(who), "select id from public.outfits where id = $1", [look])).length === 1;
const report = (who: string, look: string) => d.rpc<boolean>(signedIn(who), "report_outfit($1, 'spam')", [look]);

describe("a private look", () => {
  it("takes no comment from anyone who cannot see it, and still takes its author's", async () => {
    const look = await publish(ANN);
    await hide(ANN, look);
    expect(await refusal(comment(BOB, look))).toBe("42501");
    expect(await refusal(comment(MOD, look))).toBe("42501");
    expect(await refusal(comment(ANN, look))).toBeNull();
  });

  it("cannot be reported by its id, so a report never opens it to a moderator", async () => {
    const look = await publish(ANN);
    await hide(ANN, look);
    expect(await report(BOB, look)).toBe(false);
    expect(await reads(MOD, look)).toBe(false);
  });

  it("has comments nobody else can report", async () => {
    const look = await publish(ANN);
    await comment(BOB, look);
    const [{ id }] = await d.rows<{ id: string }>("select id from public.outfit_comments");
    await hide(ANN, look);
    expect(await d.rpc(signedIn(DAN), "report_comment($1, 'spam')", [id])).toBe(false);
    expect(await reads(MOD, look)).toBe(false);
    expect(await d.rpc(signedIn(ANN), "report_comment($1, 'spam')", [id])).toBe(true);
  });

  it("is a moderator's to read only until its reports are dealt with", async () => {
    const look = await publish(ANN);
    await report(BOB, look);
    await hide(ANN, look);
    expect(await reads(MOD, look)).toBe(true);
    await d.rpc(signedIn(MOD), "dismiss_reports($1)", [look]);
    expect(await reads(MOD, look)).toBe(false);
  });

  it("keeps its vote count from someone who voted before it was hidden", async () => {
    const look = await publish(ANN);
    await d.rpc(signedIn(BOB), "set_outfit_vote($1, true)", [look]);
    await d.rpc(signedIn(DAN), "set_outfit_vote($1, true)", [look]);
    await hide(ANN, look);
    expect(await d.rpc(signedIn(BOB), "set_outfit_vote($1, false)", [look])).toBe(0);
    expect(await d.rows("select upvotes from public.outfits")).toEqual([{ upvotes: 1 }]);
  });
});

describe("a look's upvotes", () => {
  it("are the votes it has, whatever is voted, taken back or deleted, accounts included", async () => {
    const people = [ANN, BOB, MOD, DAN];
    const step = fc.record({
      do: fc.constantFrom("vote", "vote", "vote", "unvote", "leave", "remove"), who: fc.nat({ max: 3 }), look: fc.nat({ max: 3 }), discord: fc.boolean(),
    });
    await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 25 }), async (steps) => {
      await d.empty();
      const looks: string[] = [];
      for (const [i, id] of people.entries()) {
        await d.signUp(id, `10000000000000000${i}`, `Player ${i}`);
        looks.push(await publish(id));
      }
      const here = new Set(people);
      for (const s of steps) {
        const who = people[s.who];
        if (s.do === "leave") {
          await d.rows("delete from auth.users where id = $1", [who]);
          here.delete(who);
        } else if (s.do === "remove") await d.rows("delete from public.outfits where id = $1", [looks[s.look]]);
        else if (here.has(who)) {
          const total = s.discord
            ? await d.rpc(SERVER, "discord_set_outfit_vote($1, $2, $3)", [`10000000000000000${s.who}`, looks[s.look], s.do === "vote"])
            : await d.rpc(signedIn(who), "set_outfit_vote($1, $2)", [looks[s.look], s.do === "vote"]);
          const [{ votes }] = await d.rows<{ votes: number }>("select count(*)::int as votes from public.outfit_votes where outfit_id = $1", [looks[s.look]]);
          expect(total).toBe(votes);
        }
        expect(await d.rows(`select o.id from public.outfits o
          where o.upvotes <> (select count(*) from public.outfit_votes v where v.outfit_id = o.id)
            or o.trending_score <> private.trending(o.upvotes, o.created_at)`)).toEqual([]);
      }
    }), { numRuns: 40 });
  }, 60_000);
});

describe("a published code", () => {
  const body = fc.array(fc.constantFrom("slot 1 78\n", "mount 9\n", "slot 1 500\n", "# a\n", "x\n"), { minLength: 1, maxLength: 4 }).map((l) => l.join(""));
  /** The same code as people paste it: any case of tag, wrapped, unpadded, or with more after it. */
  const spelled = body.chain((text) => {
    const code = encode(text);
    return fc.constantFrom(
      code, code.replace("ECA1:", "eca1:"), code.replace(/=+$/, ""), `${code}~P1:AAAA`, `${code}\n`, code.replace(/.{9}/g, "$&\n"),
      `${code.replace(/=+$/, "")}=${encode("mount 7\n").slice(5)}`, code.replace("ECA1:", "ECA1: "),
    );
  });

  it("is kept the one way the site writes it, and filed as the site reads it", async () => {
    await fc.assert(fc.asyncProperty(spelled, async (code) => {
      await d.rows("delete from public.outfits");
      await d.rows("delete from private.recent_posts");
      await publish(ANN, code);
      const [row] = await d.rows<{ code: string; items: number[]; categories: string[] }>("select code, items, categories from public.outfits");
      expect(row.code).toBe(plainCode(code));
      expect(row.categories).toEqual(codeCategories(code));
      const read = decodeOutfit(code);
      expect(row.items).toEqual(read.ok ? Object.values(read.outfit.slots).filter(Boolean) : []);
    }), { numRuns: 100 });
  }, 60_000);

  it("cannot join the Gallery twice in two spellings, published or brought in from Discord", async () => {
    const code = encode("slot 1 500\n");
    expect(code).toMatch(/=$/);
    const look = await publish(ANN, code);
    expect(await refusal(publish(BOB, code.replace(/=+$/, "")))).toBe("EC003");
    expect(await d.rpc(SERVER, "import_discord_look($1, '100000000000000009', '140000000000000001', 'Late', 'A look', $2, null, '{}', null, '{}', now())",
      [uuid(9), code.replace(/=+$/, "")])).toBe(look);
  });

  it("is refused when it is not base64", async () => {
    for (const bad of ["ECA1:c2xvdCAx-A==", "ECA1:c2xv_CAx", "ECA1:", "ECA1:A", "not a code"]) {
      expect([bad, await refusal(publish(ANN, bad))]).toEqual([bad, "23514"]);
    }
  });

  it("is filed under what each slot wears last, and nothing a later line took off", async () => {
    const line = fc.tuple(fc.nat({ max: 20 }), fc.oneof(fc.nat({ max: 5 }).map(String), fc.constantFrom("5x", "007", "1234567890", "99999999999999999999")));
    await fc.assert(fc.asyncProperty(fc.array(line, { maxLength: 8 }), async (lines) => {
      const worn = new Map<number, number>();
      for (const [slot, item] of lines) if (slot < 19 && /^\d+$/.test(item) && Number.isSafeInteger(Number(item))) worn.set(slot, Number(item));
      const items = [...new Set(worn.values())].filter((i) => i > 0 && i <= 2147483647).sort((a, b) => a - b);
      const [row] = await d.rows<{ items: number[] }>("select private.code_items($1) as items", [encode(lines.map(([s, i]) => `slot ${s} ${i}\n`).join(""))]);
      expect([...row.items].sort((a, b) => a - b)).toEqual(items);
    }), { numRuns: 300 });
  });
});

describe("a gallery", () => {
  const picture = (folder: string, n: number) => `${folder}/${uuid(n)}.avif`;

  it("takes the author's own files, one path to an entry, and nothing else", async () => {
    await publish(ANN, undefined, []);
    await publish(ANN, undefined, [picture(ANN, 1), picture(ANN, 2)]);
    for (const bad of [
      [null], [picture(ANN, 1), null], [""], [picture(ANN, 1), ""], [`${picture(ANN, 1)}\n${picture(ANN, 2)}`],
      [`${picture(ANN, 1)}\n`], [picture(BOB, 1)],
    ]) expect([bad, await refusal(publish(ANN, undefined, bad))]).toEqual([bad, "23514"]);
  });

  it("never holds a picture another of the author's looks shows, which deleting that look would delete", async () => {
    const shared = picture(ANN, 5);
    await publish(ANN, undefined, [shared]);
    expect(await refusal(publish(ANN, undefined, [picture(ANN, 6), shared]))).toBe("23514");
    const other = await publish(ANN, undefined, [picture(ANN, 7)]);
    const show = (gallery: string[]) => d.ask(signedIn(ANN), "update public.outfits set gallery = $2 where id = $1", [other, gallery]);
    expect(await refusal(show([shared]))).toBe("23514");
    expect(await refusal(show([picture(ANN, 8), picture(ANN, 7)]))).toBeNull();
  });
});

describe("a public name", () => {
  it("shows every character it has, however it is set", async () => {
    const hidden = fc.constantFrom("\u200b", "\u200d", "\u00ad", "\u2060", "\ufeff", "\u202e", "\u3164", "\u00a0", "\ufe0f", "\u{e0041}");
    const rename = (name: string) => d.ask(signedIn(BOB), "update public.profiles set display_name = $2 where id = $1", [BOB, name]);
    await fc.assert(fc.asyncProperty(hidden, fc.nat({ max: 4 }), async (c, at) => {
      expect(await refusal(rename(`${"Alma".slice(0, at)}${c}${"Alma".slice(at)}`))).toBe("23514");
    }), { numRuns: 60 });
    for (const name of ["Alma", "Ünï çødé", "Клинок", "名字", "Mr. O'Neil-Smith", "नमस्ते"]) expect([name, await refusal(rename(name))]).toEqual([name, null]);
  });
});

describe("the Look of the Week role", () => {
  it("is owed back by everyone who held it and has not been confirmed without it, and never by its holder", async () => {
    const people = ["100000000000000001", "100000000000000002", "100000000000000003"];
    const step = fc.oneof(
      fc.record({ to: fc.constantFrom(...people, null) }),
      fc.record({ left: fc.constantFrom(...people) }),
    );
    await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 10 }), async (steps) => {
      await d.rows("delete from private.discord_role_holders");
      await d.rows("delete from private.discord_role_leaving");
      let holder: string | null = null;
      const owed = new Set<string>();
      for (const s of steps) {
        if ("left" in s) {
          await d.rpc(SERVER, "discord_role_left('look_of_the_week', $1)", [s.left]);
          owed.delete(s.left);
        } else {
          expect(await d.rpc(SERVER, "swap_discord_role_holder('look_of_the_week', $1)", [s.to])).toBe(holder);
          if (holder && holder !== s.to) owed.add(holder);
          if (s.to) owed.delete(s.to);
          holder = s.to;
        }
        const list = await d.ask<{ m: string }>(SERVER, "select m from public.discord_role_leaving('look_of_the_week') m");
        expect(list.map((r) => r.m)).toEqual([...owed].sort());
      }
    }), { numRuns: 60 });
  });
});

describe("what a visitor is told", () => {
  it("never includes that a look was reported and kept", async () => {
    for (const who of [VISITOR, signedIn(BOB)]) {
      expect(await refusal(d.ask(who, "select reports_cleared_at from public.outfits"))).toBe("42501");
      expect(await refusal(d.ask(who, "truncate public.outfit_votes"))).toBe("42501");
    }
  });
});
