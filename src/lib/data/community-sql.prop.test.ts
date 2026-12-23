import * as fc from "fast-check";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { codeCategories } from "@/lib/codec/categories";
import { type Caller, type Database, errorCode, SERVER, signedIn, startDatabase, VISITOR } from "@/test/database";

// The Gallery's rules, run against a model. Several people and the Discord bot act at random
// on one database that has every migration, and after each step the database has to hold
// exactly what a few lines of TypeScript say it should: whose looks they are, what each
// person can read, and every count equal to the rows it counts.
//
// Left out: deleting an account, and requests the site itself never makes.
const uuid = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const PEOPLE = [1, 2, 3, 4].map((n) => ({ id: uuid(n), discord: `10000000000000000${n}` }));
const MOD = 2;
/** Has posted in the Discord showcase, and has no account until they sign in. */
const LATE = 3;
const CODES = ["slot 0 11\n", "slot 4 12\nmount 7\n", "display 9 0\n", "rlook vulpera f 1 2 3\n", ...[1, 2, 3, 4].map((n) => `slot 5 ${n}\n`)]
  .map((t) => `ECA1:${Buffer.from(t).toString("base64")}`);
/** The one with a race and a body, which the Gallery's filters then offer. */
const FOX = CODES[3];
const HOUR = 60;
const WEEK = 7 * 24 * 60;

let d: Database;
beforeAll(async () => {
  d = await startDatabase();
});
beforeEach(() => d.empty());

/** Moves everything recorded back in time, as minutes passing would. */
const elapse = (minutes: number) => d.db.exec(`
  update public.outfits set created_at = created_at - interval '${minutes} minutes',
    reports_cleared_at = reports_cleared_at - interval '${minutes} minutes';
  update public.outfit_votes set created_at = created_at - interval '${minutes} minutes';
  update public.outfit_reports set created_at = created_at - interval '${minutes} minutes';
  update public.outfit_comments set created_at = created_at - interval '${minutes} minutes',
    reports_cleared_at = reports_cleared_at - interval '${minutes} minutes';
  update public.outfit_comment_reports set created_at = created_at - interval '${minutes} minutes';
  update private.recent_posts set made_at = made_at - interval '${minutes} minutes';
`);

/** The error code a request is refused with, or what it answered. */
const outcome = async <T>(run: Promise<T>): Promise<{ value?: T; refused?: string }> =>
  run.then((value) => ({ value }), (e) => ({ refused: errorCode(e) ?? String(e) }));

async function start() {
  await d.empty();
  for (const [i, p] of PEOPLE.entries()) if (i !== LATE) await d.signUp(p.id, p.discord, `Player ${i}`);
  await d.rows("insert into public.moderators (user_id) values ($1)", [PEOPLE[MOD].id]);
}

// --- the model ----------------------------------------------------------------------------

interface Look {
  id: string;
  author: number | null;
  /** Who posted it in the showcase, with the message, for a look the bot added. */
  shared: { by: number; message: string } | null;
  code: string;
  hidden: boolean;
  born: number;
  votes: Map<number, number>;
  copies: Set<string>;
  bookmarks: Set<number>;
  reports: Map<number, number>;
  cleared: number;
}
interface Comment { id: string; look: Look; author: number; reports: Set<number> }

class Model {
  now = 0;
  accounts = new Set(PEOPLE.keys().filter((i) => i !== LATE));
  /** Every look and comment there ever was, so steps also reach for ones that are gone. */
  everLooks: Look[] = [];
  everComments: Comment[] = [];
  looks = new Set<Look>();
  comments = new Set<Comment>();
  ledger: { by: number; kind: "look" | "comment"; at: number }[] = [];

  made(by: number, kind: "look" | "comment", within: number) {
    return this.ledger.filter((p) => p.by === by && p.kind === kind && p.at > this.now - within).length;
  }
  sameCode(code: string, but?: Look) {
    return [...this.looks].filter((l) => l !== but && !l.hidden && l.code === code);
  }
  on(look: Look) {
    return [...this.comments].filter((c) => c.look === look);
  }
  sees(viewer: number | null, look: Look) {
    if (!this.looks.has(look)) return false;
    if (!look.hidden || (viewer !== null && look.author === viewer)) return true;
    return viewer === MOD && ([...look.reports.values()].some((at) => at > look.cleared) || this.on(look).some((c) => c.reports.size > 0));
  }
  add(look: Look) {
    this.looks.add(look);
    this.everLooks.push(look);
    if (look.author !== null) this.ledger.push({ by: look.author, kind: "look", at: this.now });
  }
  drop(look: Look) {
    for (const c of this.on(look)) this.comments.delete(c);
    this.looks.delete(look);
  }
}

// --- the steps ----------------------------------------------------------------------------

/** Someone in particular, or whoever made the look the step is about: most rules turn on that. */
const who = fc.constantFrom<number | "its author">(0, 1, MOD, LATE, "its author", "its author", "its author");
const someone = fc.constantFrom(0, 0, 1, 1, MOD, LATE);
const which = fc.nat({ max: 7 });
const code = fc.constantFrom(...CODES);
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant("publish" as const), who: someone, code }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("import" as const), who: fc.constantFrom(0, 1, LATE, LATE), code, message: fc.nat({ max: 5 }) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("hide" as const), who, which, hidden: fc.boolean() }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant("vote" as const), who, which, up: fc.boolean(), fromDiscord: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("copy" as const), which, visitor: fc.constantFrom("a", "b") }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("comment" as const), who, which }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("uncomment" as const), who, which }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("report" as const), who, which }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("report comment" as const), who, which }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("dismiss" as const), who, which, fromDiscord: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("bookmark" as const), who, which, on: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("delete" as const), who, which, fromDiscord: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("sign in" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("wait" as const), minutes: fc.constantFrom(4, 7, 61, 4000) }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

/** Turns of events that single random steps seldom line up: something reported, then hidden, or shared by someone with no account. */
const story = fc.tuple(which, fc.constantFrom(0, 1, MOD), fc.nat({ max: 5 }), code).chain(([n, someone, message, code]) => fc.constantFrom<Step[]>(
  [{ do: "report", who: someone, which: n }, { do: "hide", who: "its author", which: n, hidden: true }],
  [{ do: "comment", who: someone, which: n }, { do: "hide", who: "its author", which: n, hidden: true }],
  [{ do: "report comment", who: someone, which: n }, { do: "hide", who: "its author", which: n, hidden: true }],
  [{ do: "import", who: LATE, code, message }, { do: "report", who: someone, which: 0 }, { do: "report", who: someone, which: n }],
));
const days = fc.array(fc.oneof({ weight: 6, arbitrary: step.map((s): Step[] => [s]) }, { weight: 1, arbitrary: story }), {
  minLength: 1, maxLength: 45, size: "max",
}).map((list) => list.flat());

/** Takes one step in the database and in the model, and holds the answer to the model's. */
async function take(m: Model, step: Step): Promise<void> {
  const look = "which" in step ? m.everLooks[step.which % Math.max(m.everLooks.length, 1)] : undefined;
  const said = "which" in step ? m.everComments[step.which % Math.max(m.everComments.length, 1)] : undefined;
  const author = step.do === "uncomment" || step.do === "report comment" ? said?.look.author : look?.author;
  const s = "who" in step ? { ...step, who: step.who === "its author" ? author ?? 0 : step.who } : step;

  if (s.do === "wait") {
    await elapse(s.minutes);
    m.now += s.minutes;
    return;
  }
  if (s.do === "sign in") {
    if (m.accounts.has(LATE)) return;
    await d.signUp(PEOPLE[LATE].id, PEOPLE[LATE].discord, "Late");
    m.accounts.add(LATE);
    // The showcase looks they posted become theirs. They were not published now, so they
    // do not count against the hourly limit.
    for (const l of m.looks) if (l.author === null && l.shared?.by === LATE) l.author = LATE;
    return;
  }
  if (s.do === "import") {
    const id = crypto.randomUUID();
    const message = `14000000000000000${s.message}0`;
    const got = await outcome(d.rpc<string>(SERVER,
      "import_discord_look($1, $2, $3, 'On Discord', 'A shared look', $4, null, '{}', null, '{}', now())",
      [id, PEOPLE[s.who].discord, message, s.code]));
    const there = [...m.looks].find((l) => l.shared?.message === message) ?? m.sameCode(s.code)[0];
    if (there) return void expect(got).toEqual({ value: there.id });
    const owner = m.accounts.has(s.who) ? s.who : null;
    if (owner !== null && m.made(owner, "look", HOUR) >= 20) return void expect(got).toEqual({ refused: "EC001" });
    expect(got).toEqual({ value: id });
    return m.add({
      id, author: owner, shared: { by: s.who, message }, code: s.code, hidden: false, born: m.now, votes: new Map(),
      copies: new Set(), bookmarks: new Set(), reports: new Map(), cleared: -1,
    });
  }

  if (s.do === "copy") {
    if (!look) return;
    await d.rpc(SERVER, "record_copy($1, $2)", [look.id, s.visitor]);
    if (m.looks.has(look) && !look.hidden) look.copies.add(s.visitor);
    return;
  }

  // From here on, someone acts from their own account.
  const { id: me, discord } = PEOPLE[s.who];
  if (!m.accounts.has(s.who)) return;
  const caller = signedIn(me);

  if (s.do === "publish") {
    const got = await outcome(d.ask<{ id: string }>(caller,
      "insert into public.outfits (author_id, title, code) values ($1, 'A look', $2) returning id", [me, s.code]));
    if (m.made(s.who, "look", HOUR) >= 20) return void expect(got).toEqual({ refused: "EC001" });
    if (m.sameCode(s.code).length) return void expect(got).toEqual({ refused: "EC003" });
    expect(got).toEqual({ value: [{ id: expect.any(String) }] });
    return m.add({
      id: got.value![0].id, author: s.who, shared: null, code: s.code, hidden: false, born: m.now, votes: new Map(),
      copies: new Set(), bookmarks: new Set(), reports: new Map(), cleared: -1,
    });
  }

  if (s.do === "uncomment" || s.do === "report comment") {
    if (!said || !m.sees(s.who, said.look)) return;
    const there = m.comments.has(said);
    if (s.do === "uncomment") {
      const gone = await d.ask(caller, "delete from public.outfit_comments where id = $1 returning id", [said.id]);
      const may = there && (said.author === s.who || said.look.author === s.who || s.who === MOD);
      expect(gone).toHaveLength(may ? 1 : 0);
      if (may) m.comments.delete(said);
    } else {
      const first = await d.rpc<boolean>(caller, "report_comment($1, 'spam')", [said.id]);
      expect(first).toBe(there && said.author !== s.who && (!said.look.hidden || said.look.author === s.who) && !said.reports.has(s.who));
      if (first) said.reports.add(s.who);
    }
    return;
  }

  if (!look) return;
  const there = m.looks.has(look);
  const seen = m.sees(s.who, look);
  switch (s.do) {
    case "hide": {
      const got = await outcome(d.ask(caller, "update public.outfits set is_private = $2 where id = $1 returning id", [look.id, s.hidden]));
      if (!there || look.author !== s.who) return void expect(got).toEqual({ value: [] });
      if (!s.hidden && look.hidden && m.sameCode(look.code, look).length) return void expect(got).toEqual({ refused: "EC003" });
      expect(got).toEqual({ value: [{ id: look.id }] });
      look.hidden = s.hidden;
      return;
    }
    case "vote": {
      const total = s.fromDiscord
        ? await d.rpc<number>(SERVER, "discord_set_outfit_vote($1, $2, $3)", [discord, look.id, s.up])
        : await d.rpc<number>(caller, "set_outfit_vote($1, $2)", [look.id, s.up]);
      if (there && !s.up) look.votes.delete(s.who);
      // A vote is for a look its voter can read as anyone does: a report opens it to nobody's vote.
      if (there && s.up && (!look.hidden || look.author === s.who) && !look.votes.has(s.who)) look.votes.set(s.who, m.now);
      expect(total).toBe(there && (!look.hidden || look.author === s.who) ? look.votes.size : 0);
      return;
    }
    case "comment": {
      // Without reading the row back, as only a request from outside the site would: the rule on writing is what refuses.
      const got = await outcome(d.ask<{ id: string }>(caller,
        "insert into public.outfit_comments (outfit_id, author_id, body) values ($1, $2, 'Nice')", [look.id, me]));
      if (m.made(s.who, "comment", 10) >= 10) return void expect(got).toEqual({ refused: "EC002" });
      if (!seen) return void expect(got.refused).toMatch(/^(42501|23503)$/);
      expect(got.refused).toBeUndefined();
      const [{ id }] = await d.rows<{ id: string }>("select id from public.outfit_comments where not (id = any($1::uuid[]))", [m.everComments.map((c) => c.id)]);
      const comment = { id, look, author: s.who, reports: new Set<number>() };
      m.comments.add(comment);
      m.everComments.push(comment);
      m.ledger.push({ by: s.who, kind: "comment", at: m.now });
      return;
    }
    case "report": {
      const first = await d.rpc<boolean>(caller, "report_outfit($1, 'spam')", [look.id]);
      expect(first).toBe(there && !look.hidden && look.author !== s.who && !look.reports.has(s.who));
      if (first) look.reports.set(s.who, m.now);
      return;
    }
    case "dismiss": {
      // A minute either side, so what came first is never down to the clock's last digit.
      await elapse(1);
      m.now += 1;
      const got = await outcome(s.fromDiscord
        ? d.rpc<unknown>(SERVER, "discord_keep_reported($1, 'look', $2)", [discord, look.id])
        : d.rpc<unknown>(caller, "dismiss_reports($1)", [look.id]));
      if (s.who !== MOD) expect(got).toEqual({ refused: "42501" });
      else {
        expect(got.refused).toBeUndefined();
        if (there) look.cleared = m.now;
      }
      await elapse(1);
      m.now += 1;
      return;
    }
    case "bookmark": {
      if (there && !seen) return;
      const got = await outcome(s.on
        ? d.ask(caller, "insert into public.outfit_bookmarks (user_id, outfit_id) values ($1, $2) on conflict do nothing", [me, look.id])
        : d.ask(caller, "delete from public.outfit_bookmarks where outfit_id = $1", [look.id]));
      if (s.on && !there) return void expect(got).toEqual({ refused: "23503" });
      expect(got.refused).toBeUndefined();
      if (s.on) look.bookmarks.add(s.who);
      else look.bookmarks.delete(s.who);
      return;
    }
    case "delete": {
      if (s.fromDiscord) {
        const got = await outcome(d.rpc(SERVER, "discord_delete_reported($1, 'look', $2)", [discord, look.id]));
        if (s.who !== MOD) return void expect(got).toEqual({ refused: "42501" });
        expect(got).toEqual({ value: there ? [] : null });
        return m.drop(look);
      }
      const gone = await d.ask(caller, "delete from public.outfits where id = $1 returning id", [look.id]);
      const may = seen && (look.author === s.who || s.who === MOD);
      expect(gone).toHaveLength(may ? 1 : 0);
      if (may) m.drop(look);
    }
  }
}

// --- what has to hold after every step ----------------------------------------------------

const sorted = <T>(list: Iterable<T>) => [...list].sort();

async function holds(m: Model) {
  const stored = await d.rows<Record<string, unknown>>(`
    select o.id, o.author_id, o.code, o.is_private, o.upvotes, o.copies,
      (select count(*)::int from public.outfit_votes v where v.outfit_id = o.id) as votes_cast,
      (select count(*)::int from private.outfit_copies c where c.outfit_id = o.id) as copies_made,
      array(select b.user_id::text from public.outfit_bookmarks b where b.outfit_id = o.id order by 1) as saved_by,
      o.trending_score = private.trending(o.upvotes, o.created_at) as ranked,
      o.items = private.code_items(o.code) and o.categories = private.code_categories(o.code)
        and o.tags = private.code_tags(o.code) and o.sex is not distinct from (private.code_body(o.code))[2] as filed
    from public.outfits o order by o.id`);
  expect(stored).toEqual(sorted([...m.looks].map((l) => l.id)).map((id) => {
    const l = [...m.looks].find((x) => x.id === id)!;
    return {
      id, author_id: l.author === null ? null : PEOPLE[l.author].id, code: l.code, is_private: l.hidden,
      upvotes: l.votes.size, votes_cast: l.votes.size, copies: l.copies.size, copies_made: l.copies.size,
      saved_by: sorted([...l.bookmarks].map((u) => PEOPLE[u].id)), ranked: true, filed: true,
    };
  }));
  for (const c of CODES) expect(m.sameCode(c).length).toBeLessThanOrEqual(1);

  // What each person, and a visitor, reads through the row rules.
  for (const viewer of [null, ...m.accounts]) {
    const caller: Caller = viewer === null ? VISITOR : signedIn(PEOPLE[viewer].id);
    const [read] = await d.ask<{ looks: string[]; comments: string[] }>(caller, `select
      array(select id::text from public.outfits order by 1) as looks,
      array(select id::text from public.outfit_comments order by 1) as comments`);
    const looks = [...m.looks].filter((l) => m.sees(viewer, l));
    expect({ viewer, ...read }).toEqual({
      viewer,
      looks: sorted(looks.map((l) => l.id)),
      comments: sorted(looks.flatMap((l) => m.on(l)).map((c) => c.id)),
    });
  }

  const [{ offered }] = await d.ask<{ offered: { races: string[]; sexes: string[]; categories: string[] } }>(VISITOR, "select public.gallery_filter_values() as offered");
  const foxes = [...m.looks].some((l) => !l.hidden && l.code === FOX);
  expect(offered).toMatchObject({ races: foxes ? ["vulpera"] : [], sexes: foxes ? ["female"] : [] });
  expect(offered.categories).toEqual(sorted(new Set([...m.looks].filter((l) => !l.hidden).flatMap((l) => codeCategories(l.code)))));

  const queue = await d.ask<{ outfit_id: string; reports: number }>(signedIn(PEOPLE[MOD].id),
    "select outfit_id, reports::int from public.moderation_queue() order by 1");
  expect(queue).toEqual(sorted([...m.looks].map((l) => l.id)).flatMap((id) => {
    const l = [...m.looks].find((x) => x.id === id)!;
    const open = [...l.reports.values()].filter((at) => at > l.cleared).length;
    return open ? [{ outfit_id: id, reports: open }] : [];
  }));

  const open = [...m.looks].filter((l) => !l.hidden);
  const creators = await d.rows<{ c: string }>("select c from public.discord_creators() c order by 1");
  expect(creators.map((r) => r.c)).toEqual(sorted(new Set(open.flatMap((l) => [
    ...(l.author === null ? [] : [PEOPLE[l.author].discord]), ...(l.shared ? [PEOPLE[l.shared.by].discord] : []),
  ]))));

  const posted = open.filter((l) => l.born > m.now - WEEK);
  const week = (l: Look) => [...l.votes.values()].filter((at) => at > m.now - WEEK).length;
  const best = Math.max(0, ...posted.map(week));
  const [pick] = await d.ask<{ outfit_id: string; votes: number }>(VISITOR, "select outfit_id, votes::int from public.look_of_the_week()");
  if (posted.length < 5 || best === 0) expect(pick).toBeUndefined();
  else {
    expect(pick.votes).toBe(best);
    expect(posted.filter((l) => week(l) === best).map((l) => l.id)).toContain(pick.outfit_id);
  }
}

describe("the Community Gallery's rules", () => {
  it("hold after every step of any mix of publishing, hiding, voting, copying, commenting, reporting, deleting and signing in", async () => {
    await fc.assert(fc.asyncProperty(days, async (steps) => {
      await start();
      const m = new Model();
      for (const s of steps) {
        await take(m, s);
        await holds(m);
      }
    }), { numRuns: 30 });
  }, 120_000);

  it("let a person make twenty looks an hour and ten comments in ten minutes, however many of them they delete", async () => {
    const spree = fc.array(fc.record({
      kind: fc.constantFrom("look" as const, "comment" as const),
      make: fc.integer({ min: 0, max: 14 }),
      drop: fc.integer({ min: 0, max: 14 }),
      wait: fc.constantFrom(0, 0, 4, 7, 31, 61),
    }), { minLength: 1, maxLength: 8, size: "max" });
    await fc.assert(fc.asyncProperty(spree, async (rounds) => {
      await start();
      const [me, other] = [PEOPLE[0].id, PEOPLE[1].id];
      const [{ id: look }] = await d.ask<{ id: string }>(signedIn(other),
        "insert into public.outfits (author_id, title, code) values ($1, 'A look', $2) returning id", [other, CODES[0]]);
      let now = 0;
      let made = 0;
      const at = { look: [] as number[], comment: [] as number[] };
      const rule = { look: { most: 20, within: HOUR, refused: "EC001" }, comment: { most: 10, within: 10, refused: "EC002" } };
      for (const { kind, make, drop, wait } of rounds) {
        const kept: string[] = [];
        for (let i = 0; i < make; i++) {
          const got = await outcome(kind === "look"
            ? d.ask<{ id: string }>(signedIn(me), "insert into public.outfits (author_id, title, code) values ($1, 'A look', $2) returning id", [me, `ECA1:${(made++).toString().padStart(4, "A")}`])
            : d.ask<{ id: string }>(signedIn(me), "insert into public.outfit_comments (outfit_id, author_id, body) values ($1, $2, 'Nice') returning id", [look, me]));
          const { most, within, refused } = rule[kind];
          if (at[kind].filter((t) => t > now - within).length >= most) expect(got).toEqual({ refused });
          else {
            expect(got.refused).toBeUndefined();
            kept.push(got.value![0].id);
            at[kind].push(now);
          }
        }
        await d.ask(signedIn(me), `delete from public.${kind === "look" ? "outfits" : "outfit_comments"} where id = any($1)`, [kept.slice(0, drop)]);
        await elapse(wait);
        now += wait;
      }
    }), { numRuns: 30 });
  }, 120_000);
});

describe("signing in for the first time", () => {
  it("always works, and keeps the Discord name only when it can stand as a public one nobody has", async () => {
    const name = fc.oneof(
      fc.constantFrom("Kira", "kira", " KIRA "),
      fc.string({ unit: fc.constantFrom("a", "B", "é", " ", "\n", "\u007f", "\u200b", "名", "😀"), maxLength: 36 }),
    );
    await fc.assert(fc.asyncProperty(fc.array(fc.option(name), { minLength: 1, maxLength: 6 }), async (names) => {
      await d.empty();
      const taken = new Set<string>();
      for (const [i, n] of names.entries()) {
        const id = uuid(i);
        await d.signUp(id, `10000000000000000${i}`, n);
        const [{ display_name: kept }] = await d.rows<{ display_name: string | null }>("select display_name from public.profiles where id = $1", [id]);
        // Spaces around it go, and characters that show nothing. What is left has to be 2 to 32 characters with nothing unprintable.
        const trimmed = n?.replaceAll("\u200b", "").replace(/^ +| +$/g, "") ?? "";
        const length = [...trimmed].length;
        const usable = length >= 2 && length <= 32 && !/[\n\u007f]/.test(trimmed) && !taken.has(trimmed.toLowerCase());
        if (usable) taken.add(trimmed.toLowerCase());
        expect(kept).toBe(usable ? trimmed : null);
      }
    }), { numRuns: 60 });
  }, 60_000);
});
