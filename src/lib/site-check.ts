import "server-only";
import { VERSION_HEADER } from "@/lib/game-sync/wire";
import { siteUrl } from "@/lib/site";

export interface Problem {
  path: string;
  problem: string;
}

/** A public look's page, as the Gallery links it. */
const LOOK_LINK = /href="\/community-gallery\/([0-9a-f-]{36})"/;
/** Longer than a cold start, short enough that a hung page counts as down. */
const TIMEOUT_MS = 20_000;

/**
 * Opens what a visitor and a game reach first, as they would, and names anything that
 * fails. Each page is asked once a run, and the one look it opens is the Gallery's first,
 * so this reads nothing from the viewer's pack host and adds nothing to anyone's counts.
 */
export async function checkSite(base: string = siteUrl): Promise<Problem[]> {
  const problems: Problem[] = [];

  /** The page's body when it answered 200, after noting what went wrong when it did not. */
  async function open(path: string, init?: RequestInit): Promise<Response | null> {
    try {
      const res = await fetch(base + path, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) return res;
      problems.push({ path, problem: `answered ${res.status}` });
    } catch {
      problems.push({ path, problem: "did not answer" });
    }
    return null;
  }

  async function gallery() {
    const res = await open("/community-gallery");
    if (!res) return;
    const look = LOOK_LINK.exec(await res.text())?.[1];
    if (!look) {
      problems.push({ path: "/community-gallery", problem: "shows no looks" });
      return;
    }
    const page = await open(`/community-gallery/${look}`);
    // Its social card names the cover only when the look has a picture; without one the
    // cover is a 404 on purpose, as it is when the picture host or the resize fails.
    if (!page || !(await page.text()).includes(`/community-gallery/${look}/cover`)) return;
    const cover = await open(`/community-gallery/${look}/cover`);
    if (cover && !cover.headers.get("content-type")?.startsWith("image/")) {
      problems.push({ path: `/community-gallery/${look}/cover`, problem: "is not a picture" });
    }
  }

  async function items() {
    const res = await open("/api/items?slot=0");
    if (!res) return;
    const hits = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(hits) || !hits.length) problems.push({ path: "/api/items?slot=0", problem: "found no items" });
  }

  await Promise.all([
    open("/"),
    gallery(),
    open("/dressing-room"),
    items(),
    // The question every game asks at launch, from a build too old to be told anything else.
    open("/api/game/version", { method: "POST", body: `${VERSION_HEADER}\nbuild 0.0.1\n` }),
  ]);
  return problems;
}
