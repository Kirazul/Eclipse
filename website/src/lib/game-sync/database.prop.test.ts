import { PGlite } from "@electric-sql/pglite";
import * as fc from "fast-check";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { formatSyncAnswer, parseSyncRequest, SYNC_HEADER, type SyncAnswer } from "./wire";

// Two games and the site edit one account's sets in any order, each game with its own copy
// and its own memory of what it last saw. The rules the game follows are the overlay's
// (SiteSyncCore.h: Plan, Absorb), written out here so whole histories can be played.
const migration = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

let db: PGlite;
let accounts = 0;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
    create table public.profiles (id uuid primary key);
  `);
  await db.exec(migration("20261101090000_game_sync.sql"));
  await db.exec(migration("20261108150000_game_set_send_wins.sql"));
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

class Game {
  local: { name: string; code: string }[] = [];
  tracked: { name: string; rev: number; code: string }[] = [];
  cursor = 0;
  constructor(readonly token: string) {}

  save(name: string, code: string) {
    this.local = [...this.local.filter((s) => !same(s.name, name)), { name, code }];
  }

  remove(name: string) {
    this.local = this.local.filter((s) => !same(s.name, name));
  }

  /** One round, through the wire's own text. Returns the codes this game sent as new or changed. */
  async sync(): Promise<string[]> {
    // Everything gone at once is a new install, not the player deleting it all.
    if (!this.local.length && this.tracked.length >= 2) [this.tracked, this.cursor] = [[], 0];
    const known = (name: string) => this.tracked.find((t) => same(t.name, name));
    const puts = this.local.filter((s) => known(s.name)?.code !== s.code);
    const dels = this.tracked.filter((t) => !this.local.some((s) => same(s.name, t.name)));
    const request = parseSyncRequest([
      SYNC_HEADER, `cursor ${this.cursor}`,
      ...puts.map((s) => `put ${known(s.name)?.rev ?? 0} ${b64(s.name)} - ${s.code}`),
      ...dels.map((t) => `del ${t.rev} ${b64(t.name)}`),
    ].join("\n"))!;
    expect(request.rejected).toEqual([]);

    await db.exec("update public.game_links set last_sync_at = null");
    const { rows } = await db.query<{ r: SyncAnswer }>("select public.game_sync($1, $2, '', $3::jsonb) as r", [this.token, request.cursor, JSON.stringify(request.changes)]);
    const [ok, ...lines] = formatSyncAnswer(rows[0].r).split("\n").map((l) => l.split(" "));
    const text = (field: string) => Buffer.from(field, "base64").toString("utf8");

    const forget = (name: string) => { this.tracked = this.tracked.filter((t) => !same(t.name, name)); };
    const remember = (name: string, rev: number, code: string) => { forget(name); this.tracked.push({ name, rev, code }); };
    const acks = lines.filter(([verb]) => verb === "ack").map(([, rev, name]) => ({ rev: Number(rev), name: text(name) }));
    for (const p of puts) remember(p.name, acks.find((a) => same(a.name, p.name))?.rev ?? known(p.name)?.rev ?? 0, p.code);
    for (const d of dels) if (acks.some((a) => same(a.name, d.name))) forget(d.name);
    for (const [verb, rev, name, , code] of lines) {
      if (verb === "del") { this.remove(text(name)); forget(text(name)); }
      if (verb === "set") { this.save(text(name), code); remember(text(name), Number(rev), code); }
    }
    this.cursor = Number(ok[1]);
    return puts.map((p) => p.code);
  }
}

const name = fc.constantFrom("Raid", "RAID", "Raid (2)", "Town");
const code = fc.constantFrom("AA", "BB", "CC", "DD", "EE").map((c) => `ECA1:${c}`);
const game = fc.nat({ max: 1 });
const step = fc.oneof(
  fc.record({ do: fc.constant("save" as const), game, name, code }),
  fc.record({ do: fc.constant("remove" as const), game, name }),
  fc.record({ do: fc.constant("sync" as const), game }),
  fc.record({ do: fc.constant("send" as const), name, code }),
);

describe("two games and the site, in any order", () => {
  it("end with the same sets everywhere, and no look anyone saved or sent lost on the way", { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 14 }), async (steps) => {
        const me = `00000000-0000-0000-0000-${String(++accounts).padStart(12, "0")}`;
        const games = ["a", "b"].map((g) => new Game(`${g}${accounts}`.padStart(64, "0")));
        await db.query("insert into public.profiles (id) values ($1)", [me]);
        for (const g of games) await db.query("insert into public.game_links (user_id, token_hash, label) values ($1, $2, '')", [me, g.token]);
        await db.query("select set_config('request.jwt.sub', $1, false)", [me]);
        const live = async () => (await db.query<{ name: string; code: string }>("select name, code from public.game_sets where user_id = $1 and code is not null order by lower(name)", [me])).rows;

        for (const s of steps) {
          if (s.do === "save") games[s.game].save(s.name, s.code);
          else if (s.do === "remove") games[s.game].remove(s.name);
          else if (s.do === "sync") {
            const sent = await games[s.game].sync();
            const held = (await live()).map((l) => l.code);
            // Both looks of a conflict are kept.
            for (const c of sent) expect(held).toContain(c);
          } else {
            await db.query("select public.game_set_send($1, $2)", [s.name, s.code]);
            // Sent to the game, it reaches the game, even one that has just deleted it.
            const [target] = games;
            await target.sync();
            expect(target.local.map((l) => l.code)).toContain(s.code);
          }
        }
        for (const g of [...games, ...games]) await g.sync();
        const sets = await live();
        // "RAID" and "Raid" are one name to the game, so either spelling is the same set.
        const sorted = (list: { name: string; code: string }[]) => list.map((s) => `${s.name.toLowerCase()} ${s.code}`).sort();
        for (const g of games) expect(sorted(g.local)).toEqual(sorted(sets));
      }),
      { numRuns: 120 },
    );
  });
});
