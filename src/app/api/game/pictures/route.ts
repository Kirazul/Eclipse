import { NextResponse, type NextRequest } from "next/server";
import { bearerToken, hashSecret } from "@/lib/game-sync/secrets";
import { formatPicturesAnswer, parsePicturesRequest, type PicturesStatus } from "@/lib/game-sync/wire";
import { createAnonSupabase } from "@/lib/supabase/anon";

// Which of the player's saved sets have no picture. The game asks, takes those pictures
// by itself and sends each to /api/game/shot, so a loadout never waits on its player to
// photograph it. The anon key reads nothing by itself: game_sets_unpictured checks the token.

// The request is one line.
const MAX_BODY = 1024;

const STATUS: Record<PicturesStatus, number> = {
  ok: 200,
  unlinked: 401,
  "bad-request": 400,
  unavailable: 503,
};

function reply(status: PicturesStatus, names?: string[]) {
  return new NextResponse(formatPicturesAnswer({ status, names }), {
    status: STATUS[status],
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return reply("unlinked");
  if (Number(request.headers.get("content-length")) > MAX_BODY) return reply("bad-request");
  const body = await request.text();
  if (body.length > MAX_BODY || !parsePicturesRequest(body)) return reply("bad-request");

  const { data, error } = await createAnonSupabase().rpc("game_sets_unpictured", { p_token_hash: hashSecret(token) });
  if (error) {
    console.error("Game pictures could not be listed:", error.message);
    return reply("unavailable");
  }
  const answer = data as { status?: string; names?: unknown } | null;
  if (answer?.status === "unlinked") return reply("unlinked");
  if (answer?.status !== "ok" || !Array.isArray(answer.names)) return reply("unavailable");
  return reply("ok", answer.names.filter((name): name is string => typeof name === "string"));
}
