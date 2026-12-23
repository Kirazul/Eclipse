import { NextResponse, type NextRequest } from "next/server";
import { searchItems } from "@/lib/catalog";
import { isItemColour } from "@/lib/item-colour";

export function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const q = (searchParams.get("q") ?? "").slice(0, 60);
  const colour = searchParams.get("colour");
  // A colour it does not know finds nothing, the same as a slot it cannot read.
  const hits = colour !== null && !isItemColour(colour)
    ? []
    : searchItems(q, Number(searchParams.get("slot")?.trim() || -1), 24, colour);
  return NextResponse.json(hits, {
    // The catalogue changes only with a deployment, which starts a fresh cache.
    headers: { "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800" },
  });
}
