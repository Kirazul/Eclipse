import * as fc from "fast-check";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { errorIn } from "./errors";
import { LOCALES, isLocale, pickLocale, type Locale } from "./locales";
import { MESSAGES } from "./messages";

// Every message in every language, read as the page will read it. The lists are whole, so
// what these tests say holds for each message there is, not for a sample.

type Tree = { [key: string]: string | Tree };
const flatten = (tree: Tree, prefix = ""): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]): [string, string][] =>
    typeof value === "string" ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`));

const english = flatten(MESSAGES.en as unknown as Tree);
const texts: Record<Locale, Map<string, string>> = { en: new Map(english), ru: new Map(flatten(MESSAGES.ru as unknown as Tree)) };

interface Parts { args: Set<string>; tags: Set<string>; plurals: Set<string>[] }

/** What an ICU message fills in, at any depth: "count:plural" and "name:text", its <tags>, and each plural's cases. */
function read(message: string): Parts {
  const parts: Parts = { args: new Set(), tags: new Set(), plurals: [] };
  let i = 0;
  const skip = () => { while (/\s/.test(message[i] ?? "")) i++; };
  const word = () => { skip(); const from = i; while (/[^\s,{}]/.test(message[i] ?? "")) i++; return message.slice(from, i); };
  function text(depth: number) {
    while (i < message.length) {
      const c = message[i];
      // An apostrophe quotes only what follows it when that would mean something.
      if (c === "'" && /[{}<>#']/.test(message[i + 1] ?? "")) {
        if (message[i + 1] === "'") { i += 2; continue; }
        i = message.indexOf("'", i + 1) + 1 || message.length;
      } else if (c === "{") {
        i++;
        argument();
      } else if (c === "}" && depth > 0) return;
      else {
        const tag = /^<(\w+)\/?>/.exec(message.slice(i));
        if (tag) parts.tags.add(tag[1]);
        i++;
      }
    }
  }
  function argument() {
    const name = word();
    skip();
    if (message[i] === "}") { i++; parts.args.add(`${name}:text`); return; }
    i++;
    const type = word();
    parts.args.add(`${name}:${type}`);
    const cases = new Set<string>();
    for (skip(); message[i] !== "}" && i < message.length; skip()) {
      if (message[i] === ",") { i++; continue; }
      const label = word();
      skip();
      if (message[i] !== "{") continue;
      i++;
      text(1);
      i++;
      cases.add(label);
    }
    i++;
    if (type === "plural") parts.plurals.push(cases);
  }
  text(0);
  return parts;
}

describe("the same message in English and Russian", () => {
  it("fills in the same values, of the same kind, and wraps the same words, at any depth", () => {
    expect(english.length).toBeGreaterThan(500);
    for (const [key, message] of english) {
      const [en, ru] = [read(message), read(texts.ru.get(key)!)];
      expect({ key, args: [...ru.args].sort(), tags: [...ru.tags].sort() }).toEqual({ key, args: [...en.args].sort(), tags: [...en.tags].sort() });
    }
  });

  it("counts the way its language does: Russian has a form for 1, 2 and 5", () => {
    const forms: Record<Locale, string[]> = { en: ["other"], ru: ["one", "few", "many", "other"] };
    for (const locale of LOCALES) for (const [key, message] of texts[locale]) {
      for (const cases of read(message).plurals) {
        // "=1 {} other {…}" asks only whether there is more than one, which no form changes.
        const needs = [...cases].some((c) => !c.startsWith("=") && c !== "other") ? forms[locale] : ["other"];
        expect({ locale, key, missing: needs.filter((f) => !cases.has(f)) }).toEqual({ locale, key, missing: [] });
      }
    }
  });
});

describe("every message", () => {
  const translators = Object.fromEntries(LOCALES.map((locale) => [locale, createTranslator({
    locale, messages: MESSAGES[locale], onError: (error) => { throw error; },
  })])) as unknown as Record<Locale, { markup(key: string, values: Record<string, unknown>): string }>;

  function say(locale: Locale, key: string, count: number, name: string): string {
    const { args, tags } = read(texts[locale].get(key)!);
    const values: Record<string, unknown> = {};
    for (const arg of args) {
      const [id, type] = arg.split(":");
      values[id] = type === "text" ? name : type === "select" ? "other" : count;
    }
    for (const tag of tags) values[tag] = (chunks: string) => chunks;
    return translators[locale].markup(key, values);
  }

  it("can be shown, with no placeholder left in it, for any count", () => {
    for (const locale of LOCALES) for (const key of texts[locale].keys()) {
      for (const count of [0, 1, 2, 5, 11, 21, 22, 25, 101, 1000]) {
        const shown = say(locale, key, count, "Frost");
        expect({ locale, key, leftover: /[{}]|undefined|\bNaN\b|<\/?\w+>/.exec(shown.replace(/`[^`]*`/g, ""))?.[0] ?? null }).toEqual({ locale, key, leftover: null });
      }
    }
  });

  it("shows a name exactly as it is written, braces and tags included", async () => {
    // Not the messages that also count by that value: a name is never a number.
    const named = english.filter(([, m]) => {
      const args = [...read(m).args].map((a) => a.split(":"));
      return args.some(([id, type]) => type === "text" && !args.some(([other, kind]) => other === id && kind !== "text"));
    }).map(([key]) => key);
    await fc.assert(fc.property(fc.constantFrom(...LOCALES), fc.constantFrom(...named), fc.oneof(fc.string({ minLength: 1 }), fc.constantFrom("{x}", "<b>", "'", "#")), (locale, key, name) => {
      expect(say(locale, key, 3, name)).toContain(name);
    }), { numRuns: 1000 });
  });

  // The privacy page once named our vendors and the database's city.
  it("names no vendor of ours, and no place our servers are", () => {
    const ours = /vercel|supabase|postgres|cloudflare|\br2\b|\baws\b|amazon|next\.?js|github pages|ap-southeast|singapore|cdg1|\bparis\b|сингапур|париж/i;
    for (const locale of LOCALES) for (const [key, message] of texts[locale]) {
      expect({ locale, key, vendor: ours.exec(message)?.[0] ?? null }).toEqual({ locale, key, vendor: null });
    }
  });
});

describe("the language a visitor gets", () => {
  it("is one the site has, and their own choice before their browser's", async () => {
    const tag = fc.constantFrom("en", "ru", "ru-RU", "uk", "de", "en-GB", "*", "", "RU", "constructor");
    const part = fc.tuple(tag, fc.option(fc.constantFrom("1", "0.9", "0.5", "0", "x", "2..3"))).map(([t, q]) => (q === null ? t : `${t};q=${q}`));
    const header = fc.option(fc.oneof(fc.array(part, { maxLength: 5 }).map((p) => p.join(",")), fc.string()));
    const cookie = fc.option(fc.oneof(fc.constantFrom(...LOCALES), fc.string(), fc.constant("constructor")), { nil: undefined });
    await fc.assert(fc.property(cookie, header, (chosen, browser) => {
      const locale = pickLocale(chosen, browser);
      expect(LOCALES).toContain(locale);
      if (isLocale(chosen)) expect(locale).toBe(chosen);
      if (!isLocale(chosen) && !/ru/i.test(browser ?? "")) expect(locale).toBe("en");
    }), { numRuns: 1000 });
  });
});

describe("an error in the reader's language", () => {
  it("is always words, and English is never changed", async () => {
    const message = fc.oneof(fc.string(), fc.constantFrom("constructor", "toString", "Sign in to vote.", "Keep it to 500 characters."));
    await fc.assert(fc.property(message, (error) => {
      expect(errorIn("en", error)).toBe(error);
      expect(typeof errorIn("ru", error)).toBe("string");
    }));
  });
});
