import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { type Database, SERVER, signedIn, startDatabase, VISITOR } from "@/test/database";

// An account's sets, as two linked games and the website change them at random, on a
// database with every migration. The games here keep the overlay's own bookkeeping
// (SiteSyncCore.h: Plan, Absorb), so what is checked is the conversation, not one answer.
const ME = "00000000-0000-0000-0000-000000000001";
const TOKENS = ["a".repeat(64), "b".repeat(64)];
const LONG = "A name as long as the site keeps one, which leaves no room for a number at all..";
const NAMES = ["One", "ONE", "Two", "One (2)", LONG, `${LONG.slice(0, 74)}other.`];
const CODES = ["ECA1:AAAA", "ECA1:BBBB", "ECA1:CCCC", "ECA1:DDDD"];

let d: Database;
beforeAll(async () => {
  d = await startDatabase();
});

interface Stored { id: string; name: string; icon: string; code: string | null; rev: number; gallery: string[] }
const stored = () => d.rows<Stored>("select id, name, icon, code, rev::int, gallery from public.game_sets order by rev");
const live = async () => (await stored()).filter((s) => s.code !== null);

async function link(token: string) {
  await d.rpc(signedIn(ME), "game_link_new($1)", ["c".repeat(64)]);
  expect(await d.rpc(VISITOR, "game_link_claim($1, $2, 'A game')", ["c".repeat(64), token])).toBe("linked");
}

async function start() {
  await d.empty();
  await d.signUp(ME, "100000000000000001", "Someone");
}

type Change = { name: string; base: number; icon?: string; code: string | null };
interface Answer {
  status: string; cursor: number; more: boolean; acks: { name: string; rev: number }[]; rejected: string[];
  sets: { name: string; icon: string; code: string | null; rev: number }[];
}

/** One call, spaced out from the last as the games space them. */
async function call(token: string, cursor: number, changes: Change[]) {
  await d.rows("update public.game_links set last_sync_at = null");
  return d.rpc<Answer>(VISITOR, "game_sync($1, $2, '', $3::jsonb)", [token, cursor, JSON.stringify(changes)]);
}

const key = (name: string) => name.toLowerCase();
const print = (s: { code: string | null; icon: string }) => `${s.code}|${s.icon}`;

class Game {
  cursor = 0;
  sets = new Map<string, { name: string; icon: string; code: string }>();
  /** The revision this game last saw of each set, and what it held then. */
  seen = new Map<string, { name: string; rev: number; held: string }>();
  constructor(readonly token: string) {}

  /** Syncs until the site has nothing more to say. True when anything passed either way. */
  async sync(): Promise<boolean> {
    // LooksLikeReinstall: everything gone at once is a new install, not a player deleting it.
    if (!this.sets.size && this.seen.size >= 2) {
      this.seen.clear();
      this.cursor = 0;
    }
    let news = false;
    for (let more = true; more;) {
      const changes: Change[] = [];
      for (const [k, s] of this.sets) {
        if (this.seen.get(k)?.held !== print(s)) changes.push({ ...s, base: this.seen.get(k)?.rev ?? 0 });
      }
      for (const [k, t] of this.seen) if (!this.sets.has(k)) changes.push({ name: t.name, base: t.rev, code: null });

      const before = await stored();
      const a = await call(this.token, this.cursor, changes);
      const after = await stored();
      expect(a.status).toBe("ok");
      nothingLost(before, after, changes);

      for (const c of changes) {
        const ack = a.acks.find((x) => key(x.name) === key(c.name));
        if (c.code === null) {
          if (ack) this.seen.delete(key(c.name));
        } else {
          this.seen.set(key(c.name), { name: c.name, rev: ack?.rev ?? this.seen.get(key(c.name))?.rev ?? 0, held: print({ code: c.code, icon: c.icon! }) });
        }
      }
      for (const s of a.sets) {
        if (s.code === null) {
          this.seen.delete(key(s.name));
          this.sets.delete(key(s.name));
        } else {
          this.seen.set(key(s.name), { name: s.name, rev: s.rev, held: print(s) });
          this.sets.set(key(s.name), { name: s.name, icon: s.icon, code: s.code });
        }
      }
      this.cursor = a.cursor;
      news ||= changes.length > 0 || a.sets.length > 0;
      more = a.more;
    }
    return news;
  }
}

/** A saved look leaves the account only by the hand of a game that had seen it as it was. */
function nothingLost(before: Stored[], after: Stored[], changes: Change[]) {
  for (const s of before) {
    if (s.code === null || after.some((x) => x.code === s.code)) continue;
    expect(changes).toContainEqual(expect.objectContaining({ base: s.rev, name: expect.toSatisfy((n: string) => key(n) === key(s.name)) }));
  }
}

const name = fc.constantFrom(...NAMES);
const code = fc.constantFrom(...CODES);
const game = fc.constantFrom(0, 1);
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant("save" as const), game, name, code, icon: fc.constantFrom("", "axe") }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("delete" as const), game, at: fc.nat({ max: 5 }) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant("sync" as const), game }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("send" as const), name, code }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("remove" as const), at: fc.nat({ max: 5 }) }) },
);

describe("a player's sets, changed in two games and on the site", () => {
  it("are never lost to a change made without seeing them, and end up the same everywhere", async () => {
    await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 40, size: "max" }), async (steps) => {
      await start();
      const games = TOKENS.map((t) => new Game(t));
      for (const g of games) await link(g.token);
      let head = 0;
      for (const s of steps) {
        if (s.do === "save") games[s.game].sets.set(key(s.name), { name: s.name, icon: s.icon, code: s.code });
        else if (s.do === "delete") games[s.game].sets.delete([...games[s.game].sets.keys()][s.at] ?? "");
        else if (s.do === "sync") await games[s.game].sync();
        else if (s.do === "send") {
          const sent = await d.rpc<{ name: string }>(signedIn(ME), "game_set_send($1, $2)", [s.name, s.code]);
          // Whatever the games still had to say about that set, the look just sent stays, and reaches them.
          for (const g of games) await g.sync();
          expect(await live()).toContainEqual(expect.objectContaining({ code: s.code }));
          for (const g of games) expect([...g.sets.values()].map((x) => x.code), sent.name).toContain(s.code);
        } else {
          const before = await stored();
          const target = before.filter((x) => x.code !== null)[s.at];
          if (target) await d.rpc(signedIn(ME), "game_set_remove($1)", [target.id]);
          expect(await live()).toHaveLength(before.filter((x) => x.code !== null).length - (target ? 1 : 0));
        }
        // The cursor pages by revision, so two sets sharing one could hide one of them.
        const revs = (await stored()).map((x) => x.rev);
        expect(new Set(revs).size).toBe(revs.length);
        const [{ rev }] = await d.rows<{ rev: number }>("select coalesce(max(rev), 0)::int as rev from public.game_sync_heads");
        expect(rev).toBeGreaterThanOrEqual(Math.max(head, ...revs));
        head = rev;
      }
      let rounds = 0;
      for (let news = true; news; rounds++) {
        expect(rounds, "the games never settle").toBeLessThan(6);
        news = false;
        for (const g of games) if (await g.sync()) news = true;
      }
      const site = (await live()).map((s) => `${key(s.name)} ${print(s)}`).sort();
      for (const g of games) expect([...g.sets.values()].map((s) => `${key(s.name)} ${print(s)}`).sort()).toEqual(site);
    }), { numRuns: 60 });
  }, 120_000);

  it("stop at three hundred, whichever way they arrive", async () => {
    const add = fc.record({ how: fc.constantFrom("sync" as const, "send" as const, "remove" as const), many: fc.integer({ min: 1, max: 4 }) });
    await fc.assert(fc.asyncProperty(fc.integer({ min: 296, max: 300 }), fc.array(add, { minLength: 1, maxLength: 8, size: "max" }), async (held, adds) => {
      await start();
      await link(TOKENS[0]);
      await d.rows("insert into public.game_sets (user_id, name, code, rev) select $1, 'Set ' || n, 'ECA1:' || lpad(n::text, 4, 'A'), n from generate_series(1, $2::int) n", [ME, held]);
      await d.rows("insert into public.game_sync_heads (user_id, rev) values ($1, $2)", [ME, held]);
      let count = held;
      let fresh = 0;
      for (const { how, many } of adds) {
        if (how === "remove") {
          for (const s of (await live()).slice(0, many)) await d.rpc(signedIn(ME), "game_set_remove($1)", [s.id]);
          count -= many;
        } else if (how === "send") {
          const answer = await d.rpc(signedIn(ME), "game_set_send('Sent', $1)", [`ECA1:S${(fresh++).toString().padStart(3, "0")}`]);
          expect(answer === null).toBe(count >= 300);
          if (answer !== null) count += 1;
        } else {
          const changes = Array.from({ length: many }, () => ({ name: `New ${fresh}`, base: 0, code: `ECA1:N${(fresh++).toString().padStart(3, "0")}` }));
          const a = await call(TOKENS[0], held, changes);
          const taken = Math.min(many, 300 - count);
          expect(a.rejected).toEqual(changes.slice(taken).map((c) => c.name));
          count += taken;
        }
        expect(await live()).toHaveLength(count);
        expect(count).toBeLessThanOrEqual(300);
      }
    }), { numRuns: 20 });
  }, 120_000);
});

// --- pictures -----------------------------------------------------------------------------

const files = (path: string) => [path, path.replace(".avif", "-thumb.avif"), path.replace(".avif", "-small.avif")];
const at = fc.nat({ max: 4 });
const shot = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant("save" as const), name: fc.constantFrom("One", "Two", "Three"), code }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant("shoot" as const), at, stores: fc.constantFrom(true, true, true, false) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant("attach" as const), at }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("tickets run out" as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("give" as const), at }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("drop" as const), at }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remove" as const), at }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("publish" as const), at }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("delete look" as const), at }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("clear" as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("sweep" as const) }) },
);

describe("the pictures of a player's sets", () => {
  it("are never cleared away while a set or a look shows them, never lost track of, and never use up the room for publishing", async () => {
    await fc.assert(fc.asyncProperty(fc.array(shot, { minLength: 1, maxLength: 45, size: "max" }), async (steps) => {
      await start();
      await link(TOKENS[0]);
      const me = signedIn(ME);
      const store = (who: typeof me, path: string) =>
        d.ask(who, "insert into storage.objects (bucket_id, name) select 'showcase', unnest($1::text[])", [files(path)]);
      const discard = (who: typeof me, paths: string[]) =>
        d.ask(who, "delete from storage.objects where bucket_id = 'showcase' and name = any($1)", [paths.flatMap(files)]);
      const everStored = new Set<string>();
      const tickets: string[] = [];
      const looks: { id: string; gallery: string[] }[] = [];

      for (const s of steps) {
        const sets = await live();
        const set = "at" in s && sets.length ? sets[s.at % sets.length] : undefined;
        switch (s.do) {
          case "save": {
            const old = (await stored()).find((x) => x.name === s.name);
            await call(TOKENS[0], 0, [{ name: s.name, code: s.code, base: old?.rev ?? 0 }]);
            break;
          }
          case "shoot": {
            if (!set) break;
            await d.rows("update public.game_links set last_shot_at = null");
            const begun = await d.rpc<{ status: string; path?: string }>(VISITOR, "game_shot_begin($1, $2, 'avif')", [TOKENS[0], set.name]);
            if (begun.status === "set-full") break;
            expect(begun.status).toBe("ok");
            tickets.push(begun.path!);
            if (s.stores) {
              await store(VISITOR, begun.path!);
              everStored.add(begun.path!);
            }
            break;
          }
          case "attach":
            if (tickets.length) await d.rpc(VISITOR, "game_shot_attach($1, $2)", [TOKENS[0], tickets.splice(s.at % tickets.length, 1)[0]]);
            break;
          case "tickets run out":
            await d.rows("update private.game_shot_tickets set expires_at = now() - interval '1 second'");
            break;
          case "give": {
            if (!set) break;
            // The site keeps a pasted code's picture: stored, then put on the set.
            const path = `${ME}/${crypto.randomUUID()}.avif`;
            await store(me, path);
            everStored.add(path);
            expect(await d.rpc(me, "game_set_picture($1, $2)", [set.id, path])).toBe(true);
            break;
          }
          case "drop":
            if (set?.gallery[0]) await d.rpc(me, "game_set_drop_shot($1, $2)", [set.id, set.gallery[0]]);
            break;
          case "remove":
            if (set) await d.rpc(me, "game_set_remove($1)", [set.id]);
            break;
          case "publish": {
            if (!set?.gallery.length) break;
            const [look] = await d.ask<{ id: string; gallery: string[] }>(me,
              `insert into public.outfits (author_id, title, code, gallery) select $1, 'A look', $2, $3
               where not exists (select 1 from public.outfits where code = $2) returning id, gallery`, [ME, set.code, set.gallery]);
            if (look) looks.push(look);
            break;
          }
          case "delete look": {
            const [gone] = looks.splice(s.at, 1);
            if (!gone) break;
            await d.ask(me, "delete from public.outfits where id = $1", [gone.id]);
            await discard(me, gone.gallery);
            break;
          }
          case "clear": {
            const paths = await d.rpc<string[]>(me, "game_shot_orphans()");
            await discard(me, paths);
            await d.rpc(me, "game_shot_forget($1)", [paths]);
            break;
          }
          case "sweep": {
            const paths = await d.rpc<string[]>(SERVER, "game_shot_sweep()");
            await discard(SERVER, paths);
            await d.rpc(SERVER, "game_shot_swept($1)", [paths]);
          }
        }

        const held = new Set((await d.rows<{ name: string }>("select name from storage.objects")).map((o) => o.name));
        const onSets = (await stored()).flatMap((x) => x.gallery);
        const onLooks = (await d.rows<{ gallery: string[] }>("select gallery from public.outfits")).flatMap((l) => l.gallery);
        const shown = [...onSets, ...onLooks];
        expect(new Set(shown).size, "one place shows each picture").toBe(shown.length);
        for (const x of await stored()) expect(x.gallery.length).toBeLessThanOrEqual(x.code === null ? 0 : 1);
        for (const p of shown) if (everStored.has(p)) expect(files(p).filter((f) => !held.has(f)), "a shown picture's files").toEqual([]);

        const waiting = (await d.rows<{ path: string }>("select path from private.game_shot_tickets union select path from private.game_shot_orphans")).map((r) => r.path);
        const known = new Set([...shown, ...waiting].flatMap(files));
        expect([...held].filter((f) => !known.has(f)), "files nothing would ever remove").toEqual([]);

        const [{ n }] = await d.ask<{ n: number }>(me, "select private.screenshots_stored()::int as n");
        expect(n, "what counts against publishing").toBe(onLooks.flatMap(files).filter((f) => held.has(f)).length);
      }
    }), { numRuns: 30 });
  }, 120_000);
});
