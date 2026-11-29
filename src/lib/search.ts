import { BookOpen, Braces, Download, Images, LayoutGrid, Rabbit, Shirt, type LucideIcon } from "lucide-react";

/** The lists a search can show, All first: the search page's filters, in order. */
export const SEARCH_TYPES = ["all", "looks", "people", "mounts", "pages"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** Longer than any title or name, so a pasted paragraph does not become one long database query. */
export const MAX_QUERY = 100;

export const cleanQuery = (q: string) => q.trim().replace(/\s+/g, " ").slice(0, MAX_QUERY);

/** The search page's address. "all" is the default, so it stays out of the link. */
export function searchHref(q: string, type: SearchType = "all") {
  const params = new URLSearchParams({ q });
  if (type !== "all") params.set("type", type);
  return `/search?${params}`;
}

/** Locale-aware, so a Russian name matches whatever case it was typed in. */
export const matchesName = (name: string, q: string) => name.toLocaleLowerCase().includes(q.toLocaleLowerCase());

/** The site's pages a search can find, by their `search.page.*` label. Shared by the palette and the search page. */
export const SEARCH_PAGES = [
  { href: "/community-gallery", label: "gallery", icon: Shirt },
  { href: "/community-gallery?pictures=true", label: "pictures", icon: Images },
  { href: "/loadouts", label: "import", icon: Braces },
  { href: "/dressing-room", label: "dressingRoom", icon: Shirt },
  { href: "/mounts", label: "mounts", icon: Rabbit },
  { href: "/guide", label: "guide", icon: BookOpen },
  { href: "/#features", label: "features", icon: LayoutGrid },
  { href: "/#download", label: "download", icon: Download },
] as const satisfies readonly { href: string; label: string; icon: LucideIcon }[];

export type SearchPageLabel = (typeof SEARCH_PAGES)[number]["label"];

/** Pages whose name, in the reader's language, holds the query. */
export const matchingPages = (q: string, label: (key: SearchPageLabel) => string) =>
  q ? SEARCH_PAGES.filter((p) => matchesName(label(p.label), q)) : [];
