import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PICTURES_HEADER } from "@/lib/game-sync/wire";

vi.mock("server-only", () => ({}));

// The database's answer, and what it was asked.
const db = vi.hoisted(() => ({
  answer: { data: null as unknown, error: null as { message: string } | null },
  rpc: vi.fn(),
}));
vi.mock("@/lib/supabase/anon", () => ({
  createAnonSupabase: () => ({
    rpc: (name: string, args: unknown) => {
      db.rpc(name, args);
      return Promise.resolve(db.answer);
    },
  }),
}));

const { POST } = await import("./route");

const TOKEN = `ecl_${"A".repeat(43)}`;
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const ask = (body: string, token: string | null = TOKEN) =>
  POST(new NextRequest("https://site.test/api/game/pictures", {
    method: "POST",
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }));

beforeEach(() => {
  db.rpc.mockClear();
  db.answer = { data: { status: "ok", names: [] }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/game/pictures", () => {
  it("lists the sets with no picture, one a line, as plain text nobody caches", async () => {
    db.answer = { data: { status: "ok", names: ["Charnel", "Raid night"] }, error: null };
    const res = await ask(`${PICTURES_HEADER}\n`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe(`ok\nnone ${b64("Charnel")}\nnone ${b64("Raid night")}`);
  });

  it("asks the database with the token's hash, never the token", async () => {
    await ask(PICTURES_HEADER);
    expect(db.rpc).toHaveBeenCalledWith("game_sets_unpictured", {
      p_token_hash: createHash("sha256").update(TOKEN).digest("hex"),
    });
  });

  it("answers ok alone when every set has its picture", async () => {
    const res = await ask(PICTURES_HEADER);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("tells a game with no token, a bad one, or one the database does not know that it is unlinked", async () => {
    for (const token of [null, "nonsense"]) {
      const res = await ask(PICTURES_HEADER, token);
      expect(res.status).toBe(401);
      expect(await res.text()).toBe("unlinked");
    }
    expect(db.rpc).not.toHaveBeenCalled();
    db.answer = { data: { status: "unlinked" }, error: null };
    const res = await ask(PICTURES_HEADER);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("unlinked");
  });

  it("refuses anything that is not the request, before reading the database", async () => {
    for (const body of ["hello", `${PICTURES_HEADER}\nset ${b64("Charnel")}`, "eclipse-shot 1", "x".repeat(5000)]) {
      const res = await ask(body);
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("bad-request");
    }
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("says unavailable when the database fails, has no such function yet, or answers something else", async () => {
    db.answer = { data: null, error: { message: "function public.game_sets_unpictured(text) does not exist" } };
    let res = await ask(PICTURES_HEADER);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("unavailable");
    db.answer = { data: { status: "ok" }, error: null };
    res = await ask(PICTURES_HEADER);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("unavailable");
  });
});
