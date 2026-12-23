import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { CopyButton } from "@/components/copy-button";
import { Decoder, type RemixOf } from "@/components/decoder";
import { LinkGame, RemoveGameSet, UnlinkGame } from "@/components/game-sync";
import { HubTitle } from "@/components/hub";
import { ItemRing } from "@/components/item-icon";
import { LoadoutVisibility } from "@/components/loadout-visibility";
import { ScreenshotThumb } from "@/components/screenshot-thumb";
import { SignInOptions } from "@/components/sign-in-dialog";
import { ago, requestTime } from "@/lib/ago";
import { resolveOutfit } from "@/lib/catalog";
import { decodeOutfit } from "@/lib/codec/outfit";
import { getOutfit, repository } from "@/lib/data";
import type { GameLink, GameSet } from "@/lib/data/types";
import { VISIBLE_SLOTS } from "@/lib/domain";
import { GAME_PICTURES_MAX } from "@/lib/limits";
import { looksByKey, OWN_LOOKS, stateOfSet, unpicturedCodes, type LoadoutState } from "@/lib/loadouts";
import { localPageMetadata } from "@/lib/seo";

export function generateMetadata(): Promise<Metadata> {
  return localPageMetadata("/loadouts");
}

type Props = { searchParams?: Promise<{ code?: string | string[]; from?: string | string[] }> };

// Above any loadout the Dressing room writes, and far below what a URL can carry.
const MAX_LINKED_CODE = 8192;

// The page's section titles, one size for all of them.
const HEADING = "text-xl font-semibold tracking-[-0.01em] text-ink";

/** Only a player's look can be credited, published here or shared on Discord. A game set has nobody to credit. */
async function original(id: unknown): Promise<RemixOf | null> {
  if (typeof id !== "string" || !id) return null;
  const post = await getOutfit(id);
  return post && (post.authorId || post.sharedOnDiscord) ? { id: post.id, title: post.title, author: post.author } : null;
}

/** A ?code= link opens on Import, crediting the published look it came from. */
async function linkedCode({ searchParams }: Props) {
  const { code, from } = (await searchParams) ?? {};
  const linked = typeof code === "string" && code.length <= MAX_LINKED_CODE ? code : "";
  const remixOf = linked && repository.live ? await original(from) : null;
  return { linked, remixOf };
}

/** Paste a code, see its picture and what it holds, name it, keep it. */
function Import({ linked, remixOf, signedIn }: { linked: string; remixOf: RemixOf | null; signedIn: boolean }) {
  const t = useTranslations("loadouts");
  return (
    <section aria-labelledby="import-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="import-heading" className={HEADING}>{t("import")}</h2>
        <p className="text-sm text-ink-dim">{t("importLead", { live: String(repository.live) })}</p>
      </div>
      <Decoder initial={linked} canPublish={repository.live} signedIn={signedIn} remixOf={remixOf} />
    </section>
  );
}

function Linked({ link, now }: { link: GameLink; now: number }) {
  const t = useTranslations("loadouts");
  const locale = useLocale();
  return (
    <li className="flex items-center justify-between gap-3 border-t border-line py-2.5 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate text-sm text-ink">{link.label || t("waiting")}</p>
        <p className="text-xs text-ink-faint">
          {link.lastSyncAt
            ? t("synced", { when: ago(link.lastSyncAt, now, locale) })
            : t("linked", { when: ago(link.linkedAt, now, locale) })}
        </p>
      </div>
      <UnlinkGame id={link.id} />
    </li>
  );
}

/**
 * One loadout: its one picture, its name, what it holds, and whether it is private or
 * public. The picture is framed as the Gallery frames it, 4:5 from the top, where the head
 * is: the game takes a portrait of the whole figure. With no picture anywhere there is a
 * line saying one is coming, never a stand-in for one.
 */
function LoadoutCard({ set, state, now }: { set: GameSet; state: LoadoutState; now: number }) {
  const decoded = decodeOutfit(set.code);
  const slots = decoded.ok ? resolveOutfit(decoded.outfit).slots : [];
  const pieces = VISIBLE_SLOTS.flatMap((slot) => slots.filter((s) => s.slot === slot));
  const t = useTranslations("loadouts");
  const locale = useLocale();

  return (
    <article className="card-stroke flex flex-col overflow-hidden rounded-lg border border-line bg-surface transition-colors hover:bg-surface-raised">
      {/* Named by what it shows, title first, as a Gallery poster is (WCAG 2.5.3). */}
      <Link href={`/sets/${set.id}`} className="flex flex-1 flex-col gap-3 p-4">
        {state.picture && (
          <span className="relative block aspect-[4/5] w-full overflow-hidden rounded-md border border-line">
            <ScreenshotThumb src={state.picture} alt="" sizes="(min-width: 1024px) 18rem, (min-width: 640px) 45vw, 90vw" className="object-cover object-top" />
          </span>
        )}
        <div className="min-w-0">
          <h3 className="line-clamp-2 font-serif text-lg leading-tight font-normal tracking-[-0.01em]">{set.name}</h3>
          <p className="text-xs text-ink-faint">{t("updated", { when: ago(set.updatedAt, now, locale) })}</p>
        </div>
        {pieces.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1">
            {pieces.slice(0, 8).map((p) => (
              <ItemRing key={p.slot} icon={p.icon} slot={p.slot} quality={p.quality} size={44} hidden={p.item === 0} />
            ))}
          </div>
        )}
      </Link>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LoadoutVisibility setId={set.id} name={set.name} isPublic={state.isPublic} canBePublic={state.canBePublic} />
          <div className="flex items-center gap-1">
            <CopyButton code={set.code} variant="outline" className="min-w-0" picture={state.picture ?? undefined} />
            <RemoveGameSet id={set.id} name={set.name} />
          </div>
        </div>
        {!state.canBePublic && <p className="text-xs text-ink-faint">{t("noPicture")}</p>}
      </div>
    </article>
  );
}

export default async function LoadoutsPage({ searchParams }: Props) {
  const th = await getTranslations("hub");
  const t = await getTranslations("loadouts");
  const [account, imported] = await Promise.all([repository.getAccount(), linkedCode({ searchParams })]);
  const head = (
    <>
      <HubTitle title={th("loadouts")} blurb={th("loadoutsBlurb")} />
      <Import {...imported} signedIn={account !== null} />
    </>
  );
  if (!account) {
    return (
      <main id="main" className="wrap flex flex-col gap-8 py-10">
        {head}
        <section aria-labelledby="sets-heading" className="flex flex-col gap-3">
          <h2 id="sets-heading" className={HEADING}>{t("yours")}</h2>
          {repository.live ? (
            <div className="flex max-w-sm flex-col gap-3">
              <p className="text-sm text-ink-dim">{t("signInNote")}</p>
              <SignInOptions />
            </div>
          ) : (
            <p className="text-sm text-ink-dim">{t("notOpen")}</p>
          )}
        </section>
      </main>
    );
  }

  // Pictures of a look that changed or went: removed alongside this render, and awaited
  // past the response. Started here, not in an after() callback, which cannot read cookies.
  after(repository.clearOrphanPictures());
  const [links, sets, mine] = await Promise.all([
    repository.listGameLinks(),
    repository.listGameSets(),
    // Which loadouts are public is read from the account's own looks, private ones included.
    repository.listOutfits({ sort: "newest", authorId: account.id, pageSize: OWN_LOOKS, includePrivate: true }),
  ]);
  const now = requestTime();
  const looks = looksByKey(mine.posts);
  // Loadouts with no picture of their own show the Gallery's picture of the same look,
  // when it has one: one question for all of them, never one a card.
  const shown = await repository.publicPictures(unpicturedCodes(sets, looks));
  const published = mine.posts.some((post) => !post.isPrivate);
  // The game cannot say why a picture did not arrive, so this does.
  const full = sets.reduce((n, set) => n + set.gallery.length, 0) >= GAME_PICTURES_MAX;

  return (
    <main id="main" className="wrap flex flex-col gap-8 py-10">
      {head}

      <section aria-labelledby="sets-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="sets-heading" className={`${HEADING} flex items-baseline gap-2`}>
            {t("yours")} <span className="text-sm font-normal text-ink-faint">{sets.length}</span>
          </h2>
          {published && (
            // Looks whose loadout is gone from the game are still there.
            <Link href={`/creators/${account.id}`} className="text-sm text-amber underline underline-offset-2">
              {t("publicPage")}
            </Link>
          )}
        </div>
        {full && <p className="text-xs text-amber">{t("picturesFull", { max: GAME_PICTURES_MAX })}</p>}
        {sets.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {sets.map((set) => <LoadoutCard key={set.id} set={set} state={stateOfSet(set, looks, shown[set.code] ?? null)} now={now} />)}
          </div>
        ) : (
          <p className="text-sm text-ink-dim">
            {t.rich("empty", {
              gallery: (c) => <Link href="/community-gallery" className="text-amber underline underline-offset-2 transition-[color,text-underline-offset] hover:text-ink hover:underline-offset-4">{c}</Link>,
            })}
          </p>
        )}
      </section>

      <section aria-labelledby="games-heading" className="flex max-w-xl flex-col gap-3">
        <h2 id="games-heading" className={HEADING}>{t("games")}</h2>
        {links.length > 0 ? (
          <ul>{links.map((link) => <Linked key={link.id} link={link} now={now} />)}</ul>
        ) : (
          <p className="text-sm text-ink-dim">{t("gamesLead")}</p>
        )}
        <div className="self-start">
          <LinkGame />
        </div>
      </section>
    </main>
  );
}
