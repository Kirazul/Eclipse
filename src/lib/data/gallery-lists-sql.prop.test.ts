import { createClient } from "@supabase/supabase-js";
import * as fc from "fast-check";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type Caller, type Database, signedIn, startDatabase, VISITOR } from "@/test/database";
import type { OutfitFilters } from "./types";

vi.mock("server-only", () => ({}));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");

// The adapter's own requests, answered by a real Postgres with every migration. Between them
// sits the little of PostgREST the adapter uses: filters, order and paging as SQL, and the
// rule by which it joins a table named inside a select, read from the real foreign keys.
let viewer: string | null = null;
const embeds: { from: string; token: string }[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => {
    const client = createClient("https://stub.supabase.co", "stub-key", { global: { fetch: answer } });
    client.auth.getUser = (async () => ({ data: { user: viewer ? { id: viewer } : null }, error: null })) as never;
    return client;
  },
}));
const { supabaseRepository: repo } = await import("./supabase");

const [ME, OTHER, THIRD] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
let d: Database;
beforeAll(async () => {
  d = await startDatabase();
});

const OPERATORS: Record<string, string> = { eq: "=", neq: "<>", isdistinct: "is distinct from", ilike: "ilike", cs: "@>" };

/** Splits a select at its top level: "id,a(b,c)" is "id" and "a(b,c)". */
function parts(select: string): string[] {
  const out = [""];
  let depth = 0;
  for (const c of select) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) out.push("");
    else out[out.length - 1] += c;
  }
  return out;
}

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const table = url.pathname.split("/").at(-1)!;
  const note = (from: string, select: string) => {
    for (const p of parts(select)) {
      const m = /^([^(]+)\((.*)\)$/.exec(p);
      if (m) embeds.push({ from, token: m[1] });
    }
  };
  const select = url.searchParams.get("select") ?? "*";
  note(table, select);
  for (const p of parts(select)) {
    // One level down: the original's author, inside the remix.
    const inner = /^remix:remixed_from\((.*)\)$/.exec(p);
    if (inner) note("outfits", inner[1]);
  }
  if (table !== "outfits") return Response.json([]);

  const where: string[] = [];
  const values: unknown[] = [];
  for (const [column, filter] of url.searchParams) {
    if (["select", "order", "limit", "offset"].includes(column)) continue;
    // Only finding creators asks these, and what it finds is not looked at here.
    if (column === "profiles.display_name" || filter === "not.is.null") continue;
    const [, op, value] = /^(\w+)\.([^]*)$/.exec(filter)!;
    expect(OPERATORS, `${column}=${filter}`).toHaveProperty(op);
    values.push(value);
    if (column === "outfit_bookmarks.user_id") {
      where.push(`exists (select 1 from public.outfit_bookmarks b where b.outfit_id = o.id and b.user_id = $${values.length})`);
    } else {
      expect(column).toMatch(/^[a-z_]+$/);
      where.push(`o.${column} ${OPERATORS[op]} $${values.length}`);
    }
  }
  const order = (url.searchParams.get("order") ?? "id.asc").split(",").map((o) => `o.${o.replace(".", " ")}`).join(", ");
  const from = Number(url.searchParams.get("offset") ?? 0);
  const caller: Caller = viewer ? signedIn(viewer) : VISITOR;
  // Only what was asked for, as the API reads it: a column the caller may not read refuses the request.
  const columns = parts(select).map((p) => p.trim()).filter((p) => /^[a-z_]+$/.test(p));
  const found = await d.ask<{ id: string; gallery: string[] }>(caller,
    `select ${columns.map((c) => `o.${c}, `).join("")}null as profiles from public.outfits o where ${where.join(" and ") || "true"} order by ${order}`, values);
  if (from > 0 && from >= found.length) return Response.json({ code: "PGRST103", message: "Requested range not satisfiable" }, { status: 416 });
  const page = found.slice(from, from + Number(url.searchParams.get("limit") ?? 1000));
  const range = { "Content-Range": `${page.length ? `${from}-${from + page.length - 1}` : "*"}/${found.length}` };
  return init?.method === "HEAD" ? new Response(null, { headers: range }) : Response.json(page, { headers: range });
}

const look = fc.record({
  by: fc.constantFrom(ME, OTHER, THIRD, null),
  title: fc.constantFrom("Frost king", "frost Queen", "Ember", "Ember's end", "Король"),
  className: fc.constantFrom("Mage" as const, "Druid" as const, null),
  armor: fc.constantFrom("cloth" as const, "plate" as const, null),
  race: fc.constantFrom("orc", "vulpera", null),
  mount: fc.boolean(),
  helm: fc.constantFrom(0, 51, 52),
  hidden: fc.constantFrom(false, false, false, true),
  picture: fc.boolean(),
  votes: fc.nat({ max: 3 }),
  day: fc.nat({ max: 3 }),
  saved: fc.boolean(),
});
const filters: fc.Arbitrary<OutfitFilters> = fc.record({
  sort: fc.constantFrom("newest" as const, "top" as const, "trending" as const),
  pageSize: fc.integer({ min: 1, max: 7 }),
}).chain((base) => fc.tuple(fc.record({
  q: fc.constantFrom("frost", "ember's", "коро", "%", "(,)"),
  className: fc.constantFrom("Mage" as const, "Druid" as const),
  race: fc.constantFrom("orc", "vulpera"),
  sex: fc.constantFrom("male" as const, "female" as const),
  armor: fc.constantFrom("cloth" as const, "plate" as const),
  category: fc.constantFrom("Armor" as const, "Mounted" as const, "Race morph" as const),
  tag: fc.constantFrom("mount", "enchant"),
  item: fc.constantFrom(51, 52),
  captured: fc.boolean(),
  authorId: fc.constantFrom(ME, OTHER),
  excludeAuthorId: fc.constantFrom(ME, OTHER),
  saved: fc.boolean(),
  includePrivate: fc.boolean(),
}), fc.nat({ max: 12 }), fc.nat({ max: 12 })).map(([all, a, b]) => {
  // One or two at a time: with more, hardly a look is left to list.
  const keys = Object.keys(all) as (keyof typeof all)[];
  return { ...base, [keys[a]]: all[keys[a]], [keys[b]]: all[keys[b]] };
}));

describe("the Gallery's lists", () => {
  it("show each look that fits the filters once across their pages, in order, whoever shared it and whoever looks", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(look, { maxLength: 18, size: "max" }), fc.array(filters, { minLength: 4, maxLength: 4 }), fc.constantFrom(ME, null),
      async (made, asks, who) => {
        await d.empty();
        for (const [i, id] of [ME, OTHER, THIRD].entries()) await d.signUp(id, `10000000000000000${i}`, `Player ${i}`);
        const looks = [];
        for (const [n, l] of made.entries()) {
          const text = `slot 1 ${1000 + n}\n${l.helm ? `slot 0 ${l.helm}\n` : ""}${l.mount ? "mount 7\n" : ""}${l.race ? `rlook ${l.race} f\n` : ""}`;
          const [{ id }] = await d.rows<{ id: string }>(
            `insert into public.outfits (author_id, discord_name, title, code, class_name, armor, is_private, gallery, upvotes, created_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - $10::int * interval '1 day') returning id`,
            [l.by, l.by ? null : "Someone", l.title, `ECA1:${Buffer.from(text).toString("base64")}`, l.className, l.armor, l.hidden,
              l.picture && l.by ? [`${l.by}/${crypto.randomUUID()}.avif`] : [], l.votes, l.day]);
          if (l.saved) await d.rows("insert into public.outfit_bookmarks (user_id, outfit_id) values ($1, $2)", [ME, id]);
          looks.push({ id, ...l });
        }
        viewer = who;
        for (const f of asks) {
          const wanted = looks.filter((l) =>
            (!l.hidden || (f.includePrivate && who !== null && l.by === who)) &&
            (!f.saved || (who === ME && l.saved)) &&
            (!f.captured || (l.picture && l.by !== null)) &&
            (!f.authorId || l.by === f.authorId) &&
            (!f.excludeAuthorId || l.by !== f.excludeAuthorId) &&
            (!f.className || l.className === f.className) &&
            (!f.armor || l.armor === f.armor) &&
            (!f.race || l.race === f.race) &&
            (!f.sex || (l.race !== null && f.sex === "female")) &&
            (!f.category || (f.category === "Armor" || (f.category === "Mounted" ? l.mount : l.race !== null))) &&
            (!f.tag || (f.tag === "mount" && l.mount)) &&
            (!f.item || l.helm === f.item) &&
            // What a search cannot hold ("%", "(,)") is no search at all.
            (!f.q || /^[%(,)]+$/.test(f.q) || l.title.toLowerCase().includes(f.q)));
          const seen = [];
          for (let page = 1; ; page++) {
            const { posts, total } = await repo.listOutfits({ ...f, page });
            expect({ f, total }).toEqual({ f, total: wanted.length });
            if (!posts.length) break;
            seen.push(...posts);
          }
          expect({ f, ids: seen.map((p) => p.id).sort() }).toEqual({ f, ids: wanted.map((l) => l.id).sort() });
          if (f.sort === "top") expect(seen.map((p) => p.upvotes)).toEqual(seen.map((p) => p.upvotes).sort((a, b) => Number(b) - Number(a)));
          if (f.sort === "newest") expect(seen.map((p) => p.createdAt)).toEqual(seen.map((p) => p.createdAt).sort().reverse());
        }
      }), { numRuns: 40 });
  }, 120_000);
});

describe("a table named inside a select", () => {
  /** Every way PostgREST could join `from` to what the token names, by the foreign keys as they are. */
  async function ways(from: string, token: string) {
    const [name, ...hints] = token.replace(/^\w+:/, "").split("!").filter((h) => h !== "inner" && h !== "left");
    const keys = await d.rows<{ name: string; a: string; b: string; col: string }>(
      `select c.conname as name, c.conrelid::regclass::text as a, c.confrelid::regclass::text as b,
              (select a.attname from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) as col
       from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`);
    const found: { to: string; one: boolean; by: string[] }[] = [];
    for (const k of keys) {
      // To the row a key points at, named by its table, its column or the key itself; or back to the rows pointing here.
      if (k.a === from && [k.b, k.col, k.name].includes(name)) found.push({ to: k.b, one: true, by: [k.col, k.name] });
      if (k.b === from && k.a === name) found.push({ to: k.a, one: false, by: [k.col, k.name] });
      // Through a third table that points at both: votes, bookmarks and reports join looks to people.
      for (const j of keys) {
        if (k !== j && k.a === j.a && k.b === from && j.b === name && k.a !== from) found.push({ to: name, one: false, by: [k.a, k.name, j.name] });
      }
    }
    return found.filter((w) => hints.every((h) => w.by.includes(h)));
  }

  it("can be joined one way only, and is one row where the site reads one", async () => {
    await d.empty();
    await d.signUp(ME, "100000000000000001", "Me");
    viewer = ME;
    embeds.length = 0;
    await repo.listOutfits({ sort: "top" });
    await repo.listOutfits({ sort: "top", saved: true });
    await repo.getOutfit(ME);
    await repo.listCreators({ q: "me", limit: 5 });
    await repo.sitemapEntries();
    await repo.listComments(ME);
    await repo.getAccount();
    expect(embeds.length).toBeGreaterThan(8);
    for (const { from, token } of embeds) {
      const joins = await ways(from, token);
      expect({ from, token, joins }).toEqual({ from, token, joins: [expect.anything()] });
      if (/^(profiles|remix)\b/.test(token)) expect({ token, one: joins[0].one }).toEqual({ token, one: true });
    }
  });
});
