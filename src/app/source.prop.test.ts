import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { classes, find, parseHtml } from "@/test/html";
import { sourceFiles } from "@/test/source";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ repository: { live: true } }));

// Rules that hold for every file, read from the source itself: each covers all there is,
// and a page or component added later is covered with it.

const ROOT = process.cwd().replaceAll("\\", "/");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const parse = (file: string) => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

const SOURCES = sourceFiles("src", /\.tsx$/);

describe("what a page loads before anyone asks for 3D", () => {
  const pulled = new Map<string, string[]>();
  /** The modules a file pulls in with it. A type or an import() costs nothing until it is used. */
  function pulls(file: string): string[] {
    if (!pulled.has(file)) pulled.set(file, readImports(file));
    return pulled.get(file)!;
  }

  function readImports(file: string): string[] {
    return parse(file).statements.flatMap((s) => {
      if (ts.isImportDeclaration(s)) {
        const { importClause: clause, moduleSpecifier } = s;
        const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
        const typesOnly = clause?.isTypeOnly || (clause && !clause.name && named?.length && named.every((e) => e.isTypeOnly));
        return typesOnly ? [] : [(moduleSpecifier as ts.StringLiteral).text];
      }
      return ts.isExportDeclaration(s) && s.moduleSpecifier && !s.isTypeOnly ? [(s.moduleSpecifier as ts.StringLiteral).text] : [];
    });
  }

  function resolve(from: string, name: string): string | null {
    let base = name.startsWith("@/") ? `src/${name.slice(2)}` : name.startsWith(".") ? join(dirname(from), name).replaceAll("\\", "/") : null;
    const ours = /^@eclipse\/(engine|format)(.*)$/.exec(name);
    if (ours) {
      const { exports } = JSON.parse(read(`packages/${ours[1]}/package.json`)) as { exports: Record<string, string> };
      base = `packages/${ours[1]}/${exports[`.${ours[2]}`].slice(2)}`;
    }
    if (!base) return null;
    const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((f) => /\.\w+$/.test(f) && existsSync(join(ROOT, f)));
    if (!found) throw new Error(`${from} imports ${name}, which is not there`);
    return found;
  }

  /** The way from a page to a module it must not bring, or null when there is none. */
  function wayTo3d(page: string): string[] | null {
    const seen = new Set<string>();
    const visit = (file: string): string[] | null => {
      if (seen.has(file) || !/\.tsx?$/.test(file)) return null;
      seen.add(file);
      if (file === "packages/engine/src/index.ts") return [file];
      for (const name of pulls(file)) {
        if (/^(three|camera-controls|@gltf-transform|meshoptimizer)\b/.test(name)) return [file, name];
        const next = resolve(file, name);
        const way = next && visit(next);
        if (way) return [file, ...way];
      }
      return null;
    };
    return visit(page);
  }

  it("never includes the engine or three.js: every page and layout reaches them only through import()", () => {
    const pages = sourceFiles("src/app", /\/(page|layout|loading|error|not-found)\.tsx$/);
    expect(pages.length).toBeGreaterThan(15);
    // The search does find it from where it is used.
    expect(wayTo3d("packages/engine/src/index.ts")).not.toBeNull();
    // The mounts are 3D and nothing else, so their stage loads with them; its engine still waits.
    for (const page of pages) expect(wayTo3d(page), page).toBeNull();
  }, 30_000);
});

describe("a page that is loading", () => {
  it("is a screen tall, so its footer is not pushed down, and leaves the heading to the page itself", async () => {
    const files = sourceFiles("src/app", /\/loading\.tsx$/);
    expect(files.length).toBeGreaterThan(4);
    for (const file of files) {
      const { default: Loading } = (await import(/* @vite-ignore */ join(ROOT, file))) as { default: ComponentType };
      const root = parseHtml(renderToStaticMarkup(createElement(Loading)));
      const mains = find(root, (n) => n.tag === "main");
      expect(mains, file).toHaveLength(1);
      expect(classes(mains[0]), file).toContain("min-h-svh");
      expect(find(root, (n) => n.tag === "h1"), file).toHaveLength(0);
    }
  });
});

describe("every page", () => {
  it("names itself for the tab and for search results, the missing page too", () => {
    const pages = sourceFiles("src/app", /\/(page|not-found)\.tsx$/);
    expect(pages.filter((file) => !/export (const metadata\b|(async )?function generateMetadata\b)/.test(read(file)))).toEqual([]);
  });
});

describe("the words in the source", () => {
  // Names are the same in every language.
  const NAMES = /\b(Eclipse|Discord|GitHub|Ko-fi|GCash|seolyam|Google Drive|Windows|World of Warcraft|dinput8\.dll)\b|&\w+;/g;
  const SPOKEN = new Set(["aria-label", "placeholder", "title", "alt"]);
  const ENGLISH = new Set([
    "RACE_LABEL", "SORT_LABEL", "ARMOR_LABEL", "SLOT_NAMES", "SHEATHE_NAMES", "QUALITY_NAME", "COLOUR_AXES", "REPORT_REASONS", "COMMENT_REPORT_REASONS",
  ]);
  // term() translates the word it is given, and a message its own key, but not what fills the message in.
  const translates = (call: ts.Node, given: ts.Node) =>
    ts.isCallExpression(call) && (call.expression.getText() === "term" || (/^t\w?$/.test(call.expression.getText()) && call.arguments[0] === given));
  const translated = (n: ts.Node): boolean => Boolean(n.parent) && (translates(n.parent, n) || translated(n.parent));
  const worded = (text: string) => /\p{L}{2,}/u.test(text.replace(NAMES, ""));

  it("come from the messages, so the Russian site has none left in English", () => {
    const found: string[] = [];
    for (const file of SOURCES) {
      const source = parse(file);
      const say = (n: ts.Node, text: string) => {
        if (worded(text)) found.push(`${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${text.trim()}`);
      };
      walk(source, (n) => {
        if (ts.isJsxText(n)) say(n, n.text);
        // "report" : "reports", between braces.
        if (ts.isJsxExpression(n) && !ts.isJsxAttribute(n.parent) && n.expression && ts.isConditionalExpression(n.expression)) {
          for (const side of [n.expression.whenTrue, n.expression.whenFalse]) if (ts.isStringLiteral(side)) say(side, side.text);
        }
        // The game's English words are values; term() or a message puts them in the reader's language.
        if (ts.isElementAccessExpression(n) && ENGLISH.has(n.expression.getText()) && !translated(n)) say(n, n.getText());
        if (ts.isJsxAttribute(n) && SPOKEN.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer)) say(n, n.initializer.text);
      });
    }
    expect(found).toEqual([]);
  });
});

describe("links", () => {
  /** Set straight into a layout box, beside text and not in a line of it. */
  const standsAlone = (n: ts.Node): boolean => {
    for (let up = n.parent.parent; up; up = up.parent) {
      if (ts.isJsxElement(up) && up.openingElement !== n) return ["div", "Section", "section", "header"].includes(up.openingElement.tagName.getText());
      if (ts.isArrowFunction(up) || ts.isFunctionDeclaration(up)) return false;
    }
    return false;
  };
  /** Every link's opening tag, with the classes it is written with. */
  const links = SOURCES.flatMap((file) => {
    const source = parse(file);
    const all: { at: string; alone: boolean; classes: string[] }[] = [];
    walk(source, (n) => {
      if (!(ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) || !["a", "Link", "HoverLink"].includes(n.tagName.getText())) return;
      const given = n.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === "className");
      const text = given?.initializer && ts.isStringLiteral(given.initializer) ? given.initializer.text : "";
      all.push({ alone: standsAlone(n), at: `${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, classes: text.split(/\s+/) });
    });
    return all;
  });

  it("inside text and in the accent colour are underlined at rest, not told apart by colour alone (WCAG 1.4.1)", () => {
    const accent = links.filter((l) => !l.alone && l.classes.some((c) => c === "text-amber" || c === "text-gold"));
    expect(accent.length).toBeGreaterThan(10);
    expect(accent.filter((l) => !l.classes.includes("underline")).map((l) => l.at)).toEqual([]);
  });
});

describe("the pictures on every page", () => {
  it("are files near the size they are drawn, not many times it", async () => {
    let checked = 0;
    for (const file of ["src/components/site-header.tsx", "src/components/site-footer.tsx"]) {
      for (const [, src, width] of read(file).matchAll(/<Image src="(\/[^"]+)" width=\{(\d+)\}/g)) {
        const { width: real } = await sharp(join(ROOT, "public", src)).metadata();
        // Three times covers the densest screens.
        expect(real, `${file} ${src}`).toBeGreaterThanOrEqual(3 * Number(width));
        expect(real, `${file} ${src}`).toBeLessThanOrEqual(5 * Number(width));
        checked++;
      }
    }
    expect(checked).toBe(2);
  });
});

describe("hints to the browser", () => {
  it("are never react-dom's preconnect in a server component, where it does nothing", () => {
    const hinted = SOURCES.filter((file) => /import \{[^}]*\b(preconnect|prefetchDNS)\b[^}]*\} from "react-dom"/.test(read(file)));
    expect(hinted.filter((file) => !read(file).startsWith('"use client"'))).toEqual([]);
    // The one the pictures' host gets is a tag, which React lifts into the head.
    expect(read("src/app/layout.tsx")).toMatch(/<link rel="preconnect" href=\{pictureHost\}/);
  });
});

describe("the stylesheets", () => {
  const css = ["globals", "site", "studio"].map((f) => read(`src/app/${f}.css`).replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));

  it("paint the hero art without a script: it never rests at opacity 0, nor starts from it", () => {
    const art = rules.filter((r) => /\.hero__art\b/.test(r.selector));
    const animations = art.flatMap((r) => [...r.body.matchAll(/animation:\s*([\w-]+)/g)].map((m) => m[1]));
    expect(art.length).toBeGreaterThan(0);
    // A class that only a script adds would hold the paint back until it ran.
    expect(art.filter((r) => /\.hero__art[.\[]/.test(r.selector)).map((r) => r.selector)).toEqual([]);
    const frames = animations.map((name) => css.match(new RegExp(`@keyframes ${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*)`))![1]);
    for (const text of [...art.map((r) => r.body), ...frames]) {
      for (const [, value] of text.matchAll(/opacity:\s*([\d.]+)/g)) expect(Number(value)).toBeGreaterThan(0);
    }
  });

  it("keep the footer's links tall enough to tap, 24 pixels at least", () => {
    for (const link of [".foot .brand", ".foot nav a, .foot nav button"]) {
      const heights = rules.filter((r) => r.selector === link).flatMap((r) => [...r.body.matchAll(/min-height:\s*([\d.]+)rem/g)].map((m) => Number(m[1]) * 16));
      expect(Math.max(0, ...heights), link).toBeGreaterThanOrEqual(24);
    }
  });

  const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))![1];
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [light(token(a)), light(token(b))].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };

  it("keep small text readable (WCAG AA, 4.5 to 1) on every surface it is set on", () => {
    for (const ink of ["ink", "ink-dim"]) {
      for (const surface of ["void", "surface", "surface-raised", "surface-high"]) expect(contrast(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of ["void", "surface", "surface-raised"]) expect(contrast("ink-faint", surface), `ink-faint on ${surface}`).toBeGreaterThanOrEqual(4.5);
    // A chosen Dressing room slot stands on the highest surface, where the faint ink is too faint.
    const slot = rules.find((r) => r.selector === ".piece__slot")!.body.match(/color:\s*var\(--([\w-]+)\)/)![1];
    expect(contrast(slot, "surface-high"), slot).toBeGreaterThanOrEqual(4.5);
  });
});
