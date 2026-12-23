import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import en from "@/i18n/messages/en.json";

// Rules every file of the site keeps, checked on every file there is. Each was once broken
// in one place, or is a promise the project instructions make about the whole source.

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((f) => `src/${f.replaceAll("\\", "/")}`)
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && !f.startsWith("src/test/"))
  .sort();
const sources = files.map((name) => {
  const text = readFileSync(name, "utf8");
  return { name, text, tree: ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
});
type Source = (typeof sources)[number];

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}
const line = (s: Source, n: ts.Node) => `${s.name}:${s.tree.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;

/** What a file imports for its code, not only for its types. */
function imports(s: Source): { from: string; names: string[] }[] {
  return s.tree.statements.flatMap((n) => {
    if (!ts.isImportDeclaration(n) || n.importClause?.isTypeOnly) return [];
    const named = n.importClause?.namedBindings;
    const names = named && ts.isNamedImports(named) ? named.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : ["*"];
    return names.length ? [{ from: (n.moduleSpecifier as ts.StringLiteral).text, names }] : [];
  });
}

describe("the image library", () => {
  // A native binary at the top of a file once took down every page that read through it.
  it("is only ever loaded at the moment a picture needs it", () => {
    const loaded: string[] = [];
    for (const s of sources) {
      expect({ file: s.name, imports: imports(s).filter((i) => i.from === "sharp") }).toEqual({ file: s.name, imports: [] });
      walk(s.tree, (n) => {
        if (!ts.isCallExpression(n) || (n.expression.kind !== ts.SyntaxKind.ImportKeyword && n.expression.getText() !== "require")) return;
        if (!n.arguments[0] || !ts.isStringLiteral(n.arguments[0]) || n.arguments[0].text !== "sharp") return;
        let inside: ts.Node | undefined = n;
        while (inside && !ts.isFunctionLike(inside)) inside = inside.parent;
        expect({ at: line(s, n), insideFunction: Boolean(inside) }).toEqual({ at: line(s, n), insideFunction: true });
        loaded.push(s.name);
      });
    }
    expect(new Set(loaded)).toEqual(new Set(["src/lib/data/compress.ts"]));
  });

  it("is one exact version, the same everywhere, so an upgrade of something else cannot move it", () => {
    const { dependencies, pnpm } = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string>; pnpm: { overrides: Record<string, string> } };
    expect(dependencies.sharp).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pnpm.overrides.sharp).toBe(dependencies.sharp);
    const locked = new Set([...readFileSync("pnpm-lock.yaml", "utf8").matchAll(/^ {2}sharp@([^:(]+)/gm)].map((m) => m[1]));
    expect([...locked]).toEqual([dependencies.sharp]);
  });
});

describe("the site's secrets", () => {
  const readers = (name: string) => sources.filter((s) => s.text.includes(`env.${name}`)).map((s) => s.name);

  it("are each read in the one place that needs them", () => {
    expect(readers("SUPABASE_SECRET_KEY")).toEqual(["src/lib/data/admin.ts"]);
    expect(readers("DISCORD_BOT_TOKEN")).toEqual(["src/lib/discord-bot.ts"]);
    expect(readers("DISCORD_CLIENT_SECRET")).toEqual(["src/lib/linked-roles.ts"]);
    expect(readers("CRON_SECRET").every((f) => f.startsWith("src/app/api/cron/"))).toBe(true);
  });

  it("never reach a file the browser gets", () => {
    const byName = new Map(sources.map((s) => [s.name, s]));
    const target = (from: string) => {
      const base = from.replace(/^@\//, "src/");
      return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((f) => byName.has(f));
    };
    const relative = (s: Source, from: string) => (from.startsWith(".") ? new URL(from, `file:///${s.name}`).pathname.slice(1) : from);
    const reads = /env\.(?!NEXT_PUBLIC_|NODE_ENV|VERCEL_ENV|VERCEL_PROJECT_PRODUCTION_URL)[A-Z_]+/;
    const starts = sources.filter((s) => /^["']use client["']/m.test(s.text));
    expect(starts.length).toBeGreaterThan(30);
    const seen = new Map<string, string>(starts.map((s) => [s.name, s.name]));
    const queue = [...starts];
    for (let s = queue.pop(); s; s = queue.pop()) {
      // The browser gets a call to a server action, not the action's file.
      if (/^["']use server["']/m.test(s.text)) continue;
      expect({ file: s.name, from: seen.get(s.name), reads: reads.exec(s.text)?.[0] ?? null }).toEqual({ file: s.name, from: seen.get(s.name), reads: null });
      for (const { from } of imports(s)) {
        const next = target(relative(s, from));
        if (next && !seen.has(next)) {
          seen.set(next, seen.get(s.name)!);
          queue.push(byName.get(next)!);
        }
      }
    }
  });

  it("let a visitor's own request use the database's secret key for a copy count alone", () => {
    const users = sources.flatMap((s) => imports(s).filter((i) => /(^|\/)data\/admin$/.test(i.from) || i.from === "./admin").map((i) => ({ file: s.name, names: i.names })));
    const visitors = users.filter((u) => !/^src\/app\/api\/(cron|discord)\/|^src\/lib\/(discord-roles|linked-roles)\.ts$/.test(u.file));
    expect(visitors).toEqual([{ file: "src/app/actions.ts", names: ["adminConfigured", "recordCopy"] }]);
  });
});

describe("the early connection to the pictures' host", () => {
  // ReactDOM.preconnect in a server component sends nothing, and nothing says so.
  it("is never asked for in a way a server component ignores", () => {
    for (const s of sources) {
      if (/^["']use client["']/m.test(s.text)) continue;
      const hints = imports(s).filter((i) => i.from === "react-dom").flatMap((i) => i.names).filter((n) => /^(preconnect|prefetchDNS)$/.test(n));
      expect({ file: s.name, hints }).toEqual({ file: s.name, hints: [] });
    }
    expect(sources.find((s) => s.name === "src/app/layout.tsx")!.text).toMatch(/<link rel="preconnect" href=\{\w+\}/);
  });
});

describe("a call to the server from a form or a button", () => {
  // A dropped connection rejects the call. With nothing to catch it, the error page opens
  // and takes what was typed with it.
  it("always has something ready for no answer at all", () => {
    let calls = 0;
    for (const s of sources) {
      if (!s.name.startsWith("src/components/")) continue;
      const actions = new Set(imports(s).filter((i) => /\/actions$/.test(i.from)).flatMap((i) => i.names));
      walk(s.tree, (n) => {
        if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || !actions.has(n.expression.text)) return;
        calls++;
        let caught = false;
        for (let p: ts.Node = n; p.parent && !caught; p = p.parent) {
          const up = p.parent;
          if (ts.isTryStatement(up)) caught = up.tryBlock === p && Boolean(up.catchClause);
          if (!ts.isCallExpression(up)) continue;
          const callee = up.expression;
          if (ts.isPropertyAccessExpression(callee) && callee === p) caught = callee.name.text === "catch" || (callee.name.text === "then" && up.arguments.length === 2);
          if (!ts.isIdentifier(callee) || callee === p) continue;
          // reach() itself, or this file's own helper around it.
          caught = callee.text === "reach" || new RegExp(`const ${callee.text} = \\([^]*?reach\\(run,`).test(s.text);
        }
        expect({ at: line(s, n), action: n.expression.text, caught }).toEqual({ at: line(s, n), action: n.expression.text, caught: true });
      });
    }
    expect(calls).toBeGreaterThan(15);
  });
});

describe("words on a page", () => {
  // Names, file names and units, the same in every language.
  const SAME = /^(Eclipse|GitHub|Discord|Ko-fi|GCash|seolyam|dinput8\.dll|Google Drive · Windows · World of Warcraft 3\.3\.5a \(12340\))$/;
  const SPOKEN = /^(aria-label|aria-description|title|placeholder|alt|label)$/;

  it("come from the messages, so the Russian site says them in Russian", () => {
    const written: string[] = [];
    for (const s of sources) {
      if (!s.name.endsWith(".tsx")) continue;
      walk(s.tree, (n) => {
        const say = (text: string) => {
          const words = text.replaceAll("&middot;", "·").replace(/\s+/g, " ").trim();
          if (/\p{L}{2,}/u.test(words) && !SAME.test(words)) written.push(`${line(s, n)} ${words}`);
        };
        if (ts.isJsxText(n)) say(n.text);
        if (ts.isJsxAttribute(n) && SPOKEN.test(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer)) say(n.initializer.text);
        // {n === 1 ? "report" : "reports"} between tags.
        if (ts.isStringLiteral(n) && ts.isConditionalExpression(n.parent) && ts.isJsxExpression(n.parent.parent) && !ts.isJsxAttribute(n.parent.parent.parent)) say(n.text);
      });
    }
    expect(written).toEqual([]);
  });
});

describe("what the browser is asked to keep", () => {
  /** Where the privacy page says it. Null is a gap the page has now, known and waiting on its wording. */
  const TOLD: Record<string, [section: "visiting" | "account", words: RegExp] | null> = {
    "eclipse.support-seen": ["visiting", /seen the support message/],
    "eclipse.dressing-figure": ["visiting", /Dressing room's 3D figure/],
    "eclipse-locale": ["visiting", /which language you chose/],
    "eclipse-auth-next": ["account", /return you to the page you were on/],
    // How far the mount list was opened, for this tab only.
    "mounts-shown": null,
    // Ten minutes, while a player is away at Discord connecting Linked Roles.
    "eclipse-link-state": null,
  };

  it("is on the privacy page", () => {
    const kept = new Set<string>();
    for (const s of sources) {
      const named = new Map<string, string>();
      walk(s.tree, (n) => {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteral(n.initializer)) named.set(n.name.text, n.initializer.text);
      });
      for (const [name, value] of named) if (/_COOKIE$/.test(name)) kept.add(value);
      walk(s.tree, (n) => {
        if (!ts.isCallExpression(n) || !/^(window\.)?(local|session)Storage\.setItem$/.test(n.expression.getText())) return;
        const key = n.arguments[0];
        kept.add(ts.isStringLiteral(key) ? key.text : (named.get(key.getText()) ?? line(s, n)));
      });
    }
    expect([...kept].sort()).toEqual(Object.keys(TOLD).sort());
    for (const [key, where] of Object.entries(TOLD)) {
      if (!where) continue;
      const points = Object.values(en.privacy.sections[where[0]].points).join(" ");
      expect({ key, told: where[1].test(points) }).toEqual({ key, told: true });
    }
  });
});

describe("the property tests", () => {
  // fc.assert answers with a promise: one nobody waits for can fail after its test has passed.
  it("wait for what they assert", () => {
    const tests = ["src", "packages/engine/test", "packages/format/test"].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f.replaceAll("\\", "/")}`).filter((f) => f.endsWith(".test.ts")));
    const loose: string[] = [];
    let asserts = 0;
    for (const name of tests) {
      const tree = ts.createSourceFile(name, readFileSync(name, "utf8"), ts.ScriptTarget.Latest, true);
      walk(tree, (n) => {
        if (!ts.isCallExpression(n) || n.expression.getText() !== "fc.assert") return;
        asserts += 1;
        if (!ts.isAwaitExpression(n.parent) && !ts.isReturnStatement(n.parent) && !ts.isArrowFunction(n.parent)) {
          loose.push(`${name}:${tree.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        }
      });
    }
    expect(asserts).toBeGreaterThan(0);
    expect(loose).toEqual([]);
  });
});
