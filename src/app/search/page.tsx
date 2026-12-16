import { BadgeCheck, LayoutGrid, Rabbit, Search, Shirt, Users, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { SearchParams } from "nuqs/server";
import { Avatar } from "@/components/avatar";
import { OutfitPoster } from "@/components/outfit-card";
import { Input } from "@/components/ui/input";
import { sizedAvatar } from "@/lib/avatar";
import { repository } from "@/lib/data";
import { LOOKS_PER_PAGE } from "@/lib/domain";
import { cleanQuery, MAX_QUERY, matchesName, matchingPages, searchHref, type SearchType } from "@/lib/search";
import { searchCache } from "@/lib/search-params";
import { getMounts } from "@/lib/viewer/mounts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("searchPage");
  // A page per query, holding nothing a look's or a creator's own page does not: kept out of search engines.
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

const TABS: { type: SearchType; icon: LucideIcon }[] = [
  { type: "all", icon: Search },
  { type: "looks", icon: Shirt },
  { type: "people", icon: Users },
  { type: "mounts", icon: Rabbit },
  { type: "pages", icon: LayoutGrid },
];

/** How many of each list All shows before its "See all". */
const PREVIEW = { looks: 8, people: 5, mounts: 6 } as const;
/** The most people the People list shows. */
const PEOPLE = 50;

const EMPTY = "rounded-lg border border-dashed border-line p-10 text-center text-sm text-ink-dim";
const ROW = "flex items-center gap-3 rounded-md px-2 py-2 transition-colors duration-[120ms] hover:bg-surface-raised";

/**
 * Everything the site can find for one query, a social app's results page: All shows a few of
 * each list, and each filter opens one list in full. Looks match by title and people by name,
 * as the Gallery's own search does. Mounts are listed by name only: their pictures come from
 * the pack host, and a search must not add reads there.
 */
export default async function SearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const parsed = await searchCache.parse(searchParams);
  const q = cleanQuery(parsed.q);
  const type = parsed.type;
  const all = type === "all";
  const wants = (list: SearchType) => Boolean(q) && (all || type === list);

  const [t, ts, tm, tg] = await Promise.all([
    getTranslations("searchPage"),
    getTranslations("search"),
    getTranslations("mounts"),
    getTranslations("gallery"),
  ]);
  const [looks, people, mounts] = await Promise.all([
    wants("looks") ? repository.listOutfits({ q, sort: "top", pageSize: all ? PREVIEW.looks : LOOKS_PER_PAGE }) : null,
    // One more than All shows, to know whether "See all" has more to show.
    wants("people") ? repository.listCreators({ q, limit: all ? PREVIEW.people + 1 : PEOPLE }) : [],
    wants("mounts")
      ? getMounts().then((list) => list.filter((m) => matchesName(m.name, q)).sort((a, b) => a.name.localeCompare(b.name)))
      : [],
  ]);
  const pages = wants("pages") ? matchingPages(q, (key) => ts(`page.${key}`)) : [];
  const found = Boolean(looks?.total || people.length || mounts.length || pages.length);

  const shownPeople = all ? people.slice(0, PREVIEW.people) : people;
  const shownMounts = all ? mounts.slice(0, PREVIEW.mounts) : mounts;
  const seeAll = (list: SearchType, more: boolean) => (all && more ? { href: searchHref(q, list), label: t("seeAll") } : null);

  return (
    <main id="main" className="wrap grid grid-cols-[minmax(0,1fr)] gap-6 py-10 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
      <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
        <h1 style={{ font: "300 clamp(1.4rem, 1.15rem + 0.7vw, 1.75rem)/1.15 var(--display)", letterSpacing: "-0.03em" }}>{t("title")}</h1>
        {/* A plain GET form: it works before the page's script loads, and Enter keeps the open list. */}
        <Form action="/search" role="search" className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" strokeWidth={1.5} aria-hidden />
          <Input type="search" name="q" defaultValue={q} maxLength={MAX_QUERY} aria-label={ts("button")} placeholder={ts("placeholder")} className="pl-9" />
          {!all && <input type="hidden" name="type" value={type} />}
        </Form>
        <nav aria-label={t("filters")} className="flex flex-col gap-2">
          <h2 className="hidden font-sans text-xs tracking-[0.08em] text-ink-faint uppercase lg:block">{t("filters")}</h2>
          <ul className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:p-0">
            {TABS.map(({ type: tab, icon: Icon }) => (
              <li key={tab}>
                <Link
                  href={searchHref(q, tab)}
                  aria-current={tab === type ? "page" : undefined}
                  className="flex items-center gap-2.5 rounded-full border border-line px-3.5 py-1.5 text-sm whitespace-nowrap text-ink-dim transition-colors duration-[120ms] hover:bg-surface-raised hover:text-ink aria-[current=page]:bg-surface-raised aria-[current=page]:text-ink lg:rounded-md lg:border-transparent lg:px-3 lg:py-2"
                >
                  <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                  {t(`tab.${tab}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-col gap-4">
        {!q ? (
          <p className={EMPTY}>{t("prompt")}</p>
        ) : !found ? (
          <p className={EMPTY}>{all ? t("none", { q }) : t("noneHere", { q })}</p>
        ) : (
          <>
            {looks && looks.total > 0 && (
              <Section title={t("tab.looks")} more={seeAll("looks", looks.total > looks.posts.length)}>
                {!all && <p className="nums -mt-1 text-sm text-ink-dim">{t("lookCount", { count: looks.total })}</p>}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                  {looks.posts.map((post, i) => <OutfitPoster key={post.id} post={post} eager={i < 4} />)}
                </div>
                {/* Past the first page, the Gallery's own filters and pages take over. */}
                {!all && looks.total > looks.posts.length && (
                  <Link href={`/community-gallery?${new URLSearchParams({ q })}`} className="self-start text-sm text-amber underline-offset-2 hover:underline">
                    {t("moreInGallery")}
                  </Link>
                )}
              </Section>
            )}
            {shownPeople.length > 0 && (
              <Section title={t("tab.people")} more={seeAll("people", people.length > shownPeople.length)}>
                <ul className="-mx-2 flex flex-col">
                  {shownPeople.map((c) => (
                    <li key={c.id}>
                      <Link href={`/creators/${c.id}`} className={ROW}>
                        <Avatar account={{ name: c.name, avatar: sizedAvatar(c.avatar) }} size={40} />
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate">{c.name}</span>
                            {c.verified && <BadgeCheck className="size-3.5 shrink-0 text-amber" strokeWidth={1.5} aria-label={ts("verified")} />}
                          </span>
                          <span className="nums text-xs text-ink-faint">{tg("looks", { count: c.looks })}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {shownMounts.length > 0 && (
              <Section title={t("tab.mounts")} more={seeAll("mounts", mounts.length > shownMounts.length)}>
                <ul className="-mx-2 grid sm:grid-cols-2">
                  {shownMounts.map((m) => (
                    <li key={m.id}>
                      <Link href={`/mounts/${m.id}`} className={`${ROW} justify-between`}>
                        <span className="truncate">{m.name}</span>
                        <span className="shrink-0 text-xs text-ink-faint">{m.flying ? tm("flying") : tm("ground")}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {pages.length > 0 && (
              <Section title={t("tab.pages")}>
                <ul className="-mx-2 flex flex-col">
                  {pages.map(({ href, label, icon: Icon }) => (
                    <li key={href}>
                      <Link href={href} className={ROW}>
                        <Icon className="size-4 shrink-0 text-ink-dim" strokeWidth={1.5} aria-hidden />
                        {ts(`page.${label}`)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function Section({ title, more, children }: { title: string; more?: { href: string; label: string } | null; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-serif text-lg font-light tracking-[-0.03em]">{title}</h2>
        {more && <Link href={more.href} className="text-sm text-amber underline-offset-2 hover:underline">{more.label}</Link>}
      </div>
      {children}
    </section>
  );
}
