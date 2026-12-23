import { beforeAll, describe, expect, it } from "vitest";
import { type Database, startDatabase } from "@/test/database";

// Who can reach what, counted out in full from the database's own catalogue rather than
// sampled: every function and every column of every table, for a visitor (anon) and for a
// signed-in account. Supabase grants both of them everything new by default, so a migration
// that forgets to take a grant back shows up here.
let d: Database;
beforeAll(async () => {
  d = await startDatabase();
});

const callable = async (role: string) =>
  (await d.rows<{ f: string }>(
    `select p.proname as f from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
       and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((r) => r.f);

/** What a role can do to each table through the API: the privilege, and a row rule that lets any row through. */
const reach = async (role: string) =>
  Object.fromEntries((await d.rows<{ what: string; columns: string[] }>(
    `select act || ' ' || c.relname as what,
       case when act = 'DELETE' then '{}' else array_agg(a.attname::text order by a.attname) end as columns
     from pg_class c
     join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
     cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) act
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f')
       and case when act = 'DELETE' then has_table_privilege($1, c.oid, 'DELETE')
                else has_column_privilege($1, c.oid, a.attnum, act) end
       and (not c.relrowsecurity or exists (
         select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
           and p.cmd in (act, 'ALL') and p.roles && array['public', $1::name]))
     group by 1, act order by 1`, [role])).map((r) => [r.what, r.columns]));

const LOOK = [
  "armor", "author_id", "categories", "class_name", "code", "copies", "created_at", "description", "discord_name", "gallery", "id",
  "is_private", "items", "race", "remixed_from", "reports_cleared_at", "sex", "tags", "title", "trending_score", "upvotes", "views",
];
const COMMENT = ["author_id", "body", "created_at", "id", "outfit_id"];
const PROFILE = ["avatar_url", "created_at", "display_name", "id", "verified"];
const PRESET = ["author_id", "blurb", "code", "copies", "created_at", "id", "look", "place_group", "places", "title"];

const GAME = [
  "game_link_claim", "game_set_character", "game_sets_unpictured", "game_shot_attach", "game_shot_begin", "game_sync", "game_unlink",
];
const OPEN = ["discord_avatar", "gallery_filter_values", "look_of_the_week", "look_of_the_week_wins_of", "public_pictures_for_codes"];

describe("what the public API reaches", () => {
  it("is guarded by row rules on every table", async () => {
    const bare = await d.rows("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity");
    expect(bare).toEqual([]);
  });

  it("holds no view, which would read past the row rules", async () => {
    expect(await d.rows("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm', 'f')")).toEqual([]);
  });

  it("for a visitor is the Gallery to read, and the game's own functions, which ask for its token", async () => {
    expect(await callable("anon")).toEqual([...GAME, ...OPEN].sort());
    expect(await reach("anon")).toEqual({
      "DELETE outfits": [], // the rule wants the author's id, and a visitor has none
      "DELETE world_presets": [],
      "SELECT outfit_comments": COMMENT,
      "SELECT outfit_votes": ["created_at", "outfit_id", "user_id"], // likewise, the voter's
      "SELECT outfits": LOOK,
      "SELECT profiles": PROFILE,
      "SELECT world_presets": PRESET,
    });
  });

  it("for an account is what it may write itself, never a count, a date, a badge or what a code decides", async () => {
    expect(await callable("authenticated")).toEqual([
      ...OPEN, "comment_moderation_queue", "dismiss_comment_reports", "dismiss_reports", "game_link_new", "game_set_drop_shot",
      "game_set_picture", "game_set_remove", "game_set_send", "game_sets_unpictured", "game_shot_attach", "game_shot_begin",
      "game_shot_forget", "game_shot_orphans", "moderation_queue", "report_comment", "report_outfit", "set_outfit_vote",
    ].sort());
    expect(await reach("authenticated")).toEqual({
      "DELETE game_links": [],
      "DELETE outfit_bookmarks": [],
      "DELETE outfit_comments": [],
      "DELETE outfits": [],
      "DELETE world_presets": [],
      "INSERT outfit_bookmarks": ["outfit_id", "user_id"],
      "INSERT outfit_comments": ["author_id", "body", "outfit_id"],
      "INSERT outfits": ["armor", "author_id", "class_name", "code", "description", "gallery", "race", "remixed_from", "tags", "title"],
      "SELECT game_links": ["created_at", "id", "label", "last_sync_at"],
      "SELECT game_sets": ["class_name", "code", "gallery", "icon", "id", "name", "race", "rev", "updated_at", "user_id"],
      "SELECT moderators": ["created_at", "user_id"],
      "SELECT outfit_bookmarks": ["created_at", "outfit_id", "user_id"],
      "SELECT outfit_comments": COMMENT,
      "SELECT outfit_reports": ["created_at", "outfit_id", "reason", "user_id"],
      "SELECT outfit_votes": ["created_at", "outfit_id", "user_id"],
      "SELECT outfits": LOOK,
      "SELECT profiles": PROFILE,
      "SELECT world_presets": PRESET,
      "UPDATE outfits": ["armor", "class_name", "gallery", "is_private", "race", "tags", "title"],
      "UPDATE profiles": ["display_name"],
    });
  });

  it("never reaches a table of the private schema", async () => {
    expect(await d.rows(
      `select c.relname, r.role from pg_class c, unnest(array['anon', 'authenticated']) as r(role)
       where c.relnamespace = 'private'::regnamespace and c.relkind = 'r'
         and has_table_privilege(r.role, c.oid, 'select, insert, update, delete')`)).toEqual([]);
  });
});

describe("a function that runs with its owner's rights", () => {
  it("never looks names up where a caller could put their own", async () => {
    expect(await d.rows(
      `select p.oid::regprocedure::text as f from pg_proc p
       where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef
         and not coalesce(p.proconfig, '{}') @> array['search_path=""']`)).toEqual([]);
  });
});
