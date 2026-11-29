import { describe, expect, it } from "vitest";
import { cleanQuery, MAX_QUERY, matchesName, matchingPages, SEARCH_PAGES, searchHref } from "./search";

describe("searchHref", () => {
  it("leaves the default list out of the address", () => {
    expect(searchHref("red mage")).toBe("/search?q=red+mage");
    expect(searchHref("red mage", "all")).toBe("/search?q=red+mage");
  });

  it("names any other list", () => {
    expect(searchHref("kira", "people")).toBe("/search?q=kira&type=people");
  });

  it("encodes what a query may hold", () => {
    expect(searchHref("a&b=c#d")).toBe("/search?q=a%26b%3Dc%23d");
  });
});

describe("cleanQuery", () => {
  it("trims and collapses spaces", () => {
    expect(cleanQuery("  red   mage \n")).toBe("red mage");
  });

  it("stops at the longest query it searches", () => {
    expect(cleanQuery("x".repeat(MAX_QUERY + 50))).toHaveLength(MAX_QUERY);
  });
});

describe("matchesName", () => {
  it("ignores case, in any script", () => {
    expect(matchesName("Invincible's Reins", "reins")).toBe(true);
    expect(matchesName("Галерея сообщества", "ГАЛЕРЕЯ")).toBe(true);
    expect(matchesName("Dressing room", "mount")).toBe(false);
  });
});

describe("matchingPages", () => {
  const label = (key: string) => ({ gallery: "Community Gallery", mounts: "Mounts" })[key] ?? key;

  it("finds pages by the name the reader sees", () => {
    expect(matchingPages("galle", label).map((p) => p.href)).toEqual(["/community-gallery"]);
  });

  it("finds nothing for an empty query", () => {
    expect(matchingPages("", label)).toEqual([]);
  });

  it("only lists pages the palette lists", () => {
    expect(SEARCH_PAGES.map((p) => p.href)).toContain("/mounts");
  });
});
