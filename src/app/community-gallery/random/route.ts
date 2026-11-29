import { NextResponse } from "next/server";
import { repository } from "@/lib/data";

/**
 * Opens one public look at random, so old looks surface again. A static segment, so it
 * wins over `[id]`. Every visit picks anew: nothing here may be cached, and crawlers are
 * kept out (robots.ts, rel="nofollow").
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = await repository.randomLookId();
  const to = id ? `/community-gallery/${id}` : "/community-gallery";
  return NextResponse.redirect(new URL(to, request.url), { status: 307, headers: { "Cache-Control": "no-store" } });
}
